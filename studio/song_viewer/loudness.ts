// Purpose: measure how loud each third of a semitone is through a song, small enough to send to a phone. LLM-built.

import { fft } from "../../src/drum-compare.ts";

/** C1 up to just above 16 kHz. */
export const LOW_KEY = 24;
export const KEY_COUNT = 108;
export const STEPS = 3;
export const BANDS = KEY_COUNT * STEPS;
export const FRAMES_PER_SECOND = 40;
/** Frames measured and sent in one go, about 6 seconds. */
export const PART = 256;
/** Header with a sound's version, how many frames it has and about its loudest byte. */
export const SOUND_FACTS = "x-sound";
const QUIETEST = -72;
/** Long enough for the longest window. */
const SIZE = 8192;
/** Seconds the lowest notes are listened to. True constant Q would take over a second there, and blur one kick into the next. */
const LONGEST = 0.17;
/** Each pitch gets its own window, shorter the higher it is, so noise between notes stays as thin as the notes. The same curve as FFmpeg's showcqt. */
const windowOf = (hz: number) => (384 * LONGEST) / (384 + LONGEST * hz);

/** A-weighting: how much quieter than 1 kHz an ear hears a tone, as a factor. */
function heard(hz: number): number {
	const f = hz * hz;
	return (1.2589 * 12194 ** 2 * f * f) / ((f + 20.6 ** 2) * Math.sqrt((f + 107.7 ** 2) * (f + 737.9 ** 2)) * (f + 12194 ** 2));
}

const hzOf = (key: number) => 440 * 2 ** ((key - 69) / 12);
/** The middle band of each key is the key in tune. */
export const bandAt = (hz: number) => Math.round((69 + 12 * Math.log2(hz / 440) - LOW_KEY) * STEPS) + 1;

/** What a Hann window of one second does to a tone `x` Hz beside it. */
const hann = (x: number) => (Math.abs(x) < 1e-6 ? 1 : Math.abs(Math.abs(x) - 1) < 1e-6 ? 0.5 : Math.sin(Math.PI * x) / (Math.PI * x * (1 - x * x)));

/** Bins to add up, and how much of each. */
type Tone = { from: number; weights: Float64Array };
/** A long window hears only the middle of a high band. So those add up the power of several tones side by side, which also evens out noise. */
function makeBands(rate: number): Tone[][] {
	return Array.from({ length: BANDS }, (_, b) => {
		const key = LOW_KEY + (b - 1) / STEPS, hz = hzOf(key), seconds = windowOf(hz), wide = hzOf(key + 0.5 / STEPS) - hzOf(key - 0.5 / STEPS);
		const count = Math.max(1, Math.round(wide * seconds)), places = Array.from({ length: count }, (_, i) => i - (count - 1) / 2);
		// A steady tone in the middle reads the same however many there are.
		const whole = Math.sqrt(places.reduce((sum, x) => sum + hann(x) ** 2, 0)), weigh = (2 * heard(hz)) / (SIZE * whole);
		return places.map((x) => {
			const middle = ((hz + x / seconds) * SIZE) / rate, reach = (2 * SIZE) / rate / seconds, from = Math.max(0, Math.ceil(middle - reach)), to = Math.min(SIZE / 2, Math.floor(middle + reach));
			// The signs undo that the window sits in the middle.
			return { from, weights: Float64Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => hann(((from + i - middle) * rate * seconds) / SIZE) * weigh * ((from + i) % 2 ? -1 : 1)) };
		});
	});
}

/** `most` is close to the loudest byte of the whole sound. `measure` gives one byte per band, lowest first, for each frame in turn. 0 is silent, 255 is a full-scale tone at 1 kHz. */
export type Listener = { frames: number; most: number; measure(from: number, to: number): Uint8Array<ArrayBuffer> };

/** Gets a sound ready, so any stretch of it can be measured when someone looks at it. */
export function listen(left: Float32Array, right: Float32Array, rate: number): Listener {
	const wave = left.map((v, i) => (v + right[i]!) / 2), bands = makeBands(rate);
	const re = new Float64Array(SIZE), im = new Float64Array(SIZE);
	const frames = Math.ceil((left.length / rate) * FRAMES_PER_SECOND);
	const byteOf = (size: number) => Math.max(0, Math.min(255, Math.round(255 * (1 - (20 * Math.log10(size + 1e-9)) / QUIETEST))));
	/** Two frames fit in one transform, as its real and imaginary halves. */
	const measurePair = (f: number, out: Uint8Array, place: number) => {
		const start = (frame: number) => Math.round((frame * rate) / FRAMES_PER_SECOND) - SIZE / 2, a = start(f), b = start(f + 1);
		for (let i = 0; i < SIZE; i++) {
			re[i] = wave[a + i] ?? 0;
			im[i] = wave[b + i] ?? 0;
		}
		fft(re, im);
		for (let band = 0; band < BANDS; band++) {
			let powerA = 0, powerB = 0;
			for (const { from, weights } of bands[band]!) {
				let reA = 0, imA = 0, reB = 0, imB = 0;
				for (let k = 0; k < weights.length; k++) {
					const i = from + k, j = (SIZE - i) % SIZE, weight = weights[k]!;
					reA += weight * (re[i]! + re[j]!);
					imA += weight * (im[i]! - im[j]!);
					reB += weight * (im[i]! + im[j]!);
					imB += weight * (re[j]! - re[i]!);
				}
				powerA += reA * reA + imA * imA;
				powerB += reB * reB + imB * imB;
			}
			out[place + band] = byteOf(Math.sqrt(powerA) / 2);
			if (place + BANDS < out.length) out[place + BANDS + band] = byteOf(Math.sqrt(powerB) / 2);
		}
	};
	const measure = (from: number, to: number) => {
		const last = Math.min(to, frames), out = new Uint8Array(Math.max(0, last - from) * BANDS);
		for (let f = from; f < last; f += 2) measurePair(f, out, (f - from) * BANDS);
		return out;
	};
	return { frames, most: loudest(wave, rate, frames, measure), measure };
}

/** Looks only at the strongest frame of every second, which is enough to scale the colours. */
function loudest(wave: Float32Array, rate: number, frames: number, measure: Listener["measure"]): number {
	const each = rate / FRAMES_PER_SECOND;
	let most = 0;
	for (let second = 0; second * FRAMES_PER_SECOND < frames; second++) {
		let strongest = 0, found = second * FRAMES_PER_SECOND;
		for (let f = found; f < Math.min(frames, (second + 1) * FRAMES_PER_SECOND); f++) {
			let power = 0;
			for (let i = Math.max(0, Math.round((f - 0.5) * each)); i < Math.min(wave.length, (f + 0.5) * each); i++) power += wave[i]! ** 2;
			if (power > strongest) [strongest, found] = [power, f];
		}
		for (const level of measure(found, found + 1)) most = Math.max(most, level);
	}
	return most;
}
