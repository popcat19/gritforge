import { describe, expect, test } from "bun:test";
import { PPQ, secondsToSample, ticksToSeconds } from "./kernel.ts";
import { createBlockRenderer, renderProject } from "./render-project.ts";
import { addTrack, addTrackNote, emptyProject, setTrackVoiceParam, type Project, type ProjectTrack } from "./project.ts";

const track = (moduleId: string, params: Record<string, number> = {}): ProjectTrack => ({
	voice: { moduleId, params },
	pattern: { length: PPQ, notes: [{ start: 0, length: PPQ / 2, pitch: 60 }] },
});

const expectedLength = (tempo: number, patternTicks: number, sampleRate: number) =>
	Math.round(secondsToSample(ticksToSeconds(patternTicks, PPQ, tempo), sampleRate));

describe("renderProject", () => {
	test("renders non-zero output for one track with one note", () => {
		const p = addTrack(emptyProject(120), track("sine"));
		const out = renderProject(p, 44100);
		expect(out.some((v) => v !== 0)).toBe(true);
	});

	test("output length matches scheduled pattern duration", () => {
		const p = addTrack(emptyProject(120), track("sine"));
		const out = renderProject(p, 44100);
		expect(out.length).toBe(expectedLength(120, PPQ, 44100));
	});

	test("two identical tracks sum to louder output than one track", () => {
		const single = addTrack(emptyProject(120), track("sine"));
		const twoTracks = addTrack(single, track("sine"));
		const one = renderProject(single, 44100);
		const two = renderProject(twoTracks, 44100);
		const peak = (a: Float32Array) => Math.max(...a.map(Math.abs));
		expect(peak(two)).toBeGreaterThan(peak(one));
	});

	test("renders project edits after a v1 JSON round trip", () => {
		const original = addTrack(emptyProject(120), track("saw-lead"));
		const withNote = addTrackNote(original, 0, { start: PPQ / 2, length: PPQ / 2, pitch: 67 });
		const edited = setTrackVoiceParam(withNote, 0, "drive", 12);
		const restored: Project = JSON.parse(JSON.stringify(edited));
		const before = renderProject(original, 44100);
		const after = renderProject(restored, 44100);
		const secondHalf = after.length / 2;
		expect(restored.version).toBe(1);
		expect(after.length).toBe(before.length);
		expect(after.slice(0, secondHalf)).not.toEqual(before.slice(0, secondHalf));
		expect(after.slice(secondHalf).some((sample) => sample !== 0)).toBe(true);
		expect(before.slice(secondHalf).every((sample) => sample === 0)).toBe(true);
	});

	test("renders a chip voice and applies project parameter edits", () => {
		const project = addTrack(emptyProject(120), track("beepbox-chip"));
		const edited = setTrackVoiceParam(project, 0, "pulseWidth", 0.125);
		const before = renderProject(project, 44100);
		const after = renderProject(edited, 44100);
		expect(before.some((sample) => sample !== 0)).toBe(true);
		expect(after.every(Number.isFinite)).toBe(true);
		expect(after).not.toEqual(before);
	});

	test("a missing sound leaves its track silent and the rest unchanged", () => {
		const p = addTrack(emptyProject(120), track("sine"));
		expect(renderProject(addTrack(p, track("does-not-exist", { size: 3 })), 44100)).toEqual(renderProject(p, 44100));
		const alone = renderProject(addTrack(emptyProject(120), track("does-not-exist")), 44100);
		expect(alone.length).toBe(renderProject(p, 44100).length);
		expect(alone.every((v) => v === 0)).toBe(true);
	});
});

describe("createBlockRenderer", () => {
	test("block output equals renderProject exactly for mixed voices", () => {
		let p = emptyProject(128);
		p = addTrack(p, track("sine"));
		p = addTrack(p, track("saw-lead", { layers: 3 }));
		p = addTrack(p, {
			voice: { moduleId: "fm", params: {} },
			pattern: { length: 2 * PPQ, notes: [{ start: 240, length: PPQ, pitch: 57, velocity: 0.5 }] },
		});
		const whole = renderProject(p, 48000);
		const r = createBlockRenderer(p, 48000, 128);
		expect(r.totalSamples).toBe(whole.length);
		const got = new Float32Array(whole.length);
		for (let s = 0; s < whole.length; s += 128) {
			const n = r.process(s, Math.min(128, whole.length - s));
			got.set(r.out.subarray(0, n), s);
		}
		expect(Array.from(got)).toEqual(Array.from(whole));
	});

	test("rejects blocks larger than maxBlock", () => {
		const r = createBlockRenderer(addTrack(emptyProject(120), track("sine")), 48000, 64);
		expect(() => r.process(0, 65)).toThrow(RangeError);
	});

	test("renders named clip placements identically to expanded inline pattern", () => {
		const inline: ProjectTrack = {
			voice: { moduleId: "saw-lead", params: { layers: 2, drive: 3 } },
			pattern: {
				length: 2 * PPQ,
				notes: [
					{ start: 0, length: PPQ / 2, pitch: 60 },
					{ start: PPQ, length: PPQ / 2, pitch: 60 },
				],
			},
		};
		const placed = {
			format: "gritforge-project" as const,
			version: 1 as const,
			tempo: 120,
			clips: {
				hit: { length: PPQ, notes: [{ start: 0, length: PPQ / 2, pitch: 60 }] },
			},
			tracks: [
				{
					voice: { moduleId: "saw-lead", params: { layers: 2, drive: 3 } },
					placements: [
						{ clip: "hit", at: 0 },
						{ clip: "hit", at: PPQ },
					],
				},
			],
		};
		const a = renderProject(addTrack(emptyProject(120), inline), 44100);
		const b = renderProject(placed, 44100);
		expect(Array.from(b)).toEqual(Array.from(a));
	});
});

describe("golden render regressions", () => {
	const digest = (pcm: Float32Array) => {
		let peak = 0;
		let sumSq = 0;
		for (let i = 0; i < pcm.length; i++) {
			const v = pcm[i]!;
			if (!Number.isFinite(v)) throw new Error(`non-finite sample at ${i}`);
			peak = Math.max(peak, Math.abs(v));
			sumSq += v * v;
		}
		const rms = Math.sqrt(sumSq / pcm.length);
		return { peak, rms, s100: pcm[100]!, s1000: pcm[1000]!, s5000: pcm[5000]! };
	};

	test("built-in modules match pinned golden render metrics within float tolerance", () => {
		const cases: { id: string; params: Record<string, number>; expected: { peak: number; rms: number; s100: number; s1000: number; s5000: number } }[] = [
			{ id: "sine", params: {}, expected: { peak: 0.2, rms: 0.098656, s100: -0.050044, s1000: -0.082243, s5000: -0.1707 } },
			{ id: "saw-lead", params: { layers: 4, spreadCents: 12, drive: 4 }, expected: { peak: 0.19994, rms: 0.094245, s100: 0.057307, s1000: 0.19974, s5000: 0.17273 } },
			{ id: "fm", params: { carrierRatio: 1, modRatio: 2, modIndex: 5 }, expected: { peak: 0.2, rms: 0.098656, s100: -0.060242, s1000: 0.166296, s5000: 0.061724 } },
		];
		for (const c of cases) {
			const p = addTrack(emptyProject(120), track(c.id, c.params));
			const got = digest(renderProject(p, 44100));
			expect(got.peak).toBeCloseTo(c.expected.peak, 5);
			expect(got.rms).toBeCloseTo(c.expected.rms, 5);
			expect(got.s100).toBeCloseTo(c.expected.s100, 5);
			expect(got.s1000).toBeCloseTo(c.expected.s1000, 5);
			expect(got.s5000).toBeCloseTo(c.expected.s5000, 5);
		}
	});
});
