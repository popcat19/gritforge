// Purpose: check that the drum fitter finds starts and tones, and gets close to a drum it has never seen.

import { expect, test } from "bun:test";
import { comparer, spectrum, total } from "./drum-compare.ts";
import { cutHit, drumKnobs, drumPatch, findStart, findTones, fitDrum, LEAD_SECONDS } from "./drum-fit.ts";
import { createPatchPlayer } from "./dsp-wasm.ts";
import { readEngine } from "./song-file.ts";

const SR = 44100;
const ringing = (seconds: number, silence = 0) =>
	Float32Array.from({ length: Math.round((seconds + silence) * SR) }, (_, i) => {
		const t = i / SR - silence;
		if (t < 0) return 0;
		return 0.5 * Math.exp(-t / 0.05) * Math.sin(2 * Math.PI * 200 * t) + 0.25 * Math.exp(-t / 0.08) * Math.sin(2 * Math.PI * 920 * t);
	});

test("a hit is found close to a rough time", () => {
	const wave = ringing(0.2, 0.1);
	expect(Math.abs(findStart(wave, SR, 0.115) / SR - 0.1)).toBeLessThan(0.002);
	const { hit, before } = cutHit(wave, SR, Math.round(0.1 * SR), 0.15);
	expect(hit).toHaveLength(Math.round(0.15 * SR));
	expect(before!.every((v) => v === 0)).toBe(true);
	expect(cutHit(wave, SR, 0, 0.1).before).toBeUndefined();
});

test("ringing tones are found with their fade", () => {
	const [low, high] = findTones(ringing(0.2), SR);
	expect(Math.abs(low!.hz - 200)).toBeLessThan(6);
	expect(Math.abs(high!.hz - 920)).toBeLessThan(6);
	expect(low!.ms).toBeGreaterThan(35);
	expect(low!.ms).toBeLessThan(65);
});

test("steady high tones are left to the noise", () => {
	const wave = Float32Array.from({ length: 0.2 * SR }, (_, i) => 0.3 * Math.sin((2 * Math.PI * 300 * i) / SR) + 0.3 * Math.sin((2 * Math.PI * 4000 * i) / SR));
	const found = findTones(wave, SR);
	expect(found.some((t) => Math.abs(t.hz - 300) < 6)).toBe(true);
	expect(found.every((t) => t.hz < 2000)).toBe(true);
});

test("noise bands stay wide and the very top can be turned down", async () => {
	const knobs = drumKnobs([]);
	expect(knobs.filter((k) => k.id.startsWith("noiseQ")).every((k) => k.max <= 1)).toBe(true);
	const play = await createPatchPlayer(readEngine(), SR);
	const guess = Object.fromEntries(knobs.map((k) => [k.id, k.guess]));
	const top = (topHz: number) => spectrum(play(drumPatch({ ...guess, topHz }, 0), 4096), 0, 4096, 4096).slice(1300).reduce((sum, v) => sum + v * v, 0);
	expect(top(4000)).toBeLessThan(0.1 * top(18000));
});

test("nothing may ring long enough to pile up into a hum", () => {
	const knobs = drumKnobs([{ hz: 300, level: 0.1, ms: 400 }]);
	expect(knobs.filter((k) => /^(ms|subMs)/.test(k.id)).every((k) => k.max <= 220)).toBe(true);
	expect(knobs.filter((k) => k.id.startsWith("noiseMs")).every((k) => k.max <= 130)).toBe(true);
});

test("a missing low end is counted", () => {
	const thump = (low: number) => Float32Array.from({ length: 0.15 * SR }, (_, i) =>
		Math.exp(-i / (0.05 * SR)) * (low * Math.sin((2 * Math.PI * 60 * i) / SR) + 0.3 * Math.sin((2 * Math.PI * 900 * i) / SR)));
	const compare = comparer(thump(0.5), SR);
	expect(compare(thump(0.5)).low).toBeLessThan(1e-9);
	expect(compare(thump(0.1)).low).toBeGreaterThan(3);
});

test("the comparison is zero for the same sound and grows with the change", () => {
	const wave = ringing(0.15), compare = comparer(wave, SR);
	expect(total(compare(wave))).toBeLessThan(1e-9);
	const [near, far] = [0.8, 0.3].map((g) => total(compare(wave.map((v) => v * g))));
	expect(near).toBeGreaterThan(0.5);
	expect(far).toBeGreaterThan(near!);
});

test("fitting gets closer than the first guess, the same way every time", async () => {
	const hit = cutHit(ringing(0.2, 0.1), SR, Math.round(0.1 * SR), 0.12).hit;
	const play = await createPatchPlayer(readEngine(), SR, Math.round(LEAD_SECONDS * SR));
	const tones = findTones(hit, SR);
	const guess = Object.fromEntries(drumKnobs(tones).map((k) => [k.id, k.guess]));
	const first = total(comparer(hit, SR)(play(drumPatch(guess, tones.length), hit.length)));
	const options = { candidates: 16, rounds: 12 };
	const fitted = fitDrum(hit, SR, play, options);
	expect(total(fitted.difference)).toBeLessThan(0.8 * first);
	expect(fitDrum(hit, SR, play, options)).toEqual(fitted);
	expect(() => fitDrum(new Float32Array(6000), SR, play)).toThrow("the hit is silent");
}, 20000);
