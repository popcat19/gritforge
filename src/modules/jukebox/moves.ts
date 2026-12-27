// Purpose: turn JukeBox note pins, held notes, pitch envelopes and vibrato into lines inside Gritforge notes.

import type { ProjectNote } from "../../project.ts";

/** One corner of a note: when (song ticks), which pitch, how large (0 to 1), and how many notes share the chord. */
export type Pin = { at: number; pitch: number; size: number; chord: number };
/** One pitch of a note, from its first pin to its last. */
export type Tone = { pins: Pin[] };
/** Semitones added to every note, by seconds since it started. `moving` is false when it is the same all the time. */
export type Shift = { at: (seconds: number) => number; moving: boolean };
type Point = { at: number; to: number };

/** Ends a note quickly but without a click. */
export const CUT_MS = 2;
const SHORTEST_LINE = 10;

const round = (v: number) => Math.round(v * 10000) / 10000;
const volumeOf = (pin: Pin) => pin.size ** 1.5 / (1 + (pin.chord - 1) / 4);

/** Corners of straight lines that stay within `error` of a curve. Leaves out the first one. */
function follow(curve: (at: number) => number, from: number, to: number, error: number): Point[] {
	const [a, b] = [curve(from), curve(to)];
	const straight = [0.25, 0.5, 0.75].every((part) => Math.abs(curve(from + (to - from) * part) - (a + (b - a) * part)) <= error);
	const middle = Math.round((from + to) / 2);
	if (straight || to - from < 2 * SHORTEST_LINE) return [{ at: to, to: b }];
	return [...follow(curve, from, middle, error), ...follow(curve, middle, to, error)];
}

/** Drops points on a flat stretch. A line starts at `start` even without a point there. */
function thin(points: Point[], start: number): Point[] {
	const kept: Point[] = [];
	for (const [i, point] of points.entries()) {
		const before = kept.at(-1)?.to ?? start;
		const after = points[i + 1];
		if (point.to === before && (!after || after.to === before || point.at === 0)) continue;
		if (kept.at(-1)?.at === point.at && kept.at(-1)?.to === point.to) continue;
		kept.push(point);
	}
	return kept;
}

/** Corners of `value` along the pins. Two pins at one time make a jump. */
function trace(pins: Pin[], value: (pin: Pin) => number, error: number): Point[] {
	const start = pins[0]!.at;
	const points = [{ at: 0, to: value(pins[0]!) }];
	for (const [i, b] of pins.slice(1).entries()) {
		const a = pins[i]!;
		if (a.at === b.at) {
			points.push({ at: b.at - start, to: value(b) });
			continue;
		}
		const curve = (at: number) => {
			const part = (at + start - a.at) / (b.at - a.at);
			return value({ at: at + start, pitch: a.pitch + (b.pitch - a.pitch) * part, size: a.size + (b.size - a.size) * part, chord: a.chord });
		};
		points.push(...follow(curve, a.at - start, b.at - start, error));
	}
	return points.map(({ at, to }) => ({ at, to: round(to) }));
}

/** Joins notes that carry on into the next one. Equal pitches meet first, the rest in order. */
export function join(before: Tone[], after: Tone[]): Tone[] {
	const free = [...before];
	const partners = after.map((tone) => {
		const i = free.findIndex((other) => other.pins.at(-1)!.pitch === tone.pins[0]!.pitch);
		return i < 0 ? undefined : free.splice(i, 1)[0]!;
	});
	return after.map((tone, i) => {
		const partner = partners[i] ?? free.shift();
		if (!partner) return tone;
		partner.pins.push(...tone.pins);
		return partner;
	});
}

export type Playing = {
	/** Song ticks where the clip of the note starts. */
	origin: number;
	secondsPerTick: number;
	shift: Shift;
	vibrato?: { delay: number; hz: number; depth: number };
	/** The next note takes over at once, so nothing rings on. */
	cut: boolean;
};

export function toneToNote({ pins }: Tone, { origin, secondsPerTick, shift, vibrato, cut }: Playing): ProjectNote | undefined {
	const start = pins[0]!.at;
	const length = pins.at(-1)!.at - start;
	const velocity = Math.max(...pins.map(volumeOf));
	if (velocity === 0) return undefined;
	const pitch = pins[0]!.pitch + (shift.moving ? 0 : shift.at(0));
	const bend = trace(pins, (pin) => pin.pitch - pins[0]!.pitch + (shift.moving ? shift.at((pin.at - start) * secondsPerTick) : 0), 0.05);
	const volume = trace(pins, (pin) => volumeOf(pin) / velocity, 0.01);
	const [bends, volumes] = [thin(bend, 0), thin(volume, 1)];
	return {
		start: start - origin,
		length,
		pitch,
		...(velocity < 1 && { velocity }),
		...(cut && { releaseMs: CUT_MS }),
		...(bends.length > 0 && { bend: bends }),
		...(volumes.length > 0 && { volume: volumes }),
		...(vibrato && vibrato.delay < length && { vibrato: [{ at: vibrato.delay, hz: vibrato.hz, depth: vibrato.depth }] }),
	};
}
