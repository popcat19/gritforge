// Purpose: filters that move while a JukeBox or Slarmoo's Box note plays, as parts of its patch.
// Formulas come from Slarmoo's Box, MIT, see LICENSE.md.

import type { Input, Part } from "../../patch.ts";
import { addEnvelope } from "./envelopes.ts";

/** Most filters one sound can move. */
export const MOVING_FILTERS = 3;
/** Values of `filter1` and so on. 0 is off. */
export const FILTER_TYPES = ["off", "low-pass", "high-pass", "peak"];

/** Each is a knob, as in `filterTwang`. */
export const FILTER_ENVELOPES = ["twang", "swell", "decay", "punch", "fall"];

/** Adds the filters in `v` after `input`. Returns the part to listen to. */
export function addNoteFilters(parts: Record<string, Part>, input: string, v: Record<string, number>): string {
	const used = Array.from({ length: MOVING_FILTERS }, (_, i) => i + 1).filter((n) => v[`filter${n}`]! > 0);
	if (used.length === 0) return input;

	const moves: Input[] = [];
	for (const kind of FILTER_ENVELOPES) {
		const name = `filter${kind[0]!.toUpperCase()}${kind.slice(1)}`;
		if (v[name]! > 0) moves.push(addEnvelope(parts, name, kind, v[name]!));
	}
	if (moves.length > 0 && v.filterFloor! > 0) {
		// The floor counts for all of them together.
		moves.slice(1).forEach((by, i) => {
			parts[`filterMoves${i}`] = { type: "mix", inputs: [[moves[0]!, by]] };
			moves[0] = `filterMoves${i}`;
		});
		parts.filterAboveFloor = { type: "mix", inputs: [[v.filterFloor!, 1], [moves[0]!, 1 - v.filterFloor!]] };
		moves.splice(0, moves.length, "filterAboveFloor");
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
