// Purpose: describe a sound as named, wired parts and encode it as numbers for the Rust engine. LLM-built.
// Each part's behaviour is documented in dsp/src/patch.rs.

/** A fixed value, the name of another part, or another part one sample ago. A loop needs `previous` on one wire. */
export type Input = number | string | { previous: string };

/** `bend` 0 is a straight line. Negative moves fast first, positive fast last. */
export type Stage = { ms: number; to: number; bend?: number };

export type Part =
	| {
			type: "osc";
			/** A list plays once per cycle, with no smoothing between its values. */
			shape?: "sine" | "saw" | "pulse" | number[];
			/** Averages the part of a list that each sample passes over, which removes most aliasing. */
			smooth?: boolean;
			width?: Input;
			/** Multiplies the note frequency. Ignored when `hz` is set. */
			ratio?: Input;
			hz?: Input;
			phase?: Input;
			feedback?: Input;
			/** Feeds back the average of the last two outputs, as FM chips do. */
			feedbackAverage?: boolean;
			level?: Input;
	  }
	| { type: "fade"; start: Input; end: Input; ms: Input }
	/** With `keySpeed`, stages run `(note / hz) ^ power` times faster, and never slower than written. */
	| { type: "envelope"; stages: Stage[]; release: Stage; level?: Input; keySpeed?: { hz: number; power: number } }
	| { type: "drive"; input: Input; drive: Input; level?: Input }
	| { type: "mix"; inputs: [input: Input, level: Input][] }
	| { type: "curve"; points: [ms: number, hz: number][]; between?: "hz" | "semitones" }
	| { type: "twang"; speed: Input; level?: Input }
	| { type: "key-level"; hz: number; power: number }
	/** Random values from -1 to 1. */
	| { type: "noise"; seed: number }
	/** One random value from 0 to 1 for the whole note. */
	| { type: "random"; seed: number }
	/** `resonance` is Q, 0.707 is flat. `soft` is a gentle low pass that ignores it. */
	| { type: "filter"; pass: "low" | "band" | "high" | "soft"; input: Input; hz: Input; resonance?: Input }
	/** Holds each value for `ms`, then returns to value number `repeat` (0 is the first), or holds the last one. */
	| { type: "steps"; values: number[]; ms: number; repeat?: number }
	/** What comes into an effect. Silent in a sound. */
	| { type: "sound" }
	/** Its input from `ms` ago. It can be part of a loop without `previous`. */
	| { type: "delay"; input: Input; ms: number };

export type Patch = { parts: Record<string, Part>; output: string };

/**
 * Volume over a note: rise to full, fall to `sustain`, hold, then fade out when the note ends.
 * After `decayMs` about a third of the fall is left, as with a `fade`.
 */
export function adsr(v: Record<string, number>, level: Input = 1, decayMs = v.decayMs!): Part {
	const LENGTHS = 12;
	return {
		type: "envelope",
		stages: [
			{ ms: v.attackMs!, to: 1 },
			{ ms: LENGTHS * decayMs, to: v.sustain!, bend: -LENGTHS },
		],
		release: { ms: v.releaseMs!, to: 0, bend: -2 },
		level,
	};
}

/** Layout is read by dsp/src/patch_data.rs. Change both together. */
export function encodePatch({ parts, output }: Patch): number[] {
	const indexes = new Map(Object.keys(parts).map((name, i) => [name, i]));
	const index = (name: string) => {
		const i = indexes.get(name);
		if (i === undefined) throw new RangeError(`patch has no part named ${name}`);
		return i;
	};
	const input = (v: Input) => {
		if (typeof v === "number") return [0, v];
		return typeof v === "string" ? [1, index(v)] : [2, index(v.previous)];
	};
	const stage = ({ ms, to, bend = 0 }: Stage) => [ms, to, bend];
	const encode = (part: Part): number[] => {
		switch (part.type) {
			case "osc": {
				const shape = part.shape ?? "sine";
				const wave = () => {
					if (typeof shape !== "string") return [part.smooth ? 4 : 3, shape.length, ...shape];
					return shape === "pulse" ? [2, ...input(part.width ?? 0.5)] : [shape === "saw" ? 1 : 0];
				};
				return [
					0,
					...wave(),
					...(part.hz === undefined ? [0, ...input(part.ratio ?? 1)] : [1, ...input(part.hz)]),
					...input(part.phase ?? 0),
					...input(part.feedback ?? 0),
					part.feedbackAverage ? 1 : 0,
					...input(part.level ?? 1),
				];
			}
			case "fade":
				return [1, ...input(part.start), ...input(part.end), ...input(part.ms)];
			case "envelope":
				return [
					2,
					part.stages.length,
					...part.stages.flatMap(stage),
					...stage(part.release),
					...input(part.level ?? 1),
					part.keySpeed?.hz ?? 1,
					part.keySpeed?.power ?? 0,
				];
			case "drive":
				return [3, ...input(part.input), ...input(part.drive), ...input(part.level ?? 1)];
			case "mix":
				return [4, part.inputs.length, ...part.inputs.flatMap((pair) => pair.flatMap(input))];
			case "curve":
				return [5, part.between === "semitones" ? 1 : 0, part.points.length, ...part.points.flat()];
			case "twang":
				return [6, ...input(part.speed), ...input(part.level ?? 1)];
			case "key-level":
				return [7, part.hz, part.power];
			case "noise":
				return [8, part.seed];
			case "random":
				return [9, part.seed];
			case "steps":
				return [11, part.repeat === undefined ? 0 : part.repeat + 1, part.ms, part.values.length, ...part.values];
			case "sound":
				return [12];
			case "delay":
				return [13, part.ms, ...input(part.input)];
			case "filter":
				return [
					10,
					["low", "band", "high", "soft"].indexOf(part.pass),
					...input(part.input),
					...input(part.hz),
					...input(part.resonance ?? Math.SQRT1_2),
				];
		}
	};
	return [index(output), ...Object.values(parts).flatMap(encode)];
}
