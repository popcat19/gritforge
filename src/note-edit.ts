// Purpose: add, change, bend and delete one note in a song's text, leaving every other character alone. LLM-built.

import { isDeepStrictEqual } from "node:util";
import { parse, type Node } from "@bgotink/kdl";
import { hasWasmVoice } from "./dsp-wasm.ts";
import { findVoiceModule } from "./modules/registry.ts";
import { moveProblem, type Point } from "./pattern.ts";
import type { Project, ProjectNote } from "./project.ts";
import { parseProjectDocument } from "./project-kdl.ts";
import { count, cutOut, type Edited, putAfter, span } from "./song-edit.ts";
import { sameTone, type Tone, TONE_KEYS } from "./tone.ts";

/** Changes the clip at `place`, everywhere it plays. Without `from` a note is added, without `to` it is deleted. `bend` replaces every bend of the note, and an empty one takes them away. */
export type NoteEdit = { kind: "note"; track: number; place: number; from?: Tone; to?: Tone; bend?: Point[] };

function readTone(value: unknown): Tone | undefined {
	if (value === undefined) return undefined;
	const { start, length, pitch } = (value ?? {}) as Record<string, unknown>;
	if (!count(start) || !count(length) || length === 0) throw new RangeError("a note needs a start and a length in whole ticks");
	if (typeof pitch !== "number" || !Number.isFinite(pitch)) throw new RangeError("a note needs a pitch");
	return { start, length, pitch };
}

function readBend(value: unknown, note: Tone | undefined): Point[] | undefined {
	if (value === undefined) return undefined;
	if (!note || !Array.isArray(value)) throw new RangeError("only a note can have bends");
	const bend = value.map((point) => {
		const { at, to } = (point ?? {}) as Record<string, unknown>;
		if (!count(at) || at > note.length || typeof to !== "number") throw new RangeError("a bend needs a time inside its note and a number of semitones");
		return { at, to };
	});
	const problem = moveProblem({ ...note, bend });
	if (problem) throw new RangeError(problem.message);
	return bend;
}

/** Checks an edit that came from outside. */
export function readNoteEdit(value: unknown): NoteEdit {
	const { track, place, from, to, bend } = (value ?? {}) as Record<string, unknown>;
	if (!count(track) || !count(place)) throw new RangeError("track and place must be whole numbers");
	const edit: NoteEdit = { kind: "note", track, place, from: readTone(from), to: readTone(to) };
	const bent = readBend(bend, edit.to);
	if (bent) edit.bend = bent;
	if (!edit.from && !edit.to) throw new RangeError("nothing to change");
	if (edit.to && edit.to.pitch !== edit.from?.pitch && !(edit.to.pitch >= 0 && edit.to.pitch <= 127)) throw new RangeError("notes go from 0 to 127");
	return edit;
}

/** Ends at the last property or the closing brace: the parser counts a trailing comment as part of the node. */
const extent = (node: Node) => ({
	start: span(node).start,
	end: node.children ? span(node.children).end + 1 : Math.max(...node.entries.map((entry) => span(entry).end)),
});

/** Puts lines at the start of a block, each on its own line if the block has lines. */
function putInside(text: string, holder: Node, lines: string[]): string {
	const { start } = span(holder.children!), lineEnd = /^[ \t]*(?:\/\/.*?)?(\r?\n)/.exec(text.slice(start));
	if (!lineEnd) return `${text.slice(0, start)} ${lines.join("; ")};${text.slice(start)}`;
	const lineStart = text.lastIndexOf("\n", span(holder).start - 1) + 1, indent = /^[ \t]*/.exec(text.slice(lineStart))![0];
	const end = start + lineEnd[0].length - lineEnd[1]!.length;
	return `${text.slice(0, end).trimEnd()}${lines.map((line) => `${lineEnd[1]}${indent}    ${line}`).join("")}${text.slice(end)}`;
}

/** Writes the bends of a note anew, where the old ones were. */
function putBends(text: string, note: Node, bend: Point[]): string {
	const lines = bend.map(({ at, to }) => `bend at=${at} to=${to}`), old = note.children?.findNodesByName("bend") ?? [];
	const own = (at: number) => {
		const indent = text.slice(text.lastIndexOf("\n", at - 1) + 1, at), newline = text.indexOf("\n", at);
		return /^[ \t]*$/.test(indent) ? { indent, ending: text[newline - 1] === "\r" ? "\r\n" : "\n" } : undefined;
	};
	if (!note.children) {
		if (!lines.length) return text;
		const { start, end } = extent(note), line = own(start);
		const block = line ? `{${lines.map((l) => `${line.ending}${line.indent}    ${l}`).join("")}${line.ending}${line.indent}}` : `{ ${lines.join("; ")}; }`;
		return `${text.slice(0, end)} ${block}${text.slice(end)}`;
	}
	if (!old.length) return lines.length ? putInside(text, note, lines) : text;
	let made = text;
	for (const node of old.slice(1).reverse()) made = cutOut(made, extent(node).start, extent(node).end);
	const { start, end } = extent(old[0]!), line = own(start);
	if (lines.length) return made.slice(0, start) + lines.join(line ? line.ending + line.indent : "; ") + made.slice(end);
	made = cutOut(made, start, end);
	// Braces with nothing left in them go too.
	const open = span(note.children).start, rest = /^\s*\}/.exec(made.slice(open));
	return rest ? made.slice(0, open).replace(/[ \t]*\{$/, "") + made.slice(open + rest[0].length) : made;
}

export function editNote(text: string, { track: t, place, from, to, bend }: NoteEdit): Edited {
	const doc = parse(text, { storeLocations: true }), before = parseProjectDocument(doc);
	const track = before.tracks[t], trackNode = doc.findNodesByName("track")[t];
	if (!track || !trackNode) throw new RangeError(`no track ${t + 1}`);
	const name = track.placements?.[place]?.clip;
	const pattern = name === undefined ? place === 0 ? track.pattern : undefined : before.clips?.[name];
	const holder = name === undefined ? trackNode.children?.findNodeByName("pattern") : doc.findNodesByName("clip").find((node) => node.getArgument(0) === name);
	if (!pattern || !holder) throw new RangeError("that clip is gone");
	if (to && to.start + to.length > pattern.length) throw new RangeError("the note would end after its clip");

	if (bend?.length && before.tracks.some(({ voice: { moduleId } }) => findVoiceModule(moduleId) && !hasWasmVoice(moduleId))) throw new RangeError("a sound in this song cannot bend yet");

	const nodes = holder.children?.findNodesByName("note") ?? [], { notes } = pattern;
	let made = text, next: ProjectNote[];
	if (from) {
		const index = notes.findIndex((note) => sameTone(note, from)), node = nodes[index];
		if (!node) throw new RangeError("that note is gone");
		if (to) {
			// From the back, so earlier places in the text stay where they are.
			const values = TONE_KEYS.filter((key) => to[key] !== from[key]).map((key) => ({ ...span(node.getPropertyEntry(key)!.value), by: String(to[key]) }));
			for (const { start, end, by } of values.sort((a, b) => b.start - a.start)) made = made.slice(0, start) + by + made.slice(end);
			const { bend: old, ...rest } = notes[index]!, kept = bend ?? old;
			next = notes.with(index, { ...rest, ...to, ...(kept?.length && { bend: kept }) });
			if (bend) {
				const again = parse(made, { storeLocations: true });
				const inside = name === undefined ? again.findNodesByName("track")[t]!.children!.findNodeByName("pattern") : again.findNodesByName("clip").find((n) => n.getArgument(0) === name);
				made = putBends(made, inside!.children!.findNodesByName("note")[index]!, bend);
			}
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
			made = putInside(text, holder, [line]);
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
