// Purpose: show a note edit in a picture of the song before the server has saved it. LLM-built.

import type { NoteEdit } from "../../../src/note-edit.ts";
import type { Tone } from "../../../src/tone.ts";
import type { Moves, Picture, PictureNote } from "../picture.ts";

/** The song after an edit, before the server has saved it. A clip changes everywhere it plays. */
export function withNote(picture: Picture, { track, place, from, to, bend }: NoteEdit): Picture {
	const name = picture.tracks[track]?.inline ? undefined : picture.tracks[track]?.blocks[place]?.name;
	const tracks = picture.tracks.map((t, i) => {
		const places = t.blocks.flatMap((block, j) => ((name === undefined ? i === track && j === place : !t.inline && block.name === name) ? [j] : []));
		if (!places.length) return t;
		const at = (j: number, tone: Tone): [number, number, number, number] => [t.blocks[j]!.at + tone.start, tone.length, tone.pitch, j];
		const same = (a: PictureNote, b: number[]) => b.every((v, k) => v === a[k]);
		const notes = t.notes.slice();
		for (const j of places) {
			const old = from ? notes.findIndex((n) => same(n, at(j, from))) : -1;
			// Its bends go where it goes.
			const [was] = old >= 0 ? notes.splice(old, 1) : [], { bend: bent, vibrato } = was?.[4] ?? ({} as Moves), kept = bend ?? bent;
			const moves = (kept?.length || vibrato) && { ...(kept?.length && { bend: kept }), ...(vibrato && { vibrato }) };
			// The server may have saved it already.
			if (to && !notes.some((n) => same(n, at(j, to)))) notes.push(moves ? [...at(j, to), moves] : at(j, to));
		}
		return { ...t, notes: notes.sort((a, b) => a[0] - b[0] || a[2] - b[2]) };
	});
	return { ...picture, tracks };
}
