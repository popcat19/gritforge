import { describe, expect, test } from "bun:test";
import { addClip, addTrack, addTrackNote, emptyProject, removeTrackNote, resolveTrackPattern, setTrackVoiceParam } from "./project.ts";

describe("project schema", () => {
	test("empty project has format and version", () => {
		const p = emptyProject(140);
		expect(p.format).toBe("gritforge-project");
		expect(p.version).toBe(1);
		expect(p.tempo).toBe(140);
		expect(p.tracks).toEqual([]);
	});

	test("round trip through JSON", () => {
		const p = emptyProject(128);
		const t = {
			voice: { moduleId: "saw-lead", params: { layers: 4, spreadCents: 12, drive: 4 } },
			pattern: { length: 960, notes: [{ start: 0, length: 480, pitch: 60 }] },
		};
		const withTrack = addTrack(p, t);
		const json = JSON.stringify(withTrack);
		const parsed = JSON.parse(json);
		expect(parsed).toEqual(withTrack);
	});

	test("extra fields survive round trip (forward compatible)", () => {
		const p = emptyProject();
		const withExtra = { ...p, futureField: "yes" };
		const json = JSON.stringify(withExtra);
		const parsed = JSON.parse(json);
		expect(parsed.futureField).toBe("yes");
		expect(parsed.format).toBe("gritforge-project");
	});

	test("tracks can be added immutably", () => {
		const p = emptyProject();
		const t1 = { voice: { moduleId: "sine", params: {} }, pattern: { length: 960, notes: [] } };
		const t2 = { voice: { moduleId: "saw-lead", params: { layers: 2 } }, pattern: { length: 480, notes: [] } };
		const p1 = addTrack(p, t1);
		const p2 = addTrack(p1, t2);
		expect(p1.tracks).toHaveLength(1);
		expect(p2.tracks).toHaveLength(2);
		expect(p.tracks).toHaveLength(0);
	});

	test("named clips can be added immutably and compiled into track patterns via placements", () => {
		let p = emptyProject(120);
		p = addClip(p, "melody", {
			length: 960,
			notes: [
				{ start: 0, length: 480, pitch: 60 },
				{ start: 480, length: 480, pitch: 64 },
			],
		});
		p = addTrack(p, {
			voice: { moduleId: "sine", params: {} },
			placements: [
				{ clip: "melody", at: 0 },
				{ clip: "melody", at: 960 },
			],
		});
		expect(resolveTrackPattern(p, p.tracks[0]!)).toEqual({
			length: 1920,
			notes: [
				{ start: 0, length: 480, pitch: 60 },
				{ start: 480, length: 480, pitch: 64 },
				{ start: 960, length: 480, pitch: 60 },
				{ start: 1440, length: 480, pitch: 64 },
			],
		});
	});

	test("resolveTrackPattern throws on unknown clip id or negative placement", () => {
		const p = addTrack(emptyProject(120), {
			voice: { moduleId: "sine", params: {} },
			placements: [{ clip: "missing", at: 0 }],
		});
		expect(() => resolveTrackPattern(p, p.tracks[0]!)).toThrow(/missing/);
		const bad = addClip(emptyProject(120), "a", { length: 960, notes: [] });
		expect(() =>
			resolveTrackPattern(bad, { voice: { moduleId: "sine", params: {} }, placements: [{ clip: "a", at: -10 }] }),
		).toThrow(/at/);
	});
});

describe("project edits", () => {
	const sawTrack = {
		voice: { moduleId: "saw-lead", params: { drive: 4 } },
		pattern: { length: 960, notes: [{ start: 480, length: 240, pitch: 64 }] },
		trackLabel: "Lead",
	};
	const project = { ...addTrack(addTrack(emptyProject(), sawTrack), sawTrack), title: "Demo" };

	test("adds and removes notes on one track with immutable snapshots", () => {
		const added = addTrackNote(project, 1, { start: 0, length: 480, pitch: 60 });
		const removed = removeTrackNote(added, 1, 1);
		expect(added.tracks[1].pattern?.notes.map((note) => note.pitch)).toEqual([60, 64]);
		expect(removed.tracks[1].pattern?.notes.map((note) => note.pitch)).toEqual([60]);
		expect(project.tracks[1].pattern?.notes).toHaveLength(1);
		expect(removed.tracks[0]).toBe(project.tracks[0]);
		expect(removed).toMatchObject({ title: "Demo", tracks: [{ trackLabel: "Lead" }, { trackLabel: "Lead" }] });
	});

	test("rejects missing tracks, missing notes, and invalid note data", () => {
		const note = { start: 0, length: 1, pitch: 60 };
		expect(() => addTrackNote(project, 2, note)).toThrow(RangeError);
		expect(() => removeTrackNote(project, 0, 1)).toThrow(RangeError);
		expect(() => removeTrackNote(project, 0, 0.5)).toThrow(RangeError);
		expect(() => addTrackNote(project, 0, { ...note, length: 961 })).toThrow(RangeError);
		expect(() => addTrackNote(project, 0, { ...note, start: 0.5 })).toThrow(RangeError);
		expect(() => addTrackNote(project, 0, { ...note, pitch: NaN })).toThrow(RangeError);
		expect(() => addTrackNote(project, 0, { ...note, rate: Infinity })).toThrow(RangeError);
	});

	test("note edits reject placement tracks while voice param edits preserve placements", () => {
		const placements = [{ clip: "lead", at: 0 }];
		const placed = addTrack(emptyProject(), { voice: sawTrack.voice, placements });
		expect(() => addTrackNote(placed, 0, { start: 0, length: 480, pitch: 60 })).toThrow(/inline pattern/);
		expect(() => removeTrackNote(placed, 0, 0)).toThrow(/inline pattern/);
		expect(setTrackVoiceParam(placed, 0, "drive", 6).tracks[0].placements).toBe(placements);
	});

	test("stores a clamped or rounded override and preserves sparse params", () => {
		const rounded = setTrackVoiceParam(project, 0, "layers", 2.6);
		const clamped = setTrackVoiceParam(rounded, 0, "drive", 50);
		expect(rounded.tracks[0].voice.params).toEqual({ drive: 4, layers: 3 });
		expect(clamped.tracks[0].voice.params).toEqual({ drive: 20, layers: 3 });
		expect(project.tracks[0].voice.params).toEqual({ drive: 4 });
		expect(clamped.tracks[0].pattern).toBe(project.tracks[0].pattern);
	});

	test("rejects unknown or non-finite voice parameters", () => {
		expect(() => setTrackVoiceParam(project, 0, "missing", 1)).toThrow(RangeError);
		expect(() => setTrackVoiceParam(project, 0, "drive", NaN)).toThrow(RangeError);
		const unknown = addTrack(emptyProject(), { ...sawTrack, voice: { moduleId: "missing", params: {} } });
		expect(() => setTrackVoiceParam(unknown, 0, "drive", 1)).toThrow(RangeError);
	});
});
