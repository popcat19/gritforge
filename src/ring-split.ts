// Purpose: split each hit of a recording into ringing tones and the rest, so the tones can be tuned while the rest stays real.

import { spectrum } from "./drum-compare.ts";

export type Stereo = { rate: number; left: Float32Array; right: Float32Array };
export type RingKnobs = { tune: number; ring: number; body: number };

type Tone = { hz: number; ms: number };
/** Cosine and sine size of a tone at the start of its hit. */
type Size = [cos: number, sin: number];
type Hit = { start: number; end: number; tones: { tone: Tone; left: Size; right: Size }[] };

const TONES = 12;
const LOWEST = 40;
const HIGHEST = 2000;
const FADE_IN_SECONDS = 0.001;
// How long tones ring on into the next hit.
const FADE_OUT_SECONDS = 0.04;

/** Samples where hits start: sudden rises in level. The first is always 0. */
export function findHits(wave: Float32Array, rate: number): number[] {
	const sums = new Float64Array(wave.length + 1);
	wave.forEach((v, i) => (sums[i + 1] = sums[i]! + v * v));
	const mean = (from: number, to: number) => {
		const [a, b] = [Math.max(0, from), Math.min(wave.length, to)];
		return b > a ? (sums[b]! - sums[a]!) / (b - a) : 0;
	};
	const short = Math.round(0.006 * rate), hop = Math.round(0.001 * rate), apart = Math.round(0.06 * rate);
	const floor = 1e-3 * mean(0, wave.length) + 1e-9;
	const rises: { at: number; rise: number }[] = [];
	for (let at = hop; at + short < wave.length; at += hop) {
		const rise = (mean(at, at + short) + floor) / (mean(at - 3 * short, at) + floor);
		if (rise > 2.5) rises.push({ at, rise });
	}
	const hits: number[] = [];
	for (const { at } of rises.sort((a, b) => b.rise - a.rise)) {
		if (at > apart && hits.every((h) => Math.abs(h - at) > apart)) hits.push(at);
	}
	return [0, ...hits.sort((a, b) => a - b)];
}

/** Best size of one fading tone in a sound, and how much of the sound it explains. */
function measure(wave: Float32Array, rate: number, { hz, ms }: Tone): { size: Size; gain: number } {
	const turn = (2 * Math.PI * hz) / rate, keep = Math.exp(-1000 / (ms * rate)), cw = Math.cos(turn), sw = Math.sin(turn);
	let c = 1, s = 0, cc = 0, ss = 0, cs = 0, xc = 0, xs = 0;
	for (let i = 0; i < wave.length; i++) {
		const v = wave[i]!;
		cc += c * c;
		ss += s * s;
		cs += c * s;
		xc += v * c;
		xs += v * s;
		[c, s] = [keep * (c * cw - s * sw), keep * (s * cw + c * sw)];
	}
	const det = cc * ss - cs * cs + 1e-12, a = (xc * ss - xs * cs) / det, b = (xs * cc - xc * cs) / det;
	return { size: [a, b], gain: a * xc + b * xs };
}

function addTone(out: Float32Array, rate: number, hit: Hit, { hz, ms }: Tone, [a, b]: Size, level: number) {
	const length = hit.end - hit.start, last = Math.min(length + Math.round(FADE_OUT_SECONDS * rate), out.length - hit.start);
	const fadeIn = FADE_IN_SECONDS * rate, fadeOut = Math.max(1, last - length);
	const closing = hit.end === out.length ? Math.round(0.005 * rate) : 0;
	for (let i = 0; i < last; i++) {
		const edge = Math.min(1, i / fadeIn, i > length ? (last - i) / fadeOut : 1, closing ? (last - i) / closing : 1);
		const phase = (2 * Math.PI * hz * i) / rate;
		out[hit.start + i]! += level * edge * Math.exp((-1000 * i) / (ms * rate)) * (a * Math.cos(phase) + b * Math.sin(phase));
	}
}

function strongestTone(wave: Float32Array, rate: number): Tone {
	const n = 16384, sizes = spectrum(wave, 0, Math.min(wave.length, n), n), step = rate / n;
	let top = Math.ceil(LOWEST / step);
	for (let i = top; i < HIGHEST / step; i++) if (sizes[i]! > sizes[top]!) top = i;
	let best: Tone = { hz: top * step, ms: 40 };
	let gain = measure(wave, rate, best).gain;
	for (const width of [12, 4, 1.2, 0.4]) {
		const { hz, ms } = best;
		for (const k of [-2, -1, 0, 1, 2]) {
			for (const stretch of width === 12 ? [0.25, 0.5, 1, 2, 4] : [0.75, 1, 1.33]) {
				const next = { hz: Math.max(30, hz + k * width), ms: Math.min(400, Math.max(8, ms * stretch)) };
				const found = measure(wave, rate, next).gain;
				if (found > gain) [best, gain] = [next, found];
			}
		}
	}
	return best;
}

const splits = new WeakMap<Stereo, { hits: Hit[]; left: Float32Array; right: Float32Array }>();

/** `left` and `right` are what stays when every tone is taken out. */
function split(sound: Stereo) {
	const known = splits.get(sound);
	if (known) return known;
	const { rate } = sound, left = sound.left.slice(), right = sound.right.slice();
	const starts = findHits(left.map((v, i) => (v + right[i]!) / 2), rate);
	const hits = starts.map((start, i): Hit => {
		const hit: Hit = { start, end: starts[i + 1] ?? left.length, tones: [] };
		for (let k = 0; k < TONES; k++) {
			const own = (side: Float32Array) => side.subarray(hit.start, hit.end);
			const tone = strongestTone(own(left).map((v, j) => (v + own(right)[j]!) / 2), rate);
			const found = { tone, left: measure(own(left), rate, tone).size, right: measure(own(right), rate, tone).size };
			hit.tones.push(found);
			addTone(left, rate, hit, tone, found.left, -1);
			addTone(right, rate, hit, tone, found.right, -1);
		}
		return hit;
	});
	const result = { hits, left, right };
	splits.set(sound, result);
	return result;
}

/** The same recording with its ringing tones retuned (semitones), longer or shorter, louder or softer. */
export function changeRing(sound: Stereo, { tune, ring, body }: RingKnobs): Stereo {
	if (tune === 0 && ring === 1 && body === 1) return sound;
	const { rate } = sound, rest = split(sound), left = rest.left.slice(), right = rest.right.slice();
	for (const hit of rest.hits) {
		for (const found of hit.tones) {
			const tone = { hz: found.tone.hz * 2 ** (tune / 12), ms: found.tone.ms * ring };
			addTone(left, rate, hit, tone, found.left, body);
			addTone(right, rate, hit, tone, found.right, body);
		}
	}
	return { rate, left, right };
}

const REACH = 16;

/** Same sound at another sample rate. */
export function resample(sound: Stereo, rate: number): Stereo {
	if (rate === sound.rate) return sound;
	const step = sound.rate / rate, cutoff = Math.min(1, 1 / step), reach = REACH / cutoff;
	const length = Math.round(sound.left.length / step);
	const convert = (side: Float32Array) =>
		Float32Array.from({ length }, (_, i) => {
			const at = i * step;
			let sum = 0;
			for (let j = Math.max(0, Math.ceil(at - reach)); j <= Math.min(side.length - 1, at + reach); j++) {
				const x = at - j, p = Math.PI * x * cutoff;
				sum += side[j]! * (x === 0 ? cutoff : (cutoff * Math.sin(p)) / p) * (0.5 + 0.5 * Math.cos((Math.PI * x) / reach));
			}
			return sum;
		});
	return { rate, left: convert(sound.left), right: convert(sound.right) };
}

const prepared = new WeakMap<Stereo, Map<string, Stereo>>();
const KEPT = 8;

/** Hands `prepareRecording` a result worked out elsewhere. */
export function keepPrepared(sound: Stereo, knobs: RingKnobs, rate: number, result: Stereo) {
	const known = prepared.get(sound) ?? new Map<string, Stereo>();
	prepared.set(sound, known);
	known.set(preparedKey(knobs, rate), result);
	if (known.size > KEPT) known.delete(known.keys().next().value!);
}

const preparedKey = ({ tune, ring, body }: RingKnobs, rate: number) => [tune, ring, body, rate].join(" ");

export function isPrepared(sound: Stereo, knobs: RingKnobs, rate: number): boolean {
	return prepared.get(sound)?.has(preparedKey(knobs, rate)) ?? false;
}

/** A recording with its knobs applied, at the rate of the song. Remembers the last few. */
export function prepareRecording(sound: Stereo, knobs: RingKnobs, rate: number): Stereo {
	const known = prepared.get(sound)?.get(preparedKey(knobs, rate));
	if (known) return known;
	const result = resample(changeRing(sound, knobs), rate);
	keepPrepared(sound, knobs, rate, result);
	return result;
}
