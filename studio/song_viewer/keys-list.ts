// Purpose: show every key and mouse action in one list, opened with ? or the Keys button. LLM-built.

import { button } from "./node_kit/button.ts";
import type { KeyGroup } from "./node_kit/node.ts";

export function installKeysList(groups: KeyGroup[]) {
	const dialog = document.createElement("dialog"), heading = document.createElement("h2"), list = document.createElement("div");
	dialog.id = "keys";
	dialog.setAttribute("aria-labelledby", "keys-title");
	Object.assign(heading, { id: "keys-title", textContent: "Keys" });
	for (const { title, rows } of groups) {
		const part = document.createElement("section"), name = document.createElement("h3"), table = document.createElement("dl");
		name.textContent = title;
		for (const { keys, does } of rows) {
			const key = document.createElement("dt"), what = document.createElement("dd");
			key.textContent = keys;
			what.textContent = does;
			table.append(key, what);
		}
		part.append(name, table);
		list.append(part);
	}
	dialog.append(heading, list, button("Close", () => dialog.close()));
	dialog.addEventListener("click", (event) => event.target === dialog && dialog.close());
	dialog.addEventListener("keydown", (event) => {
		event.stopPropagation();
		if (event.key === "?") dialog.close();
	});
	document.body.append(dialog);
	return () => dialog.showModal();
}
