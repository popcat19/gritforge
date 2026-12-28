// Purpose: turn a recorded drum hit into a patch with named settings, by finding its tones and searching for the closest sound.

import { comparer, db, type Difference, rms, spectrum, total } from "./drum-compare.ts";
import { adsr, type Input, type Part, type Patch } from "./patch.ts";

export const LEAD_SECONDS = 0.004;
const NOISE_BANDS = 6;
const MAX_TONES = 12;
// Shimmer above this is left to the noise. Steady high tones in its place sound metallic, like a crushed sample.
const HIGHEST_TONE = 2000;
// The loudest tones share the drive with the noise, the rest ring on clean.
const DRIVEN_TONES = 4;
// A hit is only heard until the next one. Longer fades than this are guesses that pile up into a steady hum.
const LONGEST_TONE_MS = 220;
const LONGEST_NOISE_MS = 130;

export type Tone = { hz: number; level: number; ms: number };
export type Knob = { id: string; min: number; max: number; guess: number };
export type DrumFit = { tones: number; knobs: Record<string, number>; difference: Difference };
export type Player = (patch: Patch, frames: number) => Float32Array;

/** Sample where a hit starts: the steepest rise in level within `reach` seconds of `near`. */
export function findStart(wave: Float32Array, rate: number, near: number, reach = 0.03): number {
	const short = Math.round(0.002 * rate), long = 4 * short;
	const power = (from: number, n: number) => {
		let sum = 1e-6;
		for (let i = Math.max(0, from); i < Math.min(wave.length, from + n); i++) sum += wave[i]! ** 2;
		return sum / n;
	};
	let best = 0, start = Math.round(near * rate);
	for (let at = Math.max(0, Math.round((near - reach) * rate)); at < (near + reach) * rate; at += 11) {
		const before = power(at - long, long), rise = (power(at, short) - before) / Math.sqrt(before + 1e-4);
		if (rise > best) [best, start] = [rise, at];
	}
	return start;
}

/** Tones that stand out from the sound around them at some moment of the hit, loudest first. */
export function findTones(wave: Float32Array, rate: number): Tone[] {
	const n = 16384, step = rate / n, end = wave.length / rate;
	const found: { hz: number; score: number }[] = [];
	for (const [from, length] of [[0.008, 0.04], [0.03, 0.06], [0.07, 0.08], [0.12, 0.1]] as const) {
		if (from + length > end) continue;
		const levels = spectrum(wave, Math.round(from * rate), Math.round(length * rate), n).map((v) => db(v + 1e-6));
		const near = Math.round(0.7 / length / step), wide = 2 * Math.round(2 / length / step);
		for (let i = Math.max(near, Math.round(35 / step)); i < HIGHEST_TONE / step; i++) {
			if (levels.subarray(i - near, i + near + 1).some((v) => v > levels[i]!)) continue;
			const low = Math.max(1, Math.min(Math.round(i / 1.25), i - wide)), high = Math.max(Math.round(i * 1.25), i + wide);
			const around = levels.slice(low, high).sort()[(high - low) >> 1]!;
			if (levels[i]! - around > 8) found.push({ hz: i * step, score: 2 * levels[i]! - around });
		}
	}
	const kept: typeof found = [];
	for (const f of found.sort((a, b) => b.score - a.score)) {
		if (kept.length < MAX_TONES && kept.every((k) => Math.abs(k.hz - f.hz) > Math.max(12, 0.035 * f.hz))) kept.push(f);
	}
	return kept.map(({ hz }) => ({ hz, ...fade(wave, rate, hz) })).sort((a, b) => b.level - a.level);
}

/** Loudest level of one tone, and how long it takes to fall to a third. */
function fade(wave: Float32Array, rate: number, hz: number): { level: number; ms: number } {
	const size = Math.round(0.03 * rate), points: [ms: number, level: number][] = [];
	for (let start = Math.round(LEAD_SECONDS * rate); start + size <= wave.length; start += Math.round(0.01 * rate)) {
		let re = 0, im = 0;
		for (let i = 0; i < size; i++) {
			const v = (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size)) * wave[start + i]!, turn = (2 * Math.PI * hz * i) / rate;
			re += v * Math.cos(turn);
			im += v * Math.sin(turn);
		}
		points.push([(1000 * start) / rate, Math.log((4 * Math.hypot(re, im)) / size + 1e-5)]);
	}
	if (points.length === 0) return { level: 0.01, ms: 40 };
	const top = Math.max(...points.map((p) => p[1]));
	const falling = points.slice(points.findIndex((p) => p[1] === top)).filter((p) => p[1] > top - 3);
	const mean = (k: 0 | 1) => falling.reduce((sum, p) => sum + p[k], 0) / falling.length;
	const [x, y] = [mean(0), mean(1)];
	const slope = falling.reduce((s, p) => s + (p[0] - x) * (p[1] - y), 0) / (falling.reduce((s, p) => s + (p[0] - x) ** 2, 0) || 1);
	return { level: Math.exp(top), ms: Math.min(400, Math.max(8, slope < 0 ? -1 / slope : 400)) };
}

/** Every setting the search may turn, with ranges taken from the tones of this hit. */
export function drumKnobs(tones: Tone[]): Knob[] {
	const knob = (id: string, min: number, max: number, guess: number): Knob => ({ id, min, max, guess });
	const edge = (i: number) => 150 * (14000 / 150) ** (i / NOISE_BANDS);
	return [
		// One low note that falls, as in a kick. Others stay put: falling mid and high tones sound like a laser.
		knob("subHz", 35, 140, 60), knob("subDrop", 1, 5, 2), knob("subDropMs", 3, 80, 20),
		knob("subLevel", 0.002, 4, 0.1), knob("subMs", 8, LONGEST_TONE_MS, 60),
		knob("attackMs", 0.2, 12, 1.5), knob("toneAttackMs", 0.1, 8, 0.5),
		knob("topHz", 4000, 18000, 11000), knob("drive", 0.2, 8, 1), knob("out", 0.2, 5, 1),
		knob("hit", 0.01, 12, 0.5), knob("hitMs", 0.3, 8, 1.5), knob("hitHz", 300, 8000, 2000),
		...tones.flatMap(({ hz, level, ms }, i) => [
			knob(`hz${i}`, hz * 0.97, hz * 1.03, hz),
			knob(`level${i}`, level / 12, Math.max(level / 6, Math.min(4, level * 5)), level),
			knob(`ms${i}`, Math.max(4, ms / 4), Math.min(LONGEST_TONE_MS, ms * 3), ms),
		]),
		...Array.from({ length: NOISE_BANDS }, (_, i) => [
			// Narrow noise bands whistle like a radio, so they stay wide.
			knob(`noiseHz${i}`, edge(i), edge(i + 1), Math.sqrt(edge(i) * edge(i + 1))),
			knob(`noiseQ${i}`, 0.3, 1, 0.6), knob(`noiseLevel${i}`, 0.003, 8, 0.15), knob(`noiseMs${i}`, 5, LONGEST_NOISE_MS, 50),
		]).flat(),
	];
}

export function drumPatch(v: Record<string, number>, tones: number, seed = 2): Patch {
	const driven: [Input, Input][] = [], clean: [Input, Input][] = [];
	const volume = (decayMs: number, level: number, attackMs = v.attackMs!) => adsr({ attackMs, decayMs, sustain: 0, releaseMs: 8 }, level);
	const parts: Record<string, Part> = {
		hiss: { type: "noise", seed },
		subPitch: { type: "curve", points: [[0, v.subHz! * v.subDrop!], [v.subDropMs!, v.subHz!]], between: "semitones" },
		sub: { type: "osc", hz: "subPitch" },
		subVolume: volume(v.subMs!, v.subLevel!, v.toneAttackMs!),
	};
	driven.push(["sub", "subVolume"]);
	for (let i = 0; i < tones; i++) {
		// Different starting points keep the tones from adding up to one spike.
		parts[`tone${i}`] = { type: "osc", hz: v[`hz${i}`]!, phase: 2.4 * i };
		parts[`toneVolume${i}`] = volume(v[`ms${i}`]!, v[`level${i}`]!, v.toneAttackMs!);
		(i < DRIVEN_TONES ? driven : clean).push([`tone${i}`, `toneVolume${i}`]);
	}
	for (let i = 0; i < NOISE_BANDS; i++) {
		parts[`noise${i}`] = { type: "filter", pass: "band", input: "hiss", hz: v[`noiseHz${i}`]!, resonance: v[`noiseQ${i}`]! };
		parts[`noiseVolume${i}`] = volume(v[`noiseMs${i}`]!, v[`noiseLevel${i}`]!);
		driven.push([`noise${i}`, `noiseVolume${i}`]);
	}
	parts.body = { type: "mix", inputs: driven };
	parts.warm = { type: "drive", input: "body", drive: v.drive!, level: v.out! / Math.max(1, v.drive!) };
	parts.click = { type: "filter", pass: "band", input: "hiss", hz: v.hitHz!, resonance: 0.7 };
	parts.clickVolume = volume(v.hitMs!, v.hit!, 0.2);
	parts.all = { type: "mix", inputs: [["warm", 1], ["click", "clickVolume"], ...clean] };
	parts.dark = { type: "filter", pass: "low", input: "all", hz: v.topHz!, resonance: 0.6 };
	return { parts, output: "dark" };
}

function random(seed: number): () => number {
	let s = seed;
	return () => {
		s = (s + 0x6d2b79f5) | 0;
		let t = Math.imul(s ^ (s >>> 15), 1 | s);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

/** The hit with its short lead-in, and the sound just before it. */
export function cutHit(wave: Float32Array, rate: number, start: number, seconds: number): { hit: Float32Array; before?: Float32Array } {
	const from = start - Math.round(LEAD_SECONDS * rate), hit = new Float32Array(Math.round(seconds * rate));
	for (let i = 0; i < hit.length; i++) hit[i] = wave[from + i] ?? 0;
	const quiet = Math.round(0.052 * rate);
	return { hit, before: from >= quiet ? wave.slice(from - quiet, from) : undefined };
}

/** Differential evolution: each round, every candidate borrows from a good one and keeps the change if it sounds closer. */
export function fitDrum(
	hit: Float32Array, rate: number, play: Player,
	{ before, candidates = 80, rounds = 500, seed = 1 }: { before?: Float32Array; candidates?: number; rounds?: number; seed?: number } = {},
): DrumFit {
	if (rms(hit) < 1e-5) throw new RangeError("the hit is silent");
	const tones = findTones(hit, rate), knobs = drumKnobs(tones), rnd = random(seed), compare = comparer(hit, rate, before);
	const values = (u: number[]) => Object.fromEntries(knobs.map(({ id, min, max }, i) => [id, min * (max / min) ** u[i]!]));
	const listen = (u: number[]) => compare(play(drumPatch(values(u), tones.length), hit.length));
	const inside = (v: number) => Math.min(1, Math.max(0, v));
	const guess = knobs.map(({ min, max, guess }) => inside(Math.log(guess / min) / Math.log(max / min)));
	const pool = Array.from({ length: candidates }, (_, i) =>
		i === 0 ? guess : guess.map((g) => (i % 3 === 2 ? rnd() : inside(g + 0.3 * (rnd() + rnd() - 1)))));
	const costs = pool.map((u) => total(listen(u)));
	const pick = () => pool[Math.floor(rnd() * candidates)]!;
	for (let round = 0; round < rounds; round++) {
		const order = costs.map((_, i) => i).sort((a, b) => costs[a]! - costs[b]!);
		for (let i = 0; i < candidates; i++) {
			const step = 0.4 + 0.5 * rnd(), share = rnd() < 0.5 ? 0.9 : 0.3, always = Math.floor(rnd() * knobs.length);
			const good = pool[order[Math.floor(rnd() * Math.max(2, 0.12 * candidates))]!]!, a = pick(), b = pick();
			const next = pool[i]!.map((v, k) => {
				if (k !== always && rnd() > share) return v;
				const w = v + step * (good[k]! - v) + step * (a[k]! - b[k]!);
				if (w < 0) return v * rnd();
				return w > 1 ? v + (1 - v) * rnd() : w;
			});
			const cost = total(listen(next));
			if (cost <= costs[i]!) [pool[i], costs[i]] = [next, cost];
		}
	}
	const best = pool[costs.indexOf(Math.min(...costs))]!;
	return { tones: tones.length, knobs: values(best), difference: listen(best) };
}
