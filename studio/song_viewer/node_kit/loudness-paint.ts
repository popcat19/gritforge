// Purpose: paint how loud each pitch is along a stretch of a song, in any set of colours. LLM-built.

import { BANDS, FRAMES_PER_SECOND } from "../loudness.ts";
import type { Area, Span } from "./paint.ts";

/** `each` frames share a pixel. */
type Painted = { from: number; count: number; each: number; canvas: OffscreenCanvas };
/** The song's loudness as far as it was looked at, about its loudest byte, and the part of it last painted in each set of colours. */
export type Loudness = { bytes: Uint8Array; most: number; painted: Map<Uint8Array, Painted> };
/** The loudest moment of a song is the hottest colour, so quiet songs show as much. */
export const heatAt = (level: number, most: number) => 3 * Math.min(255, Math.round((255 * level) / Math.max(1, most)));
// Phones refuse much wider pictures, and no screen shows more.
const WIDEST = 4096;

/** One pixel per band, and per frame unless there are too many of those. Paints more than asked, so a view that follows the song repaints once in a while and not every frame. */
function paintLoudness(sound: Loudness, colors: Uint8Array, first: number, wanted: number): Painted {
	const { bytes } = sound, painted = sound.painted.get(colors);
	const each = Math.ceil((1.5 * wanted) / WIDEST);
	if (painted && painted.each === each && first >= painted.from && first + wanted <= painted.from + painted.count) return painted;
	const from = first - Math.ceil(wanted / 8), width = Math.ceil((1.5 * wanted) / each), count = width * each;
	const image = new ImageData(width, BANDS), { data } = image;
	for (let x = 0; x < width; x++) {
		for (let b = 0; b < BANDS; b++) {
			let level = 0;
			for (let f = 0; f < each; f++) level = Math.max(level, bytes[(from + x * each + f) * BANDS + b] ?? 0);
			const at = ((BANDS - 1 - b) * width + x) * 4;
			const color = heatAt(level, sound.most);
			data[at] = colors[color]!;
			data[at + 1] = colors[color + 1]!;
			data[at + 2] = colors[color + 2]!;
			data[at + 3] = 255;
		}
	}
	const canvas = new OffscreenCanvas(width, BANDS);
	canvas.getContext("2d")!.putImageData(image, 0, 0);
	const made = { from, count, each, canvas };
	sound.painted.set(colors, made);
	return made;
}

/** `firstBand` and `bands` count from the top of the picture. */
export function drawLoudness(g: CanvasRenderingContext2D, sound: Loudness, colors: Uint8Array, span: Span, seconds: (tick: number) => number, firstBand: number, bands: number, area: Area, top: number, height: number) {
	const from = seconds(span.from) * FRAMES_PER_SECOND, frames = seconds(span.length) * FRAMES_PER_SECOND;
	const first = Math.floor(from), count = Math.ceil(from + frames) - first + 1, image = paintLoudness(sound, colors, first, count);
	g.imageSmoothingEnabled = true;
	g.drawImage(image.canvas, (from - image.from) / image.each, firstBand, frames / image.each, bands, area.left, top, area.width, height);
}
