// Purpose: describe the JukeBox and Slarmoo's Box 4-operator FM sound as a patch.
// Wiring tables and level formulas come from Slarmoo's Box, MIT, see LICENSE.md.

import type { Input, Part, Patch } from "../../patch.ts";
import { addEnvelope, addRatioMove, MOVES, SHAPES } from "./envelopes.ts";
import { addNoteFilters } from "./note-filter.ts";
import { ENGINE_GAIN, LEVEL_HZ } from "./tone.ts";
import { addVolume } from "./volume.ts";

type PerOp<T> = [T, T, T, T];

const T1: PerOp<number> = [1, 1, 1, 1];
const T2: PerOp<number> = [1, 2, 2, 2];
const T3: PerOp<number> = [1, 2, 3, 3];

// Carrier count, the carrier each operator is tuned with, and the operators that modulate each one.
const ALGORITHMS: [carriers: number, tunedWith: PerOp<number>, modulatedBy: PerOp<number[]>][] = [
	[1, T1, [[2, 3, 4], [], [], []]],
	[1, T1, [[2, 3], [], [4], []]],
	[1, T1, [[2], [3, 4], [], []]],
	[1, T1, [[2, 3], [4], [4], []]],
	[1, T1, [[2], [3], [4], []]],
	[2, [1, 2, 1, 2], [[3], [4], [], []]],
	[2, T2, [[], [3, 4], [], []]],
	[2, T2, [[], [3], [4], []]],
	[2, T2, [[3], [3], [4], []]],
	[2, T2, [[3, 4], [3, 4], [], []]],
	[3, T3, [[], [], [4], []]],
	[3, T3, [[4], [4], [4], []]],
	[4, [1, 2, 3, 4], [[], [], [], []]],
	[2, [1, 2, 1, 2], [[2, 3], [4], [], []]],
	[3, T3, [[2, 3, 4], [3, 4], [4], []]],
];

const ops = [1, 2, 3, 4];
// Operators fed back into each one.
const FEEDBACKS: PerOp<number[]>[] = [
	[[1], [], [], []],
	[[], [2], [], []],
	[[], [], [3], []],
	[[], [], [], [4]],
	[[1], [2], [], []],
	[[], [], [3], [4]],
	[[1], [2], [3], []],
	[[], [2], [3], [4]],
	[[1], [2], [3], [4]],
	[[], [1], [], []],
	[[], [], [1], []],
	[[], [], [], [1]],
	[[], [], [2], []],
	[[], [], [], [2]],
	[[], [], [], [3]],
	[[], [], [1], [2]],
	[[], [], [2], [1]],
	[[], [1], [2], [3]],
	[[2], [1], [4], [3]],
	[[4], [3], [2], [1]],
	[[2], [3], [4], [1]],
	[[4], [1], [2], [3]],
	[[], [], [], [1, 2, 3]],
	[ops, ops, ops, ops],
];

const TAU = 2 * Math.PI;
// Semitones each carrier is detuned by.
const DETUNE: PerOp<number> = [0, 0.04, -0.073, 0.091];
const BASE = 0.03 * ENGINE_GAIN;
// A shifted operator turns this long before it stops. Longer than any note.
const SHIFT_SECONDS = 1200;

// Loudness of an operator slider from 0 to 15. A negative slider flips the wave.
const slider = (v: number) => (Math.sign(v) * (16 ** (Math.abs(v) / 15) - 1)) / 15;

export function patch(v: Record<string, number>): Patch {
	const [carriers, tunedWith, modulatedBy] = ALGORITHMS[v.algorithm! - 1]!;
	const feedbackFrom = FEEDBACKS[v.feedbackType! - 1]!;
	const feedback = ((0.3 * v.feedback!) / 15) * TAU;
	const levels = ops.map((op) => v[`level${op}`]!);
	const depth = (op: number) => slider(levels[op - 1]!) * TAU * (op <= carriers ? 1 / 256 : 1.5);

	const parts: Record<string, Part> = {};
	const phases: Record<string, Part> = {};
	const moves: Record<string, Part> = {};
	const move = (knob: string): Input => {
		const [kind, speed] = [MOVES[v[`${knob}Move`]!]!, v[`${knob}Speed`]!];
		return kind === "off" || !(speed > 0) ? 1 : addEnvelope(moves, `${knob}Move`, kind, speed);
	};
	const moving = ops.map((op) => move(`level${op}`));
	const feedbackMoves = feedback > 0 ? move("feedback") : 1;
	const scaled = (name: string, by: Input, amount: number): Input => {
		if (by === 1) return amount;
		moves[name] = { type: "mix", inputs: [[by, amount]] };
		return name;
	};
	const feedbackNow = scaled("feedbackNow", feedbackMoves, feedback);
	const ratio = (op: number, detune: number): Input => {
		const [kind, speed, still] = [MOVES[v[`ratio${op}Move`]!]!, v[`ratio${op}Speed`]!, v[`ratio${op}`]!];
		if (!(kind in SHAPES) || !(speed > 0) || still === 1) return still * detune;
		return scaled(`ratio${op}Now`, addRatioMove(moves, `ratio${op}Move`, kind, speed, still), detune);
	};
	for (const op of ops) {
		const wires = modulatedBy[op - 1]!.map((from): [Input, Input] => [`op${from}`, scaled(`depth${from}`, moving[from - 1]!, depth(from))]);
		const shift = v[`shift${op}`]!;
		if (shift !== 0) {
			const line = { ms: 1000 * SHIFT_SECONDS, to: TAU * shift * SHIFT_SECONDS };
			moves[`turn${op}`] = { type: "envelope", stages: [line], release: line };
			wires.push([`turn${op}`, 1]);
		}
		const sources = feedback > 0 ? feedbackFrom[op - 1]! : [];
		for (const from of sources) {
			// The source engine runs operators from the fourth down to the first, so a lower one arrives a sample late.
			if (from !== op) wires.push([from < op ? { previous: `op${from}` } : `op${from}`, feedbackNow]);
		}
		if (wires.length > 0) phases[`phase${op}`] = { type: "mix", inputs: wires };
		const detune = 2 ** (DETUNE[tunedWith[op - 1]! - 1]! / 12);
		parts[`op${op}`] = {
			type: "osc",
			ratio: ratio(op, detune),
			phase: wires.length > 0 ? `phase${op}` : 0,
			feedback: sources.includes(op) ? feedbackNow : 0,
		};
	}

	const total = levels.slice(0, carriers).reduce((sum, s) => sum + Math.abs(slider(s)), 0);
	const plain = levels.slice(carriers).reduce((product, s) => product * (1 - Math.abs(s) / 15), 1);
	const quiet = 1 - Math.min(1, Math.max(0, (total - 1) / 2));
	const boost = ((plain * (2 ** (2 - (1.4 * v.feedback!) / 15) - 1)) / 3) * quiet;
	const base = BASE * (1 + 3 * boost);
	const outputs = ops
		.slice(0, carriers)
		.map((op): [Input, Input] => [`op${op}`, scaled(`carrier${op}`, moving[op - 1]!, base * slider(levels[op - 1]!) * 2 ** (-DETUNE[op - 1]! / 48))]);

	const sound: Record<string, Part> = { ...parts, ...phases, ...moves, carriers: { type: "mix", inputs: outputs } };
	const heard = addNoteFilters(sound, "carriers", v);
	sound.out = { type: "mix", inputs: [[heard, addVolume(sound, v, LEVEL_HZ, -0.25)]] };
	return { parts: sound, output: "out" };
}
