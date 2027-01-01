// Purpose: let the viewer's panels be moved, resized, zoomed and focused as nodes on one canvas. Ported from JukeBox-Exp's node canvas. LLM-built.

import { button, glyph, icon, iconButton, tip } from "./node_kit/button.ts";
import { beside, type Boxes, bounds, type Camera, fill, frame, inside, type Place, readSaved, resize, type Scales, scaleNode, type Sides, tidy, zoomAt } from "./node-view.ts";

const STORED = "arrangement", FOCUSED = "focused", OPEN = "open-nodes";
const GRID = 8;
/** How far along an edge a corner reaches, in screen pixels. */
const CORNER = 28;
/** Panels are drawn sharp again once zooming rests this long. */
const REST_MS = 120;

type Host = {
	stage: HTMLElement;
	sections: Record<string, HTMLElement>;
	titles: Record<string, string>;
	places(): Place[];
	/** More buttons for the end of the dock. */
	extras: HTMLElement[];
	/** A node was pressed. */
	pick(id: string): void;
	/** Panels have a new size or scale. */
	draw(): void;
};
type Point = { x: number; y: number };
type Drag = { cursor: string; move(dx: number, dy: number): void; end?(): void };

const snap = (v: number) => Math.round(v / GRID) * GRID;
const cursorOf = ({ x, y }: Sides) => (!x ? "ns-resize" : !y ? "ew-resize" : x === y ? "nwse-resize" : "nesw-resize");

export function installNodes({ stage, sections, titles, places: everyPlace, extras, pick, draw }: Host) {
	const NODES = Object.keys(sections), usuallyOpen = new Set(everyPlace().filter((p) => !p.extra).map((p) => p.id));
	/** Only what was opened or closed by hand, so a new node starts as it asks to. */
	const openings: Record<string, boolean> = JSON.parse(localStorage.getItem(OPEN) ?? "{}");
	const isOpen = (id: string) => openings[id] ?? usuallyOpen.has(id);
	const places = () => everyPlace().filter((p) => isOpen(p.id));
	const saved = readSaved(localStorage.getItem(STORED), places());
	let on = false;
	/** Untouched nodes are arranged again when the window or the song changes. */
	let untouched = !saved;
	let { boxes, camera } = saved ?? tidy({ width: 1280, height: 640 }, places());
	let scales: Scales = saved?.scales ?? {};
	let focused: string | undefined, before: { boxes: Boxes; camera: Camera } | undefined;
	const focusScales: Record<string, number> = {};
	let current = NODES[0]!, order = 0, resting = 0, saving = 0, altUsed = false;
	let drag: Drag | undefined;
	const pointers = new Map<number, Point>();

	const make = (tag: string, className: string) => Object.assign(document.createElement(tag), { className });
	const dots = make("div", "node-dots"), dock = make("div", "node-dock"), tools = make("div", "node-tools");
	dock.append(tools);
	dock.role = "toolbar";
	dock.ariaLabel = "Controls";
	const switches = make("div", "node-switches joined");
	switches.role = "group";
	switches.ariaLabel = "Nodes";
	const switchOf: Record<string, HTMLElement> = {};
	for (const id of NODES) switches.append((switchOf[id] = button(titles[id]!, () => toggle(id), undefined, `Show or hide ${titles[id]}`)));
	const refreshNodes = () => NODES.forEach((id) => switchOf[id]!.setAttribute("aria-pressed", String(isOpen(id))));
	refreshNodes();
	const views = make("div", "node-views");
	views.append(
		iconButton(icon("maximize"), () => all(), "Show every node", "Show every node (O)"),
		iconButton(glyph("tidy"), () => arrange(), "Tidy", "Tidy: put every node back in its place (T)"),
		...extras,
	);
	dock.append(switches, views);
	stage.prepend(dots);
	stage.append(dock);
	/** Where each node's own controls go. */
	const own: Record<string, HTMLElement> = {};
	for (const id of NODES) {
		const header = sections[id]!.querySelector("header")!, shut = make("div", "node-shut on-surface"), corner = make("div", "node-corner");
		// Only after a rest, because the pointer crosses title bars all the time.
		tip(header, "\nDrag to move\nDouble-click to go there\nAlt+drag anywhere moves\nAlt+right-drag resizes");
		tip(corner, "\nDrag to resize");
		own[id] = make("div", "node-own on-surface");
		shut.append(iconButton(icon("close"), () => close(id), `Close ${titles[id]}`, `Close\n${titles[id]} in the dock brings it back`));
		header.append(own[id], shut);
		sections[id]!.append(make("div", "node-edge"), corner);
	}

	const view = () => ({ width: stage.clientWidth, height: Math.max(1, dock.offsetTop) });

	function place() {
		if (!on) return;
		const { x, y, scale } = camera, keep = focused ? 1 / scale : Math.max(1, 1 / scale);
		for (const id of NODES) {
			sections[id]!.toggleAttribute("data-closed", !isOpen(id));
			if (!isOpen(id)) continue;
			const box = boxes[id]!, { style } = sections[id]!, own = focused ? 1 : (scales[id] ?? 1);
			style.transform = `translate(${Math.round((box.x - x) * scale)}px, ${Math.round((box.y - y) * scale)}px) scale(${scale * own})`;
			style.width = `${box.width / own}px`;
			style.height = `${box.height / own}px`;
			// The frame and title bar stay as they are around larger or smaller insides.
			style.setProperty("--own", String(1 / own));
			style.setProperty("--keep", String(keep / own));
			style.setProperty("--unit", `${1 / scale / own}px`);
			sections[id]!.toggleAttribute("data-away", !!focused && id !== focused);
		}
		const size = 32 * scale * (scale < 0.5 ? 2 : 1), shift = (at: number) => (((-at * scale) % size) + size) % size;
		dots.style.backgroundSize = `${size}px ${size}px`;
		dots.style.transform = `translate(${shift(x)}px, ${shift(y)}px)`;
	}

	const save = () => {
		clearTimeout(saving);
		if (untouched) localStorage.removeItem(STORED);
		else localStorage.setItem(STORED, JSON.stringify({ ...(before ?? { boxes, camera }), scales }));
	};
	function changed() {
		place();
		// Nodes move under an open menu as if the stage had scrolled, and PMD closes menus on that.
		stage.dispatchEvent(new Event("scroll"));
		clearTimeout(resting);
		resting = window.setTimeout(draw, REST_MS);
		clearTimeout(saving);
		saving = window.setTimeout(save, 200);
	}
	function look(next: Camera) {
		camera = next;
		untouched = false;
		changed();
	}
	function arrange() {
		focus(undefined);
		({ boxes, camera } = tidy(view(), places()));
		scales = {};
		untouched = true;
		changed();
		draw();
	}
	function focus(id: string | undefined) {
		if (id === focused || !on) return;
		if (id) localStorage.setItem(FOCUSED, id);
		else localStorage.removeItem(FOCUSED);
		if (!focused) before = { boxes: structuredClone(boxes), camera };
		focused = id;
		if (id) refill(id);
		else if (before) {
			({ boxes, camera } = before);
			before = undefined;
			// The window may have changed size meanwhile.
			if (untouched) ({ boxes, camera } = tidy(view(), places()));
		}
		changed();
		draw();
	}
	function refill(id: string) {
		const { box, camera: next } = fill(view(), focusScales[id] ?? 1);
		boxes[id] = box;
		camera = next;
	}
	const leastOf = (id: string) => places().find((p) => p.id === id)!.least;
	/** Draws what is in one node larger or smaller. The node keeps its place and size. */
	function zoomNode(id: string, factor: number) {
		if (focused) return zoomBy(factor, 0, 0);
		scales[id] = scaleNode(boxes[id]!, leastOf(id), scales[id] ?? 1, factor);
		untouched = false;
		changed();
		draw();
	}
	function zoomBy(factor: number, x: number, y: number) {
		if (!focused) return look(zoomAt(camera, factor, x, y));
		focusScales[focused] = zoomAt(camera, factor, 0, 0).scale;
		refill(focused);
		changed();
		draw();
	}
	function all() {
		focus(undefined);
		look(frame(bounds(places().map((p) => boxes[p.id]!)), view(), 1));
	}
	function setOpen(id: string, next: boolean) {
		// A focused node has no place among the others to come back to.
		if (focused) focus(undefined);
		openings[id] = next;
		localStorage.setItem(OPEN, JSON.stringify(openings));
		refreshNodes();
		if (untouched) ({ boxes, camera } = tidy(view(), places()));
		else if (next) boxes[id] ??= beside(boxes, everyPlace().find((p) => p.id === id)!);
		changed();
		draw();
	}
	function open(id: string) {
		if (!isOpen(id)) setOpen(id, true);
	}
	function close(id: string) {
		const others = places().filter((p) => p.id !== id);
		// An empty canvas would say nothing.
		if (!others.length) return;
		setOpen(id, false);
		if (id === current) pick((others.find((p) => p.slot === "main") ?? others[0]!).id);
	}
	/** Closes a node in view, and brings any other one into view. */
	function toggle(id: string) {
		const { x, y, width, height } = boxes[id] ?? { x: 0, y: 0, width: 0, height: 0 }, seen = view();
		const shown = isOpen(id) && (focused ? id === focused : (x + width - camera.x) * camera.scale > 0 && (y + height - camera.y) * camera.scale > 0 && (x - camera.x) * camera.scale < seen.width && (y - camera.y) * camera.scale < seen.height);
		if (shown) close(id);
		else go(id);
	}
	function go(id: string) {
		const fresh = !isOpen(id), wasFocused = !!focused;
		open(id);
		pick(id);
		if (wasFocused) focus(id);
		else if (!fresh || !inside(boxes[id]!, camera, view())) look(frame(boxes[id]!, view(), fresh ? 1 : 2));
	}
	function select(id: string) {
		if (id !== current || !order) sections[id]!.style.zIndex = String(++order);
		current = id;
		place();
	}

	const nodeOf = (target: EventTarget | null) => NODES.find((id) => target instanceof Node && sections[id]!.contains(target));
	const at = (event: MouseEvent): Point => {
		const { left, top } = stage.getBoundingClientRect();
		return { x: event.clientX - left, y: event.clientY - top };
	};
	/** The sides within reach of a press, or with `nearest` those of the closest corner. */
	function sidesAt(id: string, event: MouseEvent, nearest: boolean): Sides {
		const { left, right, top, bottom } = sections[id]!.getBoundingClientRect(), bar = sections[id]!.querySelector("header")!.getBoundingClientRect().height;
		const side = (p: number, from: number, to: number) => {
			if (nearest) return p < (from + to) / 2 ? -1 : 1;
			const reach = Math.min(CORNER, (to - from) / 3);
			return p < from + reach ? -1 : p > to - reach ? 1 : 0;
		};
		return { x: side(event.clientX, left, right), y: side(event.clientY, top - bar, bottom) };
	}
	const moving = (id: string): Drag => ({
		cursor: "grabbing",
		move: (dx, dy) => {
			const box = boxes[id]!;
			boxes[id] = { ...box, x: box.x + dx, y: box.y + dy };
			untouched = false;
		},
		end: () => {
			const box = boxes[id]!;
			boxes[id] = { ...box, x: snap(box.x), y: snap(box.y) };
		},
	});
	function resizing(id: string, sides: Sides): Drag {
		const from = boxes[id]!, own = Math.max(1, scales[id] ?? 1), least = { width: leastOf(id).width * own, height: leastOf(id).height * own };
		let x = 0, y = 0;
		return {
			cursor: cursorOf(sides),
			move: (dx, dy) => {
				x += dx;
				y += dy;
				boxes[id] = resize(from, sides, x, y, least);
				untouched = false;
				draw();
			},
			end: () => {
				if (x || y) boxes[id] = resize(from, sides, sides.x * (snap(boxes[id]!.width) - from.width), sides.y * (snap(boxes[id]!.height) - from.height), least);
				draw();
			},
		};
	}
	const panning: Drag = { cursor: "grabbing", move: (dx, dy) => look({ ...camera, x: camera.x - dx, y: camera.y - dy }) };

	/** What a press starts. Nothing leaves it to the panel. */
	function dragFor(event: PointerEvent, id: string | undefined): Drag | undefined {
		const target = event.target as Element;
		if (focused) return undefined;
		if (event.button === 1) return panning;
		if (id && event.altKey && !target.closest("[data-takes-alt]") && event.pointerType !== "touch" && (event.button === 0 || event.button === 2)) {
			altUsed = true;
			return event.button ? resizing(id, sidesAt(id, event, true)) : moving(id);
		}
		if (event.button !== 0) return undefined;
		if (!id) return target === stage || target === dots ? panning : undefined;
		if (target.closest(".node-corner")) return resizing(id, { x: 1, y: 1 });
		if (target.closest(".node-edge")) return resizing(id, sidesAt(id, event, false));
		return target.closest("header") && !target.closest("button, label, .dropdown") ? moving(id) : undefined;
	}

	stage.addEventListener("pointerdown", (event) => {
		if (!on) return;
		const id = nodeOf(event.target);
		if (id) pick(id);
		// A second finger on what the first one holds pinches.
		const pinch = drag && event.pointerType === "touch" && pointers.size === 1;
		if (drag && !pinch) return;
		const next = dragFor(event, id);
		if (!next) return;
		if (pinch) drag?.end?.();
		drag = pinch ? panning : next;
		pointers.set(event.pointerId, at(event));
		stage.setPointerCapture(event.pointerId);
		stage.style.setProperty("--held", drag.cursor);
		stage.toggleAttribute("data-held", true);
		event.preventDefault();
		event.stopPropagation();
	}, { capture: true });
	stage.addEventListener("pointermove", (event) => {
		const was = pointers.get(event.pointerId);
		if (!was || !drag) {
			const id = on && !focused && event.target instanceof Element && event.target.matches(".node-edge") ? nodeOf(event.target) : undefined;
			if (id) (event.target as HTMLElement).style.cursor = cursorOf(sidesAt(id, event, false));
			return;
		}
		const now = at(event), dx = (now.x - was.x) / camera.scale / pointers.size, dy = (now.y - was.y) / camera.scale / pointers.size;
		pointers.set(event.pointerId, now);
		drag.move(dx, dy);
		const other = [...pointers].find(([id]) => id !== event.pointerId)?.[1];
		if (other) {
			const apart = (p: Point) => Math.max(1, Math.hypot(p.x - other.x, p.y - other.y));
			zoomBy(apart(now) / apart(was), (now.x + other.x) / 2, (now.y + other.y) / 2);
		}
		changed();
	});
	for (const type of ["pointerup", "pointercancel", "lostpointercapture"] as const) stage.addEventListener(type, (event) => {
		if (!pointers.delete(event.pointerId) || pointers.size) return;
		drag?.end?.();
		drag = undefined;
		stage.removeAttribute("data-held");
		changed();
	});
	// The middle button would otherwise start the browser's own scrolling.
	stage.addEventListener("mousedown", (event) => on && event.button === 1 && event.preventDefault(), { capture: true });
	stage.addEventListener("contextmenu", (event) => on && (event.altKey || drag) && event.preventDefault(), { capture: true });
	// A held pointer belongs to the stage, so the bar itself never hears a double-click.
	stage.addEventListener("dblclick", (event) => {
		const bar = on && document.elementFromPoint(event.clientX, event.clientY)?.closest("header:not(:has(:is(button, label, .dropdown):hover))"), id = bar && nodeOf(bar);
		if (!id) return;
		if (focused) focus(undefined);
		else look(frame(boxes[id]!, view(), 2));
	});
	stage.addEventListener("wheel", (event) => {
		if (!on) return;
		const target = event.target as Element, canvasZoom = (event.ctrlKey || event.metaKey) && !event.shiftKey;
		// Panels use the plain wheel themselves.
		if (!canvasZoom && target.closest(".stage, .node-dock")) return;
		// Controls that do not fit in a title bar scroll sideways.
		const row = target.closest(".node-bar");
		if (!canvasZoom && row && row.scrollWidth > row.clientWidth) {
			event.preventDefault();
			event.stopPropagation();
			row.scrollLeft += event.deltaX || event.deltaY;
			return;
		}
		event.preventDefault();
		event.stopPropagation();
		if (focused && !canvasZoom) return;
		const { x, y } = at(event), factor = Math.exp((-event.deltaY * (event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1)) / 500);
		const id = target.closest(".stage") ? nodeOf(target) : undefined;
		if (id) zoomNode(id, factor);
		else zoomBy(factor, x, y);
	}, { capture: true, passive: false });

	const alt = (down: boolean) => stage.toggleAttribute("data-alt", down && on && !focused);
	window.addEventListener("keydown", (event) => event.key === "Alt" && alt(true));
	window.addEventListener("keyup", (event) => {
		if (event.key !== "Alt") return;
		alt(false);
		// Some browsers open their menu after an Alt drag.
		if (altUsed) event.preventDefault();
		altUsed = false;
	});
	window.addEventListener("blur", () => alt(false));
	window.addEventListener("pagehide", () => on && save());

	return {
		/** Room for the controls of the whole song. */
		tools,
		own,
		isOpen: (id: string) => !on || isOpen(id),
		get on() {
			return on;
		},
		get focused() {
			return !!focused;
		},
		set(next: boolean) {
			if (next === on) return;
			const kept = next ? localStorage.getItem(FOCUSED) : focused;
			if (!next) focus(undefined);
			on = next;
			stage.toggleAttribute("data-canvas", on);
			if (on) {
				stage.scrollLeft = 0;
				this.resized();
				if (kept && NODES.includes(kept) && isOpen(kept)) {
					pick(kept);
					focus(kept);
				}
			} else for (const id of NODES) for (const name of ["transform", "width", "height", "z-index"]) sections[id]!.style.removeProperty(name);
			// Another layout only hides the focus.
			if (!next && kept) localStorage.setItem(FOCUSED, kept);
			draw();
		},
		select,
		/** Goes to a node only when it is not whole in view already. */
		show(id: string) {
			open(id);
			select(id);
			if (focused) focus(id);
			else if (!inside(boxes[id]!, camera, view())) look(frame(boxes[id]!, view(), 1));
		},
		all,
		arrange,
		/** The current node, by one step. */
		scale: (direction: number) => on && zoomNode(current, 1.25 ** direction),
		/** Back to 100 %. */
		actual: () => on && zoomBy(1 / camera.scale, view().width / 2, view().height / 2),
		toggleFocus: () => focus(focused ? undefined : current),
		/** The window or the song changed. */
		resized() {
			if (!on) return;
			if (focused) refill(focused);
			else if (untouched) ({ boxes, camera } = tidy(view(), places()));
			place();
			draw();
		},
	};
}
