// Purpose: load the Rust DSP wasm and expose it as a mono/stereo BlockRenderer, including SoundFont (.sf2) voices and sliced recordings.
// Takes wasm, SoundFont bytes and decoded recordings from the host. Uses only WebAssembly, so it runs in Bun, browsers and AudioWorklets.

import { resolve } from "./modules/voice-module.ts";
import { findEffectModule, findVoiceModule } from "./modules/registry.ts";
import { encodePatch, type Patch } from "./patch.ts";
import { type EqBand, resolveTrackPattern, type Project, type ProjectTrack } from "./project.ts";
import { projectLength, type BlockRenderer } from "./render-project.ts";
import { prepareEvents } from "./render.ts";
import { prepareRecording, type RingKnobs, type Stereo } from "./ring-split.ts";
import { type Event, schedule } from "./schedule.ts";

type Exports = {
	memory: WebAssembly.Memory;
	gf_init: (sampleRate: number, maxBlock: number, total: number) => void;
	gf_sf2_alloc: (len: number) => number;
	gf_sf2_commit: () => number;
	gf_params_ptr: (len: number) => number;
	gf_add_track_params: (kind: number, nParams: number, gain: number, pan: number, nEvents: number) => number;
	gf_moves_ptr: (nMoves: number) => number;
	gf_eq_ptr: (nBands: number) => number;
	gf_add_effect: (nParams: number) => number;
	gf_sample_ptr: (frames: number) => number;
	gf_out_ptr: () => number;
	gf_out_l_ptr: () => number;
	gf_out_r_ptr: () => number;
	gf_process: (blockStart: number, frames: number) => number;
};

const STRIDE = 6;
// Layout is read by dsp/src/moves.rs. Change both together.
const MOVE_STRIDE = 5;
// And by dsp/src/eq.rs.
const BAND_STRIDE = 3;
const BANDS = ["low-pass", "high-pass", "peak"];
const VOICE_SINE = 0;
const VOICE_SAW_LEAD = 1;
const VOICE_FM = 2;
const VOICE_SF2 = 3;
const VOICE_FM_RATIO = 4;
const VOICE_KICK = 5;
const VOICE_FM4 = 6;
const VOICE_PATCH = 7;
const VOICE_SAMPLE = 8;
const VOICE_CHIP = 9;

const wasmVoices = new Map<string, { kind: number; params: string[] }>([
	["sine", { kind: VOICE_SINE, params: [] }],
	["saw-lead", { kind: VOICE_SAW_LEAD, params: ["layers", "spreadCents", "drive"] }],
	["fm", { kind: VOICE_FM, params: ["carrierRatio", "modRatio", "modIndex"] }],
	["fm-ratio", { kind: VOICE_FM_RATIO, params: ["carrierRatio", "modRatio", "modIndex", "modDecayMs", "modSustain"] }],
	["kick", { kind: VOICE_KICK, params: [] }],
	["fm4", { kind: VOICE_FM4, params: [] }],
	["beepbox-chip", { kind: VOICE_CHIP, params: ["waveform", "pulseWidth"] }],
	["slices", { kind: VOICE_SAMPLE, params: [] }],
]);

export function hasWasmVoice(id: string): boolean {
	return id === "sf2" || wasmVoices.has(id) || findVoiceModule(id)?.patch !== undefined;
}

export type TrackSpec = {
	kind: number;
	params: number[];
	gain: number;
	pan: number;
	events: Float64Array;
	moves?: Float64Array;
	eq?: Float64Array;
	/** One encoded patch per effect. */
	effects?: number[][];
	sample?: Stereo;
};

function encodeMoves(events: Event[]): Float64Array {
	return Float64Array.from(
		events.flatMap((e, i) => [
			...(e.bend ?? []).flatMap(({ at, to }) => [i, 0, at, to, 0]),
			...(e.volume ?? []).flatMap(({ at, to }) => [i, 1, at, to, 0]),
			...(e.vibrato ?? []).flatMap(({ at, hz, depth }) => [i, 2, at, hz, depth]),
		]),
	);
}

function encodeEq(bands: EqBand[] = []): Float64Array {
	return Float64Array.from(
		bands.flatMap((b) => [BANDS.indexOf(b.type), b.hz, b.type === "peak" ? b.db : (b.resonance ?? Math.SQRT1_2)]),
	);
}

function encodeEffects({ effects = [] }: ProjectTrack, tempo: number): number[][] {
	return effects.flatMap(({ moduleId, params }) => {
		const effect = findEffectModule(moduleId);
		return effect ? [encodePatch(effect.patch(resolve(effect, params), { beatMs: 60_000 / tempo }))] : [];
	});
}

export type StereoBlockRenderer = BlockRenderer & {
	outL: Float32Array;
	outR: Float32Array;
};

export type WasmSoundFontMap = Record<string, Uint8Array>;
export type SampleMap = Record<string, Stereo>;

export function trackSpecs(
	p: Project,
	sampleRate: number,
	sfIdByName: Record<string, number> = {},
	samples: SampleMap = {},
): TrackSpec[] {
	return p.tracks.flatMap((t) => {
		const gain = t.gain ?? 1;
		const pan = t.pan ?? 0;
		const eq = encodeEq(t.eq);
		const effects = encodeEffects(t, p.tempo);
		const scheduled = schedule(resolveTrackPattern(p, t), p.tempo, sampleRate);
		const prepared = prepareEvents(scheduled, sampleRate);

		if (t.voice.moduleId === "sf2") {
			const sfKey = t.soundfont;
			if (!sfKey) throw new RangeError("sf2 track requires a soundfont id");
			const sfId = sfIdByName[sfKey];
			if (sfId === undefined) throw new RangeError(`soundfont "${sfKey}" was not supplied to wasm renderer`);
			const bank = t.voice.params.bank ?? 0;
			const preset = t.voice.params.preset ?? 0;
			const channel = t.voice.params.channel ?? 0;
			const events = new Float64Array(scheduled.length * STRIDE);
			scheduled.forEach((ev, i) => {
				const pr = prepared[i]!;
				// For SF2 voices, slot 2 carries integer MIDI pitch rather than Hz.
				events.set([pr.start, pr.end, ev.pitch, pr.vel, pr.atk, pr.rel], i * STRIDE);
			});
			return { kind: VOICE_SF2, params: [sfId, bank, preset, channel], gain, pan, events, moves: encodeMoves(scheduled), eq, effects };
		}

		const m = findVoiceModule(t.voice.moduleId);
		if (!m) return [];
		const v = resolve(m, t.voice.params);
		const moves = encodeMoves(scheduled);
		if (m.id === "slices") {
			const sound = t.sample === undefined ? undefined : samples[t.sample];
			if (!sound) throw new RangeError(t.sample === undefined ? "a slices track needs a sample id" : `sample "${t.sample}" was not supplied`);
			const events = Float64Array.from(
				scheduled.flatMap((e, i) => {
					const { start, end, vel, atk, rel } = prepared[i]!;
					const slice = Math.round(e.pitch);
					// Without times of its own a note is crossfaded with its neighbours.
					return [start, end, e.reverse ? -1 - slice : slice, vel, e.attackMs === undefined ? Infinity : atk, e.releaseMs === undefined ? Infinity : rel];
				}),
			);
			const sample = prepareRecording(sound, v as RingKnobs, sampleRate);
			return { kind: VOICE_SAMPLE, params: [p.samples?.[t.sample!]?.slices ?? 1], gain, pan, events, moves, eq, effects, sample };
		}
		const voice = wasmVoices.get(m.id);
		if (!voice && !m.patch) throw new RangeError(`no wasm voice for ${m.id}`);
		const events = new Float64Array(prepared.length * STRIDE);
		prepared.forEach((e, i) => {
			// A sound with its own envelope rings out unless the note says when it must be silent.
			const release = m.ownsEnvelope && scheduled[i]!.releaseMs === undefined ? Number.POSITIVE_INFINITY : e.rel;
			events.set([e.start, e.end, e.freq, e.vel, e.atk, release], i * STRIDE);
		});
		if (m.patch) return { kind: VOICE_PATCH, params: encodePatch(m.patch(v)), gain, pan, events, moves, eq, effects };
		return { kind: voice!.kind, params: voice!.params.map((id) => v[id]!), gain, pan, events, moves, eq, effects };
	});
}

/** Hands a sound bank to the engine. Below 0 when the engine cannot read it. */
function giveSoundFont(x: Exports, bytes: Uint8Array): number {
	const ptr = x.gf_sf2_alloc(bytes.length);
	new Uint8Array(x.memory.buffer, ptr, bytes.length).set(bytes);
	return x.gf_sf2_commit();
}

export async function readsSoundFont(wasm: Uint8Array, bytes: Uint8Array): Promise<boolean> {
	const { instance } = await WebAssembly.instantiate(wasm);
	const x = instance.exports as unknown as Exports;
	x.gf_init(48000, 128, 128);
	return giveSoundFont(x, bytes) >= 0;
}

/** `after` is how many samples past the end can still be heard. */
export async function createWasmRenderer(
	wasm: Uint8Array,
	p: Project,
	sampleRate: number,
	maxBlock: number,
	soundfonts: WasmSoundFontMap = {},
	samples: SampleMap = {},
	after = 0,
): Promise<StereoBlockRenderer> {
	const { instance } = await WebAssembly.instantiate(wasm);
	const x = instance.exports as unknown as Exports;
	const totalSamples = projectLength(p, sampleRate);
	x.gf_init(sampleRate, maxBlock, totalSamples + after);

	const sfIdByName: Record<string, number> = {};
	for (const id of Object.keys(soundfonts).sort()) {
		const sfId = giveSoundFont(x, soundfonts[id]!);
		if (sfId < 0) throw new Error(`failed to parse soundfont "${id}", convert it with: bun run import <that file> <new.sf2>`);
		sfIdByName[id] = sfId;
	}

	for (const t of trackSpecs(p, sampleRate, sfIdByName, samples)) {
		if (t.params.length > 0) {
			const pPtr = x.gf_params_ptr(t.params.length);
			new Float64Array(x.memory.buffer, pPtr, t.params.length).set(t.params);
		}
		const ptr = x.gf_add_track_params(t.kind, t.params.length, t.gain, t.pan, t.events.length / STRIDE);
		if (ptr === 0) throw new RangeError("the engine refused a track's patch, check its values and loops");
		new Float64Array(x.memory.buffer, ptr, t.events.length).set(t.events);
		if (t.sample) {
			const { left, right } = t.sample;
			const at = x.gf_sample_ptr(left.length);
			const data = new Float32Array(x.memory.buffer, at, 2 * left.length);
			data.set(left);
			data.set(right, left.length);
		}
		if (t.moves?.length) {
			const at = x.gf_moves_ptr(t.moves.length / MOVE_STRIDE);
			new Float64Array(x.memory.buffer, at, t.moves.length).set(t.moves);
		}
		if (t.eq?.length) {
			const at = x.gf_eq_ptr(t.eq.length / BAND_STRIDE);
			new Float64Array(x.memory.buffer, at, t.eq.length).set(t.eq);
		}
		for (const effect of t.effects ?? []) {
			const at = x.gf_params_ptr(effect.length);
			new Float64Array(x.memory.buffer, at, effect.length).set(effect);
			if (x.gf_add_effect(effect.length) === 0) throw new RangeError("the engine refused an effect's patch, check its values and loops");
		}
	}
	// The first call allocates note pools and schedules, which can move memory.
	x.gf_process(0, 0);
	// Setup is done, memory no longer grows, so output views stay valid.
	const out = new Float32Array(x.memory.buffer, x.gf_out_ptr(), maxBlock);
	const outL = new Float32Array(x.memory.buffer, x.gf_out_l_ptr(), maxBlock);
	const outR = new Float32Array(x.memory.buffer, x.gf_out_r_ptr(), maxBlock);
	const process = (blockStart: number, frames: number) => {
		if (frames > maxBlock) throw new RangeError(`block ${frames} exceeds maxBlock ${maxBlock}`);
		return x.gf_process(blockStart, frames);
	};
	return { totalSamples, out, outL, outR, process };
}

export async function renderProjectWasmStereo(
	wasm: Uint8Array,
	p: Project,
	sampleRate: number,
	soundfonts: WasmSoundFontMap = {},
	blockSize = 256,
	samples: SampleMap = {},
): Promise<{ left: Float32Array; right: Float32Array }> {
	const r = await createWasmRenderer(wasm, p, sampleRate, blockSize, soundfonts, samples);
	const left = new Float32Array(r.totalSamples);
	const right = new Float32Array(r.totalSamples);
	for (let s = 0; s < r.totalSamples; s += blockSize) {
		const n = r.process(s, Math.min(blockSize, r.totalSamples - s));
		left.set(r.outL.subarray(0, n), s);
		right.set(r.outR.subarray(0, n), s);
	}
	return { left, right };
}

/** Plays one note of a patch, again and again without reloading the engine. The note starts after `leadIn` frames. */
export async function createPatchPlayer(wasm: Uint8Array, sampleRate: number, leadIn = 0): Promise<(patch: Patch, frames: number) => Float32Array> {
	const { instance } = await WebAssembly.instantiate(wasm);
	const x = instance.exports as unknown as Exports;
	const BLOCK = 256;
	return (patch, frames) => {
		x.gf_init(sampleRate, BLOCK, frames);
		const params = encodePatch(patch);
		new Float64Array(x.memory.buffer, x.gf_params_ptr(params.length), params.length).set(params);
		const ptr = x.gf_add_track_params(VOICE_PATCH, params.length, 1, 0, 1);
		if (ptr === 0) throw new RangeError("the engine refused the patch, check its values and loops");
		new Float64Array(x.memory.buffer, ptr, STRIDE).set([leadIn, frames + sampleRate, 200, 1, 0, Number.POSITIVE_INFINITY]);
		x.gf_process(0, 0);
		const out = new Float32Array(frames);
		for (let s = 0; s < frames; s += BLOCK) {
			const n = x.gf_process(s, Math.min(BLOCK, frames - s));
			out.set(new Float32Array(x.memory.buffer, x.gf_out_ptr(), n), s);
		}
		return out;
	};
}
