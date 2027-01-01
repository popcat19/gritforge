// Purpose: fetch only the parts of a song's spectrum that are in view, those nearest the place first. LLM-built.

import type { Loudness } from "./node_kit/loudness-paint.ts";
import { BANDS, PART } from "./loudness.ts";

/** Parts asked for at once, and milliseconds before a failed one is tried again. */
const AT_ONCE = 4, AGAIN = 2000;

/** The parts to show from `from` to `to`, one more ahead, and the one at `at`. All in frames. Nearest to `at` first. */
export function partsFor(from: number, to: number, at: number, frames: number): number[] {
	const last = Math.ceil(frames / PART) - 1, here = Math.floor(at / PART), found = new Set<number>();
	for (let part = Math.max(0, Math.floor(from / PART)); part <= Math.min(last, Math.floor(to / PART) + 1); part++) found.add(part);
	if (here >= 0 && here <= last) found.add(here);
	return [...found].sort((a, b) => Math.abs(a - here) - Math.abs(b - here));
}

export type Spectrum = Loudness & { look(from: number, to: number, at: number): void };

/** `before` is the spectrum until an edit. It shows until the new parts are here. */
export function createSpectrum(url: string, frames: number, most: number, before: Uint8Array | undefined, changed: () => void): Spectrum {
	const bytes = new Uint8Array(frames * BANDS), painted: Loudness["painted"] = new Map();
	if (before) bytes.set(before.subarray(0, bytes.length));
	const asked = new Set<number>();
	let busy = 0;
	async function ask(part: number) {
		asked.add(part);
		busy++;
		try {
			const answer = await fetch(`${url}/${part}`);
			if (!answer.ok) throw new Error(await answer.text());
			bytes.set(new Uint8Array(await answer.arrayBuffer()), part * PART * BANDS);
			for (const [colors, { from, count }] of painted) if (from < (part + 1) * PART && from + count > part * PART) painted.delete(colors);
		} catch {
			setTimeout(() => {
				asked.delete(part);
				changed();
			}, AGAIN);
		} finally {
			busy--;
			changed();
		}
	}
	return {
		bytes,
		most,
		painted,
		look(from, to, at) {
			for (const part of partsFor(from, to, at, frames)) {
				if (busy >= AT_ONCE) return;
				if (!asked.has(part)) ask(part);
			}
		},
	};
}
