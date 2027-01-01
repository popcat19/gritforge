// Purpose: check that a note edit shows everywhere its clip plays. LLM-built.

import { expect, test } from "bun:test";
import { parseProjectKdl } from "../../../src/project-kdl.ts";
import type { Tone } from "../../../src/tone.ts";
import { makePicture } from "../picture.ts";
import { withNote } from "./draft-note.ts";

const tone = (start: number, length: number, pitch = 60): Tone => ({ start, length, pitch });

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
