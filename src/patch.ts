// Purpose: describe a sound as named, wired parts and encode it as numbers for the Rust engine. LLM-built.
// Each part's behaviour is documented in dsp/src/patch.rs.

/** A fixed value, the name of another part, or another part one sample ago. A loop needs `previous` on one wire. */
export type Input = number | string | { previous: string };

/** `bend` 0 is a straight line. Negative moves fast first, positive fast last. */
export type Stage = { ms: number; to: number; bend?: number };

export type Part =
	| {
			type: "osc";
			shape?: "sine" | "saw" | "pulse";
			width?: Input;
			/** Multiplies the note frequency. Ignored when `hz` is set. */
			ratio?: Input;
			hz?: Input;
			phase?: Input;
			feedback?: Input;
			level?: Input;
	  }
	| { type: "fade"; start: Input; end: Input; ms: Input }
	| { type: "envelope"; stages: Stage[]; release: Stage; level?: Input }
	| { type: "drive"; input: Input; drive: Input; level?: Input }
	| { type: "mix"; inputs: [input: Input, level: Input][] }
	| { type: "curve"; points: [ms: number, hz: number][]; between?: "hz" | "semitones" }
	| { type: "twang"; speed: Input; level?: Input }
	| { type: "key-level"; hz: number; power: number };

export type Patch = { parts: Record<string, Part>; output: string };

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
				return [
					0,
					...(shape === "pulse" ? [2, ...input(part.width ?? 0.5)] : [shape === "saw" ? 1 : 0]),
					...(part.hz === undefined ? [0, ...input(part.ratio ?? 1)] : [1, ...input(part.hz)]),
					...input(part.phase ?? 0),
					...input(part.feedback ?? 0),
					...input(part.level ?? 1),
				];
			}
			case "fade":
				return [1, ...input(part.start), ...input(part.end), ...input(part.ms)];
			case "envelope":
				return [2, part.stages.length, ...part.stages.flatMap(stage), ...stage(part.release), ...input(part.level ?? 1)];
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
		}
	};
	return [index(output), ...Object.values(parts).flatMap(encode)];
}
