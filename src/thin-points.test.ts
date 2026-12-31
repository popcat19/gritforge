// Purpose: check that thinned lines stay close to the original and keep their jumps. LLM-built.

import { expect, test } from "bun:test";
import { thinPoints } from "./thin-points.ts";

test("a straight line keeps its ends, a corner stays", () => {
	const line = Array.from({ length: 21 }, (_, at) => ({ at, to: at < 10 ? at : 10 }));
	expect(thinPoints(line, 0.01)).toEqual([{ at: 0, to: 0 }, { at: 10, to: 10 }, { at: 20, to: 10 }]);
});

test("jumps stay sharp", () => {
	const jump = [{ at: 0, to: 1 }, { at: 5, to: 1 }, { at: 9, to: 1 }, { at: 9, to: 0 }, { at: 20, to: 0 }];
	expect(thinPoints(jump, 0.5)).toEqual([jump[0]!, jump[2]!, jump[3]!, jump[4]!]);
	expect(thinPoints([], 1)).toEqual([]);
});
