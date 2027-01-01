// Purpose: a song with one note of one track, to hear what a key sounds like. LLM-built.

import { PPQ } from "./kernel.ts";
import { type Project, type ProjectNote, resolveTrackPattern } from "./project.ts";

/** Half a second of `pitch`, as loud as the loudest note of the track, and room to ring. Nothing when there is no such track. */
export function oneNote(project: Project, index: number, pitch: number): Project | undefined {
	const track = project.tracks[index];
	if (!track) return undefined;
	const like: Partial<ProjectNote> = resolveTrackPattern(project, track).notes.reduce<ProjectNote | undefined>((most, n) => (!most || (n.velocity ?? 1) > (most.velocity ?? 1) ? n : most), undefined) ?? {}, { placements: _, ...rest } = track;
	const length = Math.round((project.tempo * PPQ) / 120), note: ProjectNote = { start: 0, length, pitch };
	for (const key of ["velocity", "attackMs", "releaseMs"] as const) if (like[key] !== undefined) note[key] = like[key];
	return { ...project, tracks: [{ ...rest, pattern: { length: 3 * length, notes: [note] } }] };
}
