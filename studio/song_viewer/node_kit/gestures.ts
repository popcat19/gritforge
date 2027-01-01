// Purpose: turn fingers, mouse and wheel on a panel into taps, scrolling, zooming and scrubbing. LLM-built.

export type Gestures = {
	/** False leaves the touch to the page. */
	enabled(): boolean;
	/** True when a drag from here moves the place in the song instead of the view. */
	scrubs(y: number): boolean;
	scrub(x: number): void;
	tap(x: number, y: number, event: PointerEvent): void;
	/** True when a drag from here moves the thing under it instead of the view. */
	grab?(x: number, y: number, touch: boolean): boolean;
	/** `fine` is Ctrl. */
	drag?(dx: number, dy: number, fine: boolean, alt: boolean): void;
	/** False when a second finger or the system stopped the drag. */
	drop?(done: boolean): void;
	pan(dx: number, dy: number): void;
	/** A wheel, which has only one direction on most mice. */
	scroll(dx: number, dy: number, x: number, y: number): void;
	/** Factors above 1 zoom in. The song under `x, y` stays there. */
	zoom(across: number, down: number, x: number, y: number): void;
};

const TAP_SLOP = 8;
// Two fingers side by side say nothing about height, so a direction needs this much distance to zoom.
const LEAST_SPREAD = 48;
const GLIDE_MS = 325;

type Point = { x: number; y: number };

export function installGestures(canvas: HTMLElement, on: Gestures) {
	const fingers = new Map<number, Point>();
	let mode: "tap" | "pan" | "scrub" | "drag" = "tap";
	let grabbed = false;
	let start: Point = { x: 0, y: 0 };
	let speed: Point = { x: 0, y: 0 };
	let movedAt = 0;
	let glide = 0;

	/** Screen pixels per pixel of the panel, which can be drawn larger or smaller. */
	let zoomed = 1;
	const at = (event: MouseEvent): Point => {
		const box = canvas.getBoundingClientRect();
		zoomed = box.width / canvas.clientWidth || 1;
		return { x: (event.clientX - box.left) / zoomed, y: (event.clientY - box.top) / zoomed };
	};
	const stop = () => {
		cancelAnimationFrame(glide);
		glide = 0;
	};

	canvas.addEventListener("pointerdown", (event) => {
		stop();
		if (!on.enabled() || event.button !== 0) return;
		canvas.setPointerCapture(event.pointerId);
		const point = at(event);
		if (fingers.size === 0) {
			start = point;
			mode = on.scrubs(point.y) ? "scrub" : "tap";
			grabbed = mode === "tap" && !!on.grab?.(point.x, point.y, event.pointerType === "touch");
		} else {
			if (mode === "drag") on.drop?.(false);
			mode = "pan";
		}
		fingers.set(event.pointerId, point);
		speed = { x: 0, y: 0 };
		movedAt = event.timeStamp;
	});

	canvas.addEventListener("pointermove", (event) => {
		const before = fingers.get(event.pointerId);
		if (!before) return;
		const now = at(event);
		if (mode === "tap") {
			if (Math.hypot(now.x - start.x, now.y - start.y) * zoomed < TAP_SLOP) return;
			mode = grabbed ? "drag" : "pan";
		}
		fingers.set(event.pointerId, now);
		if (mode === "scrub") return on.scrub(now.x);
		if (mode === "drag") return on.drag?.(now.x - start.x, now.y - start.y, event.ctrlKey || event.metaKey, event.altKey);
		const dx = (now.x - before.x) / fingers.size, dy = (now.y - before.y) / fingers.size;
		on.pan(dx, dy);
		const other = [...fingers].find(([id]) => id !== event.pointerId)?.[1];
		if (other) {
			const factor = (a: number, b: number) => (Math.min(a, b) < LEAST_SPREAD ? 1 : b / a);
			on.zoom(
				factor(Math.abs(before.x - other.x), Math.abs(now.x - other.x)),
				factor(Math.abs(before.y - other.y), Math.abs(now.y - other.y)),
				(now.x + other.x) / 2,
				(now.y + other.y) / 2,
			);
			return;
		}
		const ms = Math.max(1, event.timeStamp - movedAt);
		movedAt = event.timeStamp;
		speed = { x: 0.6 * speed.x + (0.4 * dx) / ms, y: 0.6 * speed.y + (0.4 * dy) / ms };
	});

	const lift = (event: PointerEvent) => {
		if (!fingers.delete(event.pointerId) || fingers.size > 0) {
			speed = { x: 0, y: 0 };
			return;
		}
		const point = at(event);
		if (mode === "drag") return on.drop?.(event.type === "pointerup");
		if (event.type === "pointerup") {
			if (mode === "tap") on.tap(point.x, point.y, event);
			else if (mode === "scrub") on.scrub(point.x);
			else if (event.pointerType === "touch" && event.timeStamp - movedAt < 60) coast();
		}
	};
	canvas.addEventListener("pointerup", lift);
	canvas.addEventListener("pointercancel", lift);

	function coast() {
		if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
		let last = performance.now();
		const next = (now: number) => {
			const ms = Math.max(0, Math.min(50, now - last)), left = Math.exp(-ms / GLIDE_MS);
			last = now;
			on.pan(speed.x * ms, speed.y * ms);
			speed = { x: speed.x * left, y: speed.y * left };
			glide = Math.hypot(speed.x, speed.y) > 0.02 && on.enabled() ? requestAnimationFrame(next) : 0;
		};
		glide = requestAnimationFrame(next);
	}

	canvas.addEventListener("wheel", (event) => {
		if (!on.enabled()) return;
		event.preventDefault();
		stop();
		const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1;
		const dx = event.deltaX * unit, dy = event.deltaY * unit, { x, y } = at(event);
		const factor = Math.exp(-(dy || dx) / 300);
		if (event.ctrlKey || event.metaKey) on.zoom(factor, 1, x, y);
		else if (event.altKey) on.zoom(1, factor, x, y);
		else if (event.shiftKey) on.pan(-(dx || dy), 0);
		else on.scroll(-dx, -dy, x, y);
	}, { passive: false });
}
