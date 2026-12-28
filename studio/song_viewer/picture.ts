// Purpose: turn a song into the blocks, notes and line numbers the viewer draws. LLM-built.

import { getLocation, parse } from "@bgotink/kdl";
import { PPQ } from "../../src/kernel.ts";
import { findVoiceModule } from "../../src/modules/registry.ts";
import { resolveTrackPattern, type Project } from "../../src/project.ts";

/** Songs do not store a meter yet, so every bar is drawn as 4 beats. */
export const BAR = 4 * PPQ;

export type Block = { name: string; at: number; length: number; line?: number };
export type PictureNote = [start: number, length: number, pitch: number];
export type PictureTrack = { name: string; sound: string; silent: boolean; inline?: true; line?: number; blocks: Block[]; notes: PictureNote[] };
/** `clips` are the names a track can place. An `inline` track holds its own notes and places none. */
export type Picture = { tempo: number; length: number; clips: string[]; tracks: PictureTrack[] };

/** `text` is the KDL that `project` was read from. */
export function makePicture(project: Project, text: string): Picture {
	const nodes = parse(text, { storeLocations: true }).findNodesByName("track");
	const tracks = project.tracks.map((track, i): PictureTrack => {
		const node = nodes[i], { moduleId } = track.voice;
		const pattern = resolveTrackPattern(project, track);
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
		return {
			name: track.name ?? `${moduleId} ${i + 1}`,
			sound: moduleId,
			silent: moduleId !== "sf2" && !findVoiceModule(moduleId),
			...(!blocks && { inline: true as const }),
			line,
			blocks: blocks ?? [{ name: "", at: 0, length: pattern.length, line }],
			notes: pattern.notes.map((n) => [n.start, n.length, n.pitch]),
		};
	});
	const length = Math.max(0, ...tracks.flatMap((t) => t.blocks.map((b) => b.at + b.length)));
	return { tempo: project.tempo, length, clips: Object.keys(project.clips ?? {}), tracks };
}
