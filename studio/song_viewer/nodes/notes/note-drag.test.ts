// Purpose: check which note a click or drag makes. LLM-built.

import { expect, test } from "bun:test";
import type { Tone } from "../../../../src/tone.ts";
import { carried, clicked, drawn, resized } from "./note-drag.ts";

const BAR = 3840;
const tone = (start: number, length: number, pitch = 60): Tone => ({ start, length, pitch });

test("a click places the usual length where it fits", () => {
	expect(clicked([], BAR, 60, 700, 480, false)).toEqual(tone(480, 480));
	expect(clicked([], BAR, 60, 1500, 1920, false)).toEqual(tone(960, 1920));
	expect(clicked([], BAR, 60, BAR - 1, 1920, false)).toEqual(tone(1920, 1920));
	// Between two notes on the same key.
	expect(clicked([tone(0, 960), tone(1200, 240)], BAR, 60, 1000, 480, false)).toEqual(tone(960, 240));
	expect(clicked([tone(0, 960)], 960, 60, 960, 480, false)).toBeUndefined();
});

test("other keys never limit a note's length or how many play at once", () => {
	const chord = Array.from({ length: 20 }, (_, i) => tone(0, 100 + i * 50, 61 + i));
	expect(clicked(chord, BAR, 60, 500, 480, false)).toEqual(tone(480, 480));
	expect(drawn(chord, BAR, 60, 0, 3000, false)).toEqual(tone(0, 3120));
	expect(resized(chord, BAR, chord[0]!, 90, 500, false)).toEqual(tone(0, 720, 61));
});

test("a drag draws to either side and stops at the next note", () => {
	expect(drawn([], BAR, 60, 500, 1000, false)).toEqual(tone(480, 720));
	expect(drawn([], BAR, 60, 1000, 500, false)).toEqual(tone(480, 720));
	expect(drawn([], BAR, 60, 500, 510, true)).toEqual(tone(480, 40));
	expect(drawn([tone(960, 240)], BAR, 60, 500, 9000, false)).toEqual(tone(480, 480));
	expect(drawn([], BAR, 60, 3500, 99999, false)).toEqual(tone(3360, 480));
});

test("a sideways drag moves the closest end", () => {
	const note = tone(960, 480), all = [note, tone(1920, 240), tone(0, 240)];
	expect(resized(all, BAR, note, 1400, 260, false)).toEqual(tone(960, 720));
	expect(resized(all, BAR, note, 1400, 9000, false)).toEqual(tone(960, 960));
	expect(resized(all, BAR, note, 1400, -9000, false)).toEqual(tone(960, 240));
	expect(resized(all, BAR, note, 1000, -9000, false)).toEqual(tone(240, 1200));
	expect(resized(all, BAR, note, 1000, 9000, false)).toEqual(tone(1200, 240));
});

test("a carried note keeps its length and its place between steps", () => {
	expect(carried(BAR, tone(970, 480), 250, 2, false)).toEqual(tone(1210, 480, 62));
	expect(carried(BAR, tone(970, 480), 99999, 99, false)).toEqual(tone(3360, 480, 127));
	expect(carried(BAR, tone(970, 480, 60.5), 10, 0, false)).toEqual(tone(970, 480, 60.5));
});
