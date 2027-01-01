// Purpose: check where a clicked gap takes a clip. LLM-built.

import { expect, test } from "bun:test";
import { BAR } from "../../picture.ts";
import { gapFor } from "./gap.ts";

const bars = (...pairs: [number, number][]) => pairs.map(([at, length]) => ({ at: at * BAR, length: length * BAR }));

test("a clip starts in the bar that was clicked", () => {
	expect(gapFor([], BAR, 2.7 * BAR)).toBe(2 * BAR);
	expect(gapFor(bars([0, 2]), 2 * BAR, 2.1 * BAR)).toBe(2 * BAR);
});

test("a long clip moves back to fit before the next one", () => {
	expect(gapFor(bars([0, 2], [4, 1]), 2 * BAR, 3.5 * BAR)).toBe(2 * BAR);
});

test("a clip never lands on another one", () => {
	expect(gapFor(bars([0, 2], [3, 1]), 2 * BAR, 2.5 * BAR)).toBeUndefined();
	expect(gapFor(bars([0, 2.5]), BAR, 2.7 * BAR)).toBeUndefined();
	expect(gapFor(bars([1, 1]), 2 * BAR, 0.5 * BAR)).toBeUndefined();
});
