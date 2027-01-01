// Purpose: make PMD buttons, icons and tooltips, so no node styles its own. LLM-built.

import { icon, button as pmdButton, tooltip } from "pmd-base16/controls";

export { filledIcon, icon } from "pmd-base16/controls";

let bubble: ReturnType<typeof tooltip> | undefined;
/** The one tooltip of the page. */
export const tips = () => (bubble ??= tooltip());
/** The first line shows at once, the rest after a moment. An empty first line waits too. Gives back what takes it away. */
export function tip(node: HTMLElement, title: string): () => void {
	const [text = "", ...lines] = title.split("\n");
	return tips().attach(node, { text: () => text, detail: () => (lines.length ? { lines } : null) });
}

export function button(text: string, press: () => void, name?: string, title?: string): HTMLButtonElement {
	const made = pmdButton(text, press, false, name ? { ariaLabel: name } : {});
	if (title) tip(made, title);
	return made;
}
/** Changes the words on a button that was made with some. */
export function relabel(made: HTMLElement, text: string) {
	const label = made.querySelector(".button-label")!;
	if (label.textContent !== text) label.textContent = text;
}

/** Drawings PMD lacks, on its field of 24 by 24. */
const GLYPHS = {
	redo: "M15 14l4-4-4-4M19 10H8a4 4 0 1 0 0 8h1",
	pencil: "M4 20h4L18.5 9.5a2.83 2.83 0 1 0-4-4L4 16v4M13.5 6.5l4 4",
	sound: "M4 10v4M8 6v12M12 3v18M16 8v8M20 10v4",
	ghost: "M5 11a7 7 0 0 1 14 0v7a1.78 1.78 0 0 1-3.1 1.4 1.65 1.65 0 0 0-2.6 0 1.65 1.65 0 0 1-2.6 0 1.65 1.65 0 0 0-2.6 0A1.78 1.78 0 0 1 5 18zM10 10h.01M14 10h.01",
	loop: "M4 12V9a3 3 0 0 1 3-3h13M17 3l3 3-3 3M20 12v3a3 3 0 0 1-3 3H4M7 21l-3-3 3-3",
	loopQueue: "M4 12V9a3 3 0 0 1 3-3h13M17 3l3 3-3 3M20 12v3a3 3 0 0 1-3 3H4M7 21l-3-3 3-3M9 12h.01M12 12h.01M15 12h.01",
	follow: "M12 3v18M3 12h5M6 9.5L8.5 12 6 14.5M21 12h-5M18 9.5L15.5 12l2.5 2.5",
	skip: "M5 4l10 8-10 8zM19 5v14",
	help: "M8 8a3.5 3 0 0 1 3.5-3h1a3.5 3 0 0 1 3.5 3 3 3 0 0 1-2 3 3 4 0 0 0-2 4M12 19v.01",
	tidy: "M4 4h6v8H4zM4 16h6v4H4zM14 12h6v8h-6zM14 4h6v4h-6z",
};
export function glyph(name: keyof typeof GLYPHS): SVGSVGElement {
	const made = icon("plus");
	made.querySelector("path")!.setAttribute("d", GLYPHS[name]);
	return made;
}
/** Shows a button made with words as its picture, or as its words again. The words stay its name. */
export function pictured(made: HTMLElement, picture: SVGSVGElement | undefined) {
	const label = made.querySelector<HTMLElement>(".button-label")!;
	made.querySelector("svg")?.remove();
	label.hidden = !!picture;
	made.classList.toggle("icon-only", !!picture);
	if (picture) made.append(picture);
	made.ariaLabel = picture ? label.textContent : null;
}
export function iconButton(picture: SVGSVGElement, press: () => void, name: string, title?: string): HTMLButtonElement {
	const made = pmdButton("", press, false, { ariaLabel: name, iconOnly: true });
	made.append(picture);
	if (title) tip(made, title);
	return made;
}
/** One of a list of names: PMD's menu option, outside of a menu. */
export function option(text: string, press: () => void, name?: string): HTMLButtonElement {
	const made = Object.assign(document.createElement("button"), { className: "dropdown-option", type: "button", textContent: text });
	if (name) made.ariaLabel = name;
	made.addEventListener("click", press);
	return made;
}
