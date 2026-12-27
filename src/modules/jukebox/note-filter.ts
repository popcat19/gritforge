// Purpose: filters that move while a JukeBox or Slarmoo's Box note plays, as parts of its patch.
// Formulas come from Slarmoo's Box, MIT, see LICENSE.md.

import type { Input, Part } from "../../patch.ts";

/** Most filters one sound can move. */
export const MOVING_FILTERS = 3;
/** Values of `filter1` and so on. 0 is off. */
export const FILTER_TYPES = ["off", "low-pass", "high-pass", "peak"];

/** Adds the filters in `v` after `input`. Returns the part to listen to. */
export function addNoteFilters(parts: Record<string, Part>, input: string, v: Record<string, number>): string {
	const used = Array.from({ length: MOVING_FILTERS }, (_, i) => i + 1).filter((n) => v[`filter${n}`]! > 0);
	if (used.length === 0) return input;

	const moves: Input[] = [];
	const move = (name: string, part: Part) => {
		parts[name] = part;
		moves.push(name);
	};
	if (v.filterTwang! > 0) move("filterTwang", { type: "twang", speed: v.filterTwang! });
	if (v.filterSwell! > 0) {
		parts.filterFall = { type: "twang", speed: v.filterSwell! };
		move("filterSwell", { type: "mix", inputs: [[1, 1], ["filterFall", -1]] });
	}
	if (v.filterDecay! > 0) move("filterDecay", { type: "fade", start: 1, end: 0, ms: 1000 / (v.filterDecay! * Math.LN2) });
	if (v.filterPunch! > 0) {
		move("filterPunch", { type: "envelope", stages: [{ ms: 0, to: 2 }, { ms: 100, to: 1 }], release: { ms: 100, to: 1 } });
	}

	let heard = input;
	for (const n of used) {
		let hz: Input = v[`filter${n}Hz`]!;
		for (const [i, by] of moves.entries()) {
			parts[`filter${n}Move${i + 1}`] = { type: "mix", inputs: [[hz, by]] };
			hz = `filter${n}Move${i + 1}`;
		}
		const gain = v[`filter${n}Gain`]!;
		const type = FILTER_TYPES[v[`filter${n}`]!];
		const name = `filter${n}`;
		if (type === "peak") {
			parts[`${name}Band`] = { type: "filter", pass: "band", input: heard, hz, resonance: Math.max(1, gain) };
			parts[name] = { type: "mix", inputs: [[heard, 1], [`${name}Band`, gain - 1]] };
		} else {
			parts[name] = { type: "filter", pass: type === "low-pass" ? "low" : "high", input: heard, hz, resonance: gain };
		}
		heard = name;
	}
	return heard;
}
