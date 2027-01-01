// Purpose: check what happens to the bends of a note when one point changes. LLM-built.

import { expect, test } from "bun:test";
import { addPoint, emptiest, movePoint, worthKeeping } from "./bend-drag.ts";

const at = (at: number, to: number) => ({ at, to });

test("a pull in the middle of a straight note comes back at its end", () => {
	const { points, index } = addPoint([], 960, 480);
	expect([points, index]).toEqual([[at(480, 0), at(960, 0)], 0]);
	expect(movePoint(points, 960, index, at(480, 2), 60)).toEqual([at(480, 2), at(960, 0)]);
});

test("a pull at the end is a slide over the whole note", () => {
	const { points, index } = addPoint([], 960, 999);
	expect(movePoint(points, 960, index, at(960, -3), 60)).toEqual([at(960, -3)]);
});

test("a new point changes nothing by itself", () => {
	expect(addPoint([at(100, 2)], 400, 50)).toEqual({ points: [at(50, 1), at(100, 2), at(400, 2)], index: 0 });
	expect(addPoint([at(100, 2), at(300, 4)], 400, 200)).toEqual({ points: [at(100, 2), at(200, 3), at(300, 4), at(400, 4)], index: 1 });
	// Bends past the end of a shortened note are cut there.
	expect(addPoint([at(800, 8)], 400, 200)).toEqual({ points: [at(200, 2), at(400, 4)], index: 0 });
});

test("points stay in order, inside the note and on the keys", () => {
	const points = [at(100, 1), at(200, 2), at(300, 0)];
	expect(movePoint(points, 400, 1, at(999, 2), 60)[1]).toEqual(at(300, 2));
	expect(movePoint(points, 400, 1, at(-5, 2), 60)[1]).toEqual(at(100, 2));
	expect(movePoint(points, 400, 2, at(999, 99), 120)[2]).toEqual(at(400, 7));
	expect(movePoint(points, 400, 0, at(-5, -99), 20)[0]).toEqual(at(0, -20));
});

test("the next point goes where there is most room", () => {
	expect(emptiest([], 960)).toBe(480);
	expect(emptiest([at(480, 2), at(960, 0)], 960)).toBe(240);
	expect(emptiest([at(100, 2)], 960)).toBe(520);
	expect(emptiest([], 30)).toBe(15);
});

test("a line that is flat again is no bend", () => {
	expect(worthKeeping([at(1, 0), at(2, 0)])).toEqual([]);
	expect(worthKeeping([at(1, 0), at(2, 1)])).toHaveLength(2);
});
