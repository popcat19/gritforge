// Purpose: the Song node, which shows every track and moves, copies, adds and deletes clips. LLM-built.

import { dropdown } from "pmd-base16/controls";
import { button, glyph, icon, iconButton, tip } from "../../node_kit/button.ts";
import type { NodeModule } from "../../node_kit/node.ts";
import { barBeat } from "../../node_kit/paint.ts";
import { createTimeline } from "../../node_kit/timeline.ts";
import { BAR, type Picture } from "../../picture.ts";
import { gapFor } from "./gap.ts";
import { drawSong, forgetSong, rowHeight, songArea } from "./draw.ts";
import "./song.css";

/** Whole bars, so a clip that starts between bars stays as far off as it was. */
const moved = (at: number, by: number) => {
	const next = at + Math.round(by / BAR) * BAR;
	return next < 0 ? at % BAR : next;
};

export const song: NodeModule = {
	id: "song",
	title: "Tracks",
	slot: "under",
	least: { width: 240, height: 120 },
	enter: "notes",
	keys: {
		title: "Edit clips",
		rows: [
			{ keys: ", .", does: "Move a bar earlier or later", on: { ",": "earlier", ".": "later" } },
			{ keys: "D", does: "Copy", on: { d: "copy" } },
			{ keys: "Delete", does: "Delete", on: { Delete: "delete", Backspace: "delete" } },
		],
	},
	mount(host) {
		const state = host.song, { far, near } = host;
		const current = () => state.picture.tracks[state.track];
		/** How far a clip has been pulled, in ticks. It counts only in the picture it was pulled in, since the next one has it moved. */
		let pull: { picture: Picture; by: number } | undefined;
		const pulled = () => (pull?.picture === state.picture ? pull.by : 0);

		/** The chosen clip, or the one at the place, so keys work without tapping. */
		function editable(): number {
			const track = current(), { chosen, tick } = state;
			if (!state.edits || state.saving || !track || track.inline) return -1;
			return chosen.block >= 0 ? chosen.block : chosen.spot >= 0 ? -1 : track.blocks.findLastIndex((b) => tick >= b.at && tick < b.at + b.length);
		}
		function move(by: number) {
			const place = editable(), block = current()?.blocks[place];
			const done = () => {
				pull = undefined;
				host.redraw();
			};
			if (!block || moved(block.at, by) === block.at) return done();
			host.save({ kind: "move", track: state.track, place, at: moved(block.at, by) }).finally(done);
		}
		/** Into the first gap after the clip, since two on top of each other look like one. */
		function copy() {
			const place = editable(), blocks = current()?.blocks ?? [], block = blocks[place];
			if (!block) return;
			let at = block.at + block.length;
			for (const b of blocks.toSorted((a, b) => a.at - b.at)) if (b.at < at + block.length && at < b.at + b.length) at = b.at + b.length;
			host.save({ kind: "copy", track: state.track, place, at });
		}
		function remove() {
			const place = editable();
			if (place >= 0) host.save({ kind: "delete", track: state.track, place });
		}
		/** What a click on a gap adds: the clip last picked in that track, or one it has already. */
		const lastPicked = new Map<string, string>();
		const brushKey = (row: number) => `${row} ${state.id}`;
		function brush(row: number) {
			const { clips, tracks } = state.picture, names = [lastPicked.get(brushKey(row)), tracks[row]?.blocks[0]?.name];
			return names.map((name) => clips.find((c) => c.name === name)).find(Boolean) ?? clips[0];
		}
		/** Into the bar at the place, or up to a clip's length before it when only that fits. */
		function add(row: number, tick: number) {
			const clip = brush(row), track = state.picture.tracks[row];
			if (!clip || !track) return;
			const at = gapFor(track.blocks, clip.length, tick);
			if (at === undefined) return host.problem(`${clip.name} is too long for this gap. Pick a shorter clip in the title bar of Tracks.`);
			near.from = at;
			host.save({ kind: "add", track: row, clip: clip.name, at });
		}
		/** The song as it would be if the finger let go now. */
		function withPull(): Picture {
			const { picture, chosen, track } = state, by = pulled(), shown = current(), block = shown?.blocks[chosen.block];
			if (!by || !shown || !block) return picture;
			const notes = shown.notes.map((n): typeof n => (n[3] === chosen.block ? [n[0] + by, n[1], n[2], n[3]] : n));
			const blocks = shown.blocks.with(chosen.block, { ...block, at: block.at + by });
			return { ...picture, tracks: picture.tracks.with(track, { ...shown, blocks, notes: notes.sort((a, b) => a[0] - b[0]) }) };
		}

		const rowAt = (y: number) => Math.floor(timeline.rowAt(y) * state.picture.tracks.length);
		const timeline = createTimeline(host, {
			name: "song",
			span: far,
			area: songArea,
			rows(height, room) {
				const tracks = Math.max(1, state.picture.tracks.length), usual = tracks * rowHeight(tracks, height);
				return { usual, most: Math.max(160 * tracks, 2 * room) / usual };
			},
			paint: (canvas, down) => drawSong(canvas, withPull(), far, state.track, down, state.chosen.block, state.chosen.spot),
			picked: () => timeline.reveal(state.track, Math.max(1, state.picture.tracks.length)),
			tap(x, y) {
				const row = rowAt(y), track = state.picture.tracks[row];
				if (!track) return;
				host.pickTrack(row);
				const at = timeline.tickAt(x), named = x < timeline.area().left;
				const block = named ? -1 : track.blocks.findLastIndex((b) => at >= b.at && at < b.at + b.length);
				const empty = !named && block < 0 && !!state.edits && !track.inline;
				host.choose({ block, note: -1, spot: empty ? Math.floor(at / BAR) * BAR : -1 });
				// Show the notes of the clip without moving the sound.
				if (block >= 0) {
					near.from = track.blocks[block]!.at;
					if (!track.inline) lastPicked.set(brushKey(row), track.blocks[block]!.name);
				}
				host.hold(near);
				if (empty) host.inTurn(() => add(row, at));
			},
			grab(x, y) {
				const block = current()?.blocks[state.chosen.block], at = timeline.tickAt(x);
				return !!block && editable() >= 0 && x >= timeline.area().left && rowAt(y) === state.track && at >= block.at && at < block.at + block.length;
			},
			drag(dx) {
				const block = current()?.blocks[state.chosen.block];
				// A save from elsewhere can take the clip away in the middle of a drag.
				if (block) pull = { picture: state.picture, by: moved(block.at, dx * timeline.ticksPerPixel()) - block.at };
				host.redraw();
			},
			drop(done) {
				// The clip stays where it was dropped until the save is back.
				if (done && pulled()) return move(pulled());
				pull = undefined;
				host.redraw();
			},
		});

		const bar = document.createElement("div"), hint = document.createElement("p"), history = document.createElement("div");
		bar.className = "song-edit";
		bar.role = "group";
		bar.ariaLabel = "Edit clips";
		history.className = "song-history";
		let offered = "";
		const makeBrush = () => {
			const row = state.track, made = dropdown({
				kind: "select",
				label: "Clip to add",
				selected: brush(row)?.name,
				items: state.picture.clips.map(({ name }) => ({ value: name, label: name })),
				onSelect: ({ value }) => void lastPicked.set(brushKey(row), value),
			});
			const untip = tip(made.root, "What a click on a gap adds");
			// Keys the menu uses would also run commands of the page.
			made.root.addEventListener("keydown", (event) => {
				if (event.defaultPrevented || !made.menu.hidden) event.stopPropagation();
			});
			return { ...made, destroy: () => (untip(), made.destroy()) };
		};
		let brushes = makeBrush();
		const make = (text: string, name: string, command: string, key: string) => button(text, () => host.run(command), name, `${name} (${key})`);
		const pictured = (picture: SVGSVGElement, name: string, command: string, key: string) => iconButton(picture, () => host.run(command), name, `${name} (${key})`);
		const clipButtons = [pictured(icon("arrowLeft"), "Move earlier", "earlier", ","), pictured(icon("arrow"), "Move later", "later", "."), make("Copy", "Copy clip", "copy", "D"), make("Delete", "Delete clip", "delete", "Delete")];
		clipButtons.at(-1)!.classList.add("danger");
		const undo = pictured(icon("undo"), "Undo", "undo", "Ctrl+Z"), redo = pictured(glyph("redo"), "Redo", "redo", "Ctrl+Y");
		history.append(undo, redo);
		bar.append(hint, brushes.root, history, ...clipButtons);
		function showEdits() {
			const { edits, saving, chosen, picture } = state;
			bar.hidden = history.hidden = !edits;
			if (!edits) return;
			const inline = current()?.inline, block = chosen.block >= 0 && !inline, names = picture.clips.map((c) => c.name);
			for (const made of clipButtons) made.hidden = !block;
			// While saving, the count is about to change, so the press waits for it.
			undo.disabled = !saving && edits.undo === 0;
			redo.disabled = !saving && edits.redo === 0;
			const offer = [brushKey(state.track), brush(state.track)?.name, ...names].join("\n");
			if (offer !== offered) {
				offered = offer;
				const before = brushes;
				brushes = makeBrush();
				before.destroy();
				before.root.replaceWith(brushes.root);
			}
			brushes.root.hidden = !!inline || !names.length;
			hint.hidden = block;
			const text = inline ? "This track has notes but no clips" : host.touch ? "Tap a gap to add" : "Click a gap to add";
			if (hint.textContent !== text) hint.textContent = text;
		}

		const { stage, time, stick, step, fit } = timeline;
		return {
			stage,
			bar,
			shared: [history],
			time,
			fit,
			stick,
			draw() {
				timeline.draw();
				showEdits();
			},
			commands: { ...timeline.commands, left: () => step(-1, BAR), right: () => step(1, BAR), open: host.next },
			always: {
				earlier: () => host.inTurn(() => move(-BAR)),
				later: () => host.inTurn(() => move(BAR)),
				copy: () => host.inTurn(copy),
				delete: () => host.inTurn(remove),
			},
			rows: () => state.picture.tracks.length,
			about: () => state.id,
			says() {
				const track = current(), block = track?.blocks[state.chosen.block];
				if (block) return `${block.name || track!.name} at ${barBeat(block.at + pulled())}`;
				return state.chosen.spot >= 0 ? `empty at ${barBeat(state.chosen.spot)}` : undefined;
			},
			hints: () => (state.edits ? [", . move", "D copy", "Del delete", "Ctrl Z undo"] : []),
			forget: () => forgetSong(timeline.canvas),
		};
	},
};
