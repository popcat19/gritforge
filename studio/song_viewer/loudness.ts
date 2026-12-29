// Purpose: measure how loud each third of a semitone is through a song, small enough to send to a phone. LLM-built.

import { fft } from "../../src/drum-compare.ts";

/** C1 up to just above 16 kHz. */
export const LOW_KEY = 24;
export const KEY_COUNT = 108;
export const STEPS = 3;
export const BANDS = KEY_COUNT * STEPS;
export const FRAMES_PER_SECOND = 40;
const QUIETEST = -72;
const SIZE = 1024;
// Halving the rate doubles what one window hears: about 21, 43, 85 and 171 ms. Longer would blur one kick into the next.
const HALVINGS = 3;
const LONGEST_BELOW = 700;

const hzOf = (key: number) => 440 * 2 ** ((key - 69) / 12);
/** The middle band of each key is the key in tune. */
export const bandAt = (hz: number) => Math.round((69 + 12 * Math.log2(hz / 440) - LOW_KEY) * STEPS) + 1;

const REACH = 15;
const SINC = Array.from({ length: REACH + 1 }, (_, i) => (i ? (Math.sin((Math.PI * i) / 2) / (Math.PI * i)) * (0.5 + 0.5 * Math.cos((Math.PI * i) / (REACH + 1))) : 0.5));

function halve(wave: Float32Array): Float32Array {
	const out = new Float32Array(Math.ceil(wave.length / 2));
	for (let i = 0; i < out.length; i++) {
		let sum = SINC[0]! * wave[2 * i]!;
		for (let j = 1; j <= REACH; j += 2) sum += SINC[j]! * ((wave[2 * i - j] ?? 0) + (wave[2 * i + j] ?? 0));
		out[i] = sum;
	}
	return out;
}

/** One byte per band, lowest first, for each frame in turn. 0 is silent, 255 is a full-scale tone. */
export function loudness(left: Float32Array, right: Float32Array, rate: number): Uint8Array<ArrayBuffer> {
	const waves: Float32Array[] = [left.map((v, i) => (v + right[i]!) / 2)];
	for (let i = 0; i < HALVINGS; i++) waves.push(halve(waves[i]!));
	const bands = Array.from({ length: BANDS }, (_, b) => {
		const key = LOW_KEY + (b - 1) / STEPS, hz = hzOf(key);
		const level = Math.max(0, Math.min(HALVINGS, HALVINGS - Math.floor(Math.log2(hz / LONGEST_BELOW)) - 1));
		const bin = (at: number) => (hzOf(at) * SIZE * 2 ** level) / rate;
		return { level, middle: bin(key), from: Math.ceil(bin(key - 0.5 / STEPS)), to: bin(key + 0.5 / STEPS) };
	});
	const shape = Float64Array.from({ length: SIZE }, (_, i) => (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / SIZE)) * (4 / SIZE));
	const sizes = waves.map(() => new Float64Array(SIZE / 2 + 1));
	const re = new Float64Array(SIZE), im = new Float64Array(SIZE);
	const frames = Math.ceil((left.length / rate) * FRAMES_PER_SECOND);
	const out = new Uint8Array(frames * BANDS);
	for (let f = 0; f < frames; f++) {
		const middle = (f * rate) / FRAMES_PER_SECOND;
		// Two real waves fit in one transform, as its real and imaginary halves.
		for (let w = 0; w < waves.length; w += 2) {
			const a = waves[w]!, b = waves[w + 1]!;
			const startA = Math.round(middle / 2 ** w) - SIZE / 2, startB = Math.round(middle / 2 ** (w + 1)) - SIZE / 2;
			for (let i = 0; i < SIZE; i++) {
				re[i] = (a[startA + i] ?? 0) * shape[i]!;
				im[i] = (b[startB + i] ?? 0) * shape[i]!;
			}
			fft(re, im);
			for (let i = 0; i <= SIZE / 2; i++) {
				const j = (SIZE - i) % SIZE;
				sizes[w]![i] = Math.hypot(re[i]! + re[j]!, im[i]! - im[j]!) / 2;
				sizes[w + 1]![i] = Math.hypot(im[i]! + im[j]!, re[j]! - re[i]!) / 2;
			}
		}
		for (let b = 0; b < BANDS; b++) {
			const band = bands[b]!, size = sizes[band.level]!, near = Math.round(band.middle), part = band.middle - near;
			// Low bands are closer together than the bins, so follow the curve through the three nearest.
			const [under, at, over] = [near - 1, near, near + 1].map((i) => size[i] ?? 0) as [number, number, number];
			let most = Math.max(0, at + (part * (over - under)) / 2 + (part * part * (over + under - 2 * at)) / 2);
			for (let i = band.from; i < band.to; i++) most = Math.max(most, size[i] ?? 0);
			const db = 20 * Math.log10(most + 1e-9);
			out[f * BANDS + b] = Math.max(0, Math.min(255, Math.round(255 * (1 - db / QUIETEST))));
		}
	}
	return out;
}
