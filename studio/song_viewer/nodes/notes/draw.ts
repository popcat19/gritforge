// Purpose: draw the notes of one track on a piano roll, with other tracks and the sound behind them. LLM-built.

import { rgbToHex, safeOklchToRgb } from "pmd-base16/oklch";
import { PPQ } from "../../../../src/kernel.ts";
import type { Point } from "../../../../src/pattern.ts";
import { rampColors } from "../../node_kit/heat.ts";
import { drawLoudness, type Loudness } from "../../node_kit/loudness-paint.ts";
import { colors, type Down, drawBars, fitCanvas, KEYS, noteArea, pitchName, pitchRange, place, RULER, type Span, trackColor } from "../../node_kit/paint.ts";
import { BANDS, KEY_COUNT, LOW_KEY } from "../../loudness.ts";
import { bentBy, notesBetween, type Picture, type PictureNote, type PictureTrack } from "../../picture.ts";
import { pitchLine } from "./bend-shape.ts";

const { base00, base01, base02, base03, base04, base05, base06, base07 } = colors as Record<string, string>;
/** Rows of every C and G, in the hues JukeBox gives its root and fifth. */
const ROOT = rgbToHex(safeOklchToRgb(0.32, 0.064, 340)), FIFTH = rgbToHex(safeOklchToRgb(0.288, 0.048, 60));
/** How strong the sound is over the notes. */
const GLOW = 0.4;
/** One hue, and never as light as a playing note. */
const glow = rampColors([base00!, base00!, base02!, base03!, base04!, base05!]);

/** Every row of the Notes panel: all piano keys, or all slices of a recording. */
export const noteRange = (track: PictureTrack | undefined) => {
	const { low, high } = track ? pitchRange(track, 1) : { low: 60, high: 60 };
	return { low: Math.min(0, low), high: Math.max(track?.sound === "slices" ? 15 : 127, high) };
};

/** Set while notes can be drawn. `note` is the one held, or the one a click would add. */
export type Pen = { step: number; note?: PictureNote; /** The points of the picked note, whose `start` counts from the start of the song. */ bends?: { points: Point[]; point: number; start: number; pitch: number } };

/** Notes that sound at `tick` are lit, in every track shown. */
export function drawNotes(canvas: HTMLCanvasElement, picture: Picture, span: Span, current: number, tick: number, down: Down, chosen: number, ghosts: boolean, sound?: Loudness, seconds: (tick: number) => number = () => 0, pen?: Pen) {
	const { g, width, height } = fitCanvas(canvas), area = noteArea(width);
	const track = picture.tracks[current];
	if (!track) return;
	const { low, high } = noteRange(track), content = (height - RULER) / down.length, step = content / (high - low + 1);
	const top = RULER - down.from * content;
	const lit = ([start, length]: PictureNote) => tick >= start && tick < start + length;
	const inView = (notes: PictureNote[]) => notesBetween(notes, span.from, span.from + span.length);
	const sounding = new Set(track.notes.slice(...notesBetween(track.notes, tick, tick + 1)).filter(lit).map((n) => (n[4] ? Math.round(n[2] + bentBy(n[4], tick - n[0])) : n[2])));
	/** Fills the way a bent note goes, `size` high. */
	const ribbon = ([start, length, pitch, , moves]: PictureNote, size: number) => {
		const line = pitchLine(moves!, length, seconds, (2 * span.length) / area.width, span.from - start, span.from + span.length - start);
		const points = line.map(([at, by]): [number, number] => [place(start + at, span, area), top + (high - pitch - by + 0.5) * step]);
		g.beginPath();
		for (const [x, y] of points) g.lineTo(x, y - size / 2);
		for (const [x, y] of points.reverse()) g.lineTo(x, y + size / 2);
		g.closePath();
		g.fill();
		// A jump has no width of its own.
		g.strokeStyle = g.fillStyle;
		g.lineWidth = 1.5;
		g.stroke();
	};
	const thin = step < 7, label = Math.ceil(14 / step), sliced = track.sound === "slices";
	for (let pitch = low; pitch <= high; pitch++) {
		const y = top + (high - pitch) * step;
		if (y > height || y + step < RULER) continue;
		const black = !sliced && [1, 3, 6, 8, 10].includes(((pitch % 12) + 12) % 12);
		const octaves = track.kind === "keys", note = ((pitch % 12) + 12) % 12;
		if (!black) {
			g.fillStyle = octaves && note === 0 ? ROOT : octaves && note === 7 ? FIFTH : base01!;
			g.fillRect(area.left, y, area.width, Math.max(1, step - 1));
		}
		const played = sounding.has(pitch);
		g.fillStyle = sliced ? base02! : base06!;
		// Thin keys would only be stripes, so they become one plain strip with a line at each C.
		g.fillRect(0, y, KEYS - 2, thin ? step + 0.5 : Math.max(1, step - 1));
		if (thin && !sliced && pitch % 12 === 0) {
			g.fillStyle = base00!;
			g.fillRect(0, y + step - 0.5, KEYS - 2, 1);
		}
		if (black && !thin) {
			g.fillStyle = base00!;
			g.fillRect(0, y, KEYS * 0.6, Math.max(1, step - 1));
		}
		if (played) {
			g.fillStyle = trackColor(picture, current);
			g.fillRect(0, y, black ? KEYS * 0.6 : KEYS - 2, Math.max(1, step - 1));
		}
	}
	// After every key, because a thin one is lower than its name.
	for (let pitch = low; pitch <= high; pitch++) {
		const y = top + (high - pitch) * step;
		if (y > height || y + step < RULER) continue;
		const black = !sliced && [1, 3, 6, 8, 10].includes(((pitch % 12) + 12) % 12), played = sounding.has(pitch);
		const named = sliced ? pitch >= 0 && pitch % label === 0 : pitch % 12 === 0 || (label === 1 && !black);
		if (named) {
			g.fillStyle = sliced && !played ? base05! : base00!;
			g.fillText(sliced ? String(pitch) : pitchName(track, pitch), sliced ? 6 : 20, y + step / 2 - (thin && !sliced ? 6 : 0));
		}
	}
	if (pen && (pen.step / span.length) * area.width >= 10) {
		g.fillStyle = base02!;
		for (let at = Math.ceil(span.from / pen.step); at * pen.step < span.from + span.length; at++) if ((at * pen.step) % PPQ) g.fillRect(place(at * pen.step, span, area), RULER, 0.5, height);
	}
	// Only keys have a place on the pitch scale. Slices and drum kits number their sounds.
	const glowing = !!sound?.bytes.length && track.kind === "keys";
	// Rows scroll below the bar numbers.
	g.fillStyle = base00!;
	g.fillRect(0, 0, width, RULER);
	drawBars(g, span, area, height, true);
	g.save();
	g.beginPath();
	g.rect(area.left, RULER, area.width, height);
	g.clip();
	if (ghosts) {
		// Slim and faded like in JukeBox, so they never pass for notes of this track.
		const size = Math.max(2, step * 0.38);
		picture.tracks.forEach((other, i) => {
			if (i === current || other.kind !== track.kind) return;
			const color = trackColor(picture, i), [first, end] = inView(other.notes);
			for (let n = first; n < end; n++) {
				const [start, length, pitch] = other.notes[n]!, light = lit(other.notes[n]!);
				g.fillStyle = light ? base07! : color;
				g.globalAlpha = light ? 1 : 0.55;
				if (other.notes[n]![4]) {
					ribbon(other.notes[n]!, size);
					continue;
				}
				const x = place(start, span, area), w = Math.max(3, (length / span.length) * area.width - 1), y = top + (high - pitch + 0.5) * step;
				if (x <= width && x + w >= area.left && y + size > RULER && y - size < height) g.fillRect(x, y - size / 2, w, size);
			}
		});
		g.globalAlpha = 1;
	}
	const [first, end] = inView(track.notes);
	for (let i = first; i < end; i++) {
		const [start, length, pitch] = track.notes[i]!, light = lit(track.notes[i]!);
		const x = place(start, span, area), w = Math.max(3, (length / span.length) * area.width - 1);
		if (x > width || x + w < area.left) continue;
		g.fillStyle = light ? base07! : trackColor(picture, current);
		g.beginPath();
		const y = top + (high - pitch) * step;
		// Notes above or below the view leave a mark on that edge.
		if (y + step <= RULER) g.rect(x, RULER, w, 3);
		else if (y >= height) g.rect(x, height - 3, w, 3);
		else if (!track.notes[i]![4]) g.roundRect(x, y, w, Math.max(3, step - 1), Math.min(4, step / 3));
		g.fill();
		if (track.notes[i]![4]) ribbon(track.notes[i]!, Math.max(3, step - 1));
		if (i === chosen) {
			g.strokeStyle = base07!;
			g.lineWidth = 3;
			g.stroke();
		}
	}
	if (glowing) {
		// Laid over the notes and only ever lightens, so they stay solid and quiet places stay as they are.
		g.globalCompositeOperation = "screen";
		g.globalAlpha = GLOW;
		drawLoudness(g, sound, glow, span, seconds, 0, BANDS, area, top + (high - (LOW_KEY + KEY_COUNT - 1)) * step, KEY_COUNT * step);
		g.globalCompositeOperation = "source-over";
		g.globalAlpha = 1;
	}
	if (pen?.note) {
		const [start, length, pitch] = pen.note;
		g.strokeStyle = base07!;
		g.lineWidth = 2;
		g.beginPath();
		g.roundRect(place(start, span, area), top + (high - pitch) * step, Math.max(3, (length / span.length) * area.width - 1), Math.max(3, step - 1), Math.min(4, step / 3));
		g.stroke();
	}
	if (pen?.bends) {
		const { points, point, start, pitch } = pen.bends;
		points.forEach(({ at, to }, i) => {
			g.beginPath();
			g.arc(place(start + at, span, area), top + (high - pitch - to + 0.5) * step, i === point ? 6 : 4, 0, 2 * Math.PI);
			g.fillStyle = i === point ? base07! : base00!;
			g.strokeStyle = i === point ? base00! : base07!;
			g.lineWidth = 2;
			g.fill();
			g.stroke();
		});
	}
	g.restore();
}
