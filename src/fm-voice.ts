import type { Voice } from "./voice.ts";

export function fm(carrierFreq: number, modFreq: number, modIndex: number): Voice {
	return (f, i, sr) => {
		const t = i / sr;
		const mod = modIndex * Math.sin(2 * Math.PI * modFreq * t);
		return Math.sin(2 * Math.PI * carrierFreq * f * t + mod);
	};
}

export function fmRatio(carrierRatio: number, modRatio: number, modIndex: number, decayMs: number, sustain: number): Voice {
	return (f, i, sr) => {
		const t = i / sr;
		const phase = 2 * Math.PI * f * t;
		const index = modIndex * (sustain + (1 - sustain) * Math.exp((-1000 * t) / decayMs));
		return Math.sin(carrierRatio * phase + index * Math.sin(modRatio * phase));
	};
}
