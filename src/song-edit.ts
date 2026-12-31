// Purpose: move, copy, add and delete clips in a song's text, leaving every other character alone. LLM-built.

import { isDeepStrictEqual } from "node:util";
import { getLocation, parse, type Node } from "@bgotink/kdl";
import { PPQ } from "./kernel.ts";
import type { Project, ProjectClipPlacement } from "./project.ts";
import { parseProjectDocument } from "./project-kdl.ts";

/** `track` and `place` count from 0 in file order. `at` is in ticks. */
export type ClipEdit =
	| { kind: "move" | "copy"; track: number; place: number; at: number }
	| { kind: "delete"; track: number; place: number }
	| { kind: "add"; track: number; clip: string; at: number };

/** `place` is the clip that was moved or made, or -1 after a delete. */
export type Edited = { text: string; place: number };

/** Keeps a slip of the finger from asking for hours of sound. */
export const LAST_START = 1000 * 4 * PPQ;

export const count = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0;

/** Checks an edit that came from outside. */
export function readClipEdit(value: unknown): ClipEdit {
	const e = (value ?? {}) as Record<string, unknown>;
	const { kind, track, place, clip, at } = e;
	if (!count(track)) throw new RangeError("track must be a whole number");
	if (kind === "delete" && count(place)) return { kind, track, place };
	if (!count(at) || at > LAST_START) throw new RangeError("clips can start from bar 1 to bar 1001");
	if ((kind === "move" || kind === "copy") && count(place)) return { kind, track, place, at };
	if (kind === "add" && typeof clip === "string") return { kind, track, clip, at };
	throw new RangeError("unknown edit");
}

/** Where something was read in the text. */
export const span = (item: object) => {
	const at = getLocation(item as Node);
	if (!at) throw new Error("the song has no locations");
	return { start: at.start.offset, end: at.end.offset };
};

/** Ends at the last property: the parser counts a trailing comment as part of the node. */
function extent(node: Node) {
	if (node.children) throw new RangeError("this clip has something inside it, edit the file instead");
	return { start: span(node).start, end: Math.max(...node.entries.map((entry) => span(entry).end)) };
}

/** The rest of the lines around a part of the text. */
function around(text: string, start: number, end: number) {
	const lineStart = text.lastIndexOf("\n", start - 1) + 1, newline = text.indexOf("\n", end);
	const lineEnd = newline < 0 ? text.length : newline + 1, indent = text.slice(lineStart, start);
	return { lineStart, lineEnd, newline, indent, rest: text.slice(end, lineEnd), alone: /^[ \t]*$/.test(indent) };
}

/** Takes the whole line along when nothing else is on it. */
export function cutOut(text: string, start: number, end: number): string {
	const { lineStart, lineEnd, rest, alone } = around(text, start, end);
	if (alone && /^[ \t]*;?\s*$/.test(rest)) return text.slice(0, lineStart) + text.slice(lineEnd);
	return text.slice(0, start) + text.slice(end + (/^[ \t]*;[ \t]*/.exec(rest)?.[0].length ?? 0));
}

/** On the next line. Nothing when other things share this one. */
export function putAfter(text: string, start: number, end: number, line: string): string | undefined {
	const { lineEnd, newline, indent, rest, alone } = around(text, start, end);
	// A comment at the end of the line stays with what it was written for.
	if (!alone || newline < 0 || !/^[ \t]*;?[ \t]*(\/\/.*)?\r?\n$/.test(rest)) return undefined;
	return `${text.slice(0, lineEnd)}${indent}${line}${rest.endsWith("\r\n") ? "\r\n" : "\n"}${text.slice(lineEnd)}`;
}

export function editClips(text: string, edit: ClipEdit): Edited {
	const doc = parse(text, { storeLocations: true });
	const before = parseProjectDocument(doc);
	const track = before.tracks[edit.track], node = doc.findNodesByName("track")[edit.track];
	if (!track || !node) throw new RangeError(`no track ${edit.track + 1}`);
	const places = track.placements, nodes = node.children?.findNodesByName("place") ?? [];
	if (!places) throw new RangeError("this track has its notes written inside it, so it has no clips to edit");
	const index = edit.kind === "add" ? places.length - 1 : edit.place;
	const old = places[index], target = nodes[index];
	if (!old || !target) throw new RangeError("that clip is gone");
	if (edit.kind === "add" && !Object.hasOwn(before.clips ?? {}, edit.clip)) throw new RangeError(`unknown clip "${edit.clip}"`);

	const { start, end } = extent(target);
	let made: string, next: ProjectClipPlacement[], place = index;
	if (edit.kind === "move") {
		const value = span(target.getPropertyEntry("at")!.value);
		made = text.slice(0, value.start) + edit.at + text.slice(value.end);
		next = places.with(index, { ...old, at: edit.at });
	} else if (edit.kind === "delete") {
		if (places.length === 1) throw new RangeError("a track needs at least one clip");
		made = cutOut(text, start, end);
		next = places.toSpliced(index, 1);
		place = -1;
	} else {
		const added = { clip: edit.kind === "add" ? edit.clip : old.clip, at: edit.at };
		const line = `place clip=${JSON.stringify(added.clip)} at=${added.at}`;
		const put = putAfter(text, start, end, line);
		if (put) place = index + 1;
		made = put ?? `${text.slice(0, start)}${line}; ${text.slice(start)}`;
		next = places.toSpliced(place, 0, added);
	}

	// Reading it back proves that only this clip changed.
	const wanted: Project = { ...before, tracks: before.tracks.with(edit.track, { ...track, placements: next }) };
	if (!isDeepStrictEqual(parseProjectDocument(parse(made)), wanted)) throw new Error("this edit would change something else, so it was not saved");
	return { text: made, place };
}
