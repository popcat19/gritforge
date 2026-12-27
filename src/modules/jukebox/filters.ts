// Purpose: read JukeBox and Slarmoo's Box filters as EQ bands, with the volume the source adds to make up for them.
// Formulas come from Slarmoo's Box, MIT, see LICENSE.md.

import type { EqBand } from "../../project.ts";

/** Gain is linear, for a pass right at its corner. */
export type FilterPoint = { type: EqBand["type"]; hz: number; gain: number };

const TOP_HZ = 8000;
const SOURCE_RATE = 48000;
/** The source never makes a sound more than three times louder to make up for its filters. */
export const MOST_MAKE_UP = 3;

const TYPES: EqBand["type"][] = ["low-pass", "high-pass", "peak"];
// Filters sit on a grid of quarter octaves and half powers of two.
const gridHz = (hz: number) => TOP_HZ * 2 ** ((Math.min(33, Math.max(0, Math.round(Math.log2(hz / TOP_HZ) * 4 + 28))) - 28) / 4);
const gridGain = (gain: number) => 2 ** ((Math.min(14, Math.max(0, Math.round(Math.log2(gain) * 2 + 7))) - 7) / 2);

const positive = (v: unknown, fallback: number) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : fallback);

export function readPoints(points: Record<string, unknown>[]): FilterPoint[] {
	return points.map((p) => ({
		type: TYPES.find((type) => type === p.type) ?? "peak",
		hz: gridHz(positive(p.cutoffHz, 1)),
		gain: gridGain(positive(p.linearGain, 1)),
	}));
}

/** How loud a filter leaves a wave that turns `turn` radians per sample. */
function response(b0: number, a1: number, a2: number, turn: number): number {
	const real = 1 + a1 * Math.cos(turn) + a2 * Math.cos(2 * turn);
	const imaginary = a1 * Math.sin(turn) + a2 * Math.sin(2 * turn);
	return b0 / Math.hypot(real, imaginary);
}

/** The old two-slider filter: `cut` 0 to 10 and `peak` 0 to 7. */
export function readSimple(cut: number, peak: number): FilterPoint {
	const oldHz = TOP_HZ * 2 ** ((cut - 10) / 2);
	const old = Math.min(2 * Math.asin(0.95 / 2), (2 * Math.PI * oldHz) / SOURCE_RATE);
	const g = 2 * Math.sin(old / 2);
	const toHz = (turn: number) => (SOURCE_RATE * turn) / (2 * Math.PI);
	if (peak === 0) {
		const octaves = 3.5;
		const target = old * 2 ** octaves;
		const hz = gridHz(toHz(target / (1 + target / Math.PI)));
		const level = Math.log2(response(g, g - 1, 0, (2 * Math.PI * hz) / SOURCE_RATE));
		return { type: "low-pass", hz, gain: gridGain(2 ** (-octaves + (level + octaves) * 0.82)) };
	}
	const intended = 0.5 / (1 - 0.95 * Math.sqrt(Math.max(0, peak - 1) / 6));
	const inverted = 0.5 / intended;
	const target = old * ((old / ((2 * Math.PI * TOP_HZ) / SOURCE_RATE)) * inverted ** 0.9 + 1);
	const turn = old + (target - old) * inverted;
	const resonance = 1 - 1 / (2 * intended);
	const feedback = resonance + resonance / (1 - g);
	const level = response(g * g, 2 * g + (g - 1) * g * feedback - 2, (g - 1) * (g - g * feedback - 1), turn);
	return { type: "low-pass", hz: toHz(turn), gain: gridGain(level) };
}

/** What the source multiplies the volume by to make up for one filter. */
function makeUp({ type, hz, gain }: FilterPoint): number {
	const power = Math.log2(gain);
	const octave = Math.log2(hz / TOP_HZ);
	if (type === "low-pass") {
		const warped = Math.log2((Math.sqrt(1 + (4 * hz) / TOP_HZ) - 1) / 2);
		return 0.5 ** (0.2 * Math.max(0, power + 1) + Math.min(0, Math.max(-3, 0.595 * warped + 0.35 * Math.min(0, power + 1))));
	}
	if (type === "high-pass") {
		const low = 0.3 * (-octave - Math.log2(TOP_HZ / 125)) + 0.2 * Math.min(0, power + 1);
		return 0.5 ** (0.125 * Math.max(0, power + 1) + Math.min(0, low));
	}
	const loudness = (1 / (1 + ((octave + Math.log2(TOP_HZ / 2000)) / 3) ** 2)) ** 2;
	return 0.5 ** (0.125 * Math.max(0, power) + 0.1 * loudness * Math.min(0, power));
}

export const makeUpAll = (points: FilterPoint[], start = 1) => Math.min(MOST_MAKE_UP, points.reduce((product, p) => product * makeUp(p), start));

const round = (v: number, digits: number) => Number(v.toFixed(digits));

export function toBand({ type, hz, gain }: FilterPoint): EqBand {
	if (type === "peak") return { type, hz: round(hz, 1), db: round(20 * Math.log10(gain), 2) };
	return { type, hz: round(hz, 1), resonance: round(gain, 4) };
}
