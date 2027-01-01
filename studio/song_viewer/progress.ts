// Purpose: show the time in the song and let a bar move it. LLM-built.

/** 83.4 is 1:23. */
export function timeText(seconds: number): string {
	const all = Math.max(0, Math.floor(seconds)), two = (n: number) => String(n).padStart(2, "0");
	const hours = Math.floor(all / 3600), minutes = Math.floor(all / 60) % 60;
	return hours ? `${hours}:${two(minutes)}:${two(all % 60)}` : `${minutes}:${two(all % 60)}`;
}

export function installProgress(root: HTMLElement, moveTo: (tick: number) => void) {
	const now = root.querySelector<HTMLElement>("#now")!, total = root.querySelector<HTMLElement>("#total")!, bar = root.querySelector<HTMLInputElement>("#scrub")!;
	bar.addEventListener("input", () => moveTo(Number(bar.value)));
	// Space should play again right after a drag.
	bar.addEventListener("pointerup", () => bar.blur());
	return (tick: number, length: number, seconds: (ticks: number) => number) => {
		const text = timeText(seconds(tick)), whole = timeText(seconds(length));
		if (now.textContent !== text) now.textContent = text;
		if (total.textContent !== whole) total.textContent = whole;
		const max = String(Math.max(1, length - 1));
		if (bar.max !== max) bar.max = max;
		bar.value = String(Math.round(tick));
		bar.style.setProperty("--done", String(Math.min(1, tick / Math.max(1, length - 1))));
		const said = `${text} of ${whole}`;
		if (bar.getAttribute("aria-valuetext") !== said) bar.setAttribute("aria-valuetext", said);
	};
}
