// Purpose: turn a song into the blocks, notes and line numbers the viewer draws. LLM-built.

import { getLocation, parse } from "@bgotink/kdl";
import { PPQ } from "../../src/kernel.ts";
import { findVoiceModule } from "../../src/modules/registry.ts";
import { type Project, type ProjectTrack } from "../../src/project.ts";

/** Songs do not store a meter yet, so every bar is drawn as 4 beats. */
export const BAR = 4 * PPQ;

export type Block = { name: string; at: number; length: number; line?: number };
/** `block` is the place in its track's blocks. */
export type PictureNote = [start: number, length: number, pitch: number, block: number];
/** Tracks of one `kind` mean the same thing by a pitch, so their notes can be compared. */
export type PictureTrack = { name: string; sound: string; kind: string; silent: boolean; inline?: true; line?: number; blocks: Block[]; notes: PictureNote[] };
/** `clips` are the names a track can place. An `inline` track holds its own notes and places none. */
export type Picture = { tempo: number; length: number; clips: string[]; tracks: PictureTrack[] };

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

/** `text` is the KDL that `project` was read from. */
export function makePicture(project: Project, text: string): Picture {
	const nodes = parse(text, { storeLocations: true }).findNodesByName("track");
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
		const notes = patterns.flatMap(({ at, notes }, j) => notes.map((n): PictureNote => [at + n.start, n.length, n.pitch, j]));
		return {
			name: track.name ?? `${moduleId} ${i + 1}`,
			sound: moduleId,
			kind: kindOf(track),
			silent: moduleId !== "sf2" && !findVoiceModule(moduleId),
			...(!blocks && { inline: true as const }),
			line,
			blocks: blocks ?? [{ name: "", at: 0, length: track.pattern!.length, line }],
			notes: notes.sort((a, b) => a[0] - b[0] || a[2] - b[2]),
		};
	});
	const length = Math.max(0, ...tracks.flatMap((t) => t.blocks.map((b) => b.at + b.length)));
	return { tempo: project.tempo, length, clips: Object.keys(project.clips ?? {}), tracks };
}
