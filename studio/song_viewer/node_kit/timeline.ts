// Purpose: a stage that shows a stretch of the song on a canvas, with scrolling, zooming, scroll bars and the place in the song. LLM-built.

import { PPQ } from "../../../src/kernel.ts";
import { BAR } from "../picture.ts";
import { button } from "./button.ts";
import { type Gestures, installGestures } from "./gestures.ts";
import { type Commands, type Fit, FITS, type Host } from "./node.ts";
import { type Area, type Down, RULER, type Span } from "./paint.ts";
import { installScrollBars } from "./scroll-bars.ts";
import "./timeline.css";

type Options = Pick<Gestures, "grab" | "drag" | "drop"> & {
	/** Its choice of rows is remembered under this. */
	name: string;
	span: Span;
	area(width: number): Area;
	/** Pixels for all rows at their usual height, and how often that they can be zoomed. `room` is what the rows in view have. */
	rows(height: number, room: number): { usual: number; most: number };
	/** The part of the height with rows, from the top. */
	share?: number;
	/** What is left of the area are piano keys, and the wheel zooms them. */
	keys?: boolean;
	/** The rows worth seeing, as a share of all. Fit shows these first. */
	used?(): Down;
	paint(canvas: HTMLCanvasElement, down: Down): void;
	/** Another track was picked, or with `fresh` another song opened. Comes before it is painted. */
	picked?(fresh: boolean): void;
	tap?(x: number, y: number, event: PointerEvent): void;
	/** False hides the place while there is nothing to show. */
	ready?(): boolean;
};

export function createTimeline(host: Host, { name, span, area: areaFor, rows, share = 1, keys, used, paint, picked, tap, ready, ...hold }: Options) {
	const { song } = host, stage = document.createElement("div"), canvas = document.createElement("canvas"), head = document.createElement("div");
	stage.className = "timeline";
	head.className = "playhead";
	head.style.bottom = `calc(var(--bar, 0px) + (100% - var(--bar, 0px)) * ${1 - share})`;
	stage.append(canvas, head);
	/** Height of the rows against their usual height, and the first row in view as a share of all rows. */
	let tall = 1, from = 0;
	let opened = -1, track = -1;
	const fits = FITS.filter((fit) => fit !== "used" || used), fitting = host.choice<Fit>(`fit-${name}`, fits, "off");
	/** What the rows were last fitted to. */
	let fitted = "";

	const area = () => areaFor(canvas.clientWidth);
	const room = () => Math.max(1, canvas.clientHeight * share - RULER);
	function down(): Down {
		const space = room(), { usual, most } = rows(canvas.clientHeight, space);
		tall = Math.max(Math.min(1, space / usual), Math.min(most, tall));
		const length = space / (usual * tall);
		from = Math.max(0, Math.min(from, 1 - length));
		return { from, length };
	}
	const across = (x: number) => (x - area().left) / area().width;
	const inView = () => song.tick >= span.from && song.tick < span.from + span.length;

	function pan(dx: number, dy: number) {
		if (!host.follows) span.from -= (dx / area().width) * span.length;
		host.hold(span);
		from -= (dy / room()) * down().length;
		host.redraw();
	}
	/** Factors above 1 zoom in. `x` and `y` are shares of the view that stay where they are. */
	function zoomAt(wide: number, high: number, x: number, y: number) {
		const old = span.length, whole = song.picture.length;
		span.length = Math.max(Math.min(2 * PPQ, whole), Math.min(Math.max(whole, old), old / wide));
		// Held in the middle, the place is what stays.
		span.from += (host.follows ? (song.tick - span.from) / old : x) * (old - span.length);
		host.hold(span);
		const before = down().length;
		tall *= high;
		// Rows of another size are no longer fitted.
		if (high !== 1) fitting.value = "off";
		from += y * (before - down().length);
		host.redraw();
	}
	const zoom = (wide: number, high: number) => zoomAt(wide, high, inView() ? (song.tick - span.from) / span.length : 0.5, 0.5);
	/** Again for another track or another size, but not for an edit, so the rows stand still under the pencil. */
	function keepFit() {
		if (fitting.value === "off") return;
		const space = room(), now = [fitting.value, opened, track, Math.round(space)].join("/");
		if (now === fitted) return;
		fitted = now;
		const part = (fitting.value === "used" && used?.()) || { from: 0, length: 1 };
		tall = space / (rows(canvas.clientHeight, space).usual * part.length);
		// Few rows stop at the largest size, so they sit in the middle.
		from = part.from + part.length / 2 - down().length / 2;
	}
	/** The rows in use, then every row, then back to the usual height. */
	function fit() {
		fitting.value = fits[(fits.indexOf(fitting.value) + 1) % fits.length]!;
		fitted = "";
		if (fitting.value === "off") {
			tall = 1;
			picked?.(false);
		}
		host.redraw();
	}

	const bars = installScrollBars(stage, {
		across: () => ({ from: span.from / song.picture.length, length: Math.min(1, span.length / song.picture.length) }),
		down,
		mark: () => song.tick / song.picture.length,
		scroll: (axis, to) => {
			if (axis === "down") from = to;
			else if (!host.follows) {
				span.from = to * song.picture.length;
				host.hold(span);
			}
			host.redraw();
		},
	});
	const here = button("", () => host.bringBack(span));
	here.classList.add("here");
	stage.append(here);

	const limit = (v: number) => Math.max(0, Math.min(1, v));
	const zoomUnder = (wide: number, high: number, x: number, y: number) => zoomAt(wide, high, limit(across(x)), limit((y - RULER) / room()));
	installGestures(canvas, {
		enabled: () => !host.small,
		scrubs: (y) => y < RULER,
		scrub: (x) => host.moveTo(span.from + Math.max(0, Math.min(0.999, across(x))) * span.length),
		tap: (x, y, event) => tap?.(x, y, event),
		...hold,
		pan,
		scroll(dx, dy, x, y) {
			const factor = Math.exp(dy / 300);
			if (y < RULER && dy) return zoomUnder(factor, 1, x, y);
			if (keys && x < area().left && dy) return zoomUnder(1, factor, x, y);
			// With every row in view already, the wheel moves through the song.
			if (dx || down().length < 0.999) pan(dx, dy);
			else pan(dy, 0);
		},
		zoom: zoomUnder,
	});

	const commands: Commands = { less: () => zoom(0.5, 1), more: () => zoom(2, 1), shorter: () => zoom(1, 1 / 1.5), taller: () => zoom(1, 1.5), fit };
	return {
		stage,
		canvas,
		commands,
		fit: () => fitting.value,
		time: { span, width: () => area().width },
		area,
		tickAt: (x: number) => span.from + across(x) * span.length,
		ticksPerPixel: () => span.length / area().width,
		/** A point as a share of all rows, the top of a share, and how high all rows are together. */
		rowAt: (y: number) => down().from + ((y - RULER) / room()) * down().length,
		yOf: (row: number) => RULER + ((row - down().from) / down().length) * room(),
		height: () => room() / down().length,
		/** Scrolls just far enough to show one row. */
		reveal(row: number, count: number) {
			const view = down();
			from = Math.max((row + 1) / count - view.length, Math.min(view.from, row / count));
		},
		centre(row: number) {
			from = row - down().length / 2;
		},
		/** Moves by whole steps of time. */
		step: (direction: number, unit: number) => host.moveTo((direction > 0 ? Math.floor(song.tick / unit) + 1 : Math.ceil(song.tick / unit) - 1) * unit),
		stick(x: number, y: number) {
			if (x) host.moveTo(song.tick + (x / area().width) * span.length);
			if (y) pan(0, -y);
		},
		draw() {
			const fresh = opened !== song.opened;
			if (fresh) [tall, from] = [1, 0];
			if (fresh || track !== song.track) {
				[opened, track] = [song.opened, song.track];
				picked?.(fresh);
			}
			keepFit();
			paint(canvas, down());
			const { left, width } = area(), shown = inView(), before = song.tick < span.from;
			head.style.transform = `translateX(${left + ((song.tick - span.from) / span.length) * width}px)`;
			head.hidden = !shown;
			head.style.visibility = ready?.() === false ? "hidden" : "";
			stage.toggleAttribute("data-small", host.small);
			bars.update(left, share);
			here.hidden = shown || host.small;
			here.toggleAttribute("data-before", before);
			const bar = `bar ${Math.floor(song.tick / BAR) + 1}`, text = before ? `← ${bar}` : `${bar} →`;
			if (here.textContent !== text) here.textContent = text;
		},
	};
}
