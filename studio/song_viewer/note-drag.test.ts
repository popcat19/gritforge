// Purpose: check which note a click or drag makes, and that an edit shows everywhere its clip plays. LLM-built.

import { expect, test } from "bun:test";
import type { Tone } from "../../src/tone.ts";
import { parseProjectKdl } from "../../src/project-kdl.ts";
import { carried, clicked, drawn, resized, withNote } from "./note-drag.ts";
import { makePicture } from "./picture.ts";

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

test("an edit shows wherever its clip plays, once", () => {
	const text = `gritforge-project version=1 tempo=120
clip "a" length=960 { note start=0 length=240 pitch=60; }
track { voice "sine"; place clip="a" at=0; place clip="a" at=960; }
track { voice "sine"; pattern length=960 { note start=0 length=240 pitch=50; }; }
track { voice "sine"; place clip="a" at=1920; }`;
	const picture = makePicture(parseProjectKdl(text), text), edit = { kind: "note" as const, track: 0, place: 1, from: tone(0, 240), to: tone(240, 240, 64) };
	const next = withNote(picture, edit);
	expect(next.tracks.map((t) => t.notes)).toEqual([[[240, 240, 64, 0], [1200, 240, 64, 1]], [[0, 240, 50, 0]], [[2160, 240, 64, 0]]]);
	expect(withNote(next, edit)).toEqual(next);
	expect(withNote(picture, { kind: "note", track: 1, place: 0, from: tone(0, 240, 50) }).tracks.map((t) => t.notes.length)).toEqual([2, 0, 1]);
});
