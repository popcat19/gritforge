// Purpose: check where nodes land on the canvas, what the camera shows, and how a saved arrangement is read. LLM-built.

import { expect, test } from "bun:test";
import { BAR_HEIGHT, bounds, fill, frame, inside, MAX_SCALE, MIN_SCALE, type Place, readSaved, resize, scaleNode, tidy, zoomAt } from "./node-view.ts";

const least = { width: 240, height: 120 };
const places = (rows: number): Place[] => [{ id: "songs", slot: "side", least: { width: 160, height: 120 } }, { id: "notes", slot: "main", least }, { id: "song", slot: "under", least, rows }, { id: "spectrum", slot: "end", least }];
const VIEWS = [[900, 500], [1280, 600], [1920, 960], [2560, 1300], [3440, 1300], [1200, 1800]].map(([width, height]) => ({ width: width!, height: height! }));

test("tidy shows every node at full size, without overlaps", () => {
	for (const view of VIEWS) for (const tracks of [1, 12, 80]) {
		const { boxes, camera } = tidy(view, places(tracks));
		expect(camera.scale).toBe(1);
		for (const a of Object.keys(boxes)) {
			expect(inside(boxes[a]!, camera, view)).toBe(true);
			for (const b of Object.keys(boxes)) {
				const [p, q] = [boxes[a]!, boxes[b]!];
				if (a !== b) expect(p.x + p.width < q.x || q.x + q.width < p.x || p.y + p.height < q.y - BAR_HEIGHT || q.y + q.height < p.y - BAR_HEIGHT).toBe(true);
			}
		}
		expect(boxes.notes!.height).toBeGreaterThan(boxes.song!.height);
		expect(boxes.notes!.y).toBeLessThan(boxes.song!.y);
		expect(boxes.spectrum!.width).toBeGreaterThanOrEqual(least.width);
		const all = bounds(Object.values(boxes));
		expect([all.width, all.height + BAR_HEIGHT]).toEqual([view.width - 32, view.height - 32]);
	}
});

test("zooming keeps the point under the pointer, within limits", () => {
	const camera = { x: 40, y: -20, scale: 0.8 }, next = zoomAt(camera, 1.5, 300, 200);
	expect(next.x + 300 / next.scale).toBeCloseTo(camera.x + 300 / camera.scale);
	expect(next.y + 200 / next.scale).toBeCloseTo(camera.y + 200 / camera.scale);
	expect(zoomAt(camera, 100, 0, 0).scale).toBe(MAX_SCALE);
	expect(zoomAt(camera, 0.001, 0, 0).scale).toBe(MIN_SCALE);
});

test("a framed or focused node is whole in the view", () => {
	for (const view of VIEWS) {
		const box = { x: 700, y: -300, width: 1100, height: 1700 };
		expect(inside(box, frame(box, view, 2), view)).toBe(true);
		for (const scale of [0.5, 1, 3]) {
			const { box, camera } = fill(view, scale);
			expect(box.width * scale).toBeCloseTo(view.width - 32);
			expect(-camera.y * scale).toBeCloseTo(16 + BAR_HEIGHT);
		}
	}
});

test("a resize leaves the other sides alone and stops at the least size", () => {
	const box = { x: 100, y: 100, width: 400, height: 300 }, least = { width: 240, height: 120 };
	expect(resize(box, { x: -1, y: 0 }, 50, 70, least)).toEqual({ x: 150, y: 100, width: 350, height: 300 });
	expect(resize(box, { x: -1, y: -1 }, 900, 900, least)).toEqual({ x: 260, y: 280, width: 240, height: 120 });
});

test("a broken save is the same as none", () => {
	const saved = tidy(VIEWS[1]!, places(5));
	expect(readSaved(JSON.stringify(saved), places(5))).toEqual({ ...saved, scales: {} });
	for (const text of [null, "", "{}", "5", JSON.stringify({ ...saved, boxes: { ...saved.boxes, notes: { x: 1 } } }), JSON.stringify({ boxes: saved.boxes })]) expect(readSaved(text, places(5))).toBeUndefined();
});

test("any set of nodes fits, and a new one joins a saved arrangement", () => {
	const all = [...places(4), { id: "mixer", slot: "main" as const, least }, { id: "loops", slot: "side" as const, least }];
	for (let mask = 1; mask < 2 ** all.length; mask++) {
		const some = all.filter((_, i) => mask & (1 << i));
		for (const view of VIEWS) {
			const { boxes, camera } = tidy(view, some), list = Object.values(boxes);
			expect(list).toHaveLength(some.length);
			for (const [i, p] of list.entries()) {
				expect(inside(p, camera, view)).toBe(true);
				for (const q of list.slice(i + 1)) expect(p.x + p.width < q.x || q.x + q.width < p.x || p.y + p.height < q.y - BAR_HEIGHT || q.y + q.height < p.y - BAR_HEIGHT).toBe(true);
			}
		}
	}
	const saved = tidy(VIEWS[1]!, places(5)), next = readSaved(JSON.stringify(saved), all)!;
	expect(next.boxes).toMatchObject(saved.boxes);
	expect(next.boxes.mixer!.x).toBeGreaterThan(bounds(Object.values(saved.boxes)).width);
});

test("the inside of a node shrinks to a quarter and grows only while it fits", () => {
	const box = { x: 0, y: 0, width: 480, height: 360 };
	expect(scaleNode(box, least, 1, 0.01)).toBe(0.25);
	expect(scaleNode(box, least, 1, 9)).toBe(2);
	expect(scaleNode({ ...box, width: 240 }, least, 1, 9)).toBe(1);
	const saved = { ...tidy(VIEWS[1]!, places(5)), scales: { notes: 0.5, song: "x", gone: 2 } };
	expect(readSaved(JSON.stringify(saved), places(5))!.scales).toEqual({ notes: 0.5 });
});
