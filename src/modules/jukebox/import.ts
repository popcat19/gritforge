// Purpose: convert JukeBox and Slarmoo's Box song JSON into a Gritforge project, listing everything left out.

import { PPQ } from "../../kernel.ts";
import type { EqBand, Project, ProjectEffect, ProjectNote, ProjectTrack } from "../../project.ts";
import { NOISES } from "../jukebox_noise/waves.ts";
import { chipWave } from "../jukebox_chip/waves.ts";
import { MOVES, SHAPES } from "./envelopes.ts";
import { type FilterPoint, makeUpAll, readPoints, readSimple, toBand } from "./filters.ts";
import { FILTER_ENVELOPES, FILTER_TYPES, MOVING_FILTERS } from "./note-filter.ts";
import { readUnison, unisonGain, unisonParams } from "./unison.ts";
import { VOLUME_ENVELOPES } from "./volume.ts";
import { join, type Pin, type Shift, type Tone, toneToNote } from "./moves.ts";

type Json = Record<string, unknown>;

export type JukeboxImport = { project: Project; problems: string[] };

const ALGORITHMS = [
	"1←(2 3 4)", "1←(2 3←4)", "1←2←(3 4)", "1←(2 3)←4", "1←2←3←4", "1←3 2←4", "1 2←(3 4)", "1 2←3←4",
	"(1 2)←3←4", "(1 2)←(3 4)", "1 2 3←4", "(1 2 3)←4", "1 2 3 4", "1←(2 3) 2←4", "1←(2 (3 (4",
];
const FEEDBACKS = [
	"1⟲", "2⟲", "3⟲", "4⟲", "1⟲ 2⟲", "3⟲ 4⟲", "1⟲ 2⟲ 3⟲", "2⟲ 3⟲ 4⟲", "1⟲ 2⟲ 3⟲ 4⟲", "1→2", "1→3", "1→4",
	"2→3", "2→4", "3→4", "1→3 2→4", "1→4 2→3", "1→2→3→4", "1↔2 3↔4", "1↔4 2↔3", "2→1→4→3→2", "1→2→3→4→1",
	"(1 2 3)→4", "ALL",
];
const KEYS = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];
const FLATS: Record<string, string> = { "D♭": "C♯", "E♭": "D♯", "G♭": "F♯", "A♭": "G♯", "B♭": "A♯" };
// Speeds of envelopes from before the source had a speed setting, and the default of each kind.
const ENVELOPE_SPEEDS: Record<string, number> = {
	twang: 32, "twang -1": 128, "twang 1": 32, "twang 2": 8, "twang 3": 2,
	decay: 10, "decay -1": 40, "decay 1": 10, "decay 2": 7, "decay 3": 4,
	swell: 32, "swell -1": 128, "swell 1": 32, "swell 2": 8, "swell 3": 2,
	fall: 2, "fall 1": 8, "fall 2": 4, "fall 3": 2,
	linear: 32, "linear 1": 32, "linear 2": 8, "linear 3": 2,
	blip: 6, "blip 1": 6, "blip 2": 16, "blip 3": 32,
	punch: 1,
};
// Hz the source adds to some operators.
const OPERATOR_SHIFTS: Record<string, number> = { "~1×": 1.5, "~2×": -1.3, "3.5×": -0.05, "~4×": -2.4, "~20×": -5 };
// Song ticks are stored in 24ths of a beat.
const PARTS_PER_BEAT = 24;
const FADE_TICKS_PER_BEAT = 48;
// The source mixes through a limiter that raises quiet songs to about this much.
const LIMITER_GAIN = 2;
// Drum rows 0 to 11 are 6 semitones apart in the source. Starting at 36 keeps them audible with any other sound.
const DRUM_PITCH = 36;
const DRUM_STEP = 6;
// Pitch shift 0 to 24 picks one of these ratios. 12 is no shift.
const SHIFTS = [
	1 / 2, 8 / 15, 9 / 16, 3 / 5, 5 / 8, 2 / 3, 32 / 45, 3 / 4, 4 / 5, 5 / 6, 8 / 9, 15 / 16, 1, 16 / 15, 9 / 8, 6 / 5, 5 / 4,
	4 / 3, 45 / 32, 3 / 2, 8 / 5, 5 / 3, 16 / 9, 15 / 8, 2,
];
const VIBRATOS: Record<string, { depth: number; delay: number; shaky?: boolean }> = {
	light: { depth: 0.15, delay: 0 },
	delayed: { depth: 0.3, delay: 18.5 },
	heavy: { depth: 0.45, delay: 0 },
	shaky: { depth: 0.1, delay: 0, shaky: true },
};
const NEVER = 50;
// Knobs that make a sound change during a note.
const MOVING_KNOBS = new Set([
	...VOLUME_ENVELOPES,
	...FILTER_ENVELOPES.map((kind) => `filter${kind[0]!.toUpperCase()}${kind.slice(1)}`),
	...[1, 2, 3, 4].flatMap((n) => [`level${n}Move`, `ratio${n}Move`]),
	"feedbackMove", "startMs",
]);
const FILTER_TARGETS = ["noteFilterAllFreqs", "noteFilterFreq"];

const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const objects = (v: unknown): Json[] => (Array.isArray(v) ? v.filter(isObject) : []);
const number = (v: unknown, fallback: number) => (typeof v === "number" && Number.isFinite(v) ? v : fallback);
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
// Names use several widths of Unicode space.
const name = (v: unknown) => String(v ?? "").replace(/[\u2000-\u200a]/g, " ");
// Songs from 2026 number a kind, as in "decay 1", and still store its speed.
const envelopeKind = (envelope: Json) => {
	const type = name(envelope.envelope);
	return { type, kind: type.replace(/ -?\d$/, ""), speed: number(envelope.perEnvelopeSpeed, ENVELOPE_SPEEDS[type] ?? 0) };
};

/** Lowest and highest value. The source ignores a range that is upside down. */
function bounds(envelope: Json): [number, number] {
	const [low, high] = [number(envelope.perEnvelopeLowerBound, 0), number(envelope.perEnvelopeUpperBound, 1)];
	return low <= high ? [low, high] : [0, 1];
}

/** Volume envelopes the voice can play, as its params. Reports the others. */
function volumeEnvelopes(instrument: Json, kinds: string[], problem: (text: string) => void): Record<string, number> {
	const params = Object.fromEntries(kinds.map((kind) => [kind, 0]));
	for (const envelope of objects(instrument.envelopes)) {
		const { type, kind, speed } = envelopeKind(envelope);
		if (movesPitch(envelope) || movesFilter(instrument, envelope) || movesPart(instrument, envelope)) continue;
		if (kind === "note size" || kind === "none") continue;
		if (isPlainVolume(envelope) && params[kind] === 0 && speed > 0) params[kind] = kind === "punch" ? 1 : speed;
		else problem(`envelope "${type}" on ${name(envelope.target)} is ignored`);
	}
	if (Object.values(params).some((v) => v > 0) && number(instrument.envelopeSpeed, 12) !== 12) problem("envelope speed is ignored");
	return params;
}

function fades(instrument: Json, tempo: number, problem: (text: string) => void): Record<string, number> {
	const fadeOut = number(instrument.fadeOutTicks, 0);
	if (fadeOut < 0) problem("fade out starts at the note's end instead of before it");
	return {
		fadeInMs: number(instrument.fadeInSeconds, 0) * 1000,
		fadeOutMs: (Math.abs(fadeOut) * 60000) / (tempo * FADE_TICKS_PER_BEAT),
	};
}

const movesPitch = (envelope: Json) =>
	(envelope.target === "pitchShift" || envelope.target === "detune") && !envelope.discrete && envelopeKind(envelope).kind in SHAPES;

/** Pitch shift and detune, with the envelopes that move them. */
function pitchShift(instrument: Json, step: number): Shift {
	const parts = [
		// Shift is in real semitones even where a drum row is several.
		{ target: "pitchShift", semitones: 12 * Math.log2(SHIFTS[number(instrument.pitchShiftSemitones, 12)] ?? 1) },
		{ target: "detune", semitones: (number(instrument.detuneCents, 0) * step) / 100 },
	].map(({ target, semitones }) => ({ semitones, envelopes: objects(instrument.envelopes).filter((e) => e.target === target && movesPitch(e)) }));
	return {
		moving: parts.some((p) => p.semitones !== 0 && p.envelopes.length > 0),
		at: (seconds) =>
			parts.reduce((sum, { semitones, envelopes }) => {
				const amount = envelopes.reduce((product, envelope) => {
					const { kind, speed } = envelopeKind(envelope);
					const value = SHAPES[kind]!(seconds * speed);
					const [low, high] = bounds(envelope);
					return product * (envelope.inverse ? high - (high - low) * value : low + (high - low) * value);
				}, 1);
				return sum + semitones * amount;
			}, 0),
	};
}

/** Envelopes on filters. One kind can be used once, as each is a knob of the sound. */
function movesFilter(instrument: Json, envelope: Json): boolean {
	const kindOf = (e: Json) => `${envelopeKind(e).kind} ${FILTER_TARGETS.includes(String(e.target))}`;
	const first = objects(instrument.envelopes).find((e) => kindOf(e) === kindOf(envelope));
	const alone = objects(instrument.envelopes).filter((e) => FILTER_TARGETS.includes(String(e.target)) && FILTER_ENVELOPES.includes(envelopeKind(e).kind)).length === 1;
	const ranged = alone && envelopeKind(envelope).kind !== "punch" && bounds(envelope)[0] >= 0 && bounds(envelope)[1] > 0;
	const plain = !envelope.inverse && !envelope.discrete && (ranged || bounds(envelope).join() === "0,1");
	return FILTER_TARGETS.includes(String(envelope.target)) && FILTER_ENVELOPES.includes(envelopeKind(envelope).kind) && plain && first === envelope;
}

/** The knob an envelope moves inside the sound itself, as in `level2Move`. */
function movedKnob(instrument: Json, envelope: Json): string | undefined {
	const type = name(instrument.type);
	if (type === "PWM" && envelope.target === "pulseWidth") return "width";
	if (type !== "FM") return undefined;
	if (envelope.target === "feedbackAmplitude") return "feedback";
	const operator = number(envelope.index, 0) + 1;
	if (envelope.target === "operatorAmplitude") return `level${operator}`;
	return envelope.target === "operatorFrequency" ? `ratio${operator}` : undefined;
}

/** Whether the sound can follow this envelope. One counts per knob. */
function movesPart(instrument: Json, envelope: Json): boolean {
	const knob = movedKnob(instrument, envelope);
	const { kind, speed } = envelopeKind(envelope);
	if (!knob || envelope.discrete || !(speed > 0 || kind === "punch")) return false;
	if (objects(instrument.envelopes).find((e) => movedKnob(instrument, e) === knob) !== envelope) return false;
	if (knob === "width") return kind === "blip";
	if (envelope.inverse || bounds(envelope).join() !== "0,1") return false;
	return knob.startsWith("ratio") ? kind in SHAPES : MOVES.indexOf(kind) > 0;
}

type Filters = { eq: EqBand[]; gain: number; params: Record<string, number> };

/** Fixed filters become the EQ of the track. Those an envelope moves become knobs of the sound. */
function filters(instrument: Json, problem: (text: string) => void): Filters {
	const read = (kind: "eq" | "note") =>
		instrument[`${kind}FilterType`] === true
			? [readSimple(number(instrument[`${kind}SimpleCut`], 10), number(instrument[`${kind}SimplePeak`], 0))]
			: readPoints(objects(instrument[`${kind}Filter`]));
	const eq = read("eq");
	const effects = Array.isArray(instrument.effects) ? instrument.effects.map(name) : [];
	const note = effects.includes("note filter") ? read("note") : [];
	const envelopes = objects(instrument.envelopes).filter((e) => movesFilter(instrument, e));
	const reaches = (e: Json, i: number) => e.target === "noteFilterAllFreqs" || number(e.index, 0) === i;
	const moving = note.flatMap((point, i) => (envelopes.some((e) => reaches(e, i)) ? [{ point, i }] : []));
	if (moving.some(({ i }) => envelopes.some((e) => !reaches(e, i)))) problem("filters that move differently within a note move together");
	if (moving.length > MOVING_FILTERS) problem(`only ${MOVING_FILTERS} filters move within a note`);
	const inside = moving.slice(0, MOVING_FILTERS);
	const fixed: FilterPoint[] = note.filter((_, i) => !inside.some((m) => m.i === i));

	const params: Record<string, number> = {};
	const [low, high] = envelopes.length === 1 ? bounds(envelopes[0]!) : [0, 1];
	if (inside.length > 0 && low > 0) params.filterFloor = Number((low / high).toFixed(4));
	for (const [n, { point }] of inside.entries()) {
		params[`filter${n + 1}`] = FILTER_TYPES.indexOf(point.type);
		params[`filter${n + 1}Hz`] = Number((point.hz * high).toFixed(1));
		params[`filter${n + 1}Gain`] = Number(point.gain.toFixed(4));
	}
	let louder = 1;
	for (const envelope of envelopes) {
		const { kind, speed } = envelopeKind(envelope);
		if (inside.length > 0) params[`filter${kind[0]!.toUpperCase()}${kind.slice(1)}`] = kind === "punch" ? 1 : speed;
		// The source plays a sound whose low pass closes a little louder.
		if (note[number(envelope.index, 0)]?.type !== "low-pass") continue;
		if (kind === "decay") louder = Math.max(louder, 1.25 + 0.025 * speed);
		if (kind === "twang") louder = Math.max(louder, 1 + 0.02 * speed);
	}
	return { eq: [...fixed, ...eq].map(toBand), gain: makeUpAll(eq) * makeUpAll(note, louder), params };
}

function vibrato(instrument: Json, step: number, problem: (text: string) => void) {
	const type = name(instrument.vibrato ?? "none");
	if (type === "none") return undefined;
	const { depth, delay, shaky } = VIBRATOS[type] ?? {
		depth: number(instrument.vibratoDepth, 0), delay: number(instrument.vibratoDelay, 0), shaky: instrument.vibratoType === 1,
	};
	const speed = VIBRATOS[type] ? 10 : number(instrument.vibratoSpeed, 10);
	if (!(depth > 0) || !(speed > 0) || delay >= NEVER) return undefined;
	if (shaky) problem("shaky vibrato plays as a steady one");
	return { delay: Math.round((delay * PPQ) / PARTS_PER_BEAT), hz: speed / 10 / (shaky ? 0.11 : 0.14), depth: depth * step };
}

function isPlainVolume(envelope: Json): boolean {
	const plain =
		!envelope.inverse &&
		!envelope.discrete &&
		bounds(envelope).join() === "0,1";
	return envelope.target === "noteVolume" && plain;
}

function fmParams(instrument: Json, tempo: number, problem: (text: string) => void): Record<string, number> {
	const lookup = (names: string[], value: unknown, what: string) => {
		const index = names.indexOf(name(value));
		if (index < 0) problem(`${what} "${name(value)}" is unknown, using "${names[0]}"`);
		return Math.max(0, index) + 1;
	};
	const params: Record<string, number> = {
		algorithm: lookup(ALGORITHMS, instrument.algorithm, "algorithm"),
		feedbackType: lookup(FEEDBACKS, instrument.feedbackType, "feedback type"),
		feedback: number(instrument.feedbackAmplitude, 0),
	};
	const operators = objects(instrument.operators);
	for (let i = 0; i < 4; i++) {
		const op = operators[i] ?? {};
		const frequency = name(op.frequency ?? "1×");
		const level = number(op.amplitude, 0);
		const shifted = frequency.startsWith("~");
		const ratio = Number.parseFloat(frequency.replace("~", ""));
		// These two labels do not match the ratios the source plays.
		params[`ratio${i + 1}`] = ratio === 0.12 ? 0.125 : ratio === 256 ? 250 : ratio || 1;
		params[`level${i + 1}`] = shifted && level ? -level : level;
		if (level === 0) continue;
		if (OPERATOR_SHIFTS[frequency]) params[`shift${i + 1}`] = OPERATOR_SHIFTS[frequency];
		if (op.waveform !== undefined && op.waveform !== "sine") problem(`operator ${i + 1} wave "${name(op.waveform)}" plays as a sine`);
	}

	for (const envelope of objects(instrument.envelopes)) {
		if (!movesPart(instrument, envelope)) continue;
		const { kind, speed } = envelopeKind(envelope);
		const knob = movedKnob(instrument, envelope)!;
		// Nothing to hear when the knob is at rest, or belongs to an operator that is off.
		const operator = /\d/.exec(knob)?.[0];
		if (!(operator ? params[`level${operator}`] : params.feedback) || (knob.startsWith("ratio") && params[knob] === 1)) continue;
		params[`${knob}Move`] = MOVES.indexOf(kind);
		params[`${knob}Speed`] = kind === "punch" ? 1 : speed;
	}
	return { ...params, ...volumeEnvelopes(instrument, ["twang"], problem), ...fades(instrument, tempo, problem) };
}

/** Index in NOISES, white when unknown. */
function noiseWave(instrument: Json): number {
	const index = NOISES.findIndex((noise) => noise.name === name(instrument.wave));
	return index < 0 ? 1 : index;
}

function noiseParams(instrument: Json, root: number, tempo: number, problem: (text: string) => void): Record<string, number> {
	const wave = noiseWave(instrument);
	if (NOISES[wave]!.name !== name(instrument.wave)) problem(`noise "${name(instrument.wave)}" is unknown, using "white"`);
	return { wave: wave + 1, root, ...toneParams(instrument, tempo, problem) };
}

/** Knobs shared by every sound that can play several voices. */
function toneParams(instrument: Json, tempo: number, problem: (text: string) => void): Record<string, number> {
	const unison = readUnison(instrument);
	if (!unison) problem(`unison "${name(instrument.unison)}" is unknown and plays as one voice`);
	return {
		...(unison && unison.voices + Math.abs(unison.offset) > 1 && unisonParams(unison)),
		...volumeEnvelopes(instrument, VOLUME_ENVELOPES, problem),
		...fades(instrument, tempo, problem),
	};
}

const customWave = (instrument: Json) => Object.values((instrument.customChipWave ?? {}) as Record<string, unknown>).filter((v) => typeof v === "number");

/** Params of a pulse, which may start with another width. */
function pulseParams(instrument: Json): Record<string, number> {
	const width = clamp(number(instrument.pulseWidth, 50), 1, 50) - number(instrument.decimalOffset, 0) / 100;
	const envelope = objects(instrument.envelopes).find((e) => movesPart(instrument, e));
	if (!envelope) return { width };
	const [low, high] = bounds(envelope);
	const [start, rest] = envelope.inverse ? [low, high] : [high, low];
	return { width: width * rest, startWidth: width * start, startMs: Number((250 / Math.sqrt(envelopeKind(envelope).speed)).toFixed(2)) };
}

const SAMPLE = "sample";

/** What an instrument is, with chips that play a recording set apart. */
const soundType = (instrument: Json) => (instrument.type === "chip" && chipWave(name(instrument.wave)) === 0 ? SAMPLE : name(instrument.type));

function otherSettings(instrument: Json, problem: (text: string) => void) {
	const transition = name(instrument.transition ?? "normal");
	const effects = Array.isArray(instrument.effects) ? instrument.effects.map(name) : [];
	for (const effect of effects) if (!["panning", "pitch shift", "detune", "vibrato", "note filter", "echo"].includes(effect) && !(effect === "transition type" && transition !== "slide")) problem(`effect "${effect}" is ignored`);
	if (number(instrument.pan, 0) !== 0 && number(instrument.panDelay, 0) !== 0) problem("pan delay is ignored");
}

/** The source stores echo in steps: 8 of loudness and 24 of a twelfth of a beat. */
function echo(instrument: Json): ProjectEffect[] {
	if (!Array.isArray(instrument.effects) || !instrument.effects.includes("echo")) return [];
	const loudness = clamp(Math.round((7 * Math.trunc(number(instrument.echoSustain, 0))) / 100), 0, 8);
	const steps = clamp(Math.round(number(instrument.echoDelayBeats, 1) * 12 - 1), 0, 24) + 1;
	if (loudness === 0) return [];
	const keeps = Number((0.9 * (loudness / 8) ** 1.1).toFixed(4));
	return [{ moduleId: "echo", params: { beats: Number((steps / 12).toFixed(5)), level: keeps, repeat: keeps, highs: 0.7071 } }];
}

/** What a pattern plays, each entry one note or chord, with ticks from the start of the bar. */
type Chord = { tones: Tone[]; start: number; end: number; held: boolean };

function patternChords(pattern: Json, ticksPerBeat: number, sized: boolean, toPitch: (row: number) => number, problem: (text: string) => void): Chord[] {
	const toTicks = (tick: number) => Math.round((tick * PARTS_PER_BEAT) / ticksPerBeat) * (PPQ / PARTS_PER_BEAT);
	const chords: Chord[] = [];
	for (const note of objects(pattern.notes)) {
		const points = objects(note.points);
		const rows = Array.isArray(note.pitches) ? note.pitches.filter((p) => typeof p === "number") : [];
		if (points.length === 0 || rows.length === 0) {
			problem("a note without pitches or points is dropped");
			continue;
		}
		const [start, end] = [toTicks(number(points[0]!.tick, 0)), toTicks(number(points.at(-1)!.tick, 0))];
		if (end <= start) {
			problem("a note with no length is dropped");
			continue;
		}
		const tones = rows.map((row) => ({
			pins: points.map((p): Pin => ({
				at: toTicks(number(p.tick, 0)),
				pitch: toPitch(row + number(p.pitchBend, 0)),
				size: sized ? clamp(number(p.volume, 100), 0, 100) / 100 : 1,
				chord: rows.length,
			})),
		}));
		chords.push({ tones, start, end, held: note.continuesLastPattern === true && start === 0 });
	}
	return chords.sort((a, b) => a.start - b.start);
}

/** Whether a note marked as held over the bar line has something to hold on to. */
const samePitches = (before: Tone[], after: Tone[]) =>
	before.length === after.length && before.every((a) => after.some((b) => b.pins[0]!.pitch === a.pins.at(-1)!.pitch));

export function importJukebox(song: unknown): JukeboxImport {
	if (!isObject(song) || !Array.isArray(song.channels)) throw new RangeError("not a JukeBox or Slarmoo's Box song: no channels");
	const counts = new Map<string, number>();
	const report = (where: string) => (text: string) => {
		const line = `${where}: ${text}`;
		counts.set(line, (counts.get(line) ?? 0) + 1);
	};
	const songProblem = report("song");
	const tempo = number(song.beatsPerMinute, 150);
	const ticksPerBeat = number(song.ticksPerBeat, 4);
	const barTicks = number(song.beatsPerBar, 8) * PPQ;
	if (!(tempo > 0) || !(ticksPerBeat > 0) || !(barTicks > 0)) throw new RangeError("tempo, beats and ticks must be positive");
	const key = name(song.key ?? "C");
	const keyIndex = KEYS.indexOf(FLATS[key] ?? key);
	if (keyIndex < 0) songProblem(`key "${key}" is unknown, using C`);
	const basePitch = 12 + Math.max(0, keyIndex) + 12 * number(song.keyOctave, 0);
	const songEq = readPoints(objects(song.songEq));
	songProblem(`limiter is replaced by a fixed gain of ${LIMITER_GAIN}`);

	const project: Project = { format: "gritforge-project", version: 1, tempo, clips: {}, tracks: [] };
	for (const [index, channel] of objects(song.channels).entries()) {
		const label = `${index + 1} ${name(channel.name) || name(channel.type)}`.trim();
		const problem = report(`channel ${label}`);
		if (channel.type === "mod") {
			problem("skipped, automation is not supported");
			continue;
		}
		const instruments = objects(channel.instruments);
		const instrument = instruments[0];
		const type = instrument ? soundType(instrument) : "";
		if (!instrument || !type) {
			problem("skipped, it has no instrument");
			continue;
		}
		if (instruments.length > 1) problem(`only the first of ${instruments.length} instruments plays`);
		const noise = type === "noise";
		const plays = ["FM", "noise", "chip", "custom chip", "PWM"].includes(type);
		const filter = plays ? filters(instrument, problem) : { eq: [], gain: 1, params: {} };
		if (plays) otherSettings(instrument, problem);
		else if (type === SAMPLE) problem(`recording "${name(instrument.wave)}" is not in the song file, its notes are kept on a silent track`);
		else problem(`${type} sound is not supported yet, its notes are kept on a silent track`);
		const drum = channel.type === "drum";
		if (drum) problem(`drum rows become pitches ${DRUM_PITCH} to ${DRUM_PITCH + 11 * DRUM_STEP}`);
		const toPitch = (row: number) => (drum ? DRUM_PITCH + DRUM_STEP * row : basePitch + row);
		const voice = () => {
			if (type === "FM") return { moduleId: "jukebox-fm", params: { ...fmParams(instrument, tempo, problem), ...filter.params } };
			if (noise) return { moduleId: "jukebox-noise", params: { ...noiseParams(instrument, drum ? DRUM_PITCH : 12, tempo, problem), ...filter.params } };
			const tone = () => ({ ...toneParams(instrument, tempo, problem), ...filter.params });
			if (type === "chip") return { moduleId: "jukebox-chip", params: { wave: chipWave(name(instrument.wave)), ...tone() } };
			if (type === "custom chip") return { moduleId: "jukebox-custom-chip", params: { ...Object.fromEntries(customWave(instrument).slice(0, 64).map((v, i) => [`s${i + 1}`, v])), ...tone() } };
			if (type === "PWM") return { moduleId: "jukebox-pwm", params: { ...pulseParams(instrument), ...tone() } };
			return { moduleId: `jukebox-${type.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`, params: {} };
		};
		// In pitch channels the source levels noise from the song's key, not from a fixed pitch.
		const keyGain = noise && !drum ? 2 ** ((basePitch - 12) / NOISES[noiseWave(instrument)]!.halving) : 1;
		const unison = plays && type !== "FM" ? readUnison(instrument) : undefined;
		const voicesGain = unison ? unisonGain(unison) : 1;
		// Filters add up the same way on each track as on the whole song.
		const eq = plays ? [...filter.eq, ...songEq.map(toBand)] : [];
		const effects = plays ? echo(instrument) : [];
		const track: ProjectTrack = {
			name: label,
			gain: filter.gain * (plays ? makeUpAll(songEq) : 1) * keyGain * voicesGain * LIMITER_GAIN * 2 ** (0.1428 * number(instrument.volume, 0)) * number(song.masterGain, 1) ** 2,
			pan: clamp(number(instrument.pan, 0) / 100, -1, 1),
			voice: voice(),
			...(eq.length > 0 && { eq }),
			...(effects.length > 0 && { effects }),
			placements: [],
		};
		const patterns = objects(channel.patterns);
		const sequence = Array.isArray(channel.sequence) ? channel.sequence : [];
		const step = drum ? DRUM_STEP : 1;
		const shift = pitchShift(instrument, step);
		const wobble = vibrato(instrument, step, problem);
		const transition = name(instrument.transition ?? "normal");
		const seamless = transition === "interrupt" || transition === "continue";
		// Interrupting restarts the envelopes. Without any, the note only changes pitch.
		const restarts = transition === "interrupt" && (shift.moving || Object.entries(track.voice.params).some(([k, v]) => MOVING_KNOBS.has(k) && v > 0));
		const sized = objects(instrument.envelopes).every((e) => envelopeKind(e).kind !== "note size" || e.target === "noteVolume");
		const parsed = new Map<number, Chord[]>();
		const bars = new Map<number, { tone: Tone; cut: boolean }[]>();
		let last: { tones: Tone[]; end: number; placed: { cut: boolean }[] } | undefined;
		for (const [bar, id] of sequence.entries()) {
			const pattern = typeof id === "number" ? patterns[id - 1] : undefined;
			if (!pattern) continue;
			if (!parsed.has(id)) parsed.set(id, patternChords(pattern, ticksPerBeat, sized, toPitch, problem));
			const origin = bar * barTicks;
			const placed: { tone: Tone; cut: boolean }[] = [];
			bars.set(bar, placed);
			for (const chord of parsed.get(id)!) {
				let tones: Tone[] = chord.tones.map(({ pins }) => ({ pins: pins.map((pin) => ({ ...pin, at: pin.at + origin })) }));
				const touching = last && last.end === chord.start + origin ? last : undefined;
				const held = chord.held && !!touching && samePitches(touching.tones, tones);
				if (touching && seamless && restarts && !held) for (const note of touching.placed) note.cut = true;
				if (touching && (held || (seamless && !restarts))) tones = join(touching.tones, tones);
				const notes = tones.map((tone) => {
					const known = touching?.placed[touching.tones.indexOf(tone)];
					if (known) return known;
					const note = { tone, cut: false };
					placed.push(note);
					return note;
				});
				last = { tones, end: chord.end + origin, placed: notes };
			}
		}
		// Bars with the same pattern share a clip, unless a held note makes one of them different.
		const names = new Map<string, string>();
		for (const [bar, placed] of bars) {
			const origin = bar * barTicks;
			const secondsPerTick = 60 / (tempo * PPQ);
			const notes = placed.flatMap(({ tone, cut }) => toneToNote(tone, { origin, secondsPerTick, shift, vibrato: wobble, cut }) ?? []);
			const id = `${label} ${sequence[bar]}`;
			const key = `${id}:${JSON.stringify(notes)}`;
			if (!names.has(key)) {
				let clip = id;
				for (let n = 2; project.clips![clip]; n++) clip = `${id} held ${n}`;
				names.set(key, clip);
				project.clips![clip] = { length: Math.max(barTicks, ...notes.map((n) => n.start + n.length)), notes };
			}
			track.placements!.push({ clip: names.get(key)!, at: origin });
		}
		const unplayed = patterns.filter((p, i) => objects(p.notes).length > 0 && !sequence.includes(i + 1)).length;
		if (unplayed > 0) problem(`${unplayed} patterns that never play are dropped`);
		if (track.placements!.some(({ clip }) => project.clips![clip]!.notes.length > 0)) {
			project.tracks.push(track);
			continue;
		}
		for (const { clip } of track.placements!) delete project.clips![clip];
		problem("skipped, it never plays");
	}
	const problems = [...counts].map(([line, count]) => (count > 1 ? `${line} (${count} times)` : line));
	return { project, problems };
}
