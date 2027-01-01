// Purpose: check that a song's text is read once, and that edits leave what was read alone. LLM-built.

import { expect, test } from "bun:test";
import { parse } from "@bgotink/kdl";
import { turnKnob } from "./knob-edit.ts";
import "./modules/load-voices.ts";
import { editNote } from "./note-edit.ts";
import { parseProjectKdl } from "./project-kdl.ts";
import { editClips } from "./song-edit.ts";
import { projectIn, readDocument } from "./song-text.ts";

const song = `gritforge-project version=1 tempo=120
clip "a" length=960 {
    note start=0 length=240 pitch=60
}
track "Lead" gain=0.5 {
    voice "sine"
    place clip="a" at=0
}
`;

test("the same text is read once, and other texts push it out", () => {
	const first = readDocument(song);
	expect(readDocument(`${song}\n`)).not.toBe(first);
	expect(readDocument(song)).toBe(first);
	expect(projectIn(first)).toBe(projectIn(first));
	for (const more of ["\n\n", "\n\n\n"]) readDocument(song + more);
	expect(readDocument(song)).not.toBe(first);
});

test("an edit changes neither the document nor the song that was read before", () => {
	const document = readDocument(song), project = projectIn(document), from = { start: 0, length: 240, pitch: 60 };
	const edits = [
		() => turnKnob(song, { kind: "knob", track: 0, part: "track", id: "gain", value: 0.8 }),
		() => editNote(song, { kind: "note", track: 0, place: 0, from, to: { ...from, pitch: 64 }, bend: [{ at: 0, to: 2 }] }),
		() => editClips(song, { kind: "copy", track: 0, place: 0, at: 960 }),
	];
	for (const edit of edits) {
		const { text } = edit();
		expect(projectIn(readDocument(text))).toEqual(parseProjectKdl(text));
		expect(project).toEqual(parseProjectKdl(song));
		expect(document.toString()).toBe(parse(song).toString());
	}
});
