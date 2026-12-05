// Purpose: serializable project schema and immutable project edits. LLM-built.

import { getVoiceModule } from "./modules/builtin-voices.ts";
import { normalizeParamValue } from "./modules/voice-module.ts";
import { addNote, removeNote, type Note, type Pattern } from "./pattern.ts";

export type ProjectVoice = {
	moduleId: string;
	params: Record<string, number>;
};

export type ProjectNote = Note;
export type ProjectPattern = Pattern;

export type ProjectTrack = {
	voice: ProjectVoice;
	pattern: ProjectPattern;
};

export type Project = {
	format: "gritforge-project";
	version: 1;
	tempo: number;
	tracks: ProjectTrack[];
};

export function emptyProject(tempo = 120): Project {
	return { format: "gritforge-project", version: 1, tempo, tracks: [] };
}

export function addTrack(p: Project, t: ProjectTrack): Project {
	return { ...p, tracks: [...p.tracks, t] };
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
	return updateTrack(p, trackIndex, (track) => ({ ...track, pattern: addNote(track.pattern, { ...note }) }));
}

export function removeTrackNote(p: Project, trackIndex: number, noteIndex: number): Project {
	return updateTrack(p, trackIndex, (track) => {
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
