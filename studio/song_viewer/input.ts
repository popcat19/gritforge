// Purpose: turn keys and gamepad buttons into the same named commands. LLM-built.

import { installGamepad, type GamepadInput } from "pmd-base16/gamepad";

export type InputKind = "keyboard" | "gamepad" | "touch";

const PAD: Partial<Record<GamepadInput, string>> = {
	ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down",
	activate: "open", back: "back", previous: "previous", next: "next", quick: "shorter", expand: "taller",
};
// PMD's reader leaves these standard buttons to the page.
const MENU_BUTTONS = [[8, "overview"], [9, "play"], [10, "loop"], [11, "split"]] as const;

function installMenuButtons(run: (command: string) => void) {
	const held = new Set<string>();
	let frame = 0;
	const poll = () => {
		frame = 0;
		const pads = navigator.getGamepads().filter((pad) => pad?.connected && pad.mapping === "standard");
		for (const pad of pads) {
			for (const [button, command] of MENU_BUTTONS) {
				const key = `${pad!.index}:${button}`, down = !!pad!.buttons[button]?.pressed;
				if (down && !held.has(key) && document.hasFocus()) run(command);
				if (down) held.add(key);
				else held.delete(key);
			}
		}
		if (pads.length) start();
	};
	const start = () => {
		if (!frame && !document.hidden) frame = requestAnimationFrame(poll);
	};
	window.addEventListener("gamepadconnected", start);
	document.addEventListener("visibilitychange", start);
	start();
}

/** `keys` names the command each key runs. False when this browser hides gamepads from the page. */
export function installInput(keys: Record<string, string>, run: (command: string, from: InputKind) => void, stick: (x: number, y: number) => void): boolean {
	/** The button last clicked. Browsers show its focus as if Tab had reached it once a key is pressed. */
	let clicked: Element | null = null;
	window.addEventListener("pointerdown", ({ target }) => (clicked = target instanceof Element ? target.closest("button") : null), { capture: true });
	window.addEventListener("keydown", ({ key }) => key === "Tab" && (clicked = null), { capture: true });
	window.addEventListener("keydown", (event) => {
		// A list of choices needs its own keys.
		if (event.target instanceof HTMLSelectElement) return;
		const key = event.key.length === 1 ? event.key.toLowerCase() : event.key, held = event.ctrlKey || event.metaKey;
		const undoing: string | undefined = key === "z" ? (event.shiftKey ? "redo" : "undo") : key === "y" ? "redo" : undefined;
		// So does a field, but what was typed and set is undone in the song.
		if (event.target instanceof HTMLInputElement && (!held || !undoing || event.target.dataset.typed !== undefined)) return;
		const command = held ? undoing : keys[key];
		if (!command || event.altKey) return;
		// A button reached with Tab keeps its own Enter and Space.
		if (event.target instanceof HTMLButtonElement && (event.key === "Enter" || event.key === " ")) {
			if (event.target !== clicked && event.target.matches(":focus-visible")) return;
			// Some browsers press a focused button when Space comes up, whatever happened on its way down.
			event.target.blur();
		}
		event.preventDefault();
		if (!event.repeat || ["left", "right", "up", "down"].includes(command)) run(command, "keyboard");
	});
	// Browsers leave :hover on what a finger tapped last. PMD drops it while this is set.
	const byFinger = (event: PointerEvent) => document.documentElement.toggleAttribute("data-touch-active", event.pointerType === "touch");
	window.addEventListener("pointermove", byFinger, { passive: true });
	window.addEventListener("pointerdown", (event) => {
		byFinger(event);
		if (event.pointerType === "touch") document.documentElement.dataset.input = "touch";
	}, true);
	if (typeof navigator.getGamepads !== "function") return false;
	const pad = (command: string | undefined) => command && run(command, "gamepad");
	installGamepad(
		(input) => pad(PAD[input]),
		(x, y) => stick(x, y),
		(_, __, direction, fresh) => fresh && direction && pad(direction < 0 ? "less" : "more"),
		new AbortController().signal,
		() => {},
	);
	installMenuButtons(pad);
	return true;
}
