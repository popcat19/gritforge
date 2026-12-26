import { expect, test } from "bun:test";
import { fm, fmRatio } from "./fm-voice.ts";

const sr = 44100;
const n = 512;
const collect = (v: ReturnType<typeof fm>, f: number) => Array.from({ length: n }, (_, i) => v(f, i, sr));
const energy = (xs: number[]) => xs.reduce((a, x) => a + x * x, 0);

test("produces non-zero output", () => {
	const xs = collect(fm(440, 220, 5), 440);
	expect(energy(xs)).toBeGreaterThan(0);
});

test("different modIndex values produce different output", () => {
	const a = collect(fm(440, 220, 1), 440);
	const b = collect(fm(440, 220, 5), 440);
	const same = a.every((x, k) => x === b[k]!);
	expect(same).toBe(false);
});

test("modFreq=0 falls back to sine (no modulation)", () => {
	const v = fm(440, 0, 5);
	for (let i = 0; i < n; i++) {
		const t = i / sr;
		expect(v(1, i, sr)).toBeCloseTo(Math.sin(2 * Math.PI * 440 * t), 6);
	}
});

test("fmRatio keeps its timbre across pitches", () => {
	const voice = fmRatio(1, 3, 2, 100, 1);
	const legacy = fm(1, 3, 2);
	const octave = (v: typeof voice) => Array.from({ length: n }, (_, i) => Math.abs(v(220, 2 * i, sr) - v(440, i, sr)));
	expect(Math.max(...octave(voice))).toBeLessThan(1e-9);
	expect(Math.max(...octave(legacy))).toBeGreaterThan(1e-3);
});

test("fmRatio fades modulation to its sustain level", () => {
	const plain = fmRatio(1, 3, 0, 20, 0);
	const pluck = fmRatio(1, 3, 2, 20, 0);
	const gap = (from: number) =>
		Math.max(...Array.from({ length: n }, (_, k) => Math.abs(pluck(220, from + k, sr) - plain(220, from + k, sr))));
	expect(gap(0)).toBeGreaterThan(0.5);
	expect(gap(sr / 2)).toBeLessThan(1e-6);

	const held = fmRatio(1, 3, 2, 20, 0.5);
	const half = fmRatio(1, 3, 1, 20, 1);
	for (const i of [sr / 2, sr / 2 + 37]) expect(held(220, i, sr)).toBeCloseTo(half(220, i, sr), 6);
});
