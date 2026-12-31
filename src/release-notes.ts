// Purpose: cut a song at one moment as if every key were let go, to hear how it rings out. LLM-built.

import { PPQ } from "./kernel.ts";
import { findVoiceModule } from "./modules/registry.ts";
import type { Project, ProjectNote, ProjectTrack } from "./project.ts";
import { resolveTrackPattern } from "./project.ts";

/** Ticks a note lasts when its key is let go at `tick`. Sounds without an envelope of their own fade before a note ends. */
function lengthOf(note: ProjectNote, { voice }: ProjectTrack, tick: number, tempo: number): number {
	const ringsAfter = voice.moduleId === "sf2" || findVoiceModule(voice.moduleId)?.ownsEnvelope;
	const release = ringsAfter ? 0 : Math.round(((note.releaseMs ?? 5) * tempo * PPQ) / 60_000);
	return Math.min(note.length, tick - note.start + release);
}

/**
 * The song from up to `before` ticks ahead of `tick` until `after` ticks past it. Held notes are let go at `tick`, later ones
 * are gone. `lead` is where `tick` is in it.
 */
export function releaseNotes(project: Project, tick: number, before: number, after: number): { project: Project; lead: number } {
	const patterns = project.tracks.map((track) => resolveTrackPattern(project, track).notes.filter((n) => n.start < tick));
	const held = patterns.flat().filter((n) => n.start + n.length > tick);
	const from = Math.max(0, held.reduce((least, n) => Math.min(least, n.start), tick - before));
	const tracks = project.tracks.map(({ placements: _, ...track }, i) => ({
		...track,
		pattern: {
			length: tick - from + after,
			notes: patterns[i]!.filter((n) => n.start >= from).map((n) => ({ ...n, start: n.start - from, length: lengthOf(n, track, tick, project.tempo) })),
		},
	}));
	return { project: { ...project, clips: {}, tracks }, lead: tick - from };
}
