// Purpose: turn one knob of a track in a song's text, leaving every other character alone. LLM-built.

import { isDeepStrictEqual } from "node:util";
import { hasWasmVoice } from "./dsp-wasm.ts";
import { type KnobPart, knobsOf } from "./knobs.ts";
import { findVoiceModule } from "./modules/registry.ts";
import { normalizeParamValue } from "./modules/voice-module.ts";
import type { Project, ProjectTrack } from "./project.ts";
import { count, type Edited, span } from "./song-edit.ts";
import { projectIn, readDocument } from "./song-text.ts";

/** Edits with the same `turn` are parts of one drag, which is undone as one. */
export type KnobEdit = { kind: "knob"; track: number; part: KnobPart; id: string; value: number; turn?: number };

/** Checks an edit that came from outside. */
export function readKnobEdit(value: unknown): KnobEdit {
	const { track, part, id, value: to, turn } = (value ?? {}) as Record<string, unknown>;
	if (!count(track) || !(part === "track" || part === "voice" || count(part)) || typeof id !== "string") throw new RangeError("unknown knob");
	if (typeof to !== "number" || !Number.isFinite(to)) throw new RangeError("a knob needs a number");
	return { kind: "knob", track, part, id, value: to, ...(typeof turn === "number" && { turn }) };
}

function turned(track: ProjectTrack, part: KnobPart, id: string, value: number): ProjectTrack {
	if (part === "track") return { ...track, [id]: value };
	const turn = (module: ProjectTrack["voice"]) => ({ ...module, params: { ...module.params, [id]: value } });
	return part === "voice" ? { ...track, voice: turn(track.voice) } : { ...track, effects: track.effects!.with(part, turn(track.effects![part]!)) };
}

export function turnKnob(text: string, { track: t, part, id, value }: KnobEdit): Edited {
	const doc = readDocument(text), before = projectIn(doc);
	const track = before.tracks[t], trackNode = doc.findNodesByName("track")[t];
	if (!track || !trackNode) throw new RangeError(`no track ${t + 1}`);
	const knob = knobsOf(track).find((group) => group.part === part)?.knobs.find((k) => k.id === id);
	const node = part === "track" ? trackNode : part === "voice" ? trackNode.children!.findNodeByName("voice") : trackNode.children!.findNodesByName("effect")[part];
	if (!knob || !node) throw new RangeError(`no knob ${id} there`);
	const next = normalizeParamValue(knob, value), old = node.getPropertyEntry(id);
	if (next === knob.value) return { text, place: -1 };
	// Volume and pan make a song stereo, which only the Rust engine plays.
	if (part === "track" && before.tracks.some(({ voice: { moduleId } }) => findVoiceModule(moduleId) && !hasWasmVoice(moduleId))) throw new RangeError("a sound in this song has no volume or pan yet");
	let made: string;
	if (old) {
		const { start, end } = span(old.value);
		made = text.slice(0, start) + next + text.slice(end);
	} else {
		// After the last property, or after the name of a bare track.
		const end = node.entries.length ? Math.max(...node.entries.map((entry) => span(entry).end)) : span(node.name).end;
		made = `${text.slice(0, end)} ${id}=${next}${text.slice(end)}`;
	}
	// Reading it back proves that only this knob changed.
	const wanted: Project = { ...before, tracks: before.tracks.with(t, turned(track, part, id, next)) };
	if (!isDeepStrictEqual(projectIn(readDocument(made)), wanted)) throw new Error("this edit would change something else, so it was not saved");
	return { text: made, place: -1 };
}
