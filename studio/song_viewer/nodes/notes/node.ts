// Purpose: the Notes node, a piano roll that shows, draws and plays the notes of one track. LLM-built.

import type { NoteEdit } from "../../../../src/note-edit.ts";
import { button, iconButton } from "../../node_kit/button.ts";
import { withNote } from "../../node_kit/draft-note.ts";
import type { Commands, NodeModule } from "../../node_kit/node.ts";
import { barBeat, noteArea, pitchName, pitchRange, RULER } from "../../node_kit/paint.ts";
import { createTimeline } from "../../node_kit/timeline.ts";
import { bentBy, noteAt } from "../../picture.ts";
import { drawNotes, noteRange } from "./draw.ts";
import { createNoteFields } from "./note-fields.ts";
import { createPick } from "./note-pick.ts";
import { installNoteTool } from "./note-tool.ts";
import "./notes.css";

const KEY_HEIGHT = 16;

export const notes: NodeModule = {
	id: "notes",
	title: "Notes",
	slot: "main",
	least: { width: 240, height: 120 },
	keys: {
		title: "Notes",
		rows: [
			{ keys: "P", does: "Pencil on or off", on: { p: "draw" } },
			{ keys: "Click", does: "Add or remove a note" },
			{ keys: "Ctrl+click", does: "Pick a note, to bend it or type its numbers" },
			{ keys: "Tap", does: "Add or pick a note, tap it again to remove it" },
			{ keys: "Drag", does: "Draw, move or resize" },
			{ keys: "Drag a picked note", does: "Up or down bends, sideways moves, ends resize" },
			{ keys: "Alt+drag a picked note", does: "Move it to another key" },
			{ keys: "Enter", does: "Pick the note at the place, then its bends" },
			{ keys: "Arrows", does: "Move what is picked" },
			{ keys: "B", does: "Add a bend", on: { b: "bend" } },
			{ keys: "[ ]", does: "Shorter or longer, while a note is picked" },
			{ keys: "Delete", does: "Remove what is picked" },
			{ keys: "Esc", does: "Let go of it" },
			{ keys: "Ctrl+drag", does: "Finer steps" },
			{ keys: "Click a piano key", does: "Hear it" },
			{ keys: "G", does: "Ghost notes", on: { g: "ghosts" } },
			{ keys: "H", does: "Sound behind the notes", on: { h: "glow" } },
		],
	},
	mount(host) {
		const { song, near } = host;
		const current = () => song.picture.tracks[song.track];
		const range = () => {
			const { low, high } = noteRange(current());
			return { high, count: high - low + 1 };
		};
		const pitchAt = (y: number) => range().high - Math.floor(timeline.rowAt(y) * range().count);

		function reveal() {
			const { high, count } = range(), all = current()?.notes ?? [];
			const note = all[noteAt(all, song.tick)] ?? all.find((n) => n[0] >= song.tick) ?? all.at(-1);
			if (note) timeline.reveal(high - note[2], count);
		}
		function centre() {
			const track = current();
			if (!track) return;
			const { high, count } = range(), used = pitchRange(track, 1);
			timeline.centre((high - (used.low + used.high) / 2 + 0.5) / count);
			reveal();
		}
		/** To the next or last note, and into view. */
		function step(direction: number) {
			const starts = (current()?.notes ?? []).map((n) => n[0]);
			const next = direction > 0 ? starts.find((s) => s > song.tick) : starts.findLast((s) => s < song.tick);
			if (next === undefined) return;
			host.moveTo(next);
			reveal();
		}
		/** The note under a finger, or the closest one a little beside it. */
		function noteNear(x: number, y: number, slop = 14): number {
			const { high, count } = range(), row = timeline.height() / count, top = timeline.yOf(0), { left, width } = timeline.area();
			const outside = (at: number, start: number, size: number) => Math.max(start - at, 0, at - start - size);
			let best = -1, least = slop;
			(current()?.notes ?? []).forEach(([start, size, base, , moves], i) => {
				// A bent note is held where it is drawn.
				const pitch = moves ? base + bentBy(moves, Math.max(0, Math.min(size, timeline.tickAt(x) - start))) : base;
				const from = left + ((start - near.from) / near.length) * width;
				const off = Math.hypot(outside(x, from, (size / near.length) * width), outside(y, top + (high - pitch) * row, row));
				if (off < least) [best, least] = [i, off];
			});
			return best;
		}

		const timeline = createTimeline(host, {
			name: "notes",
			span: near,
			area: noteArea,
			keys: true,
			used() {
				const track = current(), { high, count } = range();
				const shown = song.picture.tracks.filter((t) => t === track || (ghosts.on.value && t.kind === track?.kind)).filter((t) => t.notes.length).map((t) => pitchRange(t, 1));
				if (!shown.length) return { from: 0, length: 1 };
				const top = Math.min(high, Math.max(...shown.map((p) => p.high)) + 1), low = Math.max(high - count + 1, Math.min(...shown.map((p) => p.low)) - 1);
				return { from: (high - top) / count, length: (top - low + 1) / count };
			},
			// Keys keep their height, so a bigger panel shows more of them.
			rows: () => ({ usual: range().count * KEY_HEIGHT, most: 4 }),
			paint(canvas, down) {
				const { held } = tool, { track, tick, chosen, sound } = song, picture = held ? withNote(song.picture, held) : song.picture, picked = tool.dragging ? -1 : pick.indexIn(picture);
				drawNotes(canvas, picture, near, track, tool.dragging ? -1 : tick, down, picked < 0 ? chosen.note : picked, ghosts.on.value, glow.on.value ? sound : undefined, host.seconds, tool.pen());
			},
			picked(fresh) {
				if (fresh) tool.cancel();
				centre();
			},
			tap(x, y, event) {
				if (x < timeline.area().left) return host.hear(pitchAt(y));
				if (tool.active) return tool.tap(x, y, event.pointerType === "touch", event.ctrlKey || event.metaKey);
				host.choose({ note: noteNear(x, y) });
			},
			grab: (x, y, touch) => tool.grab(x, y, touch),
			drag: (dx, dy, fine, alt) => tool.drag(dx, dy, fine, alt),
			drop: (done) => tool.drop(done),
		});

		const pencil = iconButton("M3 13l1-4 7-7 3 3-7 7z", () => host.run("draw"), "Draw notes", "Draw notes (P)\nClick to add or remove a note, Ctrl+click to pick one. Drag to draw, or to change a note.");
		const ghosts = { made: button("Ghost", () => host.run("ghosts"), "Ghost notes from other tracks", "Ghost notes from other tracks (G)"), on: host.setting("ghosts", true) };
		const glow = { made: iconButton("M2 7v2M5 4v8M8 2v12M11 5v6M14 7v2", () => host.run("glow"), "Sound behind the notes", "Sound behind the notes (H)"), on: host.setting("glow", true) };
		pencil.classList.add("notes-draw");
		ghosts.made.classList.add("notes-ghosts");
		glow.made.classList.add("notes-glow");
		timeline.stage.append(ghosts.made, glow.made, pencil);
		const set = ({ made, on }: typeof ghosts, next: boolean) => {
			on.value = next;
			made.ariaPressed = String(next);
			host.redraw();
		};
		for (const choice of [ghosts, glow]) set(choice, choice.on.value);

		const save = (edit: NoteEdit) => void host.save(edit);
		const pick = createPick({ song, choose: host.choose, redraw: host.redraw, save });
		const tool = installNoteTool({
			pick,
			picture: () => song.picture,
			spot: (tick, pitch) => {
				const { left, width } = timeline.area(), { high, count } = range();
				return { x: left + ((tick - near.from) / near.length) * width, y: timeline.yOf((high - pitch + 0.5) / count) };
			},
			canvas: timeline.canvas,
			button: pencil,
			on: host.setting("draw", !matchMedia("(pointer: coarse)").matches),
			allowed: () => !!song.edits && !host.small,
			track: () => ({ index: song.track, track: current(), block: song.chosen.block }),
			at: (x, y) => (x < timeline.area().left || y < RULER ? undefined : { at: timeline.tickAt(x), pitch: pitchAt(y) }),
			noteNear,
			ticksPerPixel: timeline.ticksPerPixel,
			keyHeight: () => timeline.height() / range().count,
			save,
			sound: host.hear,
			ready: host.ready,
			noClip: () => host.problem("There is no clip here to draw in. Add one in Tracks."),
			draw: host.redraw,
		});

		const fields = createNoteFields({
			now: () => tool.picked,
			change: pick.change,
			nameOf: (pitch) => pitchName(current()!, pitch),
			idle: () => (tool.active ? (host.touch ? "Tap a note to pick it" : "Ctrl+click a note to pick it") : "Turn on the pencil to change notes"),
			addBend: () => tool.addBend(),
			remove: () => tool.remove(),
		});
		/** With a note picked, arrows and buttons change it instead of the view. */
		const forPicked: Commands = {
			left: () => tool.nudge(-1, 0),
			right: () => tool.nudge(1, 0),
			up: () => tool.nudge(0, 1),
			down: () => tool.nudge(0, -1),
			shorter: () => tool.stretch(-1),
			taller: () => tool.stretch(1),
			open: () => tool.nextBend(),
			bend: () => tool.addBend(),
			delete: () => tool.remove(),
			back: () => tool.release(),
		};
		const usual: Commands = {
			...timeline.commands,
			left: () => step(-1),
			right: () => step(1),
			open() {
				const all = current()?.notes ?? [], note = tool.active ? all[noteAt(all, song.tick)] : undefined;
				if (note) tool.pickAt(note);
				else host.run("play");
			},
		};

		const { stage, time, stick } = timeline;
		return {
			stage,
			bar: fields.bar,
			tools: [pencil, ghosts.made, glow.made],
			time,
			fit: timeline.fit,
			stick,
			draw() {
				pencil.hidden = !song.edits;
				// A finger that only scrolls needs the room more.
				fields.bar.hidden = !song.edits || (host.touch && !tool.active);
				fields.draw();
				timeline.draw();
			},
			get commands() {
				if (!tool.picked) return usual;
				return { ...usual, ...forPicked, ...(pick.draft && { undo: () => pick.undo() || host.run("undo") }) };
			},
			always: {
				draw: () => song.edits && tool.toggle(),
				ghosts: () => set(ghosts, !ghosts.on.value),
				glow: () => set(glow, !glow.on.value),
			},
			about: () => current()?.name ?? "",
			says() {
				const track = current(), { picked } = tool, at = picked && (track?.blocks[picked.place]?.at ?? 0) + picked.tone.start;
				if (picked) return `${pitchName(track!, picked.tone.pitch)} at ${barBeat(at!)}`;
				const note = tool.held?.to ? tool.pen()?.note : track?.notes[song.chosen.note];
				return note && `${pitchName(track!, note[2])} at ${barBeat(note[0])}`;
			},
			hints: () => (tool.picked ? ["Arrows move", "B bend", "[ ] length", "Del remove", "Esc let go"] : [...(song.edits ? [tool.active ? "P stop drawing" : "P draw"] : []), ...(tool.active ? ["Ctrl fine", "Ctrl Z undo"] : []), "G ghosts", "H sound"]),
		};
	},
};
