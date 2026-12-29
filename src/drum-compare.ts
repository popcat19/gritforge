// Purpose: measure how far one drum hit sounds from another, in level per band, fine tone and punch.

export type Difference = { loud: number; band: number; tone: number; low: number; punch: number };

export function fft(re: Float64Array, im: Float64Array): void {
	const n = re.length;
	for (let i = 1, j = 0; i < n; i++) {
		let bit = n >> 1;
		for (; j & bit; bit >>= 1) j ^= bit;
		j ^= bit;
		if (i < j) {
			[re[i], re[j]] = [re[j]!, re[i]!];
			[im[i], im[j]] = [im[j]!, im[i]!];
		}
	}
	for (let size = 2; size <= n; size <<= 1) {
		const half = size / 2;
		for (let k = 0; k < half; k++) {
			const angle = (-2 * Math.PI * k) / size, c = Math.cos(angle), s = Math.sin(angle);
			for (let i = k; i < n; i += size) {
				const r = re[i + half]! * c - im[i + half]! * s;
				const q = re[i + half]! * s + im[i + half]! * c;
				re[i + half] = re[i]! - r;
				im[i + half] = im[i]! - q;
				re[i]! += r;
				im[i]! += q;
			}
		}
	}
}

/** Size of each frequency in `length` samples from `start`. A sine of size 1 reads 1. `n` is a power of two. */
export function spectrum(wave: Float32Array, start: number, length: number, n: number): Float64Array {
	const re = new Float64Array(n), im = new Float64Array(n);
	for (let i = 0; i < length; i++) re[i] = (wave[start + i] ?? 0) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / length));
	fft(re, im);
	return Float64Array.from({ length: n / 2 }, (_, i) => (4 * Math.hypot(re[i]!, im[i]!)) / length);
}

export const db = (v: number) => 20 * Math.log10(v);
export const rms = (wave: Float32Array) => Math.sqrt(wave.reduce((sum, v) => sum + v * v, 0) / Math.max(1, wave.length));
const peak = (wave: Float32Array) => wave.reduce((most, v) => Math.max(most, Math.abs(v)), 0);
const punch = (wave: Float32Array) => db((peak(wave) + 1e-9) / (rms(wave) + 1e-9));

// Short windows follow the attack, long ones tell low notes apart.
const SIZES = [
	{ n: 256, hop: 88, count: 12, low: 200 },
	{ n: 1024, hop: 220, count: 26, low: 60 },
	{ n: 2048, hop: 441, count: 44, low: 40 },
];
const HIGH = 16000;

function bands(wave: Float32Array, rate: number): number[][][] {
	return SIZES.map(({ n, hop, count, low }) => {
		const edges = Array.from({ length: count + 1 }, (_, i) => (low * (HIGH / low) ** (i / count) * n) / rate);
		const frames: number[][] = [];
		for (let start = 0; start + n <= wave.length; start += hop) {
			const sizes = spectrum(wave, start, n, n);
			frames.push(Array.from({ length: count }, (_, b) => {
				const from = Math.floor(edges[b]!), to = Math.max(from + 1, Math.floor(edges[b + 1]!));
				let sum = 0;
				for (let i = from; i < to; i++) sum += (sizes[i] ?? 0) ** 2 / 4;
				return sum;
			}));
		}
		return frames;
	});
}

const MOMENTS = [0.02, 0.055, 0.09];
const fine = (wave: Float32Array, rate: number) =>
	MOMENTS.map((t) => spectrum(wave, Math.round(t * rate), Math.round(0.06 * rate), 4096).slice(4, 372).map((v) => db(v + 0.002)));

// The weight of a hit: its first 60 ms, below what the short windows can see.
const LOW_BANDS = [[30, 90], [90, 180], [180, 350]] as const;
function lowEnd(wave: Float32Array, rate: number): number[] {
	const n = 8192, sizes = spectrum(wave, 0, Math.round(0.064 * rate), n);
	return LOW_BANDS.map(([from, to]) => {
		let sum = 1e-6;
		for (let i = Math.ceil((from * n) / rate); i < (to * n) / rate; i++) sum += sizes[i]! ** 2;
		return 10 * Math.log10(sum);
	});
}

/** Compares sounds with `wanted`. `before` is what sounded just before it, and anything quieter than that is not counted. */
export function comparer(wanted: Float32Array, rate: number, before?: Float32Array): (wave: Float32Array) => Difference {
	const target = bands(wanted, rate), targetFine = fine(wanted, rate), targetPunch = punch(wanted), targetLow = lowEnd(wanted, rate);
	const quiet = before && before.length >= 2048 ? bands(before, rate) : undefined;
	const floor = SIZES.map(({ count }, z) =>
		Array.from({ length: count }, (_, b) => 1e-7 + (quiet ? quiet[z]!.reduce((sum, f) => sum + f[b]!, 0) / quiet[z]!.length : 0)));
	return (wave) => {
		const heard = bands(wave, rate);
		let band = 0, loudSum = 0, loudWeight = 0, used = 0;
		target.forEach((frames, z) => {
			if (frames.length === 0) return;
			let sum = 0;
			frames.forEach((frame, t) => frame.forEach((want, b) => {
				const f = floor[z]![b]!;
				const gap = Math.abs(10 * Math.log10((heard[z]![t]![b]! + f) / (want + f)));
				// Loud parts count more, or quiet hiss outvotes the body of the drum.
				const weight = want ** 0.4;
				sum += gap;
				loudSum += weight * gap;
				loudWeight += weight;
			}));
			band += sum / (frames.length * frames[0]!.length);
			used++;
		});
		let tone = 0;
		fine(wave, rate).forEach((frame, t) => frame.forEach((v, i) => (tone += Math.abs(v - targetFine[t]![i]!))));
		return {
			loud: loudSum / (loudWeight || 1),
			band: band / (used || 1),
			tone: tone / (MOMENTS.length * targetFine[0]!.length),
			low: lowEnd(wave, rate).reduce((sum, v, i) => sum + Math.abs(v - targetLow[i]!), 0) / LOW_BANDS.length,
			punch: punch(wave) - targetPunch,
		};
	};
}

export const total = (d: Difference) => d.loud + d.band + 0.5 * d.tone + 0.3 * d.low + 0.15 * Math.abs(d.punch);
