// Purpose: leave out points of a line that the ones around them already describe. LLM-built.

import type { Point } from "./pattern.ts";

/** Keeps every value within `near` of where it was. Two points at one time are a jump, and both stay. */
export function thinPoints(points: Point[], near: number): Point[] {
	const kept: Point[] = [];
	for (let from = 0; from < points.length; ) {
		let to = from;
		while (to + 1 < points.length && points[to + 1]!.at > points[to]!.at) to++;
		const keep = new Set([from, to]), open: [number, number][] = [[from, to]];
		for (let run = open.pop(); run; run = open.pop()) {
			const [a, b] = run, first = points[a]!, last = points[b]!;
			let worst = a, off = near;
			for (let i = a + 1; i < b; i++) {
				const p = points[i]!;
				const away = Math.abs(p.to - first.to - ((last.to - first.to) * (p.at - first.at)) / (last.at - first.at));
				if (away > off) [worst, off] = [i, away];
			}
			if (worst === a) continue;
			keep.add(worst);
			open.push([a, worst], [worst, b]);
		}
		for (let i = from; i <= to; i++) if (keep.has(i)) kept.push(points[i]!);
		from = to + 1;
	}
	return kept;
}
