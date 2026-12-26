// Purpose: check that JukeBox songs convert to the right notes and settings, and that nothing is dropped silently.

import { expect, test } from "bun:test";
import { resolveTrackPattern } from "../../project.ts";
import { formatProjectKdl, parseProjectKdl } from "../../project-kdl.ts";
import { resolve } from "../voice-module.ts";
import { getVoiceModule } from "../registry.ts";
import { importJukebox } from "./import.ts";

const point = (tick: number, volume = 100, pitchBend = 0) => ({ tick, volume, pitchBend });
const fm = {
	type: "FM",
	volume: 0,
	effects: ["panning"],
	pan: -50,
	fadeInSeconds: 0,
	fadeOutTicks: 6,
	algorithm: "1\u20032\u20033\u20034",
	feedbackType: "1⟲",
	feedbackAmplitude: 3,
	operators: [
		{ frequency: "1×", amplitude: 15, waveform: "sine" },
		{ frequency: "~2×", amplitude: 9, waveform: "sine" },
		{ frequency: "0.12×", amplitude: 4, waveform: "triangle" },
		{ frequency: "7×", amplitude: 0, waveform: "white noise" },
	],
	envelopes: [{ target: "noteVolume", envelope: "twang", perEnvelopeSpeed: 4 }],
};
const notes = [
	{ pitches: [24, 28], points: [point(0), point(3)] },
	{ pitches: [31], points: [point(4, 50), point(8, 50)] },
];
const channel = { type: "pitch", name: "Lead", instruments: [fm], patterns: [{ notes }, { notes: [] }], sequence: [1, 0, 1] };
const song = { format: "slarmoosbox", key: "A♯", keyOctave: 1, beatsPerBar: 4, ticksPerBeat: 4, beatsPerMinute: 150, masterGain: 1, channels: [channel] };

test("notes keep their pitch, timing, volume and bar, and chords play quieter", () => {
	const { project } = importJukebox(song);
	const pattern = resolveTrackPattern(project, project.tracks[0]!);
	expect(pattern.length).toBe(3 * 3840);
	expect(pattern.notes.map((n) => [n.start, n.length, n.pitch, n.velocity])).toEqual([
		[0, 720, 58, 0.8],
		[0, 720, 62, 0.8],
		[960, 960, 65, 0.5 ** 1.5],
		[7680, 720, 58, 0.8],
		[7680, 720, 62, 0.8],
		[8640, 960, 65, 0.5 ** 1.5],
	]);
	expect(parseProjectKdl(formatProjectKdl(project))).toEqual(project);
});

test("FM settings map to in-range voice parameters", () => {
	const track = importJukebox(song).project.tracks[0]!;
	expect(track.pan).toBe(-0.5);
	expect(track.voice).toEqual({
		moduleId: "jukebox-fm",
		params: {
			algorithm: 13, feedbackType: 1, feedback: 3,
			ratio1: 1, ratio2: 2, ratio3: 0.125, ratio4: 7,
			level1: 15, level2: -9, level3: 4, level4: 0,
			twang: 4, fadeInMs: 0, fadeOutMs: 50,
		},
	});
	expect(resolve(getVoiceModule("jukebox-fm"), track.voice.params)).toEqual(track.voice.params);
});

test("everything left out is listed, and silent operators are not", () => {
	const bent = { pitches: [1], points: [point(0), point(2, 40, 3)] };
	const messy = {
		...fm,
		effects: ["panning", "reverb"],
		eqFilter: [{ type: "low-pass" }],
		fadeOutTicks: -3,
		envelopes: [...fm.envelopes, { target: "operatorAmplitude", envelope: "swell" }],
	};
	const { project, problems } = importJukebox({
		...song,
		channels: [
			{ ...channel, instruments: [messy, fm], patterns: [{ notes: [bent, bent] }], sequence: [1] },
			{ type: "drum", name: "Hat", instruments: [] },
			{ type: "mod", name: "", instruments: [{ type: "mod" }] },
		],
	});
	expect(project.tracks).toHaveLength(1);
	expect(problems).toEqual([
		"song: limiter is replaced by a fixed gain of 2",
		"channel 1 Lead: only the first of 2 instruments plays",
		'channel 1 Lead: effect "reverb" is ignored',
		"channel 1 Lead: EQ filter is ignored",
		"channel 1 Lead: operator 2 at ~2× plays without its small Hz offset",
		'channel 1 Lead: operator 3 wave "triangle" plays as a sine',
		'channel 1 Lead: envelope "swell" on operatorAmplitude is ignored',
		"channel 1 Lead: fade out starts at the note's end instead of before it",
		"channel 1 Lead: pitch bends are ignored (2 times)",
		"channel 1 Lead: volume changes inside notes are ignored (2 times)",
		"channel 2 Hat: skipped, it has no instrument",
		"channel 3 mod: skipped, automation is not supported",
	]);
});

test("channels without a matching sound keep their notes, bars, volume and pan", () => {
	const row = (pitch: number) => ({ pitches: [pitch], points: [point(0), point(2)] });
	const { project, problems } = importJukebox({
		...song,
		channels: [
			{ ...channel, name: "Strings", instruments: [{ type: "Picked String", volume: 0, pan: 50, effects: ["chorus"] }] },
			{ ...channel, type: "drum", name: "Hat", instruments: [{ type: "drumset" }], patterns: [{ notes: [row(0), row(11)] }] },
		],
	});
	const [strings, hat] = project.tracks;
	expect(strings).toMatchObject({ gain: 2, pan: 0.5, voice: { moduleId: "jukebox-picked-string", params: {} } });
	expect(resolveTrackPattern(project, strings!)).toEqual(resolveTrackPattern(importJukebox(song).project, importJukebox(song).project.tracks[0]!));
	expect(hat!.voice.moduleId).toBe("jukebox-drumset");
	expect(project.clips!["2 Hat 1"]!.notes.map((n) => n.pitch)).toEqual([36, 102]);
	expect(problems.slice(1)).toEqual([
		"channel 1 Strings: Picked String sound is not supported yet, its notes are kept on a silent track",
		"channel 2 Hat: drumset sound is not supported yet, its notes are kept on a silent track",
		"channel 2 Hat: drum rows become pitches 36 to 102",
	]);
	expect(parseProjectKdl(formatProjectKdl(project))).toEqual(project);
});

test("noise keeps its wave, volume envelopes and level in any key", () => {
	const envelope = (kind: string, speed?: number, target = "noteVolume") => ({ target, envelope: kind, ...(speed && { perEnvelopeSpeed: speed }) });
	const noise = {
		type: "noise", wave: "hollow", unison: "none", volume: 0, fadeOutTicks: -1,
		envelopes: [envelope("decay 1", 12), envelope("linear", 9.5), envelope("punch", 1), envelope("linear", 64, "pitchShift")],
	};
	const convert = (type: string, instrument: object) =>
		importJukebox({ ...song, channels: [{ ...channel, type, instruments: [instrument] }] });
	const pitched = convert("pitch", noise);
	expect(pitched.project.tracks[0]!.voice).toEqual({
		moduleId: "jukebox-noise",
		params: { wave: 5, root: 12, twang: 0, decay: 12, linear: 9.5, blip: 0, punch: 1, fadeInMs: 0, fadeOutMs: 60000 / 150 / 48 },
	});
	// A♯ one octave up is 22 semitones, and hollow noise halves every 24.
	expect(pitched.project.tracks[0]!.gain).toBeCloseTo(2 * 2 ** (22 / 24), 10);
	expect(pitched.problems.slice(1)).toEqual([
		'channel 1 Lead: envelope "linear" on pitchShift is ignored',
		"channel 1 Lead: fade out starts at the note's end instead of before it",
	]);
	const drum = convert("drum", { ...noise, wave: "purple", unison: "vary", envelopes: [envelope("twang 2")] });
	expect(drum.project.tracks[0]).toMatchObject({ gain: 2, voice: { params: { wave: 2, root: 36, twang: 8 } } });
	expect(drum.problems).toContain('channel 1 Lead: noise "purple" is unknown, using "white"');
	expect(drum.problems).toContain('channel 1 Lead: unison "vary" plays as one voice');
});

test("unplayed patterns and channels are listed", () => {
	const { project, problems } = importJukebox({
		...song,
		channels: [{ ...channel, patterns: [{ notes }, { notes }], sequence: [1] }, { ...channel, name: "Idle", sequence: [0] }, { ...channel, name: "Empty", sequence: [2] }],
	});
	expect(project.tracks.map((t) => t.name)).toEqual(["1 Lead"]);
	expect(problems).toContain("channel 1 Lead: 1 patterns that never play are dropped");
	expect(problems).toContain("channel 2 Idle: skipped, it never plays");
	expect(problems).toContain("channel 3 Empty: skipped, it never plays");
	expect(Object.keys(project.clips!)).toEqual(["1 Lead 1"]);
});

test("a note that swells up from nothing is heard, and a silent one is dropped", () => {
	const swell = { pitches: [1], points: [point(0, 0), point(4, 50)] };
	const silent = { pitches: [2], points: [point(4, 0), point(8, 0)] };
	const { project } = importJukebox({ ...song, channels: [{ ...channel, patterns: [{ notes: [swell, silent] }], sequence: [1] }] });
	expect(project.clips!["1 Lead 1"]!.notes.map((n) => n.velocity)).toEqual([0.5 ** 1.5 / 2]);
});

test("other JSON is rejected", () => {
	expect(() => importJukebox({ hello: 1 })).toThrow(RangeError);
	expect(() => importJukebox({ ...song, beatsPerMinute: 0 })).toThrow(RangeError);
});
