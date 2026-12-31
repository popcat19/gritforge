// Purpose: take the sound of a track out of one song and put it in a track of another. LLM-built.

import { isDeepStrictEqual } from "node:util";
import { type Node, parse } from "@bgotink/kdl";
import { PPQ } from "./kernel.ts";
import { findVoiceModule } from "./modules/registry.ts";
import { type EqBand, emptyProject, type Project, type ProjectEffect, type ProjectTrack, type ProjectVoice, resolveTrackPattern } from "./project.ts";
import { checkProject } from "./project-check.ts";
import { bandLines, moduleLine, parseProjectDocument } from "./project-kdl.ts";
import { span } from "./song-edit.ts";

/** Pan is not part of it, as a track's place in the mix belongs to the song. */
export type Sound = { voice: ProjectVoice; eq?: EqBand[]; effects?: ProjectEffect[]; gain?: number };

const BAR = 4 * PPQ;
const PREVIEW = 2 * BAR;

export function trackList(p: Project): string {
	return p.tracks.map((t, i) => `  ${i + 1}  ${t.name ?? "(no name)"}  [${t.voice.moduleId}]`).join("\n");
}

/** Finds a track by its number from 1, or by its name. */
export function findTrack(p: Project, wanted: string): number {
	const number = /^\d+$/.test(wanted) ? Number(wanted) - 1 : -1;
	if (p.tracks[number]) return number;
	const same = p.tracks.flatMap((t, i) => (t.name?.toLowerCase() === wanted.toLowerCase() ? [i] : []));
	if (same.length === 1) return same[0]!;
	throw new RangeError(`${same.length > 1 ? `several tracks are named "${wanted}", use a number` : `no track "${wanted}"`}:\n${trackList(p)}`);
}

export function soundOf({ voice, eq, effects, gain }: ProjectTrack): Sound {
	const id = voice.moduleId;
	if (id === "sf2" || id === "slices") throw new RangeError(`${id} plays a separate file, and sounds with files cannot be saved yet`);
	if (!findVoiceModule(id)) throw new RangeError(`this track is silent, there is no sound named ${id}`);
	return { voice, ...(eq?.length && { eq }), ...(effects?.length && { effects }), ...(gain !== undefined && { gain }) };
}

/** A saved sound is a short song: the sound with the first two bars its track plays, so it can be heard by itself. */
export function soundSong(p: Project, track: number, name: string): Project {
	const t = p.tracks[track]!;
	const { notes } = resolveTrackPattern(p, t);
	const from = Math.floor(Math.min(...notes.map((n) => n.start)) / BAR) * BAR;
	const heard = notes
		.filter((n) => n.start < from + PREVIEW)
		.map((n) => ({ ...n, start: n.start - from, length: Math.min(n.length, from + PREVIEW - n.start) }));
	const pattern = { length: PREVIEW, notes: heard.length > 0 ? heard : [{ start: 0, length: PPQ, pitch: 60 }] };
	return { ...emptyProject(p.tempo), tracks: [{ name, ...soundOf(t), pattern }] };
}

/** Reads the sound of the first track. */
export function readSound(text: string): Sound {
	const { issues, project } = checkProject(parse(text));
	const wrong = issues.find((issue) => issue.severity === 1);
	if (wrong) throw new RangeError(wrong.message);
	if (!project?.tracks[0]) throw new RangeError("there is no track in it");
	return soundOf(project.tracks[0]);
}

type Change = { start: number; end: number; by: string };

/** The eq keeps its place. Effects, and an eq the track did not have, go below the voice. */
function chainChanges(text: string, voice: { start: number; end: number }, track: Node, { eq, effects = [] }: Sound): Change[] {
	const newline = text.includes("\r\n") ? "\r\n" : "\n";
	const nextLine = (at: number) => text.indexOf("\n", at) + 1 || text.length;
	const place = (start: number) => {
		const line = text.lastIndexOf("\n", start - 1) + 1, indent = text.slice(line, start);
		return { line, indent, alone: /^[ \t]*$/.test(indent) };
	};
	const extent = (node: Node) => {
		const { start, end } = span(node);
		return { start, end: start + text.slice(start, end).trimEnd().length };
	};
	const block = (indent: string) => ["eq {", ...bandLines(eq!).map((line) => `${indent}    ${line}`), `${indent}}`].join(newline);
	const short = () => `eq { ${bandLines(eq!).join("; ")} }`;
	const removal = (node: Node): Change => {
		const { start, end } = extent(node), { line, alone } = place(start), rest = text.slice(end, nextLine(end));
		if (alone && /^[ \t]*;?\s*$/.test(rest)) return { start: line, end: nextLine(end), by: "" };
		return { start, end: end + (/^[ \t]*;[ \t]*/.exec(rest)?.[0].length ?? 0), by: "" };
	};

	const changes = track.children!.findNodesByName("effect").map(removal);
	const old = track.children!.findNodeByName("eq");
	if (old && eq) {
		const { indent, alone } = place(span(old).start);
		changes.push({ ...extent(old), by: alone ? block(indent) : short() });
	} else if (old) changes.push(removal(old));

	const lines = effects.map((effect) => moduleLine("effect", effect)), added = eq && !old;
	if (!added && lines.length === 0) return changes;
	const { indent, alone } = place(voice.start), after = nextLine(voice.end);
	if (alone && /^[ \t]*;?[ \t]*(\/\/.*)?\r?\n$/.test(text.slice(voice.end, after))) {
		const by = [...(added ? [block(indent)] : []), ...lines].map((line) => `${indent}${line}${newline}`).join("");
		return [...changes, { start: after, end: after, by }];
	}
	const by = [...(added ? [short()] : []), ...lines].map((line) => `${line}; `).join("");
	return [...changes, { start: voice.start, end: voice.start, by }];
}

/** Changes the voice, eq, effects and gain of one track. Notes, pan, comments and spacing around them stay. */
export function useSound(text: string, index: number, sound: Sound): string {
	const doc = parse(text, { storeLocations: true });
	const before = parseProjectDocument(doc);
	const track = before.tracks[index], node = doc.findNodesByName("track")[index];
	if (!track || !node) throw new RangeError(`no track ${index + 1}`);
	const voiceNode = node.children!.findNodeByName("voice")!;
	if (voiceNode.children) throw new RangeError("the voice of this track has something inside it, edit the file instead");
	const voice = { start: span(voiceNode).start, end: Math.max(...voiceNode.entries.map((entry) => span(entry.value).end)) };
	const changes: Change[] = [{ ...voice, by: moduleLine("voice", sound.voice) }, ...chainChanges(text, voice, node, sound)];

	const oldGain = node.getPropertyEntry("gain");
	const gain = sound.gain ?? (oldGain && 1);
	if (oldGain) changes.push({ ...span(oldGain.value), by: String(gain) });
	else if (gain !== undefined) {
		const end = Math.max(span(node.name).end, ...node.entries.map((entry) => span(entry.value).end));
		changes.push({ start: end, end, by: ` gain=${gain}` });
	}

	// From the end, so earlier places stay right.
	const made = changes
		.sort((a, b) => b.start - a.start || b.end - a.end)
		.reduce((done, { start, end, by }) => done.slice(0, start) + by + done.slice(end), text);

	// Reading it back proves that only this track's sound changed.
	const { eq: _eq, effects: _effects, gain: _gain, ...rest } = track;
	const wanted: ProjectTrack = { ...rest, voice: sound.voice, ...(sound.eq && { eq: sound.eq }), ...(sound.effects && { effects: sound.effects }), ...(gain !== undefined && { gain }) };
	const after = parseProjectDocument(parse(made));
	if (!isDeepStrictEqual(after, { ...before, tracks: before.tracks.with(index, wanted) })) {
		throw new Error("this would change something else in the song, so it was not saved");
	}
	return made;
}
