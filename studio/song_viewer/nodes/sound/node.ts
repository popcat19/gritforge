// Purpose: the Sound node, which turns the knobs of the current track: its volume, its sound and each effect in order. LLM-built.

import { disclosure, numberSlider } from "pmd-base16/controls";
import type { KnobEdit } from "../../../../src/knob-edit.ts";
import type { Knob, KnobGroup } from "../../../../src/knobs.ts";
import { tip, tips } from "../../node_kit/button.ts";
import type { NodeModule } from "../../node_kit/node.ts";
import { stepOf } from "./knob-step.ts";
import "./sound.css";

/** Turns closer together than this are saved as one. A drag that rests longer is heard meanwhile, and still undone as one. */
const TOGETHER_MS = 250;
/** Presses from one end of a knob to the other. */
const PRESSES = 50;

/** ModIndex is Mod Index, so a narrow node breaks it between words. */
const spaced = (label: string) => label.replace(/([a-z])([A-Z])/g, "$1 $2");

type Row = { group: KnobGroup; knob: Knob; pair: ReturnType<typeof numberSlider>; unfold(): void; value: number };

export const sound: NodeModule = {
	id: "sound",
	title: "Sound",
	slot: "end",
	least: { width: 280, height: 120 },
	keys: {
		title: "Sound",
		rows: [
			{ keys: "↑ ↓", does: "Pick a knob" },
			{ keys: "← →", does: "Turn it" },
			{ keys: "[ ]", does: "Turn it a little" },
			{ keys: "Double-click a number", does: "Back to its usual value" },
		],
	},
	mount(host) {
		const { song } = host, stage = document.createElement("div");
		stage.className = "sound-stage";
		let rows: Row[] = [], untips: (() => void)[] = [], shape = "", picked = -1, shown: readonly KnobGroup[] | undefined;
		let draft: { song: string; edit: KnobEdit } | undefined, timer = 0, press = Math.random();

		function flush() {
			clearTimeout(timer);
			const from = draft;
			draft = undefined;
			if (from?.song === song.id) host.save(from.edit);
		}
		function turned(row: Row, value: number) {
			const { part } = row.group, { id } = row.knob, { track } = song;
			row.value = value;
			if (draft && (draft.edit.track !== track || draft.edit.part !== part || draft.edit.id !== id)) flush();
			draft = { song: song.id, edit: { kind: "knob", track, part, id, value, turn: press } };
			clearTimeout(timer);
			timer = window.setTimeout(flush, TOGETHER_MS);
		}
		function build(groups: KnobGroup[]) {
			for (const { pair } of rows) pair.destroy();
			for (const untip of untips) untip();
			[rows, untips] = [[], []];
			stage.replaceChildren(...groups.map((group) => {
				const box = (className: string) => Object.assign(document.createElement("div"), { className });
				const card = box("card-panel-card"), rowsOf = box("settings-rows"), head = box("control-row"), list = box("settings-rows");
				const open = host.setting(`sound-${group.part === "track" ? "track" : group.name}`, true);
				const fold = disclosure(group.name, list, { open: open.value, onToggle: (next) => (open.value = next) });
				const unfold = () => fold.setOpen((open.value = true));
				if (group.about) untips.push(tip(fold.header, group.about));
				for (const knob of group.knobs) {
					const row: Row = { group, knob, unfold, value: knob.value, pair: numberSlider(spaced(knob.label), { ...knob, step: stepOf(knob) }, { bipolar: knob.min < 0, disabled: !song.edits, tooltip: tips(), onValue: (value) => turned(row, value) }) };
					row.pair.setSilent(knob.value);
					// PMD outlines a row of settings around what is picked in it.
					row.pair.root.classList.add("control-row");
					rows.push(row);
					list.append(row.pair.root);
				}
				if (!group.knobs.length) list.append(Object.assign(document.createElement("p"), { textContent: song.picture.tracks[song.track]?.silent ? "Not installed here, so this track is silent" : "No knobs" }));
				head.append(fold.header);
				rowsOf.append(head, list);
				card.append(rowsOf);
				return card;
			}));
		}
		function pick(next: number) {
			rows[picked]?.pair.box.removeAttribute("data-gamepad-focus");
			picked = Math.max(0, Math.min(rows.length - 1, next));
			const row = rows[picked];
			if (!row) return;
			const { root, box } = row.pair;
			row.unfold();
			box.toggleAttribute("data-gamepad-focus", true);
			// scrollIntoView would drag the page along too.
			const scale = stage.getBoundingClientRect().width / stage.offsetWidth || 1, top = (root.getBoundingClientRect().top - stage.getBoundingClientRect().top) / scale;
			if (top < 0) stage.scrollTop += top;
			else if (top + root.offsetHeight > stage.clientHeight) stage.scrollTop += top + root.offsetHeight - stage.clientHeight;
		}
		function turn(presses: number) {
			const row = rows[picked];
			if (!row) return pick(0);
			press = Math.random();
			const { knob, pair, value } = row, step = stepOf(knob);
			if (song.edits) pair.set(value + presses * Math.max(step, (knob.max - knob.min) / PRESSES));
		}

		for (const event of ["pointerdown", "keydown"]) stage.addEventListener(event, () => (press = Math.random()), { capture: true });
		// Rolling through the list must not turn the knob under the pointer, unless its number is being typed.
		stage.addEventListener("wheel", (event) => {
			if (!(event.target instanceof Element && event.target.closest(".input-shell")?.contains(document.activeElement))) event.stopPropagation();
		}, { capture: true, passive: true });
		// A slider's own keys would also move the song.
		stage.addEventListener("keydown", (event) => event.defaultPrevented && event.stopPropagation());

		return {
			stage,
			commands: {
				up: () => pick(picked - 1),
				down: () => pick(picked + 1),
				left: () => turn(-1),
				right: () => turn(1),
				shorter: () => turn(-0.1),
				taller: () => turn(0.1),
			},
			draw() {
				const groups = song.picture.tracks[song.track]?.knobs ?? [];
				if (groups === shown) return;
				shown = groups;
				const next = JSON.stringify([song.id, song.track, !!song.edits, groups.map(({ part, name, knobs }) => [part, name, knobs.map((k) => [k.id, k.max])])]);
				if (next !== shape) {
					shape = next;
					picked = -1;
					return build(groups);
				}
				const values = groups.flatMap((group) => group.knobs.map((knob) => knob.value));
				rows.forEach((row, i) => {
					// What is being turned is ahead of what is saved.
					if (row.pair.root.dataset.dragging || (draft?.edit.id === row.knob.id && draft.edit.part === row.group.part)) return;
					row.pair.setSilent((row.value = values[i]!));
				});
			},
			about: () => {
				const track = song.picture.tracks[song.track];
				return [track?.name, track?.font?.replace(/\.sf2$/, "")].filter(Boolean).join(" · ");
			},
			hints: () => ["↑ ↓ knob", "← → turn"],
		};
	},
};
