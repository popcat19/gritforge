// Purpose: take song files dropped on the page, one batch after another. LLM-built.

type Host = {
	/** File endings the server takes, with commas between. Empty when it takes none. */
	accepts: string;
	send(files: File[]): Promise<void>;
	refuse(why: string): void;
};

/** Gives back what takes files that were picked another way. */
export function installDrops({ accepts, send, refuse }: Host) {
	const cover = document.querySelector<HTMLElement>("#drop")!;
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
	return take;
}
