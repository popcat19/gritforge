// Purpose: take the sound of a track out of one song and put it in a track of another. LLM-built.

import { isDeepStrictEqual } from "node:util";
import { type Node, parse } from "@bgotink/kdl";
import { PPQ } from "./kernel.ts";
import { findVoiceModule } from "./modules/registry.ts";
import { type EqBand, emptyProject, type Project, type ProjectTrack, type ProjectVoice, resolveTrackPattern } from "./project.ts";
import { checkProject } from "./project-check.ts";
import { bandLines, parseProjectDocument, voiceLine } from "./project-kdl.ts";
import { span } from "./song-edit.ts";

/** Pan is not part of it, as a track's place in the mix belongs to the song. */
export type Sound = { voice: ProjectVoice; eq?: EqBand[]; gain?: number };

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

export function soundOf({ voice, eq, gain }: ProjectTrack): Sound {
	const id = voice.moduleId;
	if (id === "sf2" || id === "slices") throw new RangeError(`${id} plays a separate file, and sounds with files cannot be saved yet`);
	if (!findVoiceModule(id)) throw new RangeError(`this track is silent, there is no sound named ${id}`);
	return { voice, ...(eq?.length && { eq }), ...(gain !== undefined && { gain }) };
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

function eqChange(text: string, voice: { start: number; end: number }, old: Node | undefined, eq: EqBand[] | undefined): Change | undefined {
	const newline = text.includes("\r\n") ? "\r\n" : "\n";
	const lineStart = (at: number) => text.lastIndexOf("\n", at - 1) + 1;
	const nextLine = (at: number) => text.indexOf("\n", at) + 1 || text.length;
	const block = (indent: string) => ["eq {", ...bandLines(eq!).map((line) => `${indent}    ${line}`), `${indent}}`].join(newline);
	const target = old ? span(old) : voice;
	const indent = text.slice(lineStart(target.start), target.start), alone = /^[ \t]*$/.test(indent);
	if (old) {
		const { start } = target, end = start + text.slice(start, target.end).trimEnd().length;
		if (eq) return { start, end, by: alone ? block(indent) : `eq { ${bandLines(eq).join("; ")} }` };
		const rest = text.slice(end, nextLine(end));
		if (alone && /^[ \t]*;?\s*$/.test(rest)) return { start: lineStart(start), end: nextLine(end), by: "" };
		return { start, end: end + (/^[ \t]*;[ \t]*/.exec(rest)?.[0].length ?? 0), by: "" };
	}
	if (!eq) return undefined;
	const after = nextLine(voice.end);
	if (alone && /^[ \t]*;?[ \t]*(\/\/.*)?\r?\n$/.test(text.slice(voice.end, after))) {
		return { start: after, end: after, by: `${indent}${block(indent)}${newline}` };
	}
	return { start: voice.start, end: voice.start, by: `eq { ${bandLines(eq).join("; ")} }; ` };
}

/** Changes the voice, eq and gain of one track. Notes, pan, comments and spacing around them stay. */
export function useSound(text: string, index: number, sound: Sound): string {
	const doc = parse(text, { storeLocations: true });
	const before = parseProjectDocument(doc);
	const track = before.tracks[index], node = doc.findNodesByName("track")[index];
	if (!track || !node) throw new RangeError(`no track ${index + 1}`);
	const voiceNode = node.children!.findNodeByName("voice")!;
	if (voiceNode.children) throw new RangeError("the voice of this track has something inside it, edit the file instead");
	const voice = { start: span(voiceNode).start, end: Math.max(...voiceNode.entries.map((entry) => span(entry.value).end)) };
	const changes: Change[] = [{ ...voice, by: voiceLine(sound.voice) }];

	const eq = eqChange(text, voice, node.children!.findNodeByName("eq"), sound.eq);
	if (eq) changes.push(eq);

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
	const { eq: _eq, gain: _gain, ...rest } = track;
	const wanted: ProjectTrack = { ...rest, voice: sound.voice, ...(sound.eq && { eq: sound.eq }), ...(gain !== undefined && { gain }) };
	const after = parseProjectDocument(parse(made));
	if (!isDeepStrictEqual(after, { ...before, tracks: before.tracks.with(index, wanted) })) {
		throw new Error("this would change something else in the song, so it was not saved");
	}
	return made;
}
