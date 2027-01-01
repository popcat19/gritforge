// Purpose: the Notes node, a piano roll that shows, draws and plays the notes of one track. LLM-built.

import { button, iconButton } from "../../node_kit/button.ts";
import { withNote } from "../../node_kit/draft-note.ts";
import type { NodeModule } from "../../node_kit/node.ts";
import { barBeat, noteArea, pitchName, pitchRange, RULER } from "../../node_kit/paint.ts";
import { createTimeline } from "../../node_kit/timeline.ts";
import { bentBy, noteAt } from "../../picture.ts";
import { drawNotes, noteRange } from "./draw.ts";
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
			{ keys: "Drag", does: "Draw, move or resize" },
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
				const { held } = tool, { picture, track, tick, chosen, sound } = song;
				drawNotes(canvas, held ? withNote(picture, held) : picture, near, track, held ? -1 : tick, down, chosen.note, ghosts.on.value, glow.on.value ? sound : undefined, host.seconds, tool.pen());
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
			drag: (dx, dy, fine) => tool.drag(dx, dy, fine),
			drop: (done) => tool.drop(done),
		});

		const pencil = iconButton("M3 13l1-4 7-7 3 3-7 7z", () => host.run("draw"), "Draw notes", "Draw notes (P)\nClick to add or remove. Drag to draw, or to change a note.");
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

		const tool = installNoteTool({
			canvas: timeline.canvas,
			button: pencil,
			on: host.setting("draw", !matchMedia("(pointer: coarse)").matches),
			allowed: () => !!song.edits && !host.small,
			track: () => ({ index: song.track, track: current(), block: song.chosen.block }),
			at: (x, y) => (x < timeline.area().left || y < RULER ? undefined : { at: timeline.tickAt(x), pitch: pitchAt(y) }),
			noteNear,
			ticksPerPixel: timeline.ticksPerPixel,
			keyHeight: () => timeline.height() / range().count,
			save: (edit) => void host.save(edit),
			sound: host.hear,
			ready: host.ready,
			noClip: () => host.problem("There is no clip here to draw in. Add one in Song."),
			draw: host.redraw,
		});

		const { stage, time, stick } = timeline;
		return {
			stage,
			tools: [pencil, ghosts.made, glow.made],
			time,
			stick,
			draw() {
				pencil.hidden = !song.edits;
				timeline.draw();
			},
			commands: { ...timeline.commands, left: () => step(-1), right: () => step(1) },
			always: {
				draw: () => song.edits && tool.toggle(),
				ghosts: () => set(ghosts, !ghosts.on.value),
				glow: () => set(glow, !glow.on.value),
			},
			about: () => current()?.name ?? "",
			says() {
				const track = current(), note = tool.held?.to ? tool.pen()?.note : track?.notes[song.chosen.note];
				return note && `${pitchName(track!, note[2])} at ${barBeat(note[0])}`;
			},
			hints: () => [...(song.edits ? [tool.active ? "P stop drawing" : "P draw"] : []), ...(tool.active ? ["Ctrl fine", "Ctrl Z undo"] : []), "G ghosts", "H sound"],
		};
	},
};
