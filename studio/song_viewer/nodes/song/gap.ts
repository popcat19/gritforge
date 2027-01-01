// Purpose: find where a clip fits in the gap that was clicked. LLM-built.

import { BAR } from "../../picture.ts";

/** The start of a clip that covers the bar of `tick` without touching another one. The bar itself comes first, then bars before it. */
export function gapFor(blocks: readonly { at: number; length: number }[], length: number, tick: number): number | undefined {
	const bar = Math.floor(tick / BAR) * BAR;
	for (let at = bar; at >= 0 && (at === bar || at + length > tick); at -= BAR) if (blocks.every((b) => b.at >= at + length || b.at + b.length <= at)) return at;
	return undefined;
}
