// Purpose: turn keys and gamepad buttons into the same named commands. LLM-built.

import { installGamepad, type GamepadInput } from "pmd-base16/gamepad";

export type Command = "left" | "right" | "up" | "down" | "open" | "back" | "previous" | "next" | "less" | "more" | "shorter" | "taller" | "split" | "canvas" | "tidy" | "ghosts" | "glow" | "draw" | "follow" | "loop" | "play" | "overview" | "earlier" | "later" | "copy" | "delete" | "undo" | "redo" | "keys";
export type InputKind = "keyboard" | "gamepad" | "touch";

const KEYS: Record<string, Command> = {
	ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down",
	Enter: "open", Escape: "back", q: "previous", e: "next", "-": "less", "=": "more", "+": "more", "[": "shorter", "]": "taller", s: "split", F4: "split", c: "canvas", t: "tidy", g: "ghosts", h: "glow", p: "draw", f: "follow", l: "loop", ",": "earlier", ".": "later", d: "copy", Delete: "delete", Backspace: "delete", " ": "play", o: "overview", "?": "keys",
};
const PAD: Partial<Record<GamepadInput, Command>> = {
	ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down",
	activate: "open", back: "back", previous: "previous", next: "next", quick: "shorter", expand: "taller",
};
// PMD's reader leaves these standard buttons to the page.
const MENU_BUTTONS = [[8, "overview"], [9, "play"], [10, "loop"], [11, "split"]] as const;

function installMenuButtons(run: (command: Command) => void) {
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

/** False when this browser hides gamepads from the page. */
export function installInput(run: (command: Command, from: InputKind) => void, stick: (x: number, y: number) => void): boolean {
	window.addEventListener("keydown", (event) => {
		// A list of choices needs its own keys.
		if (event.target instanceof HTMLSelectElement) return;
		const key = event.key.length === 1 ? event.key.toLowerCase() : event.key, held = event.ctrlKey || event.metaKey;
		const undoing: Command | undefined = key === "z" ? (event.shiftKey ? "redo" : "undo") : key === "y" ? "redo" : undefined;
		const command = held ? undoing : KEYS[key];
		if (!command || event.altKey) return;
		// A button reached with Tab keeps its own Enter and Space.
		const onButton = event.target instanceof Element && event.target.matches("button:focus-visible");
		if (onButton && (event.key === "Enter" || event.key === " ")) return;
		event.preventDefault();
		if (!event.repeat || ["left", "right", "up", "down"].includes(command)) run(command, "keyboard");
	});
	window.addEventListener("pointerdown", (event) => {
		if (event.pointerType === "touch") document.documentElement.dataset.input = "touch";
	});
	if (typeof navigator.getGamepads !== "function") return false;
	const pad = (command: Command | undefined) => command && run(command, "gamepad");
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
