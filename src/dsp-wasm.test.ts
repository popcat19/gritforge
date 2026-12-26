// Purpose: tests for the Rust/WASM generic param-slice ABI, stereo pan mix, wav16Stereo, and rustysynth SF2 playback.

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { createWasmRenderer, renderProjectWasmStereo } from "./dsp-wasm.ts";
import { PPQ } from "./kernel.ts";
import { formatProjectKdl, parseProjectKdl } from "./project-kdl.ts";
import type { Project } from "./project.ts";
import { wav16Stereo } from "./render.ts";
import { createTestSf2 } from "./test-sf2.ts";
import { readWav } from "./wav-read.ts";

const WASM = new Uint8Array(readFileSync(new URL("../dsp/target/wasm32-unknown-unknown/release/gritforge_dsp.wasm", import.meta.url)));

describe("Rust/WASM stereo mix and SF2 voice", () => {
	test("KDL round-trips soundfont declarations and track gain/pan/soundfont", () => {
		const p: Project = {
			format: "gritforge-project",
			version: 1,
			tempo: 128,
			soundfonts: {
				gm: { path: "samples/gm.sf2", sha256: "a".repeat(64) },
			},
			clips: {
				lead: {
					length: PPQ,
					notes: [{ start: 0, length: PPQ / 2, pitch: 69, velocity: 0.9 }],
				},
			},
			tracks: [
				{
					name: "sf2-lead",
					gain: 0.85,
					pan: -0.6,
					soundfont: "gm",
					voice: { moduleId: "sf2", params: { bank: 0, preset: 0 } },
					placements: [{ clip: "lead", at: 0 }],
				},
			],
		};
		const text = formatProjectKdl(p);
		expect(text).toContain('soundfont "gm" path="samples/gm.sf2"');
		expect(text).toContain('track "sf2-lead" gain=0.85 pan=-0.6 soundfont="gm"');
		expect(parseProjectKdl(text)).toEqual(p);
	});

	test("stereo pan routes tracks hard left and hard right in WASM", async () => {
		const p: Project = {
			format: "gritforge-project",
			version: 1,
			tempo: 120,
			tracks: [
				{
					name: "left",
					gain: 1,
					pan: -1,
					voice: { moduleId: "sine", params: {} },
					pattern: { length: PPQ / 4, notes: [{ start: 0, length: PPQ / 4, pitch: 69 }] },
				},
			],
		};
		const { left, right } = await renderProjectWasmStereo(WASM, p, 44100);
		let peakL = 0;
		let peakR = 0;
		for (let i = 0; i < left.length; i++) {
			peakL = Math.max(peakL, Math.abs(left[i]!));
			peakR = Math.max(peakR, Math.abs(right[i]!));
		}
		expect(peakL).toBeGreaterThan(0.15);
		expect(peakR).toBeLessThan(1e-6);

		const wav = wav16Stereo(left, right, 44100);
		expect(new DataView(wav.buffer).getUint16(22, true)).toBe(2);
		const mono = readWav(wav);
		expect(mono.rate).toBe(44100);
		expect(mono.data.length).toBe(left.length);
	});

	test("SF2 voice renders finite audible stereo audio alongside analytic voices via WASM", async () => {
		const sf2 = createTestSf2();
		const p: Project = {
			format: "gritforge-project",
			version: 1,
			tempo: 120,
			soundfonts: { synth: { path: "test.sf2" } },
			clips: {
				arp: {
					length: PPQ,
					notes: [
						{ start: 0, length: PPQ / 2, pitch: 69, velocity: 0.9 },
						{ start: PPQ / 2, length: PPQ / 2, pitch: 76, velocity: 0.8 },
					],
				},
			},
			tracks: [
				{
					name: "sf2-right",
					gain: 0.8,
					pan: 1,
					soundfont: "synth",
					voice: { moduleId: "sf2", params: { bank: 0, preset: 0, channel: 0 } },
					placements: [{ clip: "arp", at: 0 }],
				},
				{
					name: "saw-left",
					gain: 0.7,
					pan: -1,
					voice: { moduleId: "saw-lead", params: { layers: 3, spreadCents: 10, drive: 3 } },
					placements: [{ clip: "arp", at: 0 }],
				},
			],
		};

		const { left, right } = await renderProjectWasmStereo(WASM, p, 44100, { synth: sf2 }, 128);
		let peakL = 0;
		let peakR = 0;
		for (let i = 0; i < left.length; i++) {
			expect(Number.isFinite(left[i]!)).toBe(true);
			expect(Number.isFinite(right[i]!)).toBe(true);
			peakL = Math.max(peakL, Math.abs(left[i]!));
			peakR = Math.max(peakR, Math.abs(right[i]!));
		}
		expect(peakL).toBeGreaterThan(0.1);
		expect(peakR).toBeGreaterThan(0.05);
	});

	test("overlapping kicks ring past their notes and match at any block size", async () => {
		const notes = [0, 240, 480].map((start) => ({ start, length: 240, pitch: 36 }));
		const p: Project = {
			format: "gritforge-project",
			version: 1,
			tempo: 960,
			tracks: [{ voice: { moduleId: "kick", params: {} }, pattern: { length: PPQ * 4, notes } }],
		};
		const small = await renderProjectWasmStereo(WASM, p, 48000, {}, 64);
		const large = await renderProjectWasmStereo(WASM, p, 48000, {}, 4096);
		expect(small.left).toEqual(large.left);
		const peak = (from: number, to: number) => small.left.subarray(from, to).reduce((m, v) => Math.max(m, Math.abs(v)), 0);
		expect(peak(0, 750)).toBeGreaterThan(0.03);
		expect(peak(2250, 3000)).toBeGreaterThan(0);
		expect(peak(3500, small.left.length)).toBe(0);
	});

	test("rejects corrupt SF2 bytes cleanly", async () => {
		const p: Project = {
			format: "gritforge-project",
			version: 1,
			tempo: 120,
			soundfonts: { bad: { path: "bad.sf2" } },
			tracks: [
				{
					soundfont: "bad",
					voice: { moduleId: "sf2", params: {} },
					pattern: { length: PPQ, notes: [] },
				},
			],
		};
		await expect(createWasmRenderer(WASM, p, 44100, 128, { bad: new Uint8Array([1, 2, 3, 4]) })).rejects.toThrow(
			/failed to parse soundfont/,
		);
	});
});
