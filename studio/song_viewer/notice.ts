// Purpose: show what went wrong, in the free space beside the dock when there is enough, else above the nodes. LLM-built.

import { cardPanel } from "pmd-base16/controls";
import { icon, iconButton } from "./node_kit/button.ts";

/** Narrower than this, a message is mostly line breaks. */
const LEAST = 240;
/** As far from the window and the dock as nodes are from the window, and the 2px line around the panel. */
const MARGIN = 18;

/** What every line starts with becomes the title, so a file is named once. */
export function readNotice(text: string): { title: string; body: string } {
	const lines = text.split("\n"), start = /^(.{1,80}?): /.exec(text)?.[0];
	if (!start || !lines.every((line) => line.startsWith(start))) return { title: "Notice", body: text };
	return { title: start.slice(0, -2), body: lines.map((line) => line.slice(start.length)).join("\n") };
}

/** Gives back what shows a text. An empty text takes the notice away. */
export function installNotice(root: HTMLElement): (text: string) => void {
	let shown = "", hidden = "";
	const words = document.createElement("p");
	const { root: panel, title, body } = cardPanel("Notice", [], { action: iconButton(icon("close"), () => show((hidden = shown)), "Hide", "Hide this message") });
	body.append(words);
	root.append(panel);
	function show(text: string) {
		if (text !== hidden) hidden = "";
		root.hidden = !text || text === hidden;
		if (text === shown) return;
		shown = text;
		const read = readNotice(text);
		title.textContent = read.title;
		words.textContent = read.body;
	}
	const dock = document.querySelector<HTMLElement>(".node-dock")!;
	const fit = () => {
		const box = dock.getBoundingClientRect(), room = box.left - 2 * MARGIN;
		root.toggleAttribute("data-beside", room >= LEAST);
		root.style.setProperty("--room", `${room}px`);
		root.style.setProperty("--tall", `${box.height}px`);
		root.style.setProperty("--under", `${innerHeight - box.bottom}px`);
	};
	const watch = new ResizeObserver(fit);
	for (const node of [dock, dock.parentElement!]) watch.observe(node);
	fit();
	return show;
}
