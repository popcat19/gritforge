// Purpose: draw every track of a song as rows of clips with their notes. LLM-built.

import { colors, type Area, type Down, drawBars, fitCanvas, pitchRange, place, RULER, type Span, trackColor } from "../../node_kit/paint.ts";
import { BAR, notesBetween, type Picture } from "../../picture.ts";

const { base00, base02, base04, base05, base07 } = colors as Record<string, string>;

export const songArea = (width: number): Area => {
	const left = width < 500 ? 84 : 148;
	return { left, width: width - left };
};
export const rowHeight = (tracks: number, height: number) => Math.max(28, Math.min(80, (height - RULER) / Math.max(1, tracks)));

/** What each Song canvas shows, because it stands still while the place moves over it. */
const shown = new WeakMap<HTMLCanvasElement, unknown[]>();
/** Letters drawn before their font came look wrong. */
export const forgetSong = (canvas: HTMLCanvasElement) => shown.delete(canvas);

export function drawSong(canvas: HTMLCanvasElement, picture: Picture, span: Span, current: number, down: Down, chosen: number, spot: number) {
	const shows = [picture, span.from, span.length, current, down.from, down.length, chosen, spot, canvas.clientWidth, canvas.clientHeight, canvas.getBoundingClientRect().width, devicePixelRatio, visualViewport?.scale];
	const before = shown.get(canvas);
	if (before && shows.every((value, i) => value === before[i])) return;
	shown.set(canvas, shows);
	const { g, width, height } = fitCanvas(canvas), area = songArea(width);
	const content = (height - RULER) / down.length, scrollTop = down.from * content, row = content / Math.max(1, picture.tracks.length);
	const edge = Math.min(2, row * 0.1), inset = Math.min(5, row * 0.15);
	const label = row >= 40 ? 12 : 0;
	const first = Math.floor(scrollTop / row), last = Math.min(picture.tracks.length, Math.ceil((scrollTop + height) / row));
	for (let i = first; i < last; i++) {
		const track = picture.tracks[i]!, top = RULER + i * row - scrollTop, color = trackColor(picture, i);
		if (i === current) {
			g.fillStyle = base02!;
			g.fillRect(0, top, width, row);
		}
		g.save();
		g.beginPath();
		g.rect(area.left, top, area.width, row);
		g.clip();
		for (const [j, block] of track.blocks.entries()) {
			const x = place(block.at, span, area), w = (block.length / span.length) * area.width;
			if (x > width || x + w < area.left) continue;
			g.fillStyle = color;
			g.beginPath();
			g.roundRect(x + 1, top + edge, Math.max(1, w - 2), row - 2 * edge, Math.min(4, row / 4));
			g.fill();
			if (i === current && j === chosen) {
				g.strokeStyle = base07!;
				g.lineWidth = 3;
				g.stroke();
			}
			if (!label || w < 24) continue;
			g.save();
			g.clip();
			g.fillStyle = base00!;
			g.fillText(block.name, Math.max(x, area.left) + 6, top + edge + 9);
			g.restore();
		}
		if (i === current && spot >= 0) {
			g.strokeStyle = base07!;
			g.lineWidth = 2;
			g.strokeRect(place(spot, span, area) + 1, top + edge + 1, Math.max(4, (BAR / span.length) * area.width - 2), row - 2 * edge - 2);
		}
		g.fillStyle = base00!;
		const { low, high } = pitchRange(track, 5), step = (row - 2 * inset - label) / (high - low + 1);
		const [from, end] = notesBetween(track.notes, span.from, span.from + span.length);
		for (let n = from; n < end; n++) {
			const [start, length, pitch] = track.notes[n]!, x = place(start, span, area);
			const w = Math.max(1.5, (length / span.length) * area.width - 0.5);
			if (x + w >= area.left) g.fillRect(x, top + inset + label + (high - pitch) * step, w, Math.max(Math.min(2, row / 4), step - 0.5));
		}
		g.restore();
		g.fillStyle = color;
		g.fillRect(2, top + inset, 4, row - 2 * inset);
		if (row < 12 && i !== current) continue;
		g.fillStyle = i === current ? base07! : track.silent ? base04! : base05!;
		g.save();
		g.beginPath();
		g.rect(0, top, area.left - 4, row);
		g.clip();
		g.fillText(track.name, 12, top + row / 2);
		g.restore();
	}
	// Rows scroll below the bar numbers.
	g.fillStyle = base00!;
	g.fillRect(0, 0, width, RULER);
	drawBars(g, span, area, height);
}
