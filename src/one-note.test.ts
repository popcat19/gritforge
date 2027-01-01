// Purpose: check that one note keeps its track's sound and loudness, and nothing else of the song. LLM-built.

import { expect, test } from "bun:test";
import { oneNote } from "./one-note.ts";
import { parseProjectKdl } from "./project-kdl.ts";

const song = parseProjectKdl(`gritforge-project version=1 tempo=120
clip "riff" length=960 { note start=0 length=240 pitch=60 velocity=0.01; note start=240 length=480 pitch=60 velocity=0.3 releaseMs=90; }
track gain=0.5 { voice "sine"; place clip="riff" at=960; }
track { voice "sine"; pattern length=960 { note start=0 length=1 pitch=70; }; }
`);

test("one note sounds like the loudest of its track", () => {
	const made = oneNote(song, 0, 72)!;
	expect(made.tracks).toHaveLength(1);
	expect(made.tracks[0]!.gain).toBe(0.5);
	expect(made.tracks[0]!.placements).toBeUndefined();
	expect(made.tracks[0]!.pattern!.notes).toEqual([{ start: 0, length: 960, pitch: 72, velocity: 0.3, releaseMs: 90 }]);
	expect(oneNote(song, 2, 60)).toBeUndefined();
});
