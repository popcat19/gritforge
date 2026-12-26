// Purpose: convert JukeBox and Slarmoo's Box song JSON into a Gritforge project, listing everything left out.

import { PPQ } from "../../kernel.ts";
import type { Project, ProjectNote, ProjectTrack } from "../../project.ts";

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
const OLD_TWANGS: Record<string, number> = { "twang -1": 128, "twang 1": 32, "twang 2": 8, "twang 3": 2 };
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

function twangSpeed(envelope: Json): number | undefined {
	const type = name(envelope.envelope);
	const plain =
		!envelope.inverse &&
		!envelope.discrete &&
		number(envelope.perEnvelopeLowerBound, 0) === 0 &&
		number(envelope.perEnvelopeUpperBound, 1) === 1;
	if (envelope.target !== "noteVolume" || !plain) return undefined;
	return type === "twang" ? number(envelope.perEnvelopeSpeed, 32) : OLD_TWANGS[type];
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

	params.twang = 0;
	for (const envelope of objects(instrument.envelopes)) {
		const speed = twangSpeed(envelope);
		if (speed !== undefined && params.twang === 0) params.twang = speed;
		else problem(`envelope "${name(envelope.envelope)}" on ${name(envelope.target)} is ignored`);
	}
	if (params.twang && number(instrument.envelopeSpeed, 12) !== 12) problem("envelope speed is ignored");

	params.fadeInMs = number(instrument.fadeInSeconds, 0) * 1000;
	const fadeOut = number(instrument.fadeOutTicks, 0);
	params.fadeOutMs = (Math.abs(fadeOut) * 60000) / (tempo * FADE_TICKS_PER_BEAT);
	if (fadeOut < 0) problem("fade out starts at the note's end instead of before it");
	return params;
}

function otherSettings(instrument: Json, problem: (text: string) => void) {
	const effects = Array.isArray(instrument.effects) ? instrument.effects.map(name) : [];
	for (const effect of effects) if (effect !== "panning") problem(`effect "${effect}" is ignored`);
	if (Array.isArray(instrument.eqFilter) && instrument.eqFilter.length > 0) problem("EQ filter is ignored");
	if (number(instrument.pan, 0) !== 0 && number(instrument.panDelay, 0) !== 0) problem("pan delay is ignored");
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
		const volume = clamp(number(first.volume, 100), 0, 100);
		if (points.some((p) => number(p.pitchBend, 0) !== 0)) problem("pitch bends are ignored");
		if (points.some((p) => clamp(number(p.volume, 100), 0, 100) !== volume)) problem("volume changes inside notes are ignored");
		if (note.continuesLastPattern) problem("notes that continue across patterns restart");
		for (const pitch of pitches) {
			notes.push({ start, length, pitch: toPitch(pitch), ...(volume < 100 && { velocity: (volume / 100) ** 1.5 }) });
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
		const supported = type === "FM";
		if (supported) otherSettings(instrument, problem);
		else problem(`${type} sound is not supported yet, its notes are kept on a silent track`);
		const drum = channel.type === "drum";
		if (drum) problem(`drum rows become pitches ${DRUM_PITCH} to ${DRUM_PITCH + 11 * DRUM_STEP}`);
		const toPitch = (row: number) => (drum ? DRUM_PITCH + DRUM_STEP * row : basePitch + row);
		const track: ProjectTrack = {
			name: label,
			gain: LIMITER_GAIN * 2 ** (0.1428 * number(instrument.volume, 0)) * number(song.masterGain, 1) ** 2,
			pan: clamp(number(instrument.pan, 0) / 100, -1, 1),
			voice: supported
				? { moduleId: "jukebox-fm", params: fmParams(instrument, tempo, problem) }
				: { moduleId: `jukebox-${type.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`, params: {} },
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
		if (track.placements!.length > 0) project.tracks.push(track);
		else problem("skipped, it never plays");
	}
	const problems = [...counts].map(([line, count]) => (count > 1 ? `${line} (${count} times)` : line));
	return { project, problems };
}
