// Purpose: work out which note a click or drag makes, after JukeBox-Exp's piano roll. LLM-built.

import { PPQ } from "../../src/kernel.ts";
import type { NoteEdit } from "../../src/note-edit.ts";
import { sameTone, type Tone } from "../../src/tone.ts";
import type { Picture, PictureNote } from "./picture.ts";

/** Notes snap to a quarter of a beat, or with Ctrl to a 24th. */
export const stepOf = (fine: boolean) => (fine ? PPQ / 24 : PPQ / 4);
const clamp = (v: number, least: number, most: number) => Math.max(least, Math.min(most, v));

/** The free room around `tick` on one key. */
function room(tones: Tone[], length: number, pitch: number, tick: number) {
	const same = tones.filter((t) => t.pitch === pitch);
	return {
		from: Math.max(0, ...same.filter((t) => t.start <= tick).map((t) => t.start + t.length)),
		to: Math.min(length, ...same.filter((t) => t.start > tick).map((t) => t.start)),
	};
}

/** A click: as long as the last note, whatever else plays there. */
export function clicked(tones: Tone[], length: number, pitch: number, tick: number, usual: number, fine: boolean): Tone | undefined {
	const { from, to } = room(tones, length, pitch, tick);
	const unit = fine ? stepOf(true) : usual > PPQ ? PPQ : usual === PPQ || PPQ % usual ? PPQ / 2 : usual;
	let start = Math.max(from, Math.floor(tick / unit) * unit);
	const end = Math.min(to, start + usual);
	start = Math.max(from, Math.min(start, end - usual));
	return end > start ? { start, length: end - start, pitch } : undefined;
}

/** A drag over empty space, to either side. */
export function drawn(tones: Tone[], length: number, pitch: number, pressed: number, tick: number, fine: boolean): Tone | undefined {
	const step = stepOf(fine), { from, to } = room(tones, length, pitch, pressed), floor = (at: number) => Math.floor(at / step) * step;
	const start = Math.max(from, floor(Math.min(pressed, tick))), end = Math.min(to, floor(Math.max(pressed, tick)) + step);
	return end > start ? { start, length: end - start, pitch } : undefined;
}

/** Moves the end of a note that is closest to where it was pressed. */
export function resized(tones: Tone[], length: number, from: Tone, pressed: number, by: number, fine: boolean): Tone {
	const step = stepOf(fine), end = from.start + from.length, tail = pressed >= from.start + from.length / 2;
	const others = tones.filter((t) => !sameTone(t, from)), snap = (at: number) => Math.round((at + by) / step) * step;
	const least = Math.min(step, from.length);
	if (tail) {
		const { to } = room(others, length, from.pitch, from.start);
		return { ...from, length: clamp(snap(end), from.start + least, Math.max(end, to)) - from.start };
	}
	const before = others.filter((t) => t.pitch === from.pitch && t.start < from.start).map((t) => t.start + t.length);
	const start = clamp(snap(from.start), Math.min(from.start, Math.max(0, ...before)), end - least);
	return { ...from, start, length: end - start };
}

/** Whole steps, so a note played a little early stays that way. */
export function carried(length: number, from: Tone, by: number, keys: number, fine: boolean): Tone {
	const step = stepOf(fine);
	return { ...from, start: clamp(from.start + Math.round(by / step) * step, 0, length - from.length), pitch: keys ? clamp(from.pitch + keys, 0, 127) : from.pitch };
}

/** The song after an edit, before the server has saved it. A clip changes everywhere it plays. */
export function withNote(picture: Picture, { track, place, from, to }: NoteEdit): Picture {
	const name = picture.tracks[track]?.inline ? undefined : picture.tracks[track]?.blocks[place]?.name;
	const tracks = picture.tracks.map((t, i) => {
		const places = t.blocks.flatMap((block, j) => ((name === undefined ? i === track && j === place : !t.inline && block.name === name) ? [j] : []));
		if (!places.length) return t;
		const at = (j: number, tone: Tone): PictureNote => [t.blocks[j]!.at + tone.start, tone.length, tone.pitch, j];
		const same = (a: PictureNote, b: PictureNote) => a.every((v, k) => v === b[k]);
		const notes = t.notes.slice();
		for (const j of places) {
			const old = from ? notes.findIndex((n) => same(n, at(j, from))) : -1;
			if (old >= 0) notes.splice(old, 1);
			// The server may have saved it already.
			if (to && !notes.some((n) => same(n, at(j, to)))) notes.push(at(j, to));
		}
		return { ...t, notes: notes.sort((a, b) => a[0] - b[0] || a[2] - b[2]) };
	});
	return { ...picture, tracks };
}
