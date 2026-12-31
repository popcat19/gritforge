// Purpose: take song files dropped on the page, or picked with a button where nothing can be dropped. LLM-built.

type Host = {
	/** File endings the server takes, with commas between. Empty when it takes none. */
	accepts: string;
	send(files: File[]): Promise<void>;
	refuse(why: string): void;
};

export function installDrops({ accepts, send, refuse }: Host) {
	const cover = document.querySelector<HTMLElement>("#drop")!, add = document.querySelector<HTMLElement>("#add")!, input = document.querySelector<HTMLInputElement>("#file")!;
	let busy = Promise.resolve();
	const take = (files: File[]) => {
		if (files.length) busy = busy.then(() => send(files));
	};
	const holdsFiles = (event: DragEvent) => event.dataTransfer?.types.includes("Files");
	window.addEventListener("dragover", (event) => {
		if (!holdsFiles(event)) return;
		// Without this the browser would leave the page to show the file.
		event.preventDefault();
		event.dataTransfer!.dropEffect = accepts ? "copy" : "none";
		cover.hidden = !accepts;
	});
	window.addEventListener("dragleave", (event) => {
		if (!event.relatedTarget) cover.hidden = true;
	});
	window.addEventListener("drop", (event) => {
		if (!holdsFiles(event)) return;
		event.preventDefault();
		cover.hidden = true;
		if (accepts) take([...event.dataTransfer!.files]);
		else refuse("This viewer takes no files. Start it with --drops <folder>.");
	});
	add.hidden = !accepts;
	add.addEventListener("click", () => input.click());
	input.addEventListener("change", () => {
		take([...input.files!]);
		input.value = "";
	});
}
