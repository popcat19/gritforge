import { PPQ, secondsToSample, ticksToSeconds } from "./kernel.ts";
import type { Pattern, Point, Vibrato } from "./pattern.ts";

export type Event = {
	startSample: number;
	endSample: number;
	pitch: number;
	offset?: number;
	rate?: number;
	reverse?: boolean;
	velocity?: number;
	attackMs?: number;
	releaseMs?: number;
	/** Here `at` counts samples from `startSample`. */
	bend?: Point[];
	volume?: Point[];
	vibrato?: Vibrato[];
};

export function schedule(p: Pattern, bpm: number, sampleRate: number): Event[] {
	const sampleAt = (tick: number) => Math.round(secondsToSample(ticksToSeconds(tick, PPQ, bpm), sampleRate));
	const inside = <T extends { at: number }>(n: { start: number }, moves: T[]) =>
		moves.map((move) => ({ ...move, at: sampleAt(n.start + move.at) - sampleAt(n.start) }));
	return p.notes.map((n) => ({
		startSample: sampleAt(n.start),
		endSample: sampleAt(n.start + n.length),
		pitch: n.pitch,
		...(n.offset !== undefined && { offset: n.offset }),
		...(n.rate !== undefined && { rate: n.rate }),
		...(n.reverse !== undefined && { reverse: n.reverse }),
		...(n.velocity !== undefined && { velocity: n.velocity }),
		...(n.attackMs !== undefined && { attackMs: n.attackMs }),
		...(n.releaseMs !== undefined && { releaseMs: n.releaseMs }),
		...(n.bend && { bend: inside(n, n.bend) }),
		...(n.volume && { volume: inside(n, n.volume) }),
		...(n.vibrato && { vibrato: inside(n, n.vibrato) }),
	}));
}
