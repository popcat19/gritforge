// Purpose: where the viewer's nodes sit on their canvas, and what a camera shows of them. Ported from JukeBox-Exp's node canvas. LLM-built.

import type { Size, Slot } from "./node_kit/node.ts";

/** Without the title bar, which sits on top of it. */
export type Box = { x: number; y: number; width: number; height: number };
export type Boxes = Record<string, Box>;
export type Camera = { x: number; y: number; scale: number };
export type View = Size;
/** What the canvas knows of a node. `rows` is how many it would like to show. */
export type Place = { id: string; slot: Slot; least: Size; rows?: number; extra?: boolean };
/** Which sides a resize moves: -1 is left or top, 1 is right or bottom, 0 is neither. */
export type Sides = { x: -1 | 0 | 1; y: -1 | 0 | 1 };

/** On screen the title bar never gets smaller than this. */
export const BAR_HEIGHT = 36;
export const MIN_SCALE = 0.2, MAX_SCALE = 4;
const MARGIN = 16;
/** Wide enough for the grab edges of two neighbours. */
const GAP = 24;
const ROW = 28;

const clamp = (v: number, least: number, most: number) => Math.max(least, Math.min(most, v));

/** Nodes over each other with the same height. */
function stack(places: Place[], x: number, top: number, width: number, height: number): [string, Box][] {
	const step = GAP + BAR_HEIGHT, each = Math.round((height - step * (places.length - 1)) / places.length);
	return places.map(({ id }, i) => [id, { x, y: top + i * (each + step), width, height: i === places.length - 1 ? height - i * (each + step) : each }]);
}

/** Fills the view at full size, whichever nodes there are. Nodes under the main ones get the rows they ask for, main ones the rest. An upright view puts the end below. */
export function tidy(view: View, places: Place[]): { boxes: Boxes; camera: Camera } {
	const across = Math.max(640, view.width - 2 * MARGIN), down = Math.max(400, view.height - 2 * MARGIN), step = GAP + BAR_HEIGHT, top = BAR_HEIGHT;
	const [sides, mains, unders, ends] = (["side", "main", "under", "end"] as const).map((slot) => places.filter((p) => p.slot === slot)) as [Place[], Place[], Place[], Place[]];
	const middle = mains.length + unders.length > 0, upright = view.width < view.height && middle;
	const side = sides.length ? Math.round(clamp(across * 0.14, 200, 280)) : 0, x = side && side + GAP;
	const beside = upright || !ends.length ? 0 : middle ? Math.round(clamp(across * 0.22, Math.max(200, ...ends.map((p) => p.least.width)), 560)) : across - x;
	const width = across - x - (beside && beside + GAP), lows = upright ? ends : [];
	const groups = [mains, unders, lows].filter((group) => group.length);
	const room = down - BAR_HEIGHT - step * (groups.length - 1);
	const asked = unders.reduce((sum, { rows = 4 }) => sum + (rows + 3) * ROW, step * (unders.length - 1));
	const high = !unders.length ? 0 : groups.length === 1 ? room : Math.round(clamp(asked, 120, room * (upright ? 0.38 : 0.42)));
	const low = !lows.length ? 0 : mains.length ? Math.round((room - high) * 0.35) : room - high;
	const boxes: [string, Box][] = [...stack(sides, 0, top, side, down - BAR_HEIGHT)];
	let y = top;
	for (const [group, height] of [[mains, room - high - low], [unders, high], [lows, low]] as const) {
		if (!group.length) continue;
		boxes.push(...stack(group, x, y, width, height));
		y += height + step;
	}
	if (beside) boxes.push(...stack(ends, across - beside, top, beside, down - BAR_HEIGHT));
	return { boxes: Object.fromEntries(boxes), camera: { x: -MARGIN, y: -MARGIN, scale: 1 } };
}

/** Zooms while the point under `x, y` on screen stays there. */
export function zoomAt(camera: Camera, factor: number, x: number, y: number): Camera {
	const scale = clamp(camera.scale * factor, MIN_SCALE, MAX_SCALE);
	return { x: camera.x + x / camera.scale - x / scale, y: camera.y + y / camera.scale - y / scale, scale };
}

/** How large the inside of each node is drawn. 1 when missing. */
export type Scales = Record<string, number>;
/** Larger only while what it needs still fits, smaller down to a quarter. */
export function scaleNode(box: Box, least: View, before: number, factor: number): number {
	return clamp(before * factor, 0.25, Math.max(1, Math.min(MAX_SCALE, box.width / least.width, box.height / least.height)));
}

/** Shows a box with its title bar in the middle of the view, at most `most` times its size. */
export function frame(box: Box, view: View, most: number): Camera {
	const height = view.height - 2 * MARGIN;
	// The bar grows with the node, but keeps its size when zoomed out.
	const tall = Math.max(Math.min(1, (height - BAR_HEIGHT) / box.height), height / (box.height + BAR_HEIGHT));
	const scale = clamp(Math.min(most, (view.width - 2 * MARGIN) / box.width, tall), MIN_SCALE, MAX_SCALE), bar = BAR_HEIGHT * Math.max(1, 1 / scale);
	return { x: box.x + box.width / 2 - view.width / 2 / scale, y: box.y + (box.height - bar) / 2 - view.height / 2 / scale, scale };
}

/** One node over the whole view. Zooming it changes the size of what is inside, not of the node. */
export function fill(view: View, scale: number): { box: Box; camera: Camera } {
	return {
		box: { x: 0, y: 0, width: Math.max(1, view.width - 2 * MARGIN) / scale, height: Math.max(1, view.height - 2 * MARGIN - BAR_HEIGHT) / scale },
		camera: { x: -MARGIN / scale, y: -(MARGIN + BAR_HEIGHT) / scale, scale },
	};
}

export function bounds(boxes: Box[]): Box {
	const x = Math.min(...boxes.map((b) => b.x)), y = Math.min(...boxes.map((b) => b.y));
	return { x, y, width: Math.max(...boxes.map((b) => b.x + b.width)) - x, height: Math.max(...boxes.map((b) => b.y + b.height)) - y };
}

export function inside(box: Box, { x, y, scale }: Camera, view: View): boolean {
	const bar = BAR_HEIGHT * Math.max(1, 1 / scale), near = 1 / scale;
	return box.x >= x - near && box.y - bar >= y - near && box.x + box.width <= x + view.width / scale + near && box.y + box.height <= y + view.height / scale + near;
}

/** Moves the given sides and leaves the opposite ones where they are. */
export function resize(box: Box, sides: Sides, dx: number, dy: number, least: View): Box {
	const width = sides.x ? Math.max(least.width, box.width + sides.x * dx) : box.width, height = sides.y ? Math.max(least.height, box.height + sides.y * dy) : box.height;
	return { x: sides.x < 0 ? box.x + box.width - width : box.x, y: sides.y < 0 ? box.y + box.height - height : box.y, width, height };
}

/** Beside all the others. */
export function beside(boxes: Boxes, { least }: Place): Box {
	const { x, y, width } = bounds(Object.values(boxes));
	return { x: x + width + GAP, y, width: Math.max(480, least.width), height: Math.max(360, least.height) };
}

/** Nothing when there is no usable arrangement, which asks for a tidy one. Nodes it does not know yet go beside the others. */
export function readSaved(text: string | null, places: Place[]): { boxes: Boxes; camera: Camera; scales: Scales } | undefined {
	const finite = (values: unknown[]) => values.every(Number.isFinite);
	try {
		const { boxes: saved, camera, scales: kept = {} } = JSON.parse(text ?? "null");
		const boxes: Boxes = {}, scales: Scales = {}, missing: Place[] = [];
		for (const place of places) {
			if (!saved[place.id]) {
				missing.push(place);
				continue;
			}
			const { x, y, width, height } = saved[place.id], { least } = place;
			if (!finite([x, y, width, height])) return undefined;
			boxes[place.id] = { x, y, width: Math.max(least.width, width), height: Math.max(least.height, height) };
			if (Number.isFinite(kept[place.id])) scales[place.id] = scaleNode(boxes[place.id]!, least, 1, kept[place.id]);
		}
		if (missing.length === places.length || !finite([camera.x, camera.y, camera.scale])) return undefined;
		for (const place of missing) boxes[place.id] = beside(boxes, place);
		return { boxes, camera: { x: camera.x, y: camera.y, scale: clamp(camera.scale, MIN_SCALE, MAX_SCALE) }, scales };
	} catch {
		return undefined;
	}
}
