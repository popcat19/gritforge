// Purpose: show and drag which part of a panel is in view, with the place in the song marked like in JukeBox. LLM-built.

/** Shares of the whole, from 0 to 1. */
export type Part = { from: number; length: number };
type Host = { across(): Part; down(): Part; /** The place in the song. */ mark(): number; scroll(axis: "across" | "down", from: number): void };

export function installScrollBars(stage: HTMLElement, host: Host) {
	const make = (axis: "across" | "down") => {
		const bar = document.createElement("div"), thumb = document.createElement("i"), mark = document.createElement("b");
		bar.className = `scroll-bar scroll-${axis}`;
		// Keys, wheel and touch already do the same.
		bar.ariaHidden = "true";
		bar.append(thumb);
		if (axis === "across") bar.append(mark);
		stage.append(bar);
		let grip: number | undefined;
		const at = (event: PointerEvent) => {
			const box = bar.getBoundingClientRect();
			return axis === "across" ? (event.clientX - box.left) / box.width : (event.clientY - box.top) / box.height;
		};
		bar.addEventListener("pointerdown", (event) => {
			if (event.button !== 0) return;
			bar.setPointerCapture(event.pointerId);
			const { from, length } = host[axis](), point = at(event);
			// Beside the handle, it jumps under the pointer.
			grip = point >= from && point <= from + length ? point - from : length / 2;
			host.scroll(axis, point - grip);
		});
		bar.addEventListener("pointermove", (event) => {
			if (grip !== undefined) host.scroll(axis, at(event) - grip);
		});
		for (const type of ["pointerup", "pointercancel", "lostpointercapture"] as const) bar.addEventListener(type, () => {
			grip = undefined;
		});
		return { bar, thumb, mark };
	};
	const across = make("across"), down = make("down");
	const percent = (share: number) => `${(100 * share).toFixed(3)}%`;
	return {
		/** `left` and `tall` are where the panel's content starts and how much of its height scrolls. */
		update(left: number, tall: number) {
			const x = host.across(), y = host.down();
			across.bar.style.left = `${left}px`;
			down.bar.style.setProperty("--tall", String(tall));
			across.thumb.hidden = x.length >= 0.999;
			down.thumb.hidden = y.length >= 0.999;
			across.thumb.style.left = percent(x.from);
			across.thumb.style.width = percent(x.length);
			down.thumb.style.top = percent(y.from);
			down.thumb.style.height = percent(y.length);
			across.mark.style.left = percent(host.mark());
		},
	};
}
