// Purpose: turn a song into the blocks, notes and line numbers the viewer draws. LLM-built.

import { getLocation } from "@bgotink/kdl";
import { PPQ } from "../../src/kernel.ts";
import { type KnobGroup, knobsOf } from "../../src/knobs.ts";
import { findVoiceModule } from "../../src/modules/registry.ts";
import type { Note, Point, Vibrato } from "../../src/pattern.ts";
import type { Project, ProjectTrack } from "../../src/project.ts";
import { readDocument } from "../../src/song-text.ts";

/** Songs do not store a meter yet, so every bar is drawn as 4 beats. */
export const BAR = 4 * PPQ;

export type Block = { name: string; at: number; length: number; line?: number };
/** How the pitch moves inside a note, in ticks from its start and semitones from its pitch. */
export type Moves = { bend?: Point[]; vibrato?: Vibrato[] };
/** `block` is the place in its track's blocks. */
export type PictureNote = [start: number, length: number, pitch: number, block: number, moves?: Moves];

/** Semitones away from its pitch, `at` ticks into a note. Without the swing of a vibrato. */
export function bentBy({ bend = [] }: Moves, at: number): number {
	let last: Point = { at: 0, to: 0 };
	for (const point of bend) {
		if (point.at > at) return last.to + ((point.to - last.to) * (at - last.at)) / (point.at - last.at);
		last = point;
	}
	return last.to;
}
function movesOf({ bend, vibrato }: Note): [] | [Moves] {
	const bends = bend?.some((p) => p.to), swings = vibrato?.some((v) => v.hz && v.depth);
	return bends || swings ? [{ ...(bends && { bend }), ...(swings && { vibrato }) }] : [];
}
/** Tracks of one `kind` mean the same thing by a pitch, so their notes can be compared. */
export type PictureTrack = { name: string; sound: string; kind: string; silent: boolean; /** File name of its SoundFont. */ font?: string; inline?: true; line?: number; blocks: Block[]; notes: PictureNote[]; knobs: KnobGroup[] };
/** `clips` are what a track can place. An `inline` track holds its own notes and places none. */
export type Picture = { tempo: number; length: number; clips: { name: string; length: number }[]; tracks: PictureTrack[] };

const DRUMS = ["kick", "snare", "hat", "jukebox-noise", "jukebox-drumset"];
function kindOf({ voice: { moduleId, params }, sample }: ProjectTrack): string {
	if (moduleId === "slices") return `slices of ${sample}`;
	const drums = moduleId === "sf2" ? params.channel === 9 || params.bank === 128 : DRUMS.includes(moduleId);
	return drums ? "drums" : "keys";
}

const longest = new WeakMap<PictureNote[], number>();
/** The first and last places of the notes that may sound between two ticks, so long songs need not be searched whole. */
export function notesBetween(notes: PictureNote[], from: number, to: number): [first: number, end: number] {
	let most = longest.get(notes);
	if (most === undefined) longest.set(notes, (most = notes.reduce((a, n) => Math.max(a, n[1]), 0)));
	const firstFrom = (tick: number) => {
		let low = 0, high = notes.length;
		while (low < high) {
			const middle = (low + high) >> 1;
			if (notes[middle]![0] < tick) low = middle + 1;
			else high = middle;
		}
		return low;
	};
	return [firstFrom(from - most), firstFrom(to)];
}

/** The place of the last note that sounds at `tick`, or -1. */
export function noteAt(notes: PictureNote[], tick: number): number {
	const [first, end] = notesBetween(notes, tick, tick + 1);
	for (let i = end - 1; i >= first; i--) if (tick < notes[i]![0] + notes[i]![1]) return i;
	return -1;
}

/** `text` is the KDL that `project` was read from. */
/** The track a song opens with: the first melody that can be heard, as in BeepBox, before any drums. */
export function openingTrack({ tracks }: Picture): number {
	const played = (t: PictureTrack) => t.notes.length > 0, tries = [(t: PictureTrack) => played(t) && t.kind === "keys" && !t.silent, (t: PictureTrack) => played(t) && !t.silent, played];
	return Math.max(0, tries.map((fits) => tracks.findIndex(fits)).find((i) => i >= 0) ?? 0);
}

export function makePicture(project: Project, text: string): Picture {
	const nodes = readDocument(text).findNodesByName("track");
	const tracks = project.tracks.map((track, i): PictureTrack => {
		const node = nodes[i], { moduleId } = track.voice;
		const places = node?.children?.findNodesByName("place") ?? [];
		const line = node && getLocation(node)?.start.line;
		const blocks = track.placements?.map(
			({ clip, at }, j): Block => ({
				name: clip,
				at,
				length: project.clips![clip]!.length,
				line: places[j] && getLocation(places[j])?.start.line,
			}),
		);
		const patterns = track.placements?.map(({ clip, at }) => ({ at, ...project.clips![clip]! })) ?? [{ at: 0, ...track.pattern! }];
		const notes = patterns.flatMap(({ at, notes }, j) => notes.map((n): PictureNote => [at + n.start, n.length, n.pitch, j, ...movesOf(n)]));
		return {
			name: track.name ?? `${moduleId} ${i + 1}`,
			sound: moduleId,
			kind: kindOf(track),
			silent: moduleId !== "sf2" && !findVoiceModule(moduleId),
			...(track.soundfont !== undefined && { font: project.soundfonts?.[track.soundfont]?.path.split("/").pop() }),
			...(!blocks && { inline: true as const }),
			line,
			blocks: blocks ?? [{ name: "", at: 0, length: track.pattern!.length, line }],
			notes: notes.sort((a, b) => a[0] - b[0] || a[2] - b[2]),
			knobs: knobsOf(track),
		};
	});
	const length = Math.max(0, ...tracks.flatMap((t) => t.blocks.map((b) => b.at + b.length)));
	return { tempo: project.tempo, length, clips: Object.entries(project.clips ?? {}).map(([name, { length }]) => ({ name, length })), tracks };
}
