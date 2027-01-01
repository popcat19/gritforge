// Purpose: make a button of the page's look. LLM-built.

export function button(text: string, press: () => void, name?: string, title?: string): HTMLButtonElement {
	const made = Object.assign(document.createElement("button"), { className: "button", type: "button", textContent: text });
	if (name) made.ariaLabel = name;
	if (title) made.title = title;
	made.addEventListener("click", press);
	return made;
}

/** With a line drawing on a field of 16 by 16 in place of text. */
export function iconButton(path: string, press: () => void, name: string, title: string): HTMLButtonElement {
	const made = button("", press, name, title);
	made.innerHTML = `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="${path}"/></svg>`;
	return made;
}
