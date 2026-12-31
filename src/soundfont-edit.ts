// Purpose: play a song through another SoundFont by changing one path in its text, leaving every other character alone. LLM-built.

import { isDeepStrictEqual } from "node:util";
import { parse } from "@bgotink/kdl";
import type { Project } from "./project.ts";
import { parseProjectDocument } from "./project-kdl.ts";
import { type Edited, span } from "./song-edit.ts";

/** Swaps the SoundFont of `track`, or of the first track that has one. Every track that shares it changes too. */
export function swapSoundFont(text: string, track: number, path: string): Edited {
	const doc = parse(text, { storeLocations: true }), before = parseProjectDocument(doc);
	const id = before.tracks[track]?.soundfont ?? before.tracks.find((t) => t.soundfont !== undefined)?.soundfont;
	const node = id === undefined ? undefined : doc.findNodesByName("soundfont").find((n) => n.getArgument(0) === id);
	if (id === undefined || !node) throw new RangeError("no track in this song plays a SoundFont");
	const value = span(node.getPropertyEntry("path")!.value), sum = node.getPropertyEntry("sha256");
	const changes = [{ ...value, by: JSON.stringify(path) }];
	// The checksum belongs to the old file.
	if (sum) changes.push({ ...span(sum), by: "" });
	let made = text;
	for (const { start, end, by } of changes.sort((a, b) => b.start - a.start)) made = made.slice(0, start) + by + made.slice(end);
	const wanted: Project = { ...before, soundfonts: { ...before.soundfonts, [id]: { path } } };
	if (!isDeepStrictEqual(parseProjectDocument(parse(made)), wanted)) throw new Error("this edit would change something else, so it was not saved");
	return { text: made, place: -1 };
}
