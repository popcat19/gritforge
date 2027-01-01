// Purpose: check that a note edit changes one note and keeps comments, spacing and everything else. LLM-built.

import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { editNote, type NoteEdit, readNoteEdit } from "./note-edit.ts";
import type { Tone } from "./tone.ts";

const song = `gritforge-project version=1 tempo=120
clip "a" length=3840 {
    // é 🎵 intro
    note  start=0 length=240 pitch=60 velocity=0.5 // first
    note start=960 pitch=62 length=240 velocity=0.8 releaseMs=90 { // slides
        bend at=0 to=0
        bend at=120 to=2
    } // tail
}
clip "one-line" length=960 { note start=240 length=240 pitch=60; note start=480 length=240 pitch=61; }
clip "empty" length=960 {
}
clip "bare" length=960
clip "braces" length=960 {}
track { voice "sine"; place clip="a" at=0; place clip="one-line" at=3840; place clip="empty" at=4800; place clip="bare" at=5760; place clip="braces" at=6720; }
track {
    voice "sine"
    pattern length=960 {
        note start=0 length=240 pitch=50
    }
}
`;
const tone = (start: number, length: number, pitch: number): Tone => ({ start, length, pitch });
const edit = (place: number, from?: Tone, to?: Tone, track = 0, text = song) => editNote(text, { kind: "note", track, place, from, to }).text;

test("a change touches only its numbers", () => {
	expect(edit(0, tone(0, 240, 60), tone(0, 480, 64))).toBe(song.replace("length=240 pitch=60 velocity", "length=480 pitch=64 velocity"));
	expect(edit(0, tone(960, 240, 62), tone(720, 240, 62))).toBe(song.replace("start=960", "start=720"));
	expect(edit(0, tone(0, 240, 50), tone(0, 240, 51), 1)).toBe(song.replace("pitch=50", "pitch=51"));
});

test("a new note goes after the one before it, as loud as its neighbour", () => {
	const first = "velocity=0.5 // first\n";
	expect(edit(0, undefined, tone(240, 480, 67))).toBe(song.replace(first, `${first}    note start=240 length=480 pitch=67 velocity=0.5\n`));
	expect(edit(0, undefined, tone(1920, 240, 67))).toContain("    } // tail\n    note start=1920 length=240 pitch=67 velocity=0.8 releaseMs=90\n}");
	expect(edit(1, undefined, tone(0, 240, 62))).toBe(song.replace("{ note start=240", "{ note start=0 length=240 pitch=62; note start=240"));
	expect(edit(2, undefined, tone(0, 240, 62))).toBe(song.replace('"empty" length=960 {\n', '"empty" length=960 {\n    note start=0 length=240 pitch=62\n'));
	expect(edit(3, undefined, tone(0, 240, 62))).toContain('"bare" length=960 { note start=0 length=240 pitch=62; }');
	expect(edit(4, undefined, tone(0, 240, 62))).toContain('"braces" length=960 { note start=0 length=240 pitch=62;}');
	const windows = song.replaceAll("\n", "\r\n");
	for (const [place, to] of [[0, tone(240, 480, 67)], [2, tone(0, 240, 62)]] as const) expect(edit(place, undefined, to, 0, windows)).toBe(edit(place, undefined, to).replaceAll("\n", "\r\n"));
});

test("a deleted note takes its slides and nothing else", () => {
	expect(edit(1, tone(240, 240, 60))).toBe(song.replace("note start=240 length=240 pitch=60; ", ""));
	const gone = edit(0, tone(960, 240, 62));
	expect(gone).toContain("// first");
	expect(gone).not.toContain("bend");
	expect(edit(0, tone(0, 240, 50), undefined, 1)).toBe(song.replace("        note start=0 length=240 pitch=50\n", ""));
});

test("adding and deleting on a real song gives the same file back", () => {
	const text = readFileSync(join(import.meta.dir, "../demo-fm4.kdl"), "utf8");
	for (const start of [0, 100, 3840, 7000]) {
		const added = tone(start, 240, 30);
		expect(edit(0, added, undefined, 0, edit(0, undefined, added, 0, text))).toBe(text);
	}
});

const bent = (place: number, at: Tone, bend: { at: number; to: number }[], track = 0, text = song, to = at) => editNote(text, { kind: "note", track, place, from: at, to, bend }).text;

test("bends are written into the note, and only there", () => {
	const two = [{ at: 120, to: 2 }, { at: 240, to: 0 }];
	expect(bent(0, tone(0, 240, 50), two, 1)).toBe(song.replace("pitch=50\n", "pitch=50 {\n            bend at=120 to=2\n            bend at=240 to=0\n        }\n"));
	expect(bent(0, tone(0, 240, 60), two)).toBe(song.replace("velocity=0.5 //", "velocity=0.5 {\n        bend at=120 to=2\n        bend at=240 to=0\n    } //"));
	expect(bent(1, tone(240, 240, 60), two)).toBe(song.replace("pitch=60; note", "pitch=60 { bend at=120 to=2; bend at=240 to=0; }; note"));
	const was = "        bend at=0 to=0\n        bend at=120 to=2\n";
	expect(bent(0, tone(960, 240, 62), [{ at: 60, to: -1.5 }])).toBe(song.replace(was, "        bend at=60 to=-1.5\n"));
	// A bend and another pitch at once.
	expect(bent(0, tone(960, 240, 62), [{ at: 60, to: 1 }], 0, song, tone(960, 240, 64))).toBe(song.replace(was, "        bend at=60 to=1\n").replace("pitch=62", "pitch=64"));
	const windows = song.replaceAll("\n", "\r\n");
	expect(bent(0, tone(0, 240, 50), two, 1, windows)).toBe(bent(0, tone(0, 240, 50), two, 1).replaceAll("\n", "\r\n"));
});

test("taking bends away leaves the note as it was, and keeps what else is in it", () => {
	const two = [{ at: 120, to: 2 }, { at: 240, to: 0 }];
	for (const [place, note, track] of [[0, tone(0, 240, 50), 1], [0, tone(0, 240, 60), 0], [1, tone(240, 240, 60), 0]] as const) expect(bent(place, note, [], track, bent(place, note, two, track))).toBe(song);
	const text = song.replace("bend at=0 to=0", "vibrato at=0 hz=5 depth=0.5 // wide");
	expect(bent(0, tone(960, 240, 62), [], 0, text)).toBe(text.replace("        bend at=120 to=2\n", ""));
	const none = bent(0, tone(960, 240, 62), [], 0, text);
	expect(bent(0, tone(960, 240, 62), [{ at: 9, to: 1 }], 0, none)).toBe(none.replace("        vibrato", "        bend at=9 to=1\n        vibrato"));
});

test("wrong edits are refused", () => {
	expect(() => edit(0, tone(1, 2, 3))).toThrow("gone");
	expect(() => edit(9, undefined, tone(0, 240, 60))).toThrow("gone");
	expect(() => edit(0, undefined, tone(3800, 240, 60))).toThrow("after its clip");
	const good: NoteEdit = { kind: "note", track: 0, place: 0, from: undefined, to: tone(0, 240, 60) };
	expect(readNoteEdit(good)).toEqual(good);
	for (const bad of [null, { ...good, to: undefined }, { ...good, track: -1 }, { ...good, to: tone(0, 0, 60) }, { ...good, to: tone(0.5, 1, 60) }, { ...good, to: tone(0, 1, 128) }, { ...good, to: tone(0, 1, NaN) }, { ...good, bend: 3 }, { ...good, bend: [{ at: 241, to: 1 }] }, { ...good, bend: [{ at: 0, to: 999 }] }, { ...good, bend: [{ at: 9, to: 1 }, { at: 3, to: 1 }] }, { ...good, from: good.to, to: undefined, bend: [] }]) {
		expect(() => readNoteEdit(bad)).toThrow(RangeError);
	}
});
