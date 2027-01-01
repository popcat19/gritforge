// Purpose: make any moment of an opened song on demand, without rendering what comes before. LLM-built.

import { createWasmRenderer, hasWasmVoice } from "./dsp-wasm.ts";
import type { LiveSong } from "./live-player.ts";
import { findVoiceModule } from "./modules/registry.ts";
import { resolveTrackPattern, type Project } from "./project.ts";
import { createBlockRenderer } from "./render-project.ts";
import { prepareRecordings } from "./ring-background.ts";
import type { Song } from "./song-file.ts";

/** Notes that start after the end are never part of the song, so they must not be heard once it is played past its end. */
function endNotes(project: Project): Project {
	const patterns = project.tracks.map((track) => resolveTrackPattern(project, track)), end = Math.max(0, ...patterns.map((p) => p.length));
	// An empty note keeps its place, because noise is numbered by note.
	const notes = (i: number) => patterns[i]!.notes.map((n) => (n.start < end ? n : { ...n, length: 0 }));
	return { ...project, tracks: project.tracks.map(({ placements: _, ...track }, i) => ({ ...track, pattern: { length: patterns[i]!.length, notes: notes(i) } })) };
}

/** `most` is the largest number of frames asked for at once, `after` how many past the end can still be heard. */
export async function createLiveSong({ project: written, stereo, soundfonts, samples }: Song, engine: () => Uint8Array, rate: number, most: number, after = 0): Promise<LiveSong> {
	const project = after > 0 ? endNotes(written) : written, { tempo } = project;
	if (project.tracks.some(({ voice: { moduleId } }) => findVoiceModule(moduleId) && !hasWasmVoice(moduleId))) {
		const mono = createBlockRenderer(project, rate, most, after);
		const render = (start: number, frames: number) => {
			mono.process(start, frames);
			return { left: mono.out, right: mono.out };
		};
		return { totalSamples: mono.totalSamples, tempo, render };
	}
	await prepareRecordings(project, samples, rate);
	const made = await createWasmRenderer(engine(), project, rate, most, soundfonts, samples, after);
	const render = (start: number, frames: number) => {
		made.process(start, frames);
		return stereo ? { left: made.outL, right: made.outR } : { left: made.out, right: made.out };
	};
	return { totalSamples: made.totalSamples, tempo, render };
}
