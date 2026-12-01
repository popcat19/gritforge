// Purpose: serializable project schema and immutable project edits. LLM-built.

import { getVoiceModule } from "./modules/builtin-voices.ts";
import { normalizeParamValue } from "./modules/voice-module.ts";
import { addNote, removeNote, type Note, type Pattern } from "./pattern.ts";

export type ProjectVoice = {
	moduleId: string;
	params: Record<string, number>;
};

export type ProjectSoundFont = {
	path: string;
	sha256?: string;
};

export type ProjectNote = Note;
export type ProjectPattern = Pattern;

export type ProjectClipPlacement = {
	clip: string;
	at: number;
};

export type ProjectTrack = {
	name?: string;
	gain?: number;
	pan?: number;
	soundfont?: string;
	voice: ProjectVoice;
	pattern?: ProjectPattern;
	placements?: ProjectClipPlacement[];
	unknownNodes?: string[];
};

export type Project = {
	format: "gritforge-project";
	version: 1;
	tempo: number;
	soundfonts?: Record<string, ProjectSoundFont>;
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
