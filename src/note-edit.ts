// Purpose: add, change and delete one note in a song's text, leaving every other character alone. LLM-built.

import { isDeepStrictEqual } from "node:util";
import { parse, type Node } from "@bgotink/kdl";
import type { Project, ProjectNote } from "./project.ts";
import { parseProjectDocument } from "./project-kdl.ts";
import { count, cutOut, type Edited, putAfter, span } from "./song-edit.ts";
import { sameTone, type Tone, TONE_KEYS } from "./tone.ts";

/** Changes the clip at `place`, everywhere it plays. Without `from` a note is added, without `to` it is deleted. */
export type NoteEdit = { kind: "note"; track: number; place: number; from?: Tone; to?: Tone };

function readTone(value: unknown): Tone | undefined {
	if (value === undefined) return undefined;
	const { start, length, pitch } = (value ?? {}) as Record<string, unknown>;
	if (!count(start) || !count(length) || length === 0) throw new RangeError("a note needs a start and a length in whole ticks");
	if (typeof pitch !== "number" || !Number.isFinite(pitch)) throw new RangeError("a note needs a pitch");
	return { start, length, pitch };
}

/** Checks an edit that came from outside. */
export function readNoteEdit(value: unknown): NoteEdit {
	const { track, place, from, to } = (value ?? {}) as Record<string, unknown>;
	if (!count(track) || !count(place)) throw new RangeError("track and place must be whole numbers");
	const edit: NoteEdit = { kind: "note", track, place, from: readTone(from), to: readTone(to) };
	if (!edit.from && !edit.to) throw new RangeError("nothing to change");
	if (edit.to && edit.to.pitch !== edit.from?.pitch && !(edit.to.pitch >= 0 && edit.to.pitch <= 127)) throw new RangeError("notes go from 0 to 127");
	return edit;
}

/** Ends at the last property or the closing brace: the parser counts a trailing comment as part of the node. */
const extent = (node: Node) => ({
	start: span(node).start,
	end: node.children ? span(node.children).end + 1 : Math.max(...node.entries.map((entry) => span(entry).end)),
});

export function editNote(text: string, { track: t, place, from, to }: NoteEdit): Edited {
	const doc = parse(text, { storeLocations: true }), before = parseProjectDocument(doc);
	const track = before.tracks[t], trackNode = doc.findNodesByName("track")[t];
	if (!track || !trackNode) throw new RangeError(`no track ${t + 1}`);
	const name = track.placements?.[place]?.clip;
	const pattern = name === undefined ? place === 0 ? track.pattern : undefined : before.clips?.[name];
	const holder = name === undefined ? trackNode.children?.findNodeByName("pattern") : doc.findNodesByName("clip").find((node) => node.getArgument(0) === name);
	if (!pattern || !holder) throw new RangeError("that clip is gone");
	if (to && to.start + to.length > pattern.length) throw new RangeError("the note would end after its clip");

	const nodes = holder.children?.findNodesByName("note") ?? [], { notes } = pattern;
	let made = text, next: ProjectNote[];
	if (from) {
		const index = notes.findIndex((note) => sameTone(note, from)), node = nodes[index];
		if (!node) throw new RangeError("that note is gone");
		if (to) {
			// From the back, so earlier places in the text stay where they are.
			const values = TONE_KEYS.filter((key) => to[key] !== from[key]).map((key) => ({ ...span(node.getPropertyEntry(key)!.value), by: String(to[key]) }));
			for (const { start, end, by } of values.sort((a, b) => b.start - a.start)) made = made.slice(0, start) + by + made.slice(end);
			next = notes.with(index, { ...notes[index]!, ...to });
		} else {
			const { start, end } = extent(node);
			made = cutOut(text, start, end);
			next = notes.toSpliced(index, 1);
		}
	} else {
		// Sounds like the note closest to it, so it is not much louder than the rest.
		const near = notes.reduce<ProjectNote | undefined>((a, b) => (a && Math.abs(a.start - to!.start) <= Math.abs(b.start - to!.start) ? a : b), undefined);
		const added: ProjectNote = { ...to! };
		for (const key of ["velocity", "attackMs", "releaseMs"] as const) if (near?.[key] !== undefined) added[key] = near[key];
		const line = `note ${Object.entries(added).map(([key, value]) => `${key}=${value}`).join(" ")}`;
		const index = notes.findLastIndex((note) => note.start <= added.start), node = nodes[Math.max(0, index)];
		let at = index + 1;
		if (node) {
			const { start, end } = extent(node), put = index < 0 ? undefined : putAfter(text, start, end, line);
			if (put) made = put;
			else {
				// Before it, on a line of its own when that one has its own too.
				const lineStart = text.lastIndexOf("\n", start - 1) + 1, indent = text.slice(lineStart, start);
				const ending = text[text.indexOf("\n", start) - 1] === "\r" ? "\r\n" : "\n";
				made = `${text.slice(0, start)}${line}${/^[ \t]*$/.test(indent) ? ending + indent : "; "}${text.slice(start)}`;
				at = Math.max(0, index);
			}
		} else if (holder.children) {
			const { start } = span(holder.children), lineEnd = /^[ \t]*(\r?\n)/.exec(text.slice(start));
			const lineStart = text.lastIndexOf("\n", span(holder).start - 1) + 1, indent = /^[ \t]*/.exec(text.slice(lineStart))![0];
			made = lineEnd
				? `${text.slice(0, start)}${lineEnd[1]}${indent}    ${line}${text.slice(start + lineEnd[0].length - lineEnd[1]!.length)}`
				: `${text.slice(0, start)} ${line};${text.slice(start)}`;
			at = 0;
		} else {
			const { end } = extent(holder);
			made = `${text.slice(0, end)} { ${line}; }${text.slice(end)}`;
			at = 0;
		}
		next = notes.toSpliced(at, 0, added);
	}

	// Reading it back proves that only this note changed.
	const filled = { ...pattern, notes: next };
	const wanted: Project = name === undefined
		? { ...before, tracks: before.tracks.with(t, { ...track, pattern: filled }) }
		: { ...before, clips: { ...before.clips, [name]: filled } };
	if (!isDeepStrictEqual(parseProjectDocument(parse(made)), wanted)) throw new Error("this edit would change something else, so it was not saved");
	return { text: made, place: -1 };
}
