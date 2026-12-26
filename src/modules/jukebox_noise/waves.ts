// Purpose: draw the noise tables of JukeBox and Slarmoo's Box, the same on every run.
// Formulas come from Slarmoo's Box, MIT, see ../jukebox/LICENSE.md.

export type Noise = {
	name: string;
	level: number;
	/** MIDI pitch the source plays its lowest drum row at. */
	base: number;
	/** Semitones up that halve the level, and whether the source softens low notes. */
	halving: number;
	/** Low pass cutoff as a multiple of the read speed. 1024 is wide open. */
	soften: number;
	draw: () => number[];
};

const LENGTH = 32768;

/** A shift register. Its low bit is the noise, and `push` feeds the bits back in. */
function register(push: (shifted: number) => number, value: (bit: number) => number) {
	return () => {
		let bits = 1;
		return Array.from({ length: LENGTH }, () => {
			const out = value(bits & 1);
			const shifted = bits >> 1;
			bits = ((bits + shifted) & 1) === 1 ? push(shifted) : shifted;
			return out;
		});
	};
}

/** The source draws new random numbers on every page load. Here they are fixed. */
function randomly(next: (random: () => number) => () => number) {
	return () => {
		let seed = 0x2f6e2b1;
		const random = () => {
			// Mulberry32.
			seed = (seed + 0x6d2b79f5) | 0;
			let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
			t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
			return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
		};
		const value = next(random);
		return Array.from({ length: LENGTH }, () => value());
	};
}

const signed = (bit: number) => bit * 2 - 1;
const retro = register((b) => b + (1 << 14), signed);
const buzz = register((b) => b + (10 << 2), signed);

type Band = [lowOctave: number, highOctave: number, power: number];

/** Fills octaves of the spectrum with scrambled phases, then turns it into a wave. */
function spectrum(...bands: Band[]) {
	return () => {
		const real = new Float64Array(LENGTH);
		const imag = new Float64Array(LENGTH);
		const signs = retro();
		for (const [low, high, power] of bands) {
			for (let i = 2 ** low; i < Math.min(LENGTH / 2, 2 ** high); i++) {
				const size = 2 ** ((power - 1) * 7 + 1) * power * signs[i]!;
				const radians = 0.61803398875 * i * i * Math.PI * 2;
				real[i] = Math.cos(radians) * size;
				imag[i] = Math.sin(radians) * size;
			}
		}
		transform(real, imag);
		return Array.from(real, (v) => (2 * v) / Math.sqrt(LENGTH));
	};
}

/** In-place fast Fourier transform, forward sign. */
function transform(real: Float64Array, imag: Float64Array) {
	const swap = (a: Float64Array, i: number, j: number) => ([a[i], a[j]] = [a[j]!, a[i]!]);
	for (let i = 1, j = 0; i < real.length; i++) {
		let bit = real.length >> 1;
		for (; j & bit; bit >>= 1) j ^= bit;
		j ^= bit;
		if (i < j) {
			swap(real, i, j);
			swap(imag, i, j);
		}
	}
	for (let size = 2; size <= real.length; size *= 2) {
		for (let k = 0; k < size / 2; k++) {
			const c = Math.cos((2 * Math.PI * k) / size);
			const s = -Math.sin((2 * Math.PI * k) / size);
			for (let a = k; a < real.length; a += size) {
				const b = a + size / 2;
				const re = real[b]! * c - imag[b]! * s;
				const im = real[b]! * s + imag[b]! * c;
				real[b] = real[a]! - re;
				imag[b] = imag[a]! - im;
				real[a] = real[a]! + re;
				imag[a] = imag[a]! + im;
			}
		}
	}
}

const pink = randomly((random) => {
	const b = [0, 0, 0, 0, 0, 0];
	let last = 0;
	const keep = [0.99886, 0.99332, 0.969, 0.8665, 0.55, -0.7616];
	const add = [0.0555179, 0.0750759, 0.153852, 0.3104856, 0.5329522, -0.016898];
	return () => {
		const white = random() * 2 - 1;
		for (const i of b.keys()) b[i] = keep[i]! * b[i]! + white * add[i]!;
		const out = 0.44 * (b.reduce((sum, v) => sum + v, last) + white * 0.5362);
		last = white * 0.115926;
		return out;
	};
});

const brownian = randomly((random) => {
	let last = 0;
	return () => {
		last = (last + 0.02 * (random() * 2 - 1)) / 1.02;
		return last * 14;
	};
});

const hard = { halving: 60, soften: 1024 };
const soft = { halving: 24, soften: 1024 };

/** In the order of the `wave` knob, from 1. Never reorder, songs store the number. */
export const NOISES: Noise[] = [
	{ name: "retro", level: 0.25, base: 69, ...hard, draw: retro },
	{ name: "white", level: 1, base: 69, ...soft, soften: 8, draw: randomly((random) => () => random() * 2 - 1) },
	{ name: "clang", level: 0.4, base: 69, ...hard, draw: register((b) => b + (2 << 14), signed) },
	{ name: "buzz", level: 0.3, base: 69, ...hard, draw: buzz },
	{ name: "hollow", level: 1.5, base: 96, ...soft, soften: 1, draw: spectrum([10, 11, 1], [11, 14, 0.6578]) },
	{ name: "shine", level: 1, base: 69, ...hard, draw: buzz },
	{ name: "deep", level: 1.5, base: 120, ...soft, draw: spectrum([1, 10, 1]) },
	{
		name: "cutter",
		level: 0.005,
		base: 96,
		...hard,
		draw: () => {
			const bits = register((b) => b + (15 << 2), (bit) => bit)();
			const sizes = randomly((random) => () => random() * 14 + 1)();
			return bits.map((bit, i) => bit * 4 * sizes[i]! - 8);
		},
	},
	{ name: "metallic", level: 1, base: 96, ...hard, draw: register((b) => b - (10 << 2), (bit) => bit / 2 - 0.5) },
	// The source writes 8 ^ 2 << 16, which JavaScript reads as 8 ^ (2 << 16).
	{ name: "static", level: 1, base: 96, ...hard, draw: register((b) => b + (8 ^ (2 << 16)), (bit) => bit * 2 - 1.1) },
	{ name: "1-bit white", level: 0.5, base: 74.41, ...hard, draw: randomly((random) => () => Math.round(random())) },
	{ name: "1-bit metallic", level: 0.5, base: 86.41, ...hard, draw: register((b) => b - (10 << 2), (bit) => bit) },
	// The source raises the number to a power that is always 32.
	{ name: "crackling", level: 0.9, base: 69, ...hard, draw: randomly((random) => () => random() ** 32) },
	{ name: "pink", level: 1, base: 69, ...soft, soften: 8, draw: pink },
	{ name: "brownian", level: 1, base: 69, ...soft, soften: 8, draw: brownian },
];

const drawn = new Map<Noise, number[]>();

export function noiseTable(noise: Noise): number[] {
	const table = drawn.get(noise) ?? noise.draw();
	drawn.set(noise, table);
	return table;
}
