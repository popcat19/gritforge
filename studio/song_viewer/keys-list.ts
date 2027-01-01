// Purpose: show every key and mouse action in one list, opened with ? or the Keys button. LLM-built.

const GROUPS: [group: string, rows: [keys: string, does: string][]][] = [
	["Play", [["Space", "Play or pause"], ["L", "Loop"], ["F", "Follow the place"], ["← →", "Step back or ahead"]]],
	["Go", [["Q E", "Panel before or after"], ["↑ ↓", "Track above or below"], ["Enter", "Open, or Notes of the clip"], ["Esc", "Back"]]],
	["View", [["- +", "Zoom time in the panel"], ["[ ]", "Lower or taller rows"], ["G", "Ghost notes"], ["H", "Sound behind the notes"]]],
	["Canvas", [["O", "Show every node"], ["S or F4", "Focus one node"], ["T", "Tidy"], ["C", "Canvas or panels"], ["Ctrl+wheel", "Zoom the canvas"], ["Alt+drag", "Move a node from anywhere"]]],
	["Edit notes", [["P", "Pencil on or off"], ["Click", "Add or remove a note"], ["Drag", "Draw, move or resize"], ["Ctrl+drag", "Finer steps"], ["Click a piano key", "Hear it"]]],
	["Edit clips", [[", .", "Move a bar earlier or later"], ["D", "Copy"], ["Delete", "Delete"], ["Ctrl+Z", "Undo"], ["Ctrl+Y", "Redo"]]],
];

export function installKeysList() {
	const dialog = document.createElement("dialog"), heading = document.createElement("h2"), list = document.createElement("div");
	dialog.id = "keys";
	dialog.setAttribute("aria-labelledby", "keys-title");
	Object.assign(heading, { id: "keys-title", textContent: "Keys" });
	for (const [group, rows] of GROUPS) {
		const part = document.createElement("section"), name = document.createElement("h3"), table = document.createElement("dl");
		name.textContent = group;
		for (const [keys, does] of rows) {
			const key = document.createElement("dt"), what = document.createElement("dd");
			key.textContent = keys;
			what.textContent = does;
			table.append(key, what);
		}
		part.append(name, table);
		list.append(part);
	}
	const close = Object.assign(document.createElement("button"), { className: "button", type: "button", textContent: "Close" });
	close.addEventListener("click", () => dialog.close());
	dialog.append(heading, list, close);
	dialog.addEventListener("click", (event) => event.target === dialog && dialog.close());
	dialog.addEventListener("keydown", (event) => {
		event.stopPropagation();
		if (event.key === "?") dialog.close();
	});
	document.body.append(dialog);
	return () => dialog.showModal();
}
