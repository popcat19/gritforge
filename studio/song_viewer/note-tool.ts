// Purpose: draw, move, resize and remove notes with a mouse or finger in the Notes panel. LLM-built.

import { PPQ } from "../../src/kernel.ts";
import type { NoteEdit } from "../../src/note-edit.ts";
import { sameTone, type Tone } from "../../src/tone.ts";
import type { Pen } from "./draw.ts";
import { carried, clicked, drawn, resized, stepOf } from "./note-drag.ts";
import type { Picture, PictureNote } from "./picture.ts";

type Host = {
	canvas: HTMLElement;
	button: HTMLElement;
	allowed(): boolean;
	track(): { index: number; track: Picture["tracks"][number] | undefined; /** The clip chosen in Song, which wins where clips overlap. */ block: number };
	/** The song tick and key at a point. Nothing outside the notes. */
	at(x: number, y: number): { at: number; pitch: number } | undefined;
	/** The place in the track's notes, or -1. */
	noteNear(x: number, y: number, slop: number): number;
	ticksPerPixel(): number;
	keyHeight(): number;
	save(edit: NoteEdit): void;
	/** Lets a key be heard. */
	sound(pitch: number): void;
	/** Gets a key ready to be heard. */
	ready(pitch: number): void;
	noClip(): void;
	draw(): void;
};
type Hand = { place: number; from?: Tone; tick: number; pitch: number; sideways?: boolean; edit?: NoteEdit };

/** How far beside a note still counts, the same for the look of the pointer and for a press. */
const reach = (touch: boolean) => (touch ? 6 : 1);

export function installNoteTool(host: Host) {
	const { canvas, button } = host;
	/** On with a mouse. Fingers scroll with the same drags, so there it has to be asked for. */
	let on = (localStorage.getItem("draw") ?? (matchMedia("(pointer: coarse)").matches ? "off" : "on")) === "on";
	/** What a drag is doing. `from` is missing while it draws a new note. */
	let hand: Hand | undefined;
	let hover: { x: number; y: number; fine: boolean } | undefined;
	/** The length of the last note drawn or changed, which a click uses again. */
	let usual = PPQ / 2;

	const active = () => on && host.allowed();
	const startOf = (place: number) => host.track().track?.blocks[place]?.at ?? 0;
	const toneOf = ([start, length, pitch, block]: PictureNote): Tone => ({ start: start - startOf(block), length, pitch });
	const tonesIn = (place: number) => host.track().track!.notes.filter((n) => n[3] === place).map(toneOf);
	const noteAt = (x: number, y: number, touch: boolean) => host.track().track?.notes[host.noteNear(x, y, reach(touch))];

	function spotAt(x: number, y: number) {
		const { track, block } = host.track(), point = host.at(x, y);
		if (!track || !point) return undefined;
		const covers = (i: number) => !!track.blocks[i] && point.at >= track.blocks[i].at && point.at < track.blocks[i].at + track.blocks[i].length;
		const place = covers(block) ? block : track.blocks.findLastIndex((_, i) => covers(i));
		if (place < 0) return undefined;
		return { place, tick: point.at - startOf(place), length: track.blocks[place]!.length, pitch: Math.max(0, Math.min(127, point.pitch)) };
	}
	function toAdd(x: number, y: number, fine: boolean) {
		const spot = spotAt(x, y), tone = spot && clicked(tonesIn(spot.place), spot.length, spot.pitch, spot.tick, usual, fine);
		return tone && { place: spot.place, tone };
	}
	const edited = (place: number, from?: Tone, to?: Tone): NoteEdit => ({ kind: "note", track: host.track().index, place, from, to });

	function set(next: boolean) {
		on = next;
		localStorage.setItem("draw", next ? "on" : "off");
		button.setAttribute("aria-pressed", String(next));
		hover = undefined;
		canvas.style.cursor = "";
		host.draw();
	}
	set(on);

	canvas.addEventListener("pointermove", (event) => {
		if (event.pointerType !== "mouse" || event.buttons || !active()) return;
		const box = canvas.getBoundingClientRect(), zoomed = box.width / canvas.clientWidth || 1;
		hover = { x: (event.clientX - box.left) / zoomed, y: (event.clientY - box.top) / zoomed, fine: event.ctrlKey || event.metaKey };
		const pitch = spotAt(hover.x, hover.y)?.pitch;
		if (pitch !== undefined) host.ready(pitch);
		canvas.style.cursor = noteAt(hover.x, hover.y, false) ? "pointer" : spotAt(hover.x, hover.y) ? "crosshair" : "";
		host.draw();
	});
	canvas.addEventListener("pointerleave", () => {
		hover = undefined;
		host.draw();
	});

	return {
		get active() {
			return active();
		},
		toggle: () => set(!on),
		/** The change a drag would make if it ended now. */
		get held() {
			return hand?.edit;
		},
		/** For drawing: the grid, and the note held or about to be added. */
		pen(): Pen | undefined {
			if (!active()) return undefined;
			const held = hand?.edit?.to && { place: hand.place, tone: hand.edit.to };
			const shown = held ?? (!hand && hover && !noteAt(hover.x, hover.y, false) ? toAdd(hover.x, hover.y, hover.fine) : undefined);
			return { step: stepOf(false), note: shown && [startOf(shown.place) + shown.tone.start, shown.tone.length, shown.tone.pitch, shown.place] };
		},
		tap(x: number, y: number, touch: boolean, fine: boolean) {
			const note = noteAt(x, y, touch);
			if (note) return host.save(edited(note[3], toneOf(note)));
			const added = toAdd(x, y, fine);
			if (added) {
				host.sound(added.tone.pitch);
				host.save(edited(added.place, undefined, added.tone));
			}
			else if (host.at(x, y) && !spotAt(x, y)) host.noClip();
		},
		/** False leaves the drag to scrolling. */
		grab(x: number, y: number, touch: boolean): boolean {
			hand = undefined;
			if (!active()) return false;
			const note = noteAt(x, y, touch), spot = spotAt(x, y), point = host.at(x, y);
			if (note && point) hand = { place: note[3], from: toneOf(note), tick: point.at - startOf(note[3]), pitch: note[2] };
			// A finger on empty space still scrolls.
			else if (spot && !touch) hand = { place: spot.place, tick: spot.tick, pitch: spot.pitch };
			return !!hand;
		},
		drag(dx: number, dy: number, fine: boolean) {
			const length = hand && host.track().track?.blocks[hand.place]?.length;
			// A save from elsewhere can take the clip away in the middle of a drag.
			if (!hand || length === undefined) return;
			const { from, tick, pitch, place } = hand, by = dx * host.ticksPerPixel();
			hand.sideways ??= Math.abs(dx) >= Math.abs(dy);
			const to = !from
				? drawn(tonesIn(place), length, pitch, tick, Math.max(0, Math.min(length - 1, tick + by)), fine)
				: hand.sideways
					? resized(tonesIn(place), length, from, tick, by, fine)
					: carried(length, from, by, Math.round(-dy / host.keyHeight()), fine);
			const before = hand.edit?.to?.pitch ?? from?.pitch;
			if (to && to.pitch !== before) host.sound(to.pitch);
			hand.edit = to && edited(place, from, to);
			host.draw();
		},
		drop(done: boolean) {
			const edit = hand?.edit;
			hand = undefined;
			host.draw();
			if (!done || !edit?.to || (edit.from && sameTone(edit.from, edit.to))) return;
			usual = edit.to.length;
			host.save(edit);
		},
		cancel() {
			hand = undefined;
		},
	};
}
