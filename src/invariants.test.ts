// Purpose: seeded fast-check invariants covering KDL round-trip, clip resolution, and block/TS/WASM render parity.

import { describe, expect, test } from "bun:test";
import fc from "fast-check";
import { readFileSync } from "node:fs";
import { createWasmRenderer } from "./dsp-wasm.ts";
import { PPQ } from "./kernel.ts";
import { fmModule, fmRatioModule, kickModule, sawLeadModule, sineModule, voiceModules } from "./modules/builtin-voices.ts";
import { resolve, type VoiceModule } from "./modules/voice-module.ts";
import { formatProjectKdl, parseProjectKdl } from "./project-kdl.ts";
import { resolveTrackPattern, type Project, type ProjectClipPlacement, type ProjectNote, type ProjectPattern, type ProjectTrack, type ProjectVoice } from "./project.ts";
import { createBlockRenderer, renderProject } from "./render-project.ts";

const SEED = 0x67726974;
const WASM = new Uint8Array(readFileSync(new URL("../dsp/target/wasm32-unknown-unknown/release/gritforge_dsp.wasm", import.meta.url)));

const noteArb = (patLen: number): fc.Arbitrary<ProjectNote> =>
	fc
		.record({
			start: fc.integer({ min: 0, max: patLen - 1 }),
			rawLen: fc.integer({ min: 1, max: patLen }),
			pitch: fc.integer({ min: 24, max: 108 }),
			velocity: fc.option(fc.integer({ min: 1, max: 20 }).map((n) => n / 20), { nil: undefined }),
			attackMs: fc.option(fc.integer({ min: 0, max: 40 }), { nil: undefined }),
			releaseMs: fc.option(fc.integer({ min: 0, max: 40 }), { nil: undefined }),
		})
		.map(({ start, rawLen, pitch, velocity, attackMs, releaseMs }) => {
			const note: ProjectNote = { start, length: Math.min(rawLen, patLen - start), pitch };
			if (velocity !== undefined) note.velocity = velocity;
			if (attackMs !== undefined) note.attackMs = attackMs;
			if (releaseMs !== undefined) note.releaseMs = releaseMs;
			return note;
		});

const patternArb: fc.Arbitrary<ProjectPattern> = fc
	.integer({ min: 1, max: 4 })
	.map((beats) => beats * (PPQ / 4))
	.chain((length) =>
		fc.array(noteArb(length), { minLength: 0, maxLength: 6 }).map((notes) => ({ length, notes })),
	);

const voiceArb = (modules: VoiceModule[]) => fc.constantFrom(...modules).chain((mod) => {
	const entries = mod.params.map((p) =>
		p.integer
			? fc.integer({ min: p.min, max: p.max }).map((v) => [p.id, v] as const)
			: fc
					.integer({ min: 0, max: 10 })
					.map((k) => [p.id, +(p.min + ((p.max - p.min) * k) / 10).toFixed(4)] as const),
	);
	return fc.tuple(...entries).map((pairs) => ({
		moduleId: mod.id,
		params: resolve(mod, Object.fromEntries(pairs)),
	}));
});

const clipIdArb = fc.constantFrom("clip-a", "clip-b", "clip-c");

const projectArb = (voice: fc.Arbitrary<ProjectVoice>): fc.Arbitrary<Project> => fc
	.record({
		tempo: fc.integer({ min: 60, max: 200 }),
		clipsEntries: fc.uniqueArray(fc.tuple(clipIdArb, patternArb), {
			selector: ([id]) => id,
			minLength: 1,
			maxLength: 3,
		}),
		usePlaced: fc.array(fc.boolean(), { minLength: 1, maxLength: 3 }),
	})
	.chain(({ tempo, clipsEntries, usePlaced }) => {
		const clipIds = clipsEntries.map(([id]) => id);
		const clips = Object.fromEntries(clipsEntries);
		const trackArbs = usePlaced.map((placed) =>
			placed
				? fc
						.record({
							voice,
							placements: fc.array(
								fc.record({
									clip: fc.constantFrom(...clipIds),
									at: fc.integer({ min: 0, max: 3 }).map((b) => b * (PPQ / 4)),
								}) as fc.Arbitrary<ProjectClipPlacement>,
								{ minLength: 1, maxLength: 3 },
							),
						})
						.map((t): ProjectTrack => t)
				: fc.record({ voice, pattern: patternArb }).map((t): ProjectTrack => t),
		);
		return fc.tuple(...trackArbs).map(
			(tracks): Project => ({ format: "gritforge-project", version: 1, tempo, clips, tracks }),
		);
	});

const tsProjectArb = projectArb(voiceArb(voiceModules.filter((m) => m.create)));
const wasmProjectArb = projectArb(voiceArb([sineModule, sawLeadModule, fmModule, fmRatioModule]));

describe("property invariants (seeded)", () => {
	test("KDL format -> parse -> format is lossless and idempotent", () => {
		fc.assert(
			fc.property(tsProjectArb, (p) => {
				const kdl1 = formatProjectKdl(p);
				const parsed = parseProjectKdl(kdl1);
				expect(parsed).toEqual(p);
				expect(formatProjectKdl(parsed)).toBe(kdl1);
			}),
			{ seed: SEED, numRuns: 50 },
		);
	});

	test("clip placements render identically to expanded inline patterns and all samples are finite", () => {
		fc.assert(
			fc.property(tsProjectArb, fc.constantFrom(32, 64, 128, 256), (p, blockSize) => {
				const expanded: Project = {
					format: "gritforge-project",
					version: 1,
					tempo: p.tempo,
					tracks: p.tracks.map((t) => ({ voice: t.voice, pattern: resolveTrackPattern(p, t) })),
				};
				const sr = 22050;
				const whole = renderProject(p, sr);
				const fromInline = renderProject(expanded, sr);
				expect(whole.length).toBe(fromInline.length);
				for (let i = 0; i < whole.length; i++) {
					expect(Number.isFinite(whole[i]!)).toBe(true);
					expect(whole[i]).toBe(fromInline[i]);
				}
				const br = createBlockRenderer(p, sr, blockSize);
				expect(br.totalSamples).toBe(whole.length);
				for (let s = 0; s < br.totalSamples; s += blockSize) {
					const n = br.process(s, Math.min(blockSize, br.totalSamples - s));
					for (let i = 0; i < n; i++) expect(br.out[i]).toBe(whole[s + i]);
				}
			}),
			{ seed: SEED, numRuns: 30 },
		);
	});

	test("Rust/WASM renderer stays finite and matches TS within float tolerance across random projects", async () => {
		await fc.assert(
			fc.asyncProperty(wasmProjectArb, fc.constantFrom(64, 128), async (p, blockSize) => {
				const sr = 22050;
				const ts = renderProject(p, sr);
				const wasm = await createWasmRenderer(WASM, p, sr, blockSize);
				expect(wasm.totalSamples).toBe(ts.length);
				let maxDiff = 0;
				for (let s = 0; s < wasm.totalSamples; s += blockSize) {
					const n = wasm.process(s, Math.min(blockSize, wasm.totalSamples - s));
					for (let i = 0; i < n; i++) {
						const v = wasm.out[i]!;
						expect(Number.isFinite(v)).toBe(true);
						const d = Math.abs(v - ts[s + i]!);
						if (d > maxDiff) maxDiff = d;
					}
				}
				expect(maxDiff).toBeLessThan(1e-5);
			}),
			{ seed: SEED, numRuns: 20 },
		);
	});
});
