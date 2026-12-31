// Purpose: check that a SoundFont swap changes one path, drops its old checksum and keeps everything else. LLM-built.

import { expect, test } from "bun:test";
import { swapSoundFont } from "./soundfont-edit.ts";

const song = `gritforge-project version=1 tempo=120
soundfont "gm" path="old.sf2" // shared
soundfont "own" path="own.sf2" sha256="${"a".repeat(64)}"
track soundfont="gm" { voice "sf2"; pattern length=960 { note start=0 length=1 pitch=60; }; }
track soundfont="own" { voice "sf2"; pattern length=960 { note start=0 length=1 pitch=60; }; }
track { voice "sine"; pattern length=960 { note start=0 length=1 pitch=60; }; }
`;

test("the chosen track's SoundFont is swapped, or the first one", () => {
	const first = song.replace("old.sf2", 'a \\"b\\".sf2');
	expect(swapSoundFont(song, 0, 'a "b".sf2').text).toBe(first);
	expect(swapSoundFont(song, 2, 'a "b".sf2').text).toBe(first);
	const own = swapSoundFont(song, 1, "new.sf2").text;
	expect(own).toContain('soundfont "own" path="new.sf2"');
	expect(own).not.toContain("sha256");
	expect(own).toContain('path="old.sf2" // shared');
});

test("a song without SoundFonts is refused", () => {
	expect(() => swapSoundFont('gritforge-project version=1 tempo=120\ntrack { voice "sine"; pattern length=960 {}; }', 0, "x.sf2")).toThrow("no track");
});
