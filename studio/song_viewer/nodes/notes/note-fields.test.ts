// Purpose: check what can be typed for a note. LLM-built.

import { expect, mock, test } from "bun:test";

mock.module("./note-fields.css", () => ({}));
const { readKey, readNumber } = await import("./note-fields.ts");

test("keys are read by name or number", () => {
	expect(["A4", "a#4", "Bb3", "C-1", "60", "60.5", "c4"].map(readKey)).toEqual([69, 70, 58, 0, 60, 60.5, 60]);
	expect(["", "H2", "128", "-1", "A", "G#9"].map(readKey)).toEqual(Array(6).fill(undefined));
});

test("numbers may use a comma or a typed minus, and nothing is not zero", () => {
	expect(["1,5", "−2", " 3 ", "", "x"].map(readNumber)).toEqual([1.5, -2, 3, undefined, undefined]);
});
