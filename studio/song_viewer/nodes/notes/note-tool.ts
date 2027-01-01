// Purpose: draw, pick, move, resize, bend and remove notes with a mouse or finger in the Notes panel. LLM-built.

import { PPQ } from "../../../../src/kernel.ts";
import type { NoteEdit } from "../../../../src/note-edit.ts";
import type { Point } from "../../../../src/pattern.ts";
import { sameTone, type Tone } from "../../../../src/tone.ts";
import type { Setting } from "../../node_kit/node.ts";
import { addPoint, bendStep, emptiest, movePoint, toneStep, worthKeeping } from "./bend-drag.ts";
import { carried, clicked, drawn, resized, stepOf } from "./note-drag.ts";
import type { Picture, PictureNote } from "../../picture.ts";
import type { Pen } from "./draw.ts";
import type { createPick, Picked } from "./note-pick.ts";

type Host = {
	canvas: HTMLElement;
	button: HTMLElement;
	/** On with a mouse. Fingers scroll with the same drags, so there it has to be asked for. */
	on: Setting;
	allowed(): boolean;
	track(): { index: number; track: Picture["tracks"][number] | undefined; /** The clip chosen in Song, which wins where clips overlap. */ block: number };
	/** The song tick and key at a point. Nothing outside the notes. */
	at(x: number, y: number): { at: number; pitch: number } | undefined;
	picture(): Picture;
	/** The place in the track's notes, or -1. */
	noteNear(x: number, y: number, slop: number): number;
	/** Where a song tick and a pitch are on screen. */
	spot(tick: number, pitch: number): { x: number; y: number };
	pick: ReturnType<typeof createPick>;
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
type Way = "draw" | "resize" | "carry" | "shift" | "bend" | "point";
type Hand = { place: number; from?: Tone; tick: number; pitch: number; /** What the first move decided. */ way?: Way; /** The picked note, which bends. */ picked?: Picked; /** The bend point held, and all points as they were when it was taken. */ point?: number; points?: Point[]; edit?: NoteEdit };

/** How far beside a note still counts, the same for the look of the pointer and for a press. */
const reach = (touch: boolean) => (touch ? 6 : 1);
/** How far around a bend point, and how far into a note from its ends. */
const pointReach = (touch: boolean) => (touch ? 16 : 8);
const END = 8;

export function installNoteTool(host: Host) {
	const { canvas, button, pick } = host;
	/** What a drag is doing. `from` is missing while it draws a new note. */
	let hand: Hand | undefined;
	let hover: { x: number; y: number; fine: boolean } | undefined;
	/** The length of the last note drawn or changed, which a click uses again. */
	let usual = PPQ / 2;

	const active = () => host.on.value && host.allowed();
	const startOf = (place: number) => host.track().track?.blocks[place]?.at ?? 0;
	const toneOf = ([start, length, pitch, block]: PictureNote): Tone => ({ start: start - startOf(block), length, pitch });
	const tonesIn = (place: number) => host.track().track!.notes.filter((n) => n[3] === place).map(toneOf);
	const noteAt = (x: number, y: number, touch: boolean) => host.track().track?.notes[host.noteNear(x, y, reach(touch))];

	const isPicked = (x: number, y: number, touch: boolean) => {
		const i = host.noteNear(x, y, reach(touch));
		return i >= 0 && i === pick.indexIn(host.picture());
	};
	/** The bend point of the picked note under a finger, or -1. */
	function pointNear(x: number, y: number, touch: boolean): number {
		const picked = pick.now();
		let best = -1, least = pointReach(touch);
		picked?.points.forEach(({ at, to }, i) => {
			if (at > picked.tone.length) return;
			const p = host.spot(startOf(picked.place) + picked.tone.start + at, picked.tone.pitch + to), off = Math.hypot(p.x - x, p.y - y);
			if (off < least) [best, least] = [i, off];
		});
		return best;
	}
	/** Near an end of the note a sideways drag resizes. Short notes keep a middle. */
	function nearEnd({ tone }: Picked, tick: number) {
		const inside = tick - tone.start, end = Math.min(END * host.ticksPerPixel(), tone.length / 4);
		return inside <= end ? "start" : inside >= tone.length - end ? "end" : undefined;
	}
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
		if (!next) pick.clear();
		host.on.value = next;
		button.setAttribute("aria-pressed", String(next));
		hover = undefined;
		canvas.style.cursor = "";
		host.draw();
	}
	set(host.on.value);

	canvas.addEventListener("pointermove", (event) => {
		if (event.pointerType !== "mouse" || event.buttons || !active()) return;
		const box = canvas.getBoundingClientRect(), zoomed = box.width / canvas.clientWidth || 1;
		hover = { x: (event.clientX - box.left) / zoomed, y: (event.clientY - box.top) / zoomed, fine: event.ctrlKey || event.metaKey };
		const pitch = spotAt(hover.x, hover.y)?.pitch;
		if (pitch !== undefined) host.ready(pitch);
		const picked = pick.now(), onPoint = pointNear(hover.x, hover.y, false) >= 0, onPicked = onPoint || isPicked(hover.x, hover.y, false);
		// The canvas moves a whole node with Alt, except here.
		canvas.toggleAttribute("data-takes-alt", onPicked);
		if (onPicked) {
			const spot = spotAt(hover.x, hover.y);
			canvas.style.cursor = !onPoint && picked && spot && nearEnd(picked, spot.tick) ? "ew-resize" : "move";
		} else canvas.style.cursor = noteAt(hover.x, hover.y, false) ? "pointer" : spotAt(hover.x, hover.y) ? "crosshair" : "";
		host.draw();
	});
	canvas.addEventListener("pointerleave", () => {
		hover = undefined;
		host.draw();
	});

	const heardAt = ({ tone }: Picked, points: Point[], point: number) => Math.max(0, Math.min(127, Math.round(tone.pitch + (points[point]?.to ?? 0))));
	/** Hears the key a bend reaches when that changes. */
	function hearBend(picked: Picked, before: Point[], points: Point[], point: number) {
		if (heardAt(picked, points, point) !== heardAt(picked, before, point)) host.sound(heardAt(picked, points, point));
	}
	function changeBend(picked: Picked, points: Point[], point: number) {
		hearBend(picked, picked.points, points, point);
		pick.change(picked.tone, points);
	}
	function bendBy(held: Hand, picked: Picked, by: number, keys: number, fine: boolean) {
		const { tone } = picked, step = bendStep(fine);
		if (held.point === undefined) {
			const inside = held.tick - tone.start, at = nearEnd(picked, held.tick) === "end" ? tone.length : Math.round(inside / step) * step;
			const there = picked.points.findIndex((p) => p.at === at), added = there < 0 ? addPoint(picked.points, tone.length, at) : { points: picked.points, index: there };
			[held.points, held.point] = [added.points, added.index];
		}
		const { points, point } = held, from = points![point]!, grain = toneStep(fine);
		// A new point stays where the note was pressed.
		const at = held.way === "point" ? from.at + Math.round(by / step) * step : from.at;
		const bend = movePoint(points!, tone.length, point, { at, to: from.to + Math.round(keys / grain) * grain }, tone.pitch);
		hearBend(picked, held.edit?.bend ?? points!, bend, point);
		held.edit = { ...edited(held.place, tone, tone), bend };
		host.draw();
	}

	return {
		get active() {
			return active();
		},
		toggle: () => set(!host.on.value),
		/** The change a drag would make if it ended now. */
		get held() {
			return hand?.edit ?? pick.draft;
		},
		get dragging() {
			return !!hand?.edit;
		},
		get picked() {
			return active() ? pick.now() : undefined;
		},
		/** For drawing: the grid, and the note held or about to be added. */
		pen(): Pen | undefined {
			if (!active()) return undefined;
			const picked = pick.now();
			if (picked && !(hand && !hand.picked)) {
				const bent = hand?.edit, tone = bent?.to ?? picked.tone;
				const bends = { points: (bent?.bend ?? picked.points).filter((p) => p.at <= tone.length), point: hand?.point ?? picked.point, start: startOf(picked.place) + tone.start, pitch: tone.pitch };
				const over = !hand && hover && !noteAt(hover.x, hover.y, false) && pointNear(hover.x, hover.y, false) < 0 ? toAdd(hover.x, hover.y, hover.fine) : undefined;
				return { step: stepOf(false), bends, note: over && [startOf(over.place) + over.tone.start, over.tone.length, over.tone.pitch, over.place] };
			}
			const held = hand?.edit?.to && { place: hand.place, tone: hand.edit.to };
			const shown = held ?? (!hand && hover && !noteAt(hover.x, hover.y, false) ? toAdd(hover.x, hover.y, hover.fine) : undefined);
			return { step: stepOf(false), note: shown && [startOf(shown.place) + shown.tone.start, shown.tone.length, shown.tone.pitch, shown.place] };
		},
		tap(x: number, y: number, touch: boolean, fine: boolean) {
			const point = pointNear(x, y, touch);
			if (point >= 0) return pick.selectPoint(point);
			pick.flush();
			const note = noteAt(x, y, touch), picked = note && isPicked(x, y, touch);
			if (picked && !fine) return this.remove();
			// As in BeepBox. A finger has no Ctrl, so there the first tap picks and the next one removes.
			if (note && !touch && !fine) {
				pick.clear();
				return host.save(edited(note[3], toneOf(note)));
			}
			if (note) {
				host.sound(note[2]);
				return pick.select(note[3], toneOf(note));
			}
			const added = toAdd(x, y, fine);
			if (added) {
				host.sound(added.tone.pitch);
				host.save(edited(added.place, undefined, added.tone));
				pick.select(added.place, added.tone);
			} else if (host.at(x, y) && !spotAt(x, y)) host.noClip();
		},
		/** False leaves the drag to scrolling. */
		grab(x: number, y: number, touch: boolean): boolean {
			hand = undefined;
			if (!active()) return false;
			pick.flush();
			const picked = pick.now(), held = pointNear(x, y, touch);
			if (picked && (held >= 0 || isPicked(x, y, touch))) {
				const at = host.at(x, y);
				if (!at) return false;
				hand = { place: picked.place, from: picked.tone, tick: at.at - startOf(picked.place), pitch: picked.tone.pitch, picked, ...(held >= 0 && { way: "point", point: held, points: picked.points }) };
				return true;
			}
			const note = noteAt(x, y, touch), spot = spotAt(x, y), point = host.at(x, y);
			if (note && point) hand = { place: note[3], from: toneOf(note), tick: point.at - startOf(note[3]), pitch: note[2] };
			// A finger on empty space still scrolls.
			else if (spot && !touch) hand = { place: spot.place, tick: spot.tick, pitch: spot.pitch };
			return !!hand;
		},
		drag(dx: number, dy: number, fine: boolean, alt = false) {
			const length = hand && host.track().track?.blocks[hand.place]?.length;
			// A save from elsewhere can take the clip away in the middle of a drag.
			if (!hand || length === undefined) return;
			const { from, tick, pitch, place } = hand, by = dx * host.ticksPerPixel();
			const sideways = Math.abs(dx) >= Math.abs(dy), { picked } = hand;
			hand.way ??= !from ? "draw" : !picked ? (sideways ? "resize" : "carry") : alt ? "carry" : !sideways ? "bend" : nearEnd(picked, tick) ? "resize" : "shift";
			const { way } = hand;
			if (picked && (way === "bend" || way === "point")) return bendBy(hand, picked, by, -dy / host.keyHeight(), fine);
			const to = !from
				? drawn(tonesIn(place), length, pitch, tick, Math.max(0, Math.min(length - 1, tick + by)), fine)
				: way === "resize"
					? resized(tonesIn(place), length, from, tick, by, fine)
					: carried(length, from, by, way === "shift" ? 0 : Math.round(-dy / host.keyHeight()), fine);
			const before = hand.edit?.to?.pitch ?? from?.pitch;
			if (to && to.pitch !== before) host.sound(to.pitch);
			hand.edit = to && edited(place, from, to);
			host.draw();
		},
		drop(done: boolean) {
			const edit = hand?.edit, { picked, point } = hand ?? {};
			hand = undefined;
			host.draw();
			if (picked) {
				if (!done || !edit?.to) return;
				usual = edit.to.length;
				if (point !== undefined) pick.selectPoint(point);
				pick.change(edit.to, edit.bend);
				return pick.flush();
			}
			if (!done || !edit?.to || (edit.from && sameTone(edit.from, edit.to))) return;
			usual = edit.to.length;
			host.save(edit);
		},
		cancel() {
			hand = undefined;
		},
		/** What keys and buttons do to the picked note. `time` and `tone` count steps. */
		nudge(time: number, tone: number) {
			const picked = pick.now();
			if (!picked) return;
			const { points, point, length } = picked, { [point]: held } = points;
			if (held) return changeBend(picked, movePoint(points, picked.tone.length, point, { at: held.at + time * bendStep(false), to: held.to + tone * toneStep(false) }, picked.tone.pitch), point);
			const to = carried(length, picked.tone, time * stepOf(false), tone, false);
			if (to.pitch !== picked.tone.pitch) host.sound(to.pitch);
			pick.change(to);
		},
		stretch(steps: number) {
			const picked = pick.now();
			if (!picked) return;
			const { tone, length, place } = picked, to = resized(tonesIn(place).filter((t) => !sameTone(t, tone)), length, tone, tone.start + tone.length, steps * stepOf(false), false);
			usual = to.length;
			pick.change(to);
		},
		addBend() {
			const picked = pick.now();
			if (!picked) return;
			const { points, index } = addPoint(picked.points, picked.tone.length, emptiest(picked.points, picked.tone.length));
			pick.change(picked.tone, points);
			pick.selectPoint(index);
		},
		/** The next bend point, or the first one of a straight note. */
		nextBend() {
			const picked = pick.now();
			if (!picked) return;
			const inside = picked.points.filter((p) => p.at <= picked.tone.length).length;
			if (inside) pick.selectPoint((picked.point + 1) % inside);
			else this.addBend();
		},
		/** The picked bend point, or else the note. */
		remove() {
			const picked = pick.now();
			if (!picked) return;
			if (picked.point >= 0) {
				pick.change(picked.tone, worthKeeping(picked.points.toSpliced(picked.point, 1)));
				pick.selectPoint(-1);
				return pick.flush();
			}
			pick.flush();
			const { place, tone } = pick.now() ?? picked;
			pick.discard();
			host.save(edited(place, tone));
		},
		/** True when there was something to let go of. */
		release(): boolean {
			const picked = pick.now();
			if (!picked) return false;
			if (picked.point >= 0) pick.selectPoint(-1);
			else pick.clear();
			host.draw();
			return true;
		},
		pickAt(note: PictureNote) {
			host.sound(note[2]);
			pick.select(note[3], toneOf(note));
			host.draw();
		},
	};
}
