// Purpose: check that a message names its file once. LLM-built.

import { expect, test } from "bun:test";
import { readNotice } from "./notice.ts";

test("what every line starts with is the title", () => {
	expect(readNotice("a.mid: 340 notes are dropped\na.mid: reverb is left out")).toEqual({ title: "a.mid", body: "340 notes are dropped\nreverb is left out" });
	expect(readNotice("Not saved: line 3: no such track")).toEqual({ title: "Not saved", body: "line 3: no such track" });
});

test("messages about different files keep their names", () => {
	const text = "b.xm: cannot open .xm\na.mid: reverb is left out";
	expect(readNotice(text)).toEqual({ title: "Notice", body: text });
	expect(readNotice("Opening a.mid")).toEqual({ title: "Notice", body: "Opening a.mid" });
});
