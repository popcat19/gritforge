// Purpose: make a button of the page's look. LLM-built.

export { filledIcon, icon } from "pmd-base16/controls";

export function button(text: string, press: () => void, name?: string, title?: string): HTMLButtonElement {
	const made = Object.assign(document.createElement("button"), { className: "button", type: "button", textContent: text });
	if (name) made.ariaLabel = name;
	if (title) made.title = title;
	made.addEventListener("click", press);
	return made;
}

/** With a PMD icon in place of text, or a line drawing on a field of 16 by 16 where PMD has none. */
export function iconButton(glyph: SVGSVGElement | string, press: () => void, name: string, title: string): HTMLButtonElement {
	const made = button("", press, name, title);
	made.classList.add("icon-only");
	if (typeof glyph === "string") made.innerHTML = `<svg class="icon" viewBox="0 0 16 16" aria-hidden="true"><path d="${glyph}"/></svg>`;
	else made.append(glyph);
	return made;
}
