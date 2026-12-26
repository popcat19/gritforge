// Purpose: check that every JukeBox noise table is drawn as in the source, and the same on every run.

import { expect, test } from "bun:test";
import { getVoiceModule } from "../registry.ts";
import { NOISES, noiseTable } from "./waves.ts";

const level = (v: number[]) => Math.sqrt(v.reduce((sum, x) => sum + x * x, 0) / v.length);

test("tables match the level measured in the source", () => {
	const measured = { retro: 1, white: 0.58, buzz: 1, hollow: 0.552, deep: 0.4995, metallic: 0.3767, static: 1.0054, "1-bit white": 0.7084, brownian: 0.778 };
	for (const [name, expected] of Object.entries(measured)) {
		expect(Math.abs(level(noiseTable(NOISES.find((n) => n.name === name)!)) - expected)).toBeLessThan(0.02);
	}
	for (const noise of NOISES) {
		const table = noise.draw();
		expect(table).toHaveLength(32768);
		expect(table.every(Number.isFinite)).toBe(true);
		expect(noise.draw()).toEqual(table);
	}
});

test("the wave knob covers every table", () => {
	expect(getVoiceModule("jukebox-noise").params.find((p) => p.id === "wave")!.max).toBe(NOISES.length);
});
