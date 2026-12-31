// Purpose: check that the hat, snare and filtered bass are heard, end on time and follow their knobs.

import { expect, test } from "bun:test";
import { renderProjectWasmStereo } from "../dsp-wasm.ts";
import { PPQ } from "../kernel.ts";
import { readEngine } from "../song-file.ts";

async function play(moduleId: string, params: Record<string, number> = {}, pitch = 40) {
	const pattern = { length: PPQ * 2, notes: [{ start: 0, length: PPQ, pitch }] };
	const project = { format: "gritforge-project" as const, version: 1 as const, tempo: 120, tracks: [{ voice: { moduleId, params }, pattern }] };
	return (await renderProjectWasmStereo(readEngine(), project, 48000)).left;
}

const ms = (v: Float32Array, from: number, to: number) => {
	const part = v.subarray(from * 48, to * 48);
	return Math.sqrt(part.reduce((sum, x) => sum + x * x, 0) / part.length);
};
/** Share of the energy that changes from one sample to the next, higher for brighter sounds. */
const brightness = (v: Float32Array) => ms(v.map((x, i) => x - (v[i - 1] ?? 0)), 0, 60) / ms(v, 0, 60);

test("drums start without a click, die by themselves and end with the note", async () => {
	for (const id of ["hat", "snare", "filter-bass"]) {
		const out = await play(id);
		expect(Math.abs(out[0]!)).toBeLessThan(0.001);
		expect(ms(out, 0, 20)).toBeGreaterThan(0.01);
		expect(ms(out, 530, 900)).toBe(0);
	}
	for (const id of ["hat", "snare"]) {
		const out = await play(id);
		expect(ms(out, 300, 480)).toBeLessThan(0.05 * ms(out, 0, 20));
		expect(await play(id, {}, 90)).toEqual(out);
	}
	// Slow on a busy computer.
}, 30_000);

test("attack, decay, sustain and release shape every drum and the bass", async () => {
	for (const id of ["hat", "snare", "filter-bass"]) {
		const held = await play(id, { attackMs: 0, decayMs: 20, sustain: 0.8, releaseMs: 0 });
		expect(ms(held, 300, 480)).toBeGreaterThan(0.01);
		expect(ms(held, 510, 900)).toBe(0);
		const soft = await play(id, { attackMs: 200, decayMs: 20, sustain: 0.8, releaseMs: 0 });
		expect(ms(soft, 0, 20)).toBeLessThan(0.3 * ms(soft, 180, 220));
		const quiet = await play(id, { attackMs: 0, decayMs: 20, sustain: 0.1, releaseMs: 0 });
		expect(ms(quiet, 300, 480)).toBeLessThan(0.3 * ms(held, 300, 480));
		const ringing = await play(id, { attackMs: 0, decayMs: 20, sustain: 0.8, releaseMs: 300 });
		expect(ms(ringing, 510, 600)).toBeGreaterThan(0.2 * ms(ringing, 300, 480));
		expect(ms(ringing, 820, 990)).toBe(0);
	}
});

test("knobs do what they say", async () => {
	expect(ms(await play("hat", { decayMs: 300 }), 100, 300)).toBeGreaterThan(5 * ms(await play("hat"), 100, 300));
	expect(brightness(await play("snare", { rattle: 1, body: 0 }))).toBeGreaterThan(3 * brightness(await play("snare", { rattle: 0 })));
	expect(brightness(await play("filter-bass", { sweepHz: 8000 }))).toBeGreaterThan(1.5 * brightness(await play("filter-bass", { sweepHz: 0 })));
});
