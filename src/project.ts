// Purpose: serializable project schema and immutable project edits. LLM-built.

import { getVoiceModule } from "./modules/registry.ts";
import { normalizeParamValue } from "./modules/voice-module.ts";
import { addNote, removeNote, type Note, type Pattern } from "./pattern.ts";

export type ProjectVoice = {
	moduleId: string;
	params: Record<string, number>;
};

/** An effect folder and its knobs. */
export type ProjectEffect = ProjectVoice;

export type ProjectSoundFont = {
	path: string;
	sha256?: string;
};

/** A recording cut into equal `slices`, 1 when missing. */
export type ProjectSample = ProjectSoundFont & { slices?: number };

export type ProjectNote = Note;
export type ProjectPattern = Pattern;

export type ProjectClipPlacement = {
	clip: string;
	at: number;
};

/** Passes keep their side of `hz`, with `resonance` as Q (0.707 is flat). A peak raises or lowers what is around `hz`. */
export type EqBand = { type: "low-pass" | "high-pass"; hz: number; resonance?: number } | { type: "peak"; hz: number; db: number };

/** What is wrong with a band, and in which property. */
export function eqProblem(band: EqBand): { key: string; message: string } | undefined {
	if (!(band.hz >= 1 && band.hz <= 24000)) return { key: "hz", message: "hz must be 1..24000" };
	if (band.type === "peak") return Math.abs(band.db) <= 60 ? undefined : { key: "db", message: "db must be -60..60" };
	const { resonance = 1 } = band;
	return resonance >= 0.05 && resonance <= 50 ? undefined : { key: "resonance", message: "resonance must be 0.05..50" };
}

export type ProjectTrack = {
	name?: string;
	gain?: number;
	pan?: number;
	soundfont?: string;
	sample?: string;
	voice: ProjectVoice;
	/** Runs over everything the track plays, in order. */
	eq?: EqBand[];
	/** Run in order, after the eq. */
	effects?: ProjectEffect[];
	pattern?: ProjectPattern;
	placements?: ProjectClipPlacement[];
	unknownNodes?: string[];
};

export type Project = {
	format: "gritforge-project";
	version: 1;
	tempo: number;
	soundfonts?: Record<string, ProjectSoundFont>;
	samples?: Record<string, ProjectSample>;
	clips?: Record<string, ProjectPattern>;
	tracks: ProjectTrack[];
	unknownNodes?: string[];
};

export function emptyProject(tempo = 120): Project {
	return { format: "gritforge-project", version: 1, tempo, tracks: [] };
}

export function addTrack(p: Project, t: ProjectTrack): Project {
	return { ...p, tracks: [...p.tracks, t] };
}

export function addClip(p: Project, id: string, clip: ProjectPattern): Project {
	if (!id) throw new RangeError("clip id must not be empty");
	return { ...p, clips: { ...(p.clips ?? {}), [id]: clip } };
}

export function resolveTrackPattern(p: Project, t: ProjectTrack): ProjectPattern {
	if (t.pattern && t.placements && t.placements.length > 0) {
		throw new RangeError("track cannot specify both inline pattern and clip placements");
	}
	if (t.pattern) return t.pattern;
	const placements = t.placements ?? [];
	const clips = p.clips ?? {};
	const notes: ProjectNote[] = [];
	let length = 0;
	for (const pl of placements) {
		if (!Number.isFinite(pl.at) || pl.at < 0) throw new RangeError(`placement at must be non-negative, got ${pl.at}`);
		const clip = clips[pl.clip];
		if (!clip) throw new RangeError(`unknown clip "${pl.clip}"`);
		length = Math.max(length, pl.at + clip.length);
		for (const n of clip.notes) notes.push({ ...n, start: n.start + pl.at });
	}
	notes.sort((a, b) => a.start - b.start || a.pitch - b.pitch);
	return { length, notes };
}

function updateTrack(p: Project, trackIndex: number, update: (track: ProjectTrack) => ProjectTrack): Project {
	const track = p.tracks[trackIndex];
	if (!Number.isInteger(trackIndex) || !track) throw new RangeError(`unknown track index ${trackIndex}`);
	const nextTrack = update(track);
	const tracks = p.tracks.slice();
	tracks[trackIndex] = nextTrack;
	return { ...p, tracks };
}

export function addTrackNote(p: Project, trackIndex: number, note: ProjectNote): Project {
	return updateTrack(p, trackIndex, (track) => {
		if (!track.pattern) throw new RangeError(`track ${trackIndex} has no inline pattern`);
		return { ...track, pattern: addNote(track.pattern, { ...note }) };
	});
}

export function removeTrackNote(p: Project, trackIndex: number, noteIndex: number): Project {
	return updateTrack(p, trackIndex, (track) => {
		if (!track.pattern) throw new RangeError(`track ${trackIndex} has no inline pattern`);
		if (!Number.isInteger(noteIndex) || !track.pattern.notes[noteIndex]) {
			throw new RangeError(`unknown note index ${noteIndex} on track ${trackIndex}`);
		}
		return { ...track, pattern: removeNote(track.pattern, noteIndex) };
	});
}

export function setTrackVoiceParam(p: Project, trackIndex: number, paramId: string, value: number): Project {
	return updateTrack(p, trackIndex, (track) => {
		const module = getVoiceModule(track.voice.moduleId);
		const param = module.params.find((spec) => spec.id === paramId);
		if (!param) throw new RangeError(`unknown param ${paramId} for ${module.id}`);
		if (!Number.isFinite(value)) throw new RangeError(`param ${paramId} must be finite`);
		const params = { ...track.voice.params, [paramId]: normalizeParamValue(param, value) };
		return { ...track, voice: { ...track.voice, params } };
	});
}
