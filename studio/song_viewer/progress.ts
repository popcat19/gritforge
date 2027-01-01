// Purpose: show the time in the song and let a PMD slider move it. LLM-built.

import { sliderPair } from "pmd-base16/controls";
import { BAR } from "./picture.ts";

/** 83.4 is 1:23. */
export function timeText(seconds: number): string {
	const all = Math.max(0, Math.floor(seconds)), two = (n: number) => String(n).padStart(2, "0");
	const hours = Math.floor(all / 3600), minutes = Math.floor(all / 60) % 60;
	return hours ? `${hours}:${two(minutes)}:${two(all % 60)}` : `${minutes}:${two(all % 60)}`;
}

/** Places along the slider, finer than its pixels. It is drawn again only when it reaches the next one. */
const PLACES = 4000;

export function installProgress(root: HTMLElement, moveTo: (tick: number) => void) {
	const now = root.querySelector<HTMLElement>("#now")!, total = root.querySelector<HTMLElement>("#total")!;
	let last = 1, at = 0, shown = 0;
	const pair = sliderPair("Place in the song", { min: 0, max: PLACES, step: 1, default: 0 }, { onValue: (value) => moveTo(Math.round((value / PLACES) * last)) }), { rail } = pair;
	rail.id = "scrub";
	rail.ariaLabel = "Place in the song";
	// Its number field stays off the page, and the field's name with it.
	rail.removeAttribute("aria-labelledby");
	rail.removeAttribute("title");
	now.after(rail);
	// A double-click would go back to the start, and an arrow would move less than can be heard.
	root.addEventListener("dblclick", (event) => event.target instanceof Node && rail.contains(event.target) && event.stopPropagation(), { capture: true });
	root.addEventListener("keydown", (event) => {
		const by = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -4, PageUp: 4 }[event.key];
		if (event.target !== rail || !by) return;
		event.preventDefault();
		event.stopPropagation();
		moveTo(Math.max(0, Math.min(last, at + by * BAR)));
	}, { capture: true });
	return (tick: number, length: number, seconds: (ticks: number) => number) => {
		const text = timeText(seconds(tick)), whole = timeText(seconds(length));
		if (now.textContent !== text) now.textContent = text;
		if (total.textContent !== whole) total.textContent = whole;
		[at, last] = [tick, Math.max(1, length - 1)];
		const next = Math.round(Math.min(1, tick / last) * PLACES);
		if (next !== shown) pair.setSilent((shown = next));
		const said = `${text} of ${whole}`;
		if (rail.getAttribute("aria-valuetext") !== said) rail.setAttribute("aria-valuetext", said);
	};
}
