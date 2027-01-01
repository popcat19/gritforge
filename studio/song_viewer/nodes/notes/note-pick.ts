// Purpose: remember the picked note and its bend point, and gather quick changes to it into one save. LLM-built.

import type { NoteEdit } from "../../../../src/note-edit.ts";
import type { Point } from "../../../../src/pattern.ts";
import { sameTone, type Tone } from "../../../../src/tone.ts";
import type { Host } from "../../node_kit/node.ts";
import type { Picture } from "../../picture.ts";
import { isSamePoints, worthKeeping } from "./bend-drag.ts";

/** Key presses closer together than this are saved and undone as one. */
const TOGETHER_MS = 400;

export type Picked = { place: number; tone: Tone; points: Point[]; /** The picked bend point, or -1. */ point: number; /** Of its clip. */ length: number };
type Held = { opened: number; track: number; block: number; place: number; /** As it was last saved. */ tone: Tone; point: number };

export function createPick(host: Pick<Host, "song" | "choose" | "redraw"> & { save(edit: NoteEdit): void }) {
	const { song } = host;
	let pick: Held | undefined, draft: { id: string; edit: NoteEdit & { to: Tone }; /** Saved as no bend, while its flat points still show. */ flat?: true } | undefined, timer = 0;

	const find = (picture: Picture, { track, place }: Held, tone: Tone) => {
		const shown = picture.tracks[track], at = shown?.blocks[place]?.at ?? 0;
		return shown ? shown.notes.findIndex((n) => n[3] === place && n[0] - at === tone.start && n[1] === tone.length && n[2] === tone.pitch) : -1;
	};
	const savedPoints = () => (pick && song.picture.tracks[pick.track]?.notes[find(song.picture, pick, pick.tone)]?.[4]?.bend) ?? [];

	function now(): Picked | undefined {
		if (!pick) return undefined;
		const block = song.picture.tracks[pick.track]?.blocks[pick.place];
		// Something else was picked, or the note is gone.
		if (pick.opened !== song.opened || pick.track !== song.track || song.chosen.spot >= 0 || song.chosen.block !== pick.block || !block || find(song.picture, pick, pick.tone) < 0) return void clear();
		const points = draft?.edit.bend ?? savedPoints();
		return { place: pick.place, tone: draft?.edit.to ?? pick.tone, points, point: pick.point < points.length ? pick.point : -1, length: block.length };
	}
	function flush() {
		clearTimeout(timer);
		if (!draft || !pick) return;
		const { id, edit } = draft, { bend: drawn, ...rest } = edit, bend = drawn && worthKeeping(drawn);
		if (id !== song.id) return void (draft = undefined);
		const bent = !!bend && !isSamePoints(bend, savedPoints());
		// A point that bends nothing yet stays here until it is moved.
		if (!bent && sameTone(edit.from!, edit.to)) return;
		pick.tone = edit.to;
		draft = bent && drawn.length && !bend.length ? { id, edit: { ...edit, from: edit.to }, flat: true } : undefined;
		host.save(bent ? { ...rest, bend } : rest);
	}
	function clear() {
		flush();
		pick = draft = undefined;
	}
	return {
		now,
		flush,
		clear,
		select(place: number, tone: Tone) {
			clear();
			host.choose({ note: -1, spot: -1 });
			pick = { opened: song.opened, track: song.track, block: song.chosen.block, place, tone, point: -1 };
		},
		selectPoint(point: number) {
			if (pick) pick.point = point;
			host.redraw();
		},
		/** Shown at once, and saved after a pause or with `flush`. */
		change(to: Tone, bend?: Point[]) {
			if (!pick) return;
			draft = { id: song.id, edit: { kind: "note", track: pick.track, place: pick.place, from: pick.tone, to, bend: bend ?? draft?.edit.bend } };
			clearTimeout(timer);
			timer = window.setTimeout(flush, TOGETHER_MS);
			host.redraw();
		},
		/** Takes back what is not saved yet. */
		discard() {
			clearTimeout(timer);
			draft = undefined;
			host.redraw();
		},
		get draft() {
			return draft?.edit;
		},
		/** True when that was all there was to take back. */
		undo(): boolean {
			const unsaved = !!draft && !draft.flat;
			this.discard();
			return unsaved;
		},
		/** Its place in the track's notes, in a picture that shows the draft. */
		indexIn: (picture: Picture) => (pick && now() ? find(picture, pick, draft?.edit.to ?? pick.tone) : -1),
	};
}
