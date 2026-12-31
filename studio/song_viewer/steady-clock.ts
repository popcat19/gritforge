// Purpose: turn the browser's uneven song time into one that moves evenly from frame to frame. LLM-built.

/** Seconds the picture may run ahead of the sound, and a difference that means the sound jumped. */
const AHEAD = 0.06, JUMP = 0.1;
/** Share of the difference made up per frame. */
const PULL = 0.05;

/** `heard` is what the player says, `now` the frame's own time in milliseconds. Never steps back unless the sound does. */
export function createSteadyClock() {
	let shown = 0, last: number | undefined;
	return {
		stop() {
			last = undefined;
		},
		at(heard: number, now: number): number {
			const passed = last === undefined ? 0 : Math.max(0, now - last) / 1000;
			const fresh = last === undefined || passed > JUMP || Math.abs(heard - shown) > JUMP;
			last = now;
			if (fresh) return (shown = heard);
			const even = shown + passed;
			return (shown = Math.max(shown, Math.min(heard + AHEAD, even + (heard - even) * PULL)));
		},
	};
}
