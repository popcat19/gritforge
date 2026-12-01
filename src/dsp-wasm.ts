// Purpose: load the Rust DSP wasm and expose it as a BlockRenderer, same shape as createBlockRenderer.
// Takes wasm bytes from the host. Uses only the WebAssembly global, so it runs in Bun, browsers and AudioWorklets.

import { resolve } from "./modules/voice-module.ts";
import { voiceModules } from "./modules/builtin-voices.ts";
import { resolveTrackPattern, type Project } from "./project.ts";
import { projectLength, type BlockRenderer } from "./render-project.ts";
import { prepareEvents } from "./render.ts";
import { schedule } from "./schedule.ts";

type Exports = {
	memory: WebAssembly.Memory;
	gf_init: (sampleRate: number, maxBlock: number, total: number) => void;
	gf_add_track: (kind: number, a: number, b: number, c: number, nEvents: number) => number;
	gf_out_ptr: () => number;
	gf_process: (blockStart: number, frames: number) => number;
};

const STRIDE = 6;

export type TrackSpec = { kind: number; a: number; b: number; c: number; events: Float64Array };

export function trackSpecs(p: Project, sampleRate: number): TrackSpec[] {
	return p.tracks.map((t) => {
		const m = voiceModules.find((v) => v.id === t.voice.moduleId);
		if (!m) throw new RangeError(`unknown module ${t.voice.moduleId}`);
		const v = resolve(m, t.voice.params);
		const [kind, a, b, c] =
			m.id === "sine" ? [0, 0, 0, 0]
			: m.id === "saw-lead" ? [1, v.layers!, v.spreadCents!, v.drive!]
			: m.id === "fm" ? [2, v.carrierRatio!, v.modRatio!, v.modIndex!]
			: (() => { throw new RangeError(`no wasm voice for ${m.id}`); })();
		const prepared = prepareEvents(schedule(resolveTrackPattern(p, t), p.tempo, sampleRate), sampleRate);
		const events = new Float64Array(prepared.length * STRIDE);
		prepared.forEach((e, i) => events.set([e.start, e.end, e.freq, e.vel, e.atk, e.rel], i * STRIDE));
		return { kind, a, b, c, events };
	});
}

export async function createWasmRenderer(wasm: Uint8Array, p: Project, sampleRate: number, maxBlock: number): Promise<BlockRenderer> {
	const { instance } = await WebAssembly.instantiate(wasm);
	const x = instance.exports as unknown as Exports;
	const totalSamples = projectLength(p, sampleRate);
	x.gf_init(sampleRate, maxBlock, totalSamples);
	for (const t of trackSpecs(p, sampleRate)) {
		const ptr = x.gf_add_track(t.kind, t.a, t.b, t.c, t.events.length / STRIDE);
		new Float64Array(x.memory.buffer, ptr, t.events.length).set(t.events);
	}
	// Setup is done, memory no longer grows, so one view stays valid.
	const out = new Float32Array(x.memory.buffer, x.gf_out_ptr(), maxBlock);
	const process = (blockStart: number, frames: number) => {
		if (frames > maxBlock) throw new RangeError(`block ${frames} exceeds maxBlock ${maxBlock}`);
		return x.gf_process(blockStart, frames);
	};
	return { totalSamples, out, process };
}
