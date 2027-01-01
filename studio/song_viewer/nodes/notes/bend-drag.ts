// Purpose: work out the bends of a note when one of its points is added, moved or removed. LLM-built.

import { PPQ } from "../../../../src/kernel.ts";
import { MAX_BEND, type Point } from "../../../../src/pattern.ts";
import { bentBy } from "../../picture.ts";

/** Points snap to a 24th of a beat and whole semitones, or with Ctrl to a fifth and a tenth of that. */
export const bendStep = (fine: boolean) => (fine ? PPQ / 120 : PPQ / 24);
export const toneStep = (fine: boolean) => (fine ? 0.1 : 1);
const clamp = (v: number, least: number, most: number) => Math.max(least, Math.min(most, v));
/** A file needs no more digits than anyone can hear. */
const short = (v: number) => Math.round(v * 1000) / 1000;

/** Cuts bends off at the note's end and holds that end, so moving a point leaves it where it is. */
function held(points: Point[], length: number): Point[] {
	const inside = points.filter((p) => p.at <= length);
	return inside.at(-1)?.at === length ? inside : [...inside, { at: length, to: short(bentBy({ bend: points }, length)) }];
}

/** A new point on the line as it is, so nothing is heard of it until it moves. */
export function addPoint(points: Point[], length: number, at: number): { points: Point[]; index: number } {
	const all = held(points, length), here = clamp(at, 0, length);
	if (here === length) return { points: all, index: all.length - 1 };
	const index = all.findIndex((p) => p.at > here);
	return { points: all.toSpliced(index, 0, { at: here, to: short(bentBy({ bend: all }, here)) }), index };
}

/** Points never pass each other. `pitch` is the note's own, and the bent one stays on the keys. */
export function movePoint(points: Point[], length: number, index: number, to: Point, pitch: number): Point[] {
	const at = clamp(Math.round(to.at), points[index - 1]?.at ?? 0, points[index + 1]?.at ?? length);
	return points.with(index, { at, to: short(clamp(to.to, Math.max(-MAX_BEND, -pitch), Math.min(MAX_BEND, 127 - pitch))) });
}

/** The middle of the longest stretch without a point. */
export function emptiest(points: Point[], length: number): number {
	const all = [0, ...points.map((p) => p.at).filter((at) => at < length), length];
	let best = 0;
	for (let i = 1; i < all.length - 1; i++) if (all[i + 1]! - all[i]! > all[best + 1]! - all[best]!) best = i;
	const middle = (all[best]! + all[best + 1]!) / 2, step = bendStep(false), snapped = Math.round(middle / step) * step;
	return snapped > all[best]! && snapped < all[best + 1]! ? snapped : Math.round(middle);
}

/** Bends that never leave the note's pitch are none. */
export const worthKeeping = (points: Point[]) => (points.some((p) => p.to) ? points : []);

export const isSamePoints = (a: Point[], b: Point[]) => a.length === b.length && a.every((p, i) => p.at === b[i]!.at && p.to === b[i]!.to);
