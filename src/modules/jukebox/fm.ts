// Purpose: declare the JukeBox and Slarmoo's Box 4-operator FM voice and describe its sound as a patch.
// Wiring tables and level formulas come from Slarmoo's Box, MIT, see LICENSE.md.

import type { Input, Part, Patch } from "../../patch.ts";
import type { ParamSpec, VoiceModule } from "../voice-module.ts";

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

const ALL = [1, 2, 3, 4];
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
	[ALL, ALL, ALL, ALL],
];

const TAU = 2 * Math.PI;
// Semitones each carrier is detuned by.
const DETUNE: PerOp<number> = [0, 0.04, -0.073, 0.091];
// MIDI 16, where notes play at full level. Higher notes lose half their level every four octaves.
const LEVEL_HZ = 20.60172230705437;
// Base FM level, over the engine's own 0.2 gain and centre pan, so a track at gain 1 matches the source mix.
const BASE = (0.03 * Math.SQRT2) / 0.2;

// Loudness of an operator slider from 0 to 15. A negative slider flips the wave.
const slider = (v: number) => (Math.sign(v) * (16 ** (Math.abs(v) / 15) - 1)) / 15;

function patch(v: Record<string, number>): Patch {
	const [carriers, tunedWith, modulatedBy] = ALGORITHMS[v.algorithm! - 1]!;
	const feedbackFrom = FEEDBACKS[v.feedbackType! - 1]!;
	const feedback = ((0.3 * v.feedback!) / 15) * TAU;
	const levels = ops.map((op) => v[`level${op}`]!);
	const depth = (op: number) => slider(levels[op - 1]!) * TAU * (op <= carriers ? 1 / 256 : 1.5);

	const parts: Record<string, Part> = {};
	const phases: Record<string, Part> = {};
	for (const op of ops) {
		const wires = modulatedBy[op - 1]!.map((from): [Input, Input] => [`op${from}`, depth(from)]);
		const sources = feedback > 0 ? feedbackFrom[op - 1]! : [];
		for (const from of sources) {
			// The source engine runs operators from the fourth down to the first, so a lower one arrives a sample late.
			if (from !== op) wires.push([from < op ? { previous: `op${from}` } : `op${from}`, feedback]);
		}
		if (wires.length > 0) phases[`phase${op}`] = { type: "mix", inputs: wires };
		parts[`op${op}`] = {
			type: "osc",
			ratio: v[`ratio${op}`]! * 2 ** (DETUNE[tunedWith[op - 1]! - 1]! / 12),
			phase: wires.length > 0 ? `phase${op}` : 0,
			feedback: sources.includes(op) ? feedback : 0,
		};
	}

	const total = levels.slice(0, carriers).reduce((sum, s) => sum + Math.abs(slider(s)), 0);
	const plain = levels.slice(carriers).reduce((product, s) => product * (1 - Math.abs(s) / 15), 1);
	const quiet = 1 - Math.min(1, Math.max(0, (total - 1) / 2));
	const boost = ((plain * (2 ** (2 - (1.4 * v.feedback!) / 15) - 1)) / 3) * quiet;
	const base = BASE * (1 + 3 * boost);
	const outputs = ops
		.slice(0, carriers)
		.map((op): [Input, Input] => [`op${op}`, base * slider(levels[op - 1]!) * 2 ** (-DETUNE[op - 1]! / 48)]);

	return {
		parts: {
			...parts,
			...phases,
			keyLevel: { type: "key-level", hz: LEVEL_HZ, power: -0.25 },
			twang: { type: "twang", speed: v.twang!, level: "keyLevel" },
			fades: {
				type: "envelope",
				stages: [{ ms: v.fadeInMs!, to: 1 }],
				release: { ms: v.fadeOutMs!, to: 0, bend: -1.2 },
				level: "twang",
			},
			carriers: { type: "mix", inputs: outputs },
			out: { type: "mix", inputs: [["carriers", "fades"]] },
		},
		output: "out",
	};
}

const ops = [1, 2, 3, 4];
const ratio = (op: number): ParamSpec => ({ id: `ratio${op}`, label: `Ratio${op}`, min: 0.125, max: 250, default: 1 });
const level = (op: number): ParamSpec => ({ id: `level${op}`, label: `Level${op}`, min: -15, max: 15, default: op === 1 ? 15 : 0 });

// A negative level flips that operator's wave.
export const jukeboxFmModule: VoiceModule = {
	id: "jukebox-fm",
	kind: "voice",
	ownsEnvelope: true,
	patch,
	params: [
		{ id: "algorithm", label: "Algorithm", min: 1, max: 15, default: 1, integer: true },
		{ id: "feedbackType", label: "FeedbackType", min: 1, max: 24, default: 1, integer: true },
		{ id: "feedback", label: "Feedback", min: 0, max: 15, default: 0 },
		...ops.map(ratio),
		...ops.map(level),
		{ id: "twang", label: "Twang", min: 0, max: 256, default: 0 },
		{ id: "fadeInMs", label: "FadeInMs", min: 0, max: 1000, default: 0 },
		{ id: "fadeOutMs", label: "FadeOutMs", min: 0, max: 10000, default: 10 },
	],
};
