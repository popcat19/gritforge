// Purpose: the envelopes of JukeBox and Slarmoo's Box, as curves and as patch parts.
// Formulas come from Slarmoo's Box, MIT, see LICENSE.md.

import type { Part } from "../../patch.ts";

/** Value over a note, by seconds times speed. `punch` is not here, as it ignores its speed. */
export const SHAPES: Record<string, (time: number) => number> = {
	twang: (t) => 1 / (1 + t),
	swell: (t) => 1 - 1 / (1 + t),
	decay: (t) => 2 ** -t,
	linear: (t) => Math.max(0, 1 - t / 16),
	fall: (t) => Math.sqrt(Math.max(0, 1 - t / 2)),
};

/** Values of knobs that end in `Move`. 0 is off. */
export const MOVES = ["off", "twang", "swell", "decay", "punch", "linear", "fall"];

/** Adds an envelope to `parts` under `name`. */
export function addEnvelope(parts: Record<string, Part>, name: string, kind: string, speed: number): string {
	const add = (part: Part) => {
		parts[name] = part;
		return name;
	};
	switch (kind) {
		case "twang":
			return add({ type: "twang", speed });
		case "swell":
			parts[`${name}Rest`] = { type: "twang", speed };
			return add({ type: "mix", inputs: [[1, 1], [`${name}Rest`, -1]] });
		case "decay":
			return add({ type: "fade", start: 1, end: 0, ms: 1000 / (speed * Math.LN2) });
		case "linear": {
			const end = { ms: 16000 / speed, to: 0 };
			return add({ type: "envelope", stages: [{ ms: 0, to: 1 }, end], release: end });
		}
		case "fall": {
			const length = 2000 / speed;
			const times = [0, 0.25, 0.5, 0.75, 0.9, 0.97, 1];
			const stages = times.slice(1).map((t, i) => ({ ms: (t - times[i]!) * length, to: Math.sqrt(1 - t) }));
			return add({ type: "envelope", stages: [{ ms: 0, to: 1 }, ...stages], release: { ms: length, to: 0 } });
		}
		case "punch":
			return add({ type: "envelope", stages: [{ ms: 0, to: 2 }, { ms: 100, to: 1 }], release: { ms: 100, to: 1 } });
		default:
			throw new RangeError(`no envelope named ${kind}`);
	}
}

/** Adds `ratio ^ envelope` to `parts`, which slides a frequency ratio to or from the note. */
export function addRatioMove(parts: Record<string, Part>, name: string, kind: string, speed: number, ratio: number): string {
	const shape = SHAPES[kind];
	if (!shape) throw new RangeError(`${kind} cannot move a ratio`);
	const times = [0, ...Array.from({ length: 60 }, (_, i) => 0.02 * 1.2 ** i)];
	parts[name] = { type: "curve", between: "semitones", points: times.map((t) => [(1000 * t) / speed, ratio ** shape(t)]) };
	return name;
}
