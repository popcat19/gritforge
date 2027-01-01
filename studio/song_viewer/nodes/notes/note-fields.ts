// Purpose: show the picked note and bend point as numbers that can be typed, next to what a drag does. LLM-built.

import { field as pmdField } from "pmd-base16/controls";
import { PPQ } from "../../../../src/kernel.ts";
import type { Tone } from "../../../../src/tone.ts";
import { button, tip } from "../../node_kit/button.ts";
import { bendStep, movePoint, toneStep } from "./bend-drag.ts";
import { stepOf } from "./note-drag.ts";
import type { Picked } from "./note-pick.ts";
import "./note-fields.css";

const KEYS: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
/** Reads `A#4`, `Bb3` or a key number. */
export function readKey(text: string): number | undefined {
	const named = /^([a-g])(#|b)?(-?\d+)$/i.exec(text.trim());
	const key = named ? KEYS[named[1]!.toLowerCase()]! + (named[2] === "#" ? 1 : named[2] ? -1 : 0) + 12 * (Number(named[3]) + 1) : readNumber(text);
	return key !== undefined && key >= 0 && key <= 127 ? key : undefined;
}
export function readNumber(text: string): number | undefined {
	const value = Number(text.trim().replace(",", ".").replace("−", "-"));
	return text.trim() && Number.isFinite(value) ? value : undefined;
}
const limit = (v: number, least: number, most: number) => Math.max(least, Math.min(most, v));
const beats = (ticks: number) => String(Math.round((ticks / PPQ) * 1000) / 1000);
const readBeats = (text: string) => {
	const value = readNumber(text);
	return value === undefined ? undefined : Math.round(value * PPQ);
};

type Options = {
	now(): Picked | undefined;
	change(to: Tone, points?: Picked["points"]): void;
	nameOf(pitch: number): string;
	idle(): string;
	addBend(): void;
	remove(): void;
};
type Field = { shell: HTMLElement; input: HTMLInputElement; show(picked: Picked): string };

export function createNoteFields({ now, change, nameOf, idle, addBend, remove }: Options) {
	const bar = document.createElement("div"), hint = document.createElement("p");
	bar.className = "note-fields";
	bar.role = "group";
	bar.ariaLabel = "Picked note";

	function field(label: string, title: string, show: (picked: Picked) => string, read: (text: string) => number | undefined, value: (picked: Picked) => number, step: number, set: (picked: Picked, value: number) => void): Field {
		const shell = document.createElement("div"), { input, label: name, shell: box } = pmdField(label, "text", "");
		shell.className = "note-field";
		box.classList.add("numeric");
		tip(shell, `${title}\nEnter to set\n↑ ↓ to step`);
		Object.assign(input, { autocomplete: "off", spellcheck: false });
		const reset = () => {
			const picked = now();
			delete input.dataset.typed;
			if (picked) input.value = show(picked);
		};
		const commit = () => {
			const picked = now(), typed = read(input.value);
			// Leaving a field alone must not round what it shows.
			if (picked && typed !== undefined && input.dataset.typed !== undefined) set(picked, typed);
			reset();
		};
		input.addEventListener("input", () => (input.dataset.typed = ""));
		input.addEventListener("change", commit);
		input.addEventListener("keydown", (event) => {
			const up = event.key === "ArrowUp" ? 1 : event.key === "ArrowDown" ? -1 : 0;
			if (up) {
				event.preventDefault();
				commit();
				const picked = now();
				if (picked) set(picked, value(picked) + up * step);
				reset();
			} else if (event.key === "Enter") commit();
			else if (event.key === "Escape") {
				reset();
				input.blur();
			}
		});
		shell.append(name, box);
		return { shell, input, show };
	}
	const bend = (picked: Picked, at: number, to: number) => change(picked.tone, movePoint(picked.points, picked.tone.length, picked.point, { at, to }, picked.tone.pitch));
	const own = (p: Picked) => p.points[p.point]!;
	const ofNote = [
		field("Start", "Beats from the start of the clip", (p) => beats(p.tone.start), readBeats, (p) => p.tone.start, stepOf(false), (p, v) => change({ ...p.tone, start: limit(v, 0, p.length - p.tone.length) })),
		field("Length", "Beats", (p) => beats(p.tone.length), readBeats, (p) => p.tone.length, stepOf(false), (p, v) => change({ ...p.tone, length: limit(v, 1, p.length - p.tone.start) })),
		field("Key", "A name like A#4, or a number from 0 to 127", (p) => (Number.isInteger(p.tone.pitch) ? nameOf(p.tone.pitch) : String(p.tone.pitch)), readKey, (p) => p.tone.pitch, 1, (p, v) => change({ ...p.tone, pitch: limit(v, 0, 127) })),
	];
	const ofPoint = [
		field("Bend at", "Beats from the start of the note", (p) => beats(own(p).at), readBeats, (p) => own(p).at, bendStep(false), (p, v) => bend(p, v, own(p).to)),
		field("by", "Semitones up, or down with a minus", (p) => String(own(p).to), readNumber, (p) => own(p).to, toneStep(false), (p, v) => bend(p, own(p).at, v)),
	];
	const add = button("Add bend", addBend, undefined, "Add a bend point (B)\nOr drag the note up or down where it should bend"), cut = button("Delete", remove, undefined, "Delete the picked bend point, or the note (Delete)");
	bar.append(hint, ...[...ofNote, ...ofPoint].map((f) => f.shell), add, cut);

	return {
		bar,
		draw() {
			const picked = now(), bending = !!picked && picked.point >= 0;
			hint.hidden = !!picked;
			if (!picked && hint.textContent !== idle()) hint.textContent = idle();
			add.hidden = cut.hidden = !picked;
			cut.ariaLabel = bending ? "Delete bend point" : "Delete note";
			for (const [fields, shown] of [[ofNote, !!picked], [ofPoint, bending]] as const) for (const { shell, input, show } of fields) {
				shell.hidden = !shown;
				if (shown && input.dataset.typed === undefined && input.value !== show(picked!)) input.value = show(picked!);
			}
		},
	};
}
