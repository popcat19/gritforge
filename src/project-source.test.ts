// Purpose: Verify source ranges from the same project validation used by the CLI. LLM-built.

import { expect, test } from "bun:test";
import { getLocation, parse } from "@bgotink/kdl";
import { ProjectKdlError, parseProjectDocument, parseProjectKdl } from "./project-kdl.ts";

const header = "gritforge-project version=1 tempo=128\n";
const song = `${header}track "lead" {
    voice "sine"
    pattern length=960 {
        note start=0 length=120 pitch=60
        note start=120 length=120 pitch=64
    }
}`;

test("located documents and plain text decode to the same project", () => {
	expect(parseProjectDocument(parse(song, { storeLocations: true }))).toEqual(parseProjectKdl(song));
});

for (const [text, needle, message] of [
	[song.replace("pitch=64", "pith=64"), "pith", "unknown property pith"],
	[song.replace("pitch=64", 'pitch="C4"'), '"C4"', "pitch must be a number"],
	[song.replace("pitch=64", ""), "note", "missing property pitch"],
	[song.replace("pitch=64", "pitch=64 reverse=1"), "1", "reverse must be"],
	[song.replace("note start=120", "rest start=120"), "rest", "unknown child rest"],
	[song.replace('"lead"', '"lead" pan=3'), "3", "pan must be"],
	[song.replace('"lead"', '"lead" soundfont="gm"'), '"gm"', "unknown soundfont"],
	[song.replace('voice "sine"', 'voice "sine"\n    voice "fm"'), "voice", "exactly one voice"],
	[`${header}track { voice "sine"; place clip="lost" at=0; }`, '"lost"', "unknown clip"],
	[`${header}clip "riff" length=1\nclip "riff" length=2`, '"riff"', "duplicate clip"],
	[header.replace("version=1", "version=3"), "3", "unsupported project version"],
] as const) {
	test(`target the offending token: ${message}`, () => {
		expect(() => parseProjectKdl(text)).toThrow(message);
		try {
			parseProjectDocument(parse(text, { storeLocations: true }));
		} catch (error) {
			if (!(error instanceof ProjectKdlError) || !error.element) throw error;
			const range = getLocation(error.element);
			const start = text.lastIndexOf(needle);
			expect(range?.start.offset).toBe(start);
			expect(range?.end.offset).toBe(start + needle.length);
			return;
		}
		throw new Error("Expected a project error");
	});
}
