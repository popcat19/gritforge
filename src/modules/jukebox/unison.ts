// Purpose: play a JukeBox or Slarmoo's Box note with several voices side by side.
// The table comes from JukeBox, MIT, see LICENSE.md.

import type { Input, Part } from "../../patch.ts";

type Unison = { voices: number; spread: number; offset: number; level: number; sign: number };

const UNISONS: Record<string, [voices: number, spread: number, offset: number, level: number, sign: number]> = {
	none: [1, 0, 0, 1.4, 1],
	shimmer: [2, 0.018, 0, 0.8, 1],
	hum: [2, 0.045, 0, 1, 1],
	"honky tonk": [2, 0.09, 0, 1, 1],
	dissonant: [2, 0.25, 0, 0.9, 1],
	piano: [2, 0.01, 0, 1, 0.7],
	spinner: [2, 0.02, 0, 1, 1],
	recurve: [2, 0.005, 0, 1, 1],
	vary: [2, 0.002, 0, 0.85, 1.6],
	bowed: [2, 0.02, 0, 1, -1],
	hold: [2, 0.003, 0, 0.8, -2.5],
	chorus: [9, 0.22, 0, 0.15, 1],
	bow: [9, 0.006, 0, 0.15, 0.5],
	octave: [2, 6, 6, 0.8, 1],
	"double octave": [3, 12, 0, 0.63, 1],
	"triple octave": [4, 18, 6, 0.5, 1],
	"weird octave": [2, 5.85, 5.85, 0.75, 1],
	fluctuate: [2, 12, 0, 1, 1],
	fifth: [2, 3.5, 3.5, 0.9, 1],
	"alternate fifth": [2, 2.5, -2.5, 0.9, 1],
	"lone fifth": [1, 0, 7, 1.4, 1],
	fourth: [2, 4, 4, 0.95, 1],
	fourths: [2, 4, 4, 0.95, 1],
	warbled: [2, 0.25, 0.05, 0.9, -0.8],
	"hecking gosh": [2, 6.25, -6, 0.8, -0.7],
	detune: [1, 0, 0.25, 1, 1],
	rising: [2, 1, 0.7, 0.95, 1],
	vibrate: [2, 3.5, 7, 0.975, 1],
	bass: [1, 0, -7, 1, 1],
	dirty: [2, 0, 0.1, 0.975, 1],
	stationary: [2, 3.5, 0, 0.9, 1],
	voiced: [2, 9.5, 0, 1, 1],
	inject: [2, 6, 0.4, 1, 1],
	askewed: [2, 0, 0.42, 0.7, 1],
	resonance: [2, 0.0025, 0.1, 0.8, -1.5],
	augmented: [4, 6, 6, 0.5, 1],
	diminished: [5, 6, 6, 0.4, 1],
	block: [9, 6, 6, 0.15, 0.8],
	extraterrestrial: [6, 15.2, -6, 0.35, 0.7],
	broke: [2, 0, -0.3, 0.8, 1],
	thin: [1, 0, 50, 1, 1],
	FART: [2, 13, -5, 1, -3],
};

const MOST_VOICES = 9;
const LONE_LEVEL = 1.4;

/** Reads the setting of an instrument. `undefined` when its name is unknown. */
export function readUnison(instrument: Record<string, unknown>): Unison | undefined {
	const [voices, spread, offset, level, sign] = UNISONS[String(instrument.unison ?? "none")] ?? (instrument.unison === "custom" ? UNISONS.none! : []);
	if (voices === undefined) return undefined;
	const own = (key: string, value: number) => (typeof instrument[key] === "number" && Number.isFinite(instrument[key]) ? instrument[key] : value);
	return {
		voices: Math.min(MOST_VOICES, Math.max(1, Math.round(own("unisonVoices", voices)))),
		spread: own("unisonSpread", spread!),
		offset: own("unisonOffset", offset!),
		level: own("unisonExpression", level!),
		sign: own("unisonSign", sign!),
	};
}

export const unisonParams = ({ voices, spread, offset, sign }: Unison) => ({ voices, spread, offset, sign });

/** How much louder the source plays this than `addVoices` does. A lone voice counts twice there. */
export const unisonGain = ({ voices, level, sign }: Unison) =>
	(level / LONE_LEVEL) * (voices === 1 ? (1 + sign) / 2 : voices ** 2 / 2);

/** Adds one sound per voice and their average, so more voices are not louder. `voice` gets the pitch as a ratio. */
export function addVoices(parts: Record<string, Part>, v: Record<string, number>, voice: (ratio: number, n: number) => [Input, number][]): string {
	const count = v.voices!;
	const voices = Array.from({ length: count }, (_, n) => {
		const semitones = v.offset! + v.spread! * (count === 1 ? 1 : 1 - (2 * n) / (count - 1));
		const level = (n === 0 ? 1 : v.sign!) / count;
		return voice(2 ** (semitones / 12), n).map(([input, gain]): [Input, Input] => [input, gain * level]);
	});
	parts.voices = { type: "mix", inputs: voices.flat() };
	return "voices";
}
