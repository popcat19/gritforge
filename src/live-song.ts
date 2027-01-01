// Purpose: make any moment of an opened song on demand, without rendering what comes before. LLM-built.

import { createWasmRenderer, hasWasmVoice } from "./dsp-wasm.ts";
import type { LiveSong } from "./live-player.ts";
import { findVoiceModule } from "./modules/registry.ts";
import { createBlockRenderer } from "./render-project.ts";
import { prepareRecordings } from "./ring-background.ts";
import type { Song } from "./song-file.ts";

/** `most` is the largest number of frames asked for at once. */
export async function createLiveSong({ project, stereo, soundfonts, samples }: Song, engine: () => Uint8Array, rate: number, most: number): Promise<LiveSong> {
	const { tempo } = project;
	if (project.tracks.some(({ voice: { moduleId } }) => findVoiceModule(moduleId) && !hasWasmVoice(moduleId))) {
		const mono = createBlockRenderer(project, rate, most);
		const render = (start: number, frames: number) => {
			mono.process(start, frames);
			return { left: mono.out, right: mono.out };
		};
		return { totalSamples: mono.totalSamples, tempo, render };
	}
	await prepareRecordings(project, samples, rate);
	const made = await createWasmRenderer(engine(), project, rate, most, soundfonts, samples);
	const render = (start: number, frames: number) => {
		made.process(start, frames);
		return stereo ? { left: made.outL, right: made.outR } : { left: made.out, right: made.out };
	};
	return { totalSamples: made.totalSamples, tempo, render };
}
