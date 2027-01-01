import { PPQ, secondsToSample, ticksToSeconds } from "./kernel.ts";
import { findVoiceModule } from "./modules/registry.ts";
import { instantiate } from "./modules/voice-module.ts";
import { hasMoves } from "./pattern.ts";
import { resolveTrackPattern, type Project } from "./project.ts";
import { prepareEvents, renderInto, type PreparedEvent } from "./render.ts";
import { schedule } from "./schedule.ts";
import type { Voice } from "./voice.ts";

export function projectLength(p: Project, sampleRate: number): number {
	const duration = Math.max(
		0,
		...p.tracks.map((t) => secondsToSample(ticksToSeconds(resolveTrackPattern(p, t).length, PPQ, p.tempo), sampleRate)),
	);
	return Math.round(duration);
}

type PreparedTrack = { voice: Voice; events: PreparedEvent[] };

function prepareTracks(p: Project, sampleRate: number): PreparedTrack[] {
	return p.tracks.flatMap((track) => {
		const module = findVoiceModule(track.voice.moduleId);
		if (!module) return [];
		const pattern = resolveTrackPattern(p, track);
		if (pattern.notes.some(hasMoves)) throw new RangeError("only the Rust engine plays bend, volume and vibrato lines");
		if (track.eq?.length) throw new RangeError("only the Rust engine plays an eq");
		if (track.effects?.length) throw new RangeError("only the Rust engine plays effects");
		const events = prepareEvents(schedule(pattern, p.tempo, sampleRate), sampleRate);
		return [{ voice: instantiate(module, track.voice.params), events }];
	});
}

export type BlockRenderer = {
	/** The length of the song, without what may ring after it. */
	totalSamples: number;
	out: Float32Array;
	process: (blockStart: number, frames: number) => number;
};

// All allocation happens here. process() only writes into the two preallocated buffers.
/** `after` is how many samples past the end can still be heard. */
export function createBlockRenderer(p: Project, sampleRate: number, maxBlock: number, after = 0): BlockRenderer {
	const tracks = prepareTracks(p, sampleRate);
	const totalSamples = projectLength(p, sampleRate);
	const out = new Float32Array(maxBlock);
	const scratch = new Float32Array(maxBlock);
	const process = (blockStart: number, frames: number) => {
		if (frames > maxBlock) throw new RangeError(`block ${frames} exceeds maxBlock ${maxBlock}`);
		out.fill(0, 0, frames);
		for (let t = 0; t < tracks.length; t++) {
			const tr = tracks[t]!;
			scratch.fill(0, 0, frames);
			renderInto(scratch, blockStart, tr.events, totalSamples + after, sampleRate, tr.voice, { frames });
			for (let i = 0; i < frames; i++) out[i] += scratch[i]!;
		}
		return frames;
	};
	return { totalSamples, out, process };
}

export function renderProject(p: Project, sampleRate: number): Float32Array {
	const r = createBlockRenderer(p, sampleRate, Math.max(1, projectLength(p, sampleRate)));
	const n = r.process(0, r.totalSamples);
	return r.out.slice(0, n);
}
