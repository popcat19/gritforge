// Purpose: tests that patches written in TS reach the Rust engine intact. LLM-built.

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { createWasmRenderer, renderProjectWasmStereo } from "./dsp-wasm.ts";
import { PPQ } from "./kernel.ts";
import { voiceModules } from "./modules/registry.ts";
import { encodePatch, type Patch } from "./patch.ts";
import type { Project } from "./project.ts";

const WASM = new Uint8Array(readFileSync(new URL("../dsp/target/wasm32-unknown-unknown/release/gritforge_dsp.wasm", import.meta.url)));

const song = (moduleId: string, params: Record<string, number> = {}): Project => ({
	format: "gritforge-project",
	version: 1,
	tempo: 120,
	tracks: [
		{
			voice: { moduleId, params },
			pattern: {
				length: PPQ * 2,
				notes: [
					{ start: 0, length: PPQ, pitch: 57 },
					{ start: PPQ / 2, length: PPQ, pitch: 64, velocity: 0.7 },
				],
			},
		},
	],
});

async function render(project: Project, blockSize?: number) {
	return (await renderProjectWasmStereo(WASM, project, 48000, {}, blockSize)).left;
}

async function withPatch<T>(patch: Patch, use: () => Promise<T>): Promise<T> {
	voiceModules.push({ id: "test-patch", description: "", params: [], ownsEnvelope: true, patch: () => patch });
	try {
		return await use();
	} finally {
		voiceModules.pop();
	}
}

const largestGap = (a: Float32Array, b: Float32Array) => a.reduce((gap, v, i) => Math.max(gap, Math.abs(v - b[i]!)), 0);

describe("patches sent as data", () => {
	test("fm4 written in TS plays exactly like the Rust one", async () => {
		const patch: Patch = {
			parts: {
				growl: { type: "fade", start: 2.6, end: 0.7, ms: 180 },
				mod: { type: "osc", level: "growl", feedback: 0.45 },
				body: { type: "osc", phase: "mod" },
				bite: { type: "fade", start: 1.8, end: 0, ms: 35 },
				brightMod: { type: "osc", ratio: 7, level: "bite" },
				bright: { type: "osc", ratio: 2.003, phase: "brightMod" },
				shape: {
					type: "envelope",
					stages: [
						{ ms: 1, to: 1 },
						{ ms: 700, to: 0.35, bend: -4 },
					],
					release: { ms: 60, to: 0, bend: -4 },
				},
				brightLevel: { type: "fade", start: 0.4, end: 0.12, ms: 120 },
				both: { type: "mix", inputs: [["body", 0.7], ["bright", "brightLevel"]] },
				out: { type: "mix", inputs: [["both", "shape"]] },
			},
			output: "out",
		};
		const [ours, rust] = [await withPatch(patch, () => render(song("test-patch"))), await render(song("fm4"))];
		expect(rust.some((v) => Math.abs(v) > 0.05)).toBe(true);
		expect(largestGap(ours, rust)).toBe(0);
	});

	test("the kick written in TS plays like the Rust one", async () => {
		const points = Array.from({ length: 801 }, (_, i): [number, number] => {
			const s = (i * 0.25) / 1000;
			return [i * 0.25, 54 + 152.65 * Math.exp(-71 * s) + 365.75 * Math.exp(-475 * s)];
		});
		const patch: Patch = {
			parts: {
				drop: { type: "curve", points, between: "semitones" },
				decay: { type: "fade", start: 0.85, end: 0, ms: 1000 / 14 },
				gate: {
					type: "envelope",
					stages: [{ ms: 0.32, to: 1 }, { ms: 374.66, to: 1 }, { ms: 25, to: 0 }],
					release: { ms: 25, to: 0 },
					level: "decay",
				},
				body: { type: "osc", hz: "drop", level: "gate" },
				out: { type: "drive", input: "body", drive: 6, level: 0.318160686 },
			},
			output: "out",
		};
		const [ours, rust] = [await withPatch(patch, () => render(song("test-patch"))), await render(song("kick"))];
		expect(rust.some((v) => Math.abs(v) > 0.02)).toBe(true);
		expect(largestGap(ours, rust)).toBeLessThan(1e-6);
	});

	test("part names must exist", () => {
		const parts: Patch["parts"] = { tone: { type: "osc", phase: "missing" } };
		expect(() => encodePatch({ parts, output: "tone" })).toThrow("no part named missing");
		expect(() => encodePatch({ parts: { tone: { type: "osc" } }, output: "out" })).toThrow("no part named out");
	});

	test("a patch the engine cannot play is refused, not played wrong", async () => {
		const loop: Patch = { parts: { a: { type: "osc", phase: "b" }, b: { type: "osc", phase: "a" } }, output: "a" };
		const bad: Patch = { parts: { a: { type: "osc", level: Number.NaN } }, output: "a" };
		for (const patch of [loop, bad]) {
			await withPatch(patch, async () => {
				await expect(createWasmRenderer(WASM, song("test-patch"), 48000, 128)).rejects.toThrow("refused");
			});
		}
		const late: Patch = { parts: { a: { type: "osc", phase: "b" }, b: { type: "osc", phase: { previous: "a" } } }, output: "a" };
		expect((await withPatch(late, () => render(song("test-patch")))).every(Number.isFinite)).toBe(true);
	});

	test("every jukebox-fm algorithm and feedback type plays", async () => {
		// One track per feedback type, each with its own beat to be heard in.
		const levels = { feedback: 9, ratio2: 2, ratio3: 3, ratio4: 7, level2: 9, level3: -4, level4: 2 };
		const types = Array.from({ length: 24 }, (_, i) => i + 1);
		const beat = 24000;
		for (let algorithm = 1; algorithm <= 15; algorithm++) {
			const tracks = types.map((feedbackType, i) => ({
				voice: { moduleId: "jukebox-fm", params: { algorithm, feedbackType, ...levels } },
				pattern: { length: PPQ * 24, notes: [{ start: PPQ * i, length: PPQ / 8, pitch: 57 }] },
			}));
			const out = await render({ ...song("jukebox-fm"), tracks });
			expect(out.every(Number.isFinite)).toBe(true);
			for (const i of types.keys()) {
				expect(out.subarray(i * beat, (i + 1) * beat).some((v) => Math.abs(v) > 0.002)).toBe(true);
			}
		}
	});

	test("noise, tables and filters written in TS reach the engine", async () => {
		const rms = (v: Float32Array) => Math.sqrt(v.reduce((sum, x) => sum + x * x, 0) / v.length);
		const play = (parts: Patch["parts"]) => withPatch({ parts, output: "out" }, async () => (await render(song("test-patch"))).subarray(0, 12000));
		const noise: Patch["parts"] = { hiss: { type: "noise", seed: 3 } };
		const filtered = (pass: "low" | "band" | "high" | "soft", hz: number) =>
			play({ ...noise, out: { type: "filter", pass, input: "hiss", hz } });
		const open = await play({ ...noise, out: { type: "mix", inputs: [["hiss", 1]] } });
		expect(rms(open)).toBeCloseTo(0.2 / Math.sqrt(3) / Math.SQRT2, 2);
		expect(await play({ ...noise, out: { type: "mix", inputs: [["hiss", 1]] } })).toEqual(open);
		expect(rms(await filtered("low", 500))).toBeLessThan(0.3 * rms(open));
		expect(rms(await filtered("soft", 500))).toBeLessThan(0.3 * rms(open));
		expect(rms(await filtered("high", 12000))).toBeGreaterThan(0.5 * rms(open));
		expect(rms(await filtered("band", 500))).toBeGreaterThan(0.01 * rms(open));
		const square = await play({ out: { type: "osc", shape: [1, -1], hz: 100 } });
		expect(new Set(square.map(Math.abs)).size).toBe(1);
		expect(square[0]).toBe(-square[300]!);
		const random = await play({ out: { type: "random", seed: 5 } });
		expect(new Set(random).size).toBe(1);
	});

	test("block size never changes jukebox-fm, one-sample loops included", async () => {
		const p = song("jukebox-fm", { algorithm: 5, feedbackType: 24, feedback: 6, level2: 9, level3: 5, level4: 4, twang: 4, fadeOutMs: 47 });
		const expected = await render(p, 256);
		for (const size of [37, 128]) expect(largestGap(await render(p, size), expected)).toBe(0);
	});
});
