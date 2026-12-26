// Purpose: convert JukeBox and Slarmoo's Box song JSON into a Gritforge project, listing everything left out.

import { PPQ } from "../../kernel.ts";
import type { Project, ProjectNote, ProjectTrack } from "../../project.ts";
import { NOISES } from "../jukebox_noise/waves.ts";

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
	linear: 32, blip: 6, punch: 1,
};
// Song ticks are stored in 24ths of a beat.
const PARTS_PER_BEAT = 24;
const FADE_TICKS_PER_BEAT = 48;
// The source mixes through a limiter that raises quiet songs to about this much.
const LIMITER_GAIN = 2;
// Drum rows 0 to 11 are 6 semitones apart in the source. Starting at 36 keeps them audible with any other sound.
const DRUM_PITCH = 36;
const DRUM_STEP = 6;

const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const objects = (v: unknown): Json[] => (Array.isArray(v) ? v.filter(isObject) : []);
const number = (v: unknown, fallback: number) => (typeof v === "number" && Number.isFinite(v) ? v : fallback);
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
// Names use several widths of Unicode space.
const name = (v: unknown) => String(v ?? "").replace(/[\u2000-\u200a]/g, " ");

/** Volume envelopes the voice can play, as its params. Reports the others. */
function volumeEnvelopes(instrument: Json, kinds: string[], problem: (text: string) => void): Record<string, number> {
	const params = Object.fromEntries(kinds.map((kind) => [kind, 0]));
	for (const envelope of objects(instrument.envelopes)) {
		const type = name(envelope.envelope);
		// Songs from 2026 number a kind, as in "decay 1", and still store its speed.
		const kind = type.replace(/ -?\d$/, "");
		const speed = number(envelope.perEnvelopeSpeed, ENVELOPE_SPEEDS[type] ?? 0);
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

function isPlainVolume(envelope: Json): boolean {
	const plain =
		!envelope.inverse &&
		!envelope.discrete &&
		number(envelope.perEnvelopeLowerBound, 0) === 0 &&
		number(envelope.perEnvelopeUpperBound, 1) === 1;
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
		if (shifted || ratio === 3.5) problem(`operator ${i + 1} at ${frequency} plays without its small Hz offset`);
		if (op.waveform !== undefined && op.waveform !== "sine") problem(`operator ${i + 1} wave "${name(op.waveform)}" plays as a sine`);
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
	const unison = name(instrument.unison ?? "none");
	if (unison !== "none") problem(`unison "${unison}" plays as one voice`);
	return {
		wave: wave + 1,
		root,
		...volumeEnvelopes(instrument, ["twang", "decay", "linear", "blip", "punch"], problem),
		...fades(instrument, tempo, problem),
	};
}

function otherSettings(instrument: Json, problem: (text: string) => void) {
	const effects = Array.isArray(instrument.effects) ? instrument.effects.map(name) : [];
	for (const effect of effects) if (effect !== "panning") problem(`effect "${effect}" is ignored`);
	if (Array.isArray(instrument.eqFilter) && instrument.eqFilter.length > 0) problem("EQ filter is ignored");
	if (number(instrument.pan, 0) !== 0 && number(instrument.panDelay, 0) !== 0) problem("pan delay is ignored");
}

/** One level for a note whose volume moves, so a swell from nothing is heard and a dip is not too loud. */
function averageLevel(points: Json[], levels: number[]): number {
	const ticks = points.map((p) => number(p.tick, 0));
	const area = levels.slice(1).reduce((sum, v, i) => sum + ((v + levels[i]!) / 2) * (ticks[i + 1]! - ticks[i]!), 0);
	return clamp(area / (ticks.at(-1)! - ticks[0]!), 0, 1);
}

function patternNotes(pattern: Json, ticksPerBeat: number, toPitch: (row: number) => number, problem: (text: string) => void): ProjectNote[] {
	const toTicks = (tick: number) => Math.round((tick * PARTS_PER_BEAT) / ticksPerBeat) * (PPQ / PARTS_PER_BEAT);
	const notes: ProjectNote[] = [];
	for (const note of objects(pattern.notes)) {
		const points = objects(note.points);
		const pitches = Array.isArray(note.pitches) ? note.pitches.filter((p) => typeof p === "number") : [];
		const [first, last] = [points[0], points.at(-1)];
		if (!first || !last || pitches.length === 0) {
			problem("a note without pitches or points is dropped");
			continue;
		}
		const start = toTicks(number(first.tick, 0));
		const length = toTicks(number(last.tick, 0)) - start;
		if (length <= 0) {
			problem("a note with no length is dropped");
			continue;
		}
		const levels = points.map((p) => (clamp(number(p.volume, 100), 0, 100) / 100) ** 1.5);
		const level = levels.every((v) => v === levels[0]) ? levels[0]! : averageLevel(points, levels);
		// The source plays each note of a chord quieter.
		const velocity = level / (1 + (pitches.length - 1) / 4);
		if (points.some((p) => number(p.pitchBend, 0) !== 0)) problem("pitch bends are ignored");
		if (levels.some((v) => v !== levels[0])) problem("volume changes inside notes are ignored");
		if (velocity === 0) continue;
		if (note.continuesLastPattern) problem("notes that continue across patterns restart");
		for (const pitch of pitches) {
			notes.push({ start, length, pitch: toPitch(pitch), ...(velocity < 1 && { velocity }) });
		}
	}
	return notes;
}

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
	if (Array.isArray(song.songEq) && song.songEq.length > 0) songProblem("song EQ is ignored");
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
		const type = name(instrument?.type);
		if (!instrument || !type) {
			problem("skipped, it has no instrument");
			continue;
		}
		if (instruments.length > 1) problem(`only the first of ${instruments.length} instruments plays`);
		const noise = type === "noise";
		if (type === "FM" || noise) otherSettings(instrument, problem);
		else problem(`${type} sound is not supported yet, its notes are kept on a silent track`);
		const drum = channel.type === "drum";
		if (drum) problem(`drum rows become pitches ${DRUM_PITCH} to ${DRUM_PITCH + 11 * DRUM_STEP}`);
		const toPitch = (row: number) => (drum ? DRUM_PITCH + DRUM_STEP * row : basePitch + row);
		const voice = () => {
			if (type === "FM") return { moduleId: "jukebox-fm", params: fmParams(instrument, tempo, problem) };
			if (noise) return { moduleId: "jukebox-noise", params: noiseParams(instrument, drum ? DRUM_PITCH : 12, tempo, problem) };
			return { moduleId: `jukebox-${type.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`, params: {} };
		};
		// In pitch channels the source levels noise from the song's key, not from a fixed pitch.
		const keyGain = noise && !drum ? 2 ** ((basePitch - 12) / NOISES[noiseWave(instrument)]!.halving) : 1;
		const track: ProjectTrack = {
			name: label,
			gain: keyGain * LIMITER_GAIN * 2 ** (0.1428 * number(instrument.volume, 0)) * number(song.masterGain, 1) ** 2,
			pan: clamp(number(instrument.pan, 0) / 100, -1, 1),
			voice: voice(),
			placements: [],
		};
		const patterns = objects(channel.patterns);
		const sequence = Array.isArray(channel.sequence) ? channel.sequence : [];
		for (const [bar, id] of sequence.entries()) {
			const pattern = typeof id === "number" ? patterns[id - 1] : undefined;
			if (!pattern) continue;
			const clip = `${label} ${id}`;
			project.clips![clip] ??= { length: barTicks, notes: patternNotes(pattern, ticksPerBeat, toPitch, problem) };
			track.placements!.push({ clip, at: bar * barTicks });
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
