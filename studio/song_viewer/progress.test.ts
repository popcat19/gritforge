// Purpose: check how a time in a song is written. LLM-built.

import { expect, test } from "bun:test";
import { timeText } from "./progress.ts";

test("times read like a clock", () => {
	expect([0, 9.99, 83.4, 600, 3725].map(timeText)).toEqual(["0:00", "0:09", "1:23", "10:00", "1:02:05"]);
});
