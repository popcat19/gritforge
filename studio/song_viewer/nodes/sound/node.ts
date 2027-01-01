// Purpose: the Sound node, which turns the knobs of the current track: its volume, its sound and each effect in order. LLM-built.

import { sliderPair } from "pmd-base16/controls";
import type { KnobEdit } from "../../../../src/knob-edit.ts";
import type { Knob, KnobGroup } from "../../../../src/knobs.ts";
import type { NodeModule } from "../../node_kit/node.ts";
import { stepOf } from "./knob-step.ts";
import "./sound.css";

/** Turns closer together than this are saved as one. A drag that rests longer is heard meanwhile, and still undone as one. */
const TOGETHER_MS = 250;
/** Presses from one end of a knob to the other. */
const PRESSES = 50;

type Row = { group: KnobGroup; knob: Knob; pair: ReturnType<typeof sliderPair>; value: number };

export const sound: NodeModule = {
	id: "sound",
	title: "Sound",
	slot: "end",
	least: { width: 240, height: 120 },
	keys: {
		title: "Sound",
		rows: [
			{ keys: "↑ ↓", does: "Pick a knob" },
			{ keys: "← →", does: "Turn it" },
			{ keys: "[ ]", does: "Turn it a little" },
			{ keys: "Double-click a slider", does: "Back to its usual value" },
		],
	},
	mount(host) {
		const { song } = host, stage = document.createElement("div");
		stage.className = "sound-stage";
		let rows: Row[] = [], shape = "", picked = -1, shown: readonly KnobGroup[] | undefined;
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
			rows = [];
			stage.replaceChildren(...groups.map((group) => {
				const made = document.createElement("details"), name = document.createElement("summary"), list = document.createElement("div");
				const open = host.setting(`sound-${group.part === "track" ? "track" : group.name}`, true);
				made.open = open.value;
				made.addEventListener("toggle", () => (open.value = made.open));
				name.textContent = group.name;
				if (group.about) name.title = group.about;
				list.className = "settings-rows";
				for (const knob of group.knobs) {
					const row: Row = { group, knob, value: knob.value, pair: sliderPair(knob.label, { ...knob, step: stepOf(knob) }, { bipolar: knob.min < 0, disabled: !song.edits, onValue: (value) => turned(row, value) }) };
					row.pair.setSilent(knob.value);
					rows.push(row);
					list.append(row.pair.root);
				}
				if (!group.knobs.length) list.append(Object.assign(document.createElement("p"), { textContent: song.picture.tracks[song.track]?.silent ? "Not installed here, so this track is silent" : "No knobs" }));
				made.append(name, list);
				return made;
			}));
		}
		function pick(next: number) {
			rows[picked]?.pair.root.removeAttribute("data-gamepad-focus");
			picked = Math.max(0, Math.min(rows.length - 1, next));
			const root = rows[picked]?.pair.root, fold = root?.closest("details");
			if (!root || !fold) return;
			fold.open = true;
			root.toggleAttribute("data-gamepad-focus", true);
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
					if (row.pair.rail.dataset.dragging || (draft?.edit.id === row.knob.id && draft.edit.part === row.group.part)) return;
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
