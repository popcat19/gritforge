// Purpose: the line a note's pitch follows through its bends and vibrato. LLM-built.

import { bentBy, type Moves } from "../../picture.ts";

/** Ticks into the note and semitones from its pitch. Swings are traced every `grain` ticks between `from` and `to`, or not at all when they are finer than that. */
export function pitchLine(moves: Moves, length: number, seconds: (ticks: number) => number, grain: number, from: number, to: number): [at: number, semitones: number][] {
	const bends = (moves.bend ?? []).filter((p) => p.at < length);
	const line: [number, number][] = [[0, 0], ...bends.map((p): [number, number] => [p.at, p.to]), [length, bentBy(moves, length)]];
	const swings = (moves.vibrato ?? []).filter((v) => v.at < length);
	for (const [i, { at, hz, depth }] of swings.entries()) {
		const ends = Math.min(length, swings[i + 1]?.at ?? length);
		if (!hz || !depth || 1 / hz < 4 * seconds(grain)) continue;
		for (let t = Math.max(at, from); t < Math.min(ends, to); t += grain) line.push([t, bentBy(moves, t) + depth * Math.sin(2 * Math.PI * hz * seconds(t - at))]);
	}
	// Two bends at one time are a jump and keep their order.
	return swings.length ? line.sort((a, b) => a[0] - b[0]) : line;
}
