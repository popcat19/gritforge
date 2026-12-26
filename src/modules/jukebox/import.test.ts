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

test("notes keep their pitch, timing, volume and bar", () => {
	const { project } = importJukebox(song);
	const pattern = resolveTrackPattern(project, project.tracks[0]!);
	expect(pattern.length).toBe(3 * 3840);
	expect(pattern.notes.map((n) => [n.start, n.length, n.pitch, n.velocity])).toEqual([
		[0, 720, 58, undefined],
		[0, 720, 62, undefined],
		[960, 960, 65, 0.5 ** 1.5],
		[7680, 720, 58, undefined],
		[7680, 720, 62, undefined],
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
			{ type: "drum", name: "Hat", instruments: [{ type: "noise" }] },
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
		"channel 2 Hat: skipped, noise instrument is not supported",
		"channel 3 mod: skipped, automation is not supported",
	]);
});

test("unplayed patterns and channels are listed", () => {
	const { project, problems } = importJukebox({
		...song,
		channels: [{ ...channel, patterns: [{ notes }, { notes }], sequence: [1] }, { ...channel, name: "Idle", sequence: [0] }],
	});
	expect(project.tracks.map((t) => t.name)).toEqual(["1 Lead"]);
	expect(problems).toContain("channel 1 Lead: 1 patterns that never play are dropped");
	expect(problems).toContain("channel 2 Idle: skipped, it never plays");
});

test("other JSON is rejected", () => {
	expect(() => importJukebox({ hello: 1 })).toThrow(RangeError);
	expect(() => importJukebox({ ...song, beatsPerMinute: 0 })).toThrow(RangeError);
});
