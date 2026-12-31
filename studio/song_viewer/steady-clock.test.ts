// Purpose: check that uneven song time is evened out, and that jumps and stalls still show. LLM-built.

import { expect, test } from "bun:test";
import { createSteadyClock } from "./steady-clock.ts";

const FRAME = 1000 / 60;

test("song time that comes in lumps moves evenly", () => {
	const clock = createSteadyClock(), steps: number[] = [];
	let before = 0;
	for (let i = 0; i < 300; i++) {
		const real = (i * FRAME) / 1000, at = clock.at(Math.floor(real / 0.025) * 0.025, i * FRAME);
		if (i > 60) steps.push((at - before) * 1000);
		expect(Math.abs(at - real)).toBeLessThan(0.03);
		before = at;
	}
	expect(Math.min(...steps)).toBeGreaterThan(FRAME * 0.9);
	expect(Math.max(...steps)).toBeLessThan(FRAME * 1.1);
});

test("a jump shows at once, and a stall neither runs away nor steps back", () => {
	const clock = createSteadyClock();
	clock.at(1, 0);
	expect(clock.at(9, FRAME)).toBe(9);
	expect(clock.at(2, 2 * FRAME)).toBe(2);
	let before = 2;
	for (let i = 3; i < 60; i++) {
		const at = clock.at(2, i * FRAME);
		expect(at).toBeGreaterThanOrEqual(before);
		expect(at).toBeLessThanOrEqual(2.06);
		before = at;
	}
	clock.stop();
	expect(clock.at(2, 2000)).toBe(2);
});
