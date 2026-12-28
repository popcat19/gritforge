// Purpose: check that clip edits change one clip and keep comments, spacing and everything else. LLM-built.

import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { editClips, LAST_START, readClipEdit } from "./song-edit.ts";

const song = `gritforge-project version=1 tempo=120
// 🎵 my song
clip "a" length=960 { note start=0 length=1 pitch=60; }
clip "b \\"q\\"" length=960 { note start=0 length=1 pitch=62; }

track "é🎵" { voice "sine"; place clip="a" at=0; place clip="a" at=960; }
track "Lead" {
    voice   "sine"
    // verse
    place clip="a" at=0 // keep me
    /-place clip="a" at=5
    place   clip="a" at=1_920 /* odd */
    place clip="a" \\
      at=3840
}
track { voice "sine"; pattern length=960 { note start=0 length=1 pitch=60; }; }
`;

test("a move changes only the number", () => {
	expect(editClips(song, { kind: "move", track: 1, place: 1, at: 7680 })).toEqual({ text: song.replace("1_920", "7680"), place: 1 });
	expect(editClips(song, { kind: "move", track: 1, place: 2, at: 0 }).text).toBe(song.replace("at=3840", "at=0"));
	expect(editClips(song, { kind: "move", track: 0, place: 1, at: 1920 }).text).toBe(song.replace("at=960;", "at=1920;"));
});

test("a copy goes on its own line below, or beside clips that share a line", () => {
	const line = '    place clip="a" at=0 // keep me\n';
	expect(editClips(song, { kind: "copy", track: 1, place: 0, at: 9600 })).toEqual({ text: song.replace(line, `${line}    place clip="a" at=9600\n`), place: 1 });
	expect(editClips(song, { kind: "copy", track: 0, place: 1, at: 1920 })).toEqual({
		text: song.replace('place clip="a" at=960;', 'place clip="a" at=1920; place clip="a" at=960;'),
		place: 1,
	});
	const windows = song.replaceAll("\n", "\r\n");
	expect(editClips(windows, { kind: "copy", track: 1, place: 0, at: 9600 }).text).toBe(editClips(song, { kind: "copy", track: 1, place: 0, at: 9600 }).text.replaceAll("\n", "\r\n"));
});

test("an added clip can have any name", () => {
	expect(editClips(song, { kind: "add", track: 1, clip: 'b "q"', at: 960 }).text).toContain('      at=3840\n    place clip="b \\"q\\"" at=960\n}');
});

test("a delete keeps the comments", () => {
	const gone = (place: number, track = 1) => editClips(song, { kind: "delete", track, place }).text;
	expect(gone(0)).toBe(song.replace('place clip="a" at=0 // keep me', " // keep me"));
	expect(gone(1)).toBe(song.replace('place   clip="a" at=1_920 /* odd */', " /* odd */"));
	expect(gone(2)).toBe(song.replace('    place clip="a" \\\n      at=3840\n', ""));
	expect(gone(0, 0)).toBe(song.replace('place clip="a" at=0; ', ""));
	expect(gone(1, 0)).toBe(song.replace('place clip="a" at=960; ', ""));
});

test("edits that make no sense are refused", () => {
	expect(() => editClips(song, { kind: "delete", track: 9, place: 0 })).toThrow("no track 10");
	expect(() => editClips(song, { kind: "move", track: 2, place: 0, at: 0 })).toThrow("no clips to edit");
	expect(() => editClips(song, { kind: "move", track: 1, place: 3, at: 0 })).toThrow("gone");
	expect(() => editClips(song, { kind: "add", track: 1, clip: "toString", at: 0 })).toThrow("unknown clip");
	const single = editClips(song, { kind: "delete", track: 0, place: 0 }).text;
	expect(() => editClips(single, { kind: "delete", track: 0, place: 0 })).toThrow("at least one");
	for (const bad of [null, {}, { kind: "move", track: 0, place: 0, at: -1 }, { kind: "move", track: 0, place: 0, at: LAST_START + 1 }, { kind: "move", track: 0.5, place: 0, at: 0 }, { kind: "zap", track: 0, place: 0, at: 0 }]) {
		expect(() => readClipEdit(bad)).toThrow(RangeError);
	}
});

test("deleting a copy gives back the exact file", () => {
	for (const name of ["demo-fm4", "demo-chop", "demo-kick", "first-beat"]) {
		const text = readFileSync(join(import.meta.dir, `../${name}.kdl`), "utf8");
		const { text: copied, place } = editClips(text, { kind: "copy", track: 0, place: 0, at: 96000 });
		expect(editClips(copied, { kind: "delete", track: 0, place }).text).toBe(text);
	}
});
