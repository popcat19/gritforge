// Purpose: measure how loud each part of the spectrum is through a song, small enough to send to a phone. LLM-built.

import { spectrum } from "../../src/drum-compare.ts";

export const BANDS = 64;
export const FRAMES_PER_SECOND = 20;
const LOW = 40, HIGH = 16000;
const QUIETEST = -72;
const SIZE = 4096;

export const bandAt = (hz: number) => Math.floor((BANDS * Math.log(hz / LOW)) / Math.log(HIGH / LOW));

/** One byte per band, lowest first, for each frame in turn. 0 is silent, 255 is a full-scale tone. */
export function loudness(left: Float32Array, right: Float32Array, rate: number): Uint8Array<ArrayBuffer> {
	const mid = left.map((v, i) => (v + right[i]!) / 2);
	const edges = Array.from({ length: BANDS + 1 }, (_, b) => (LOW * (HIGH / LOW) ** (b / BANDS) * SIZE) / rate);
	const frames = Math.ceil((mid.length / rate) * FRAMES_PER_SECOND);
	const out = new Uint8Array(frames * BANDS);
	for (let f = 0; f < frames; f++) {
		const middle = Math.round((f * rate) / FRAMES_PER_SECOND);
		const sizes = spectrum(mid, middle - SIZE / 2, SIZE, SIZE);
		for (let b = 0; b < BANDS; b++) {
			const from = Math.floor(edges[b]!), to = Math.max(from + 1, Math.floor(edges[b + 1]!));
			let most = 0;
			for (let i = from; i < to; i++) most = Math.max(most, sizes[i]!);
			const db = 20 * Math.log10(most + 1e-9);
			out[f * BANDS + b] = Math.max(0, Math.min(255, Math.round(255 * (1 - db / QUIETEST))));
		}
	}
	return out;
}
