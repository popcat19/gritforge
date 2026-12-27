// Purpose: check that JukeBox songs convert to the right notes and settings, and that nothing is dropped silently.

import { expect, test } from "bun:test";
import { resolveTrackPattern } from "../../project.ts";
import { formatProjectKdl, parseProjectKdl } from "../../project-kdl.ts";
import { resolve } from "../voice-module.ts";
import { getVoiceModule } from "../registry.ts";
import { CHIP_WAVES } from "../jukebox_chip/waves.ts";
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
			ratio1: 1, ratio2: 2, ratio3: 0.125, ratio4: 7, shift2: -1.3,
			level1: 15, level2: -9, level3: 4, level4: 0,
			twang: 4, fadeInMs: 0, fadeOutMs: 50,
		},
	});
	expect(resolve(getVoiceModule("jukebox-fm"), track.voice.params)).toMatchObject(track.voice.params);
});

test("everything left out is listed, and silent operators are not", () => {
	const bent = { pitches: [1], points: [point(0), point(2, 40, 3)] };
	const messy = {
		...fm,
		effects: ["panning", "reverb"],
		eqFilter: [{ type: "low-pass" }],
		fadeOutTicks: -3,
		envelopes: [...fm.envelopes, { target: "operatorAmplitude", envelope: "flare" }],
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
		'channel 1 Lead: operator 3 wave "triangle" plays as a sine',
		'channel 1 Lead: envelope "flare" on operatorAmplitude is ignored',
		"channel 1 Lead: fade out starts at the note's end instead of before it",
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
		envelopes: [envelope("decay 1", 12), envelope("linear", 9.5), envelope("punch", 1), envelope("flare", 64, "pitchShift")],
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
		'channel 1 Lead: envelope "flare" on pitchShift is ignored',
		"channel 1 Lead: fade out starts at the note's end instead of before it",
	]);
	const drum = convert("drum", { ...noise, wave: "purple", unison: "vary", envelopes: [envelope("twang 2")] });
	expect(drum.project.tracks[0]).toMatchObject({ voice: { params: { wave: 2, root: 36, twang: 8, voices: 2, spread: 0.002, offset: 0, sign: 1.6 } } });
	// Two voices at 0.85 each, against one at 1.4 that counts twice.
	expect(drum.project.tracks[0]!.gain).toBeCloseTo((2 * 2 * 0.85) / 1.4, 10);
	expect(drum.problems).toContain('channel 1 Lead: noise "purple" is unknown, using "white"');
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

const convertBars = (instrument: object, patterns: object[][], sequence: number[], type = "pitch") => {
	const { project, problems } = importJukebox({ ...song, channels: [{ ...channel, type, instruments: [instrument], patterns: patterns.map((notes) => ({ notes })), sequence }] });
	return { notes: resolveTrackPattern(project, project.tracks[0]!).notes, clips: Object.keys(project.clips!), problems: problems.slice(1), project };
};
const plain = { ...fm, envelopes: [], operators: [], pan: 0 };

test("bends and volume moves become lines, and a silent note is dropped", () => {
	const swell = { pitches: [1, 5], points: [point(0, 0), point(2, 100, 2), point(4, 100, 2)] };
	const silent = { pitches: [2], points: [point(4, 0), point(8, 0)] };
	const { notes, problems, project } = convertBars(plain, [[swell, silent]], [1]);
	expect(notes.map((n) => [n.pitch, n.velocity, n.bend])).toEqual([[35, 0.8, [{ at: 480, to: 2 }]], [39, 0.8, [{ at: 480, to: 2 }]]]);
	const volume = notes[0]!.volume!;
	expect([volume[0], volume.at(-1)]).toEqual([{ at: 0, to: 0 }, { at: 480, to: 1 }]);
	expect(volume.find((p) => p.at === 240)!.to).toBeCloseTo(0.5 ** 1.5, 4);
	expect(problems).toEqual([]);
	expect(parseProjectKdl(formatProjectKdl(project))).toEqual(project);
	const drum = convertBars({ type: "noise", wave: "white" }, [[{ pitches: [1], points: [point(0), point(4, 100, 2)] }]], [1], "drum");
	expect(drum.notes[0]).toMatchObject({ pitch: 42, bend: [{ at: 960, to: 12 }] });
});

test("a note held over the bar line plays once, and only its own bars get their own clip", () => {
	const ending = { pitches: [1, 4], points: [point(8), point(16, 100, 1)] };
	const held = { pitches: [5, 2], points: [point(0), point(4, 40)], continuesLastPattern: true };
	const { notes, clips } = convertBars(plain, [[ending], [held], []], [1, 2, 3, 1, 3, 2]);
	expect(notes.map((n) => [n.start, n.length, n.pitch])).toEqual([
		[1920, 2880, 35], [1920, 2880, 38], [3 * 3840 + 1920, 1920, 35], [3 * 3840 + 1920, 1920, 38], [5 * 3840, 960, 36], [5 * 3840, 960, 39],
	]);
	expect(notes[0]!.bend).toEqual([{ at: 1920, to: 1 }]);
	expect(notes[0]!.volume!.at(-1)!.at).toBe(2880);
	expect(clips).toEqual(["1 Lead 1", "1 Lead 2", "1 Lead 3", "1 Lead 1 held 2", "1 Lead 2 held 2"]);
});

test("seamless notes join, or cut the one before when their envelopes restart", () => {
	const pair = [{ pitches: [1], points: [point(0), point(4)] }, { pitches: [6], points: [point(4), point(8)] }];
	const joined = convertBars({ ...plain, transition: "interrupt", effects: ["transition type"] }, [pair], [1]);
	expect(joined.notes).toEqual([{ start: 0, length: 1920, pitch: 35, bend: [{ at: 960, to: 0 }, { at: 960, to: 5 }] }]);
	expect(joined.problems).toEqual([]);
	const twang = { ...fm, transition: "interrupt" };
	expect(convertBars(twang, [pair], [1]).notes.map((n) => n.releaseMs)).toEqual([2, undefined]);
	expect(convertBars({ ...twang, transition: "continue" }, [pair], [1]).notes).toHaveLength(1);
	expect(convertBars({ ...twang, transition: "normal" }, [pair], [1]).notes.map((n) => n.releaseMs)).toEqual([undefined, undefined]);
	expect(convertBars({ ...plain, transition: "slide", effects: ["transition type"] }, [pair], [1]).problems).toEqual(['channel 1 Lead: effect "transition type" is ignored']);
});

test("pitch shift, detune and vibrato move the notes", () => {
	const long = [{ pitches: [0], points: [point(0), point(16)] }];
	const first = (settings: object, type?: string) => convertBars({ ...plain, ...settings }, [long], [1], type).notes[0]!;
	expect(first({ pitchShiftSemitones: 19 }).pitch).toBeCloseTo(34 + 7.02, 3);
	expect(first({ detuneCents: -50 }).pitch).toBe(33.5);
	expect(first({ detuneCents: 50 }, "drum").pitch).toBe(39);
	// Two envelopes multiply: 7 semitones up, and back at the note after a quarter of a second.
	const linear = (perEnvelopeSpeed: number) => ({ target: "pitchShift", envelope: "linear", perEnvelopeSpeed });
	const blip = first({ pitchShiftSemitones: 19, envelopes: [linear(64), linear(24)] });
	expect(blip.pitch).toBe(34);
	expect(blip.bend![0]).toEqual({ at: 0, to: 7.0196 });
	const end = blip.bend!.at(-1)!;
	expect(end.to).toBe(0);
	expect(Math.abs(end.at - 0.25 * 2.5 * 960)).toBeLessThanOrEqual(20);
	expect(first({ vibrato: "custom", vibratoDepth: 0.24, vibratoSpeed: 5, vibratoDelay: 6 }).vibrato).toEqual([{ at: 240, hz: 0.5 / 0.14, depth: 0.24 }]);
	expect(first({ vibrato: "custom", vibratoDepth: 0.24, vibratoSpeed: 5, vibratoDelay: 50 }).vibrato).toBeUndefined();
});

test("fixed filters become the EQ of the track, with the volume the source adds back", () => {
	const filter = (type: string, cutoffHz: number, linearGain: number) => ({ type, cutoffHz, linearGain });
	const instrument = {
		...plain, effects: ["note filter"],
		eqFilter: [filter("low-pass", 1000, 0.7071), filter("peak", 500, 0.0884)],
		noteFilter: [filter("high-pass", 250, 1.4142)],
	};
	const convert = (settings: object, more: object = {}) => importJukebox({ ...song, ...more, channels: [{ ...channel, instruments: [{ ...instrument, ...settings }] }] });
	const { project, problems } = convert({}, { songEq: [filter("peak", 2000, 2)] });
	const [track] = project.tracks;
	expect(track!.eq).toEqual([
		{ type: "high-pass", hz: 250, resonance: 1.4142 },
		{ type: "low-pass", hz: 1000, resonance: 0.7071 },
		{ type: "peak", hz: 500, db: -21.07 },
		{ type: "peak", hz: 2000, db: 6.02 },
	]);
	expect(problems.join()).not.toMatch(/filter|EQ/);
	expect(parseProjectKdl(formatProjectKdl(project))).toEqual(project);
	// Closing a low pass makes the source louder, up to three times.
	const gain = (hz: number) => convert({ effects: [], eqFilter: [filter("low-pass", hz, 0.0884)] }).project.tracks[0]!.gain!;
	expect(gain(125)).toBeCloseTo(6, 10);
	expect(gain(1000)).toBeCloseTo(6, 10);
	expect(gain(8000)).toBeLessThan(5);
	// A note filter that is switched off does nothing.
	expect(convert({ effects: [], eqFilter: [] }).project.tracks[0]!.eq).toBeUndefined();
	// The old two sliders, at their most open.
	expect(convert({ effects: [], eqFilterType: true, eqSimpleCut: 10, eqSimplePeak: 1 }).project.tracks[0]!.eq).toEqual([{ type: "low-pass", hz: 14711.4, resonance: 1 }]);
});

test("filters that an envelope moves become knobs of the sound", () => {
	const points = [{ type: "low-pass", cutoffHz: 1000, linearGain: 1 }, { type: "peak", cutoffHz: 500, linearGain: 2 }];
	const convert = (envelopes: object[]) => {
		const instrument = { ...plain, effects: ["note filter"], noteFilter: points, envelopes };
		const { project, problems } = importJukebox({ ...song, channels: [{ ...channel, instruments: [instrument] }] });
		return { track: project.tracks[0]!, problems: problems.slice(1) };
	};
	const one = convert([{ target: "noteFilterFreq", envelope: "punch", index: 0 }]);
	expect(one.track.voice.params).toMatchObject({ filter1: 1, filter1Hz: 1000, filter1Gain: 1, filterPunch: 1 });
	expect(one.track.eq).toEqual([{ type: "peak", hz: 500, db: 6.02 }]);
	const all = convert([{ target: "noteFilterAllFreqs", envelope: "twang", perEnvelopeSpeed: 8 }]);
	expect(all.track.voice.params).toMatchObject({ filter1: 1, filter2: 3, filter2Hz: 500, filter2Gain: 2, filterTwang: 8 });
	expect(all.track.eq).toBeUndefined();
	expect([...one.problems, ...all.problems]).toEqual([]);
	expect(convert([{ target: "noteFilterAllFreqs", envelope: "blip" }]).problems).toEqual(['channel 1 Lead: envelope "blip" on noteFilterAllFreqs is ignored']);
});

test("an envelope range that is upside down counts as the whole range", () => {
	const envelopes = [{ target: "noteVolume", envelope: "twang", perEnvelopeSpeed: 40, perEnvelopeLowerBound: 1.9, perEnvelopeUpperBound: 1 }];
	const { project } = importJukebox({ ...song, channels: [{ ...channel, instruments: [{ ...plain, envelopes }] }] });
	expect(project.tracks[0]!.voice.params.twang).toBe(40);
});

const convertOne = (instrument: object) => {
	const { project, problems } = importJukebox({ ...song, channels: [{ ...channel, instruments: [{ volume: 0, fadeOutTicks: 1, ...instrument }] }] });
	expect(parseProjectKdl(formatProjectKdl(project))).toEqual(project);
	const track = project.tracks[0]!;
	return { track, params: track.voice.params, problems: problems.slice(1) };
};

test("chip, drawn and pulse instruments get their own sounds", () => {
	const chip = convertOne({ type: "chip", wave: "modbox piccolo", unison: "recurve" });
	expect(chip.track.voice).toMatchObject({ moduleId: "jukebox-chip", params: { voices: 2, spread: 0.005 } });
	expect(CHIP_WAVES[chip.params.wave! - 1]!.name).toBe("modbox piccolo");
	const customChipWave = Array.from({ length: 64 }, (_, i) => (i < 20 ? 24 : -8));
	const drawn = convertOne({ type: "custom chip", wave: "square", customChipWave: { ...customChipWave } });
	expect(drawn.track.voice).toMatchObject({ moduleId: "jukebox-custom-chip", params: { s1: 24, s20: 24, s21: -8, s64: -8 } });
	const blip = { target: "pulseWidth", envelope: "blip", perEnvelopeSpeed: 25, inverse: true, perEnvelopeLowerBound: 0.5, perEnvelopeUpperBound: 1 };
	const pulse = convertOne({ type: "PWM", pulseWidth: 40, envelopes: [blip] });
	expect(pulse.track.voice).toMatchObject({ moduleId: "jukebox-pwm", params: { startWidth: 20, width: 40, startMs: 50 } });
	expect([...chip.problems, ...drawn.problems, ...pulse.problems]).toEqual([]);
	const custom = convertOne({ type: "chip", wave: "square", unison: "custom", unisonVoices: 3, unisonSpread: 12, unisonOffset: -12, unisonExpression: 1, unisonSign: -1 });
	expect(custom.params).toMatchObject({ voices: 3, spread: 12, offset: -12, sign: -1 });
	const recording = convertOne({ type: "chip", wave: "break.wav" });
	expect(recording.track.voice).toEqual({ moduleId: "jukebox-sample", params: {} });
	expect(recording.problems).toEqual(['channel 1 Lead: recording "break.wav" is not in the song file, its notes are kept on a silent track']);
});

test("envelopes inside an FM sound move its levels, ratios and feedback", () => {
	const operators = ["1×", "3×", "2×", "1×"].map((frequency, i) => ({ frequency, amplitude: i === 2 ? 0 : 9 }));
	const move = (target: string, envelope: string, index = 0, more = {}) => ({ target, envelope, index, perEnvelopeSpeed: 8, ...more });
	const convert = (envelopes: object[]) => convertOne({ ...plain, operators, feedbackAmplitude: 5, fadeOutTicks: 1, envelopes });
	const { params, problems } = convert([
		move("operatorAmplitude", "swell", 1), move("operatorFrequency", "twang", 1), move("feedbackAmplitude", "punch"),
		// A silent operator and one at the pitch of the note have nothing to move.
		move("operatorAmplitude", "twang", 2), move("operatorFrequency", "twang", 0),
	]);
	expect(params).toMatchObject({ level2Move: 2, level2Speed: 8, ratio2Move: 1, ratio2Speed: 8, feedbackMove: 4 });
	expect(Object.keys(params).filter((id) => /Move$/.test(id))).toHaveLength(3);
	expect(problems).toEqual([]);
	expect(convert([move("operatorAmplitude", "twang", 1, { inverse: true })]).problems).toEqual(['channel 1 Lead: envelope "twang" on operatorAmplitude is ignored']);
});

test("a filter envelope with a range keeps its floor", () => {
	const envelopes = [{ target: "noteFilterAllFreqs", envelope: "fall", perEnvelopeSpeed: 2, perEnvelopeLowerBound: 0.6, perEnvelopeUpperBound: 0.8 }];
	const { params } = convertOne({ ...plain, effects: ["note filter"], noteFilter: [{ type: "low-pass", cutoffHz: 1000, linearGain: 1 }], envelopes });
	expect(params).toMatchObject({ filter1Hz: 800, filterFall: 2, filterFloor: 0.75 });
});

test("other JSON is rejected", () => {
	expect(() => importJukebox({ hello: 1 })).toThrow(RangeError);
	expect(() => importJukebox({ ...song, beatsPerMinute: 0 })).toThrow(RangeError);
});
