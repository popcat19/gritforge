// Purpose: where the viewer's nodes sit on their canvas, and what a camera shows of them. Ported from JukeBox-Exp's node canvas. LLM-built.

export const NODES = ["songs", "song", "notes", "spectrum"] as const;
export type NodeId = (typeof NODES)[number];
/** Without the title bar, which sits on top of it. */
export type Box = { x: number; y: number; width: number; height: number };
export type Boxes = Record<NodeId, Box>;
export type Camera = { x: number; y: number; scale: number };
export type View = { width: number; height: number };
/** Which sides a resize moves: -1 is left or top, 1 is right or bottom, 0 is neither. */
export type Sides = { x: -1 | 0 | 1; y: -1 | 0 | 1 };

/** On screen the title bar never gets smaller than this. */
export const BAR_HEIGHT = 28;
export const MIN_SCALE = 0.2, MAX_SCALE = 4;
const MARGIN = 16;
/** Wide enough for the grab edges of two neighbours. */
const GAP = 24;
const ROW = 28;

const clamp = (v: number, least: number, most: number) => Math.max(least, Math.min(most, v));
export const leastSize = (id: NodeId): View => ({ width: id === "songs" ? 160 : 240, height: 120 });

/** Fills the view at full size. Song gets a row per track, Notes the rest. An upright view puts Spectrum below. */
export function tidy(view: View, tracks: number): { boxes: Boxes; camera: Camera } {
	const across = Math.max(640, view.width - 2 * MARGIN), down = Math.max(400, view.height - 2 * MARGIN), upright = view.width < view.height;
	const side = Math.round(clamp(across * 0.13, 168, 280)), beside = upright ? 0 : Math.round(clamp(across * 0.22, 200, 560));
	const x = side + GAP, width = across - x - (upright ? 0 : beside + GAP), step = GAP + BAR_HEIGHT;
	const room = down - BAR_HEIGHT - step - (upright ? step : 0);
	const song = Math.round(clamp((tracks + 1) * ROW, 120, room * (upright ? 0.38 : 0.42))), low = upright ? Math.round((room - song) * 0.35) : 0, notes = room - song - low;
	const top = BAR_HEIGHT, below = top + song + step;
	return {
		boxes: {
			songs: { x: 0, y: top, width: side, height: down - BAR_HEIGHT },
			song: { x, y: top, width, height: song },
			notes: { x, y: below, width, height: notes },
			spectrum: upright ? { x, y: below + notes + step, width, height: low } : { x: x + width + GAP, y: top, width: beside, height: down - BAR_HEIGHT },
		},
		camera: { x: -MARGIN, y: -MARGIN, scale: 1 },
	};
}

/** Zooms while the point under `x, y` on screen stays there. */
export function zoomAt(camera: Camera, factor: number, x: number, y: number): Camera {
	const scale = clamp(camera.scale * factor, MIN_SCALE, MAX_SCALE);
	return { x: camera.x + x / camera.scale - x / scale, y: camera.y + y / camera.scale - y / scale, scale };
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

/** Nothing when there is no usable arrangement, which asks for a tidy one. */
export function readSaved(text: string | null): { boxes: Boxes; camera: Camera } | undefined {
	const finite = (values: unknown[]) => values.every(Number.isFinite);
	try {
		const { boxes, camera } = JSON.parse(text ?? "null");
		const read = NODES.map((id): [NodeId, Box] => {
			const { x, y, width, height } = boxes[id], least = leastSize(id);
			if (!finite([x, y, width, height])) throw new Error("not a box");
			return [id, { x, y, width: Math.max(least.width, width), height: Math.max(least.height, height) }];
		});
		if (!finite([camera.x, camera.y, camera.scale])) return undefined;
		return { boxes: Object.fromEntries(read) as Boxes, camera: { x: camera.x, y: camera.y, scale: clamp(camera.scale, MIN_SCALE, MAX_SCALE) } };
	} catch {
		return undefined;
	}
}
