// Purpose: lay every track and the spectrum out on one surface, and draw the part in view. LLM-built.

import { BANDS, FRAMES_PER_SECOND } from "./loudness.ts";
import { colors, drawBars, fitCanvas, paintLoudness, pitchName, pitchRange, RULER, trackColor, type Loudness } from "./draw.ts";
import { BAR, type Picture } from "./picture.ts";

const { base00, base01, base02, base04, base05, base06, base07 } = colors as Record<string, string>;

/** Sizes on the surface, in pixels at zoom 1. */
export const BAR_WIDTH = 192;
export const KEY = 8;
/** Each row is a PMD card: 8 around, corners of 16, and 8 for what lies inside. */
const PAD = 8, NAME = 32, HEAD = 16, GAP = 16;
/** Piano keys stand before the song starts, and stay at the edge once that is out of view. */
export const KEYS_WIDE = 32;
const CLIP_OPACITY = 0.64;

/** `track` is -1 for the spectrum. `top` is where its island starts, `body` where its clips start. */
export type Lane = { track: number; top: number; body: number; height: number; low: number; high: number };
export type Board = { lanes: Lane[]; width: number; height: number };
/** The surface point in the top left corner below the bar numbers, and the zoom. */
export type Camera = { x: number; y: number; scale: number };
export type Pick = { track: number; block: number };

export function layBoard(picture: Picture): Board {
	const lanes: Lane[] = [{ track: -1, top: 0, body: NAME, height: NAME + BANDS + PAD, low: 0, high: 0 }];
	let top = NAME + BANDS + PAD + GAP;
	picture.tracks.forEach((track, i) => {
		const { low, high } = pitchRange(track, 5), height = NAME + HEAD + (high - low + 1) * KEY + PAD;
		lanes.push({ track: i, top, body: top + NAME, height, low, high });
		top += height + GAP;
	});
	return { lanes, width: (picture.length / BAR) * BAR_WIDTH, height: top - GAP };
}

/** The clip at a point of the surface. */
export function pickAt(board: Board, picture: Picture, x: number, y: number): Pick | undefined {
	const lane = board.lanes.find((l) => l.track >= 0 && y >= l.top && y < l.top + l.height);
	if (!lane) return undefined;
	const tick = (x / BAR_WIDTH) * BAR;
	return { track: lane.track, block: picture.tracks[lane.track]!.blocks.findLastIndex((b) => tick >= b.at && tick < b.at + b.length) };
}

/** Every heard note of the song, large and faint. It keeps time with the rows but always fills the height. */
function drawMix(g: CanvasRenderingContext2D, picture: Picture, across: (at: number) => number, width: number, height: number) {
	const heard = picture.tracks.map((track, i) => ({ track, color: trackColor(picture, i) })).filter(({ track }) => !track.silent && track.notes.length);
	let low = Infinity, high = -Infinity;
	for (const { track } of heard) for (const [, , pitch] of track.notes) (low = Math.min(low, pitch)), (high = Math.max(high, pitch));
	const key = (height - RULER) / (high - low + 3);
	g.save();
	g.globalAlpha = 0.24;
	for (const { track, color } of heard) {
		g.beginPath();
		for (const [at, length, pitch] of track.notes) {
			const x = across(at), end = across(at + length);
			if (x > width) break;
			if (end >= 0) g.rect(x, RULER + (high - pitch + 1) * key, Math.max(1, end - x - 1), Math.max(1, key - 1));
		}
		g.fillStyle = color;
		g.fill();
	}
	g.restore();
}

export function drawBoard(canvas: HTMLCanvasElement, picture: Picture, board: Board, camera: Camera, sound: Loudness | undefined, seconds: (tick: number) => number, tick: number, picked: Pick | undefined) {
	const { g, width, height } = fitCanvas(canvas), { scale } = camera;
	const across = (at: number) => ((at / BAR) * BAR_WIDTH - camera.x) * scale;
	const down = (y: number) => RULER + (y - camera.y) * scale;
	const tickAt = (x: number) => ((x / scale + camera.x) / BAR_WIDTH) * BAR;
	const from = Math.max(0, tickAt(0)), span = { from, length: Math.min(picture.length, tickAt(width)) - from };
	const area = { left: across(from), width: across(from + span.length) - across(from) };
	const key = KEY * scale, start = across(0), end = across(picture.length), pad = Math.min(PAD, PAD * scale);
	// Makes room for the piano keys little by little, so zooming does not jump.
	const edge = start - pad - Math.max(0, Math.min(1, (key - 8) / 2)) * (KEYS_WIDE + 2);
	const islands = new Path2D();
	for (const lane of board.lanes) islands.roundRect(edge, down(lane.top), end + pad - edge, lane.height * scale, Math.min(16, 16 * scale));
	drawMix(g, picture, across, width, height);
	g.fillStyle = base01!;
	g.globalAlpha = 0.72;
	g.fill(islands);
	g.globalAlpha = 1;
	g.save();
	g.clip(islands);
	if (span.length > 0) drawBars(g, span, area, height);
	g.restore();

	for (const lane of board.lanes) {
		const top = down(lane.top), body = down(lane.body), bottom = down(lane.top + lane.height - PAD);
		if (bottom < RULER || top > height) continue;
		const track = picture.tracks[lane.track], color = track ? trackColor(picture, lane.track) : base06!;
		if (!track) {
			g.save();
			g.beginPath();
			g.roundRect(start, body, end - start, bottom - body, Math.min(8, 8 * scale));
			g.clip();
			g.fillStyle = base00!;
			g.fill();
			if (sound?.bytes.length && span.length > 0) {
				const begin = seconds(span.from) * FRAMES_PER_SECOND, frames = seconds(span.length) * FRAMES_PER_SECOND;
				const first = Math.floor(begin), count = Math.ceil(begin + frames) - first + 1, image = paintLoudness(sound, first, count);
				const shrunk = image.width / count;
				g.drawImage(image, (begin - first) * shrunk, 0, frames * shrunk, BANDS, area.left, body, area.width, bottom - body);
			}
			g.restore();
		} else {
			const notes = body + HEAD * scale;
			track.blocks.forEach((block, i) => {
				const x = across(block.at), w = across(block.at + block.length) - x;
				if (x > width || x + w < 0) return;
				g.fillStyle = color;
				g.beginPath();
				g.roundRect(x + 0.5, body, Math.max(1, w - 1), bottom - body, Math.min(8, 8 * scale, w / 4));
				g.globalAlpha = CLIP_OPACITY;
				g.fill();
				g.globalAlpha = 1;
				if (HEAD * scale >= 12 && w >= 32) {
					g.save();
					g.clip();
					g.fillStyle = base00!;
					g.fillText(block.name, Math.max(x, 0) + 8, body + (HEAD * scale) / 2 + 1);
					g.restore();
				}
				if (picked?.track === lane.track && picked.block === i) {
					g.strokeStyle = base07!;
					g.lineWidth = 2;
					g.stroke();
				}
			});
			g.fillStyle = base00!;
			for (const [at, length, pitch] of track.notes) {
				const x = across(at);
				if (x > width) break;
				const w = Math.max(1, across(at + length) - x - 1);
				if (x + w >= 0) g.fillRect(x, notes + (lane.high - pitch) * key, w, Math.max(1, key - 1));
			}
			if (key >= 10 && track.sound !== "slices") {
				const x = Math.max(0, start - KEYS_WIDE - 2);
				for (let pitch = lane.low; pitch <= lane.high; pitch++) {
					const y = notes + (lane.high - pitch) * key, black = [1, 3, 6, 8, 10].includes(((pitch % 12) + 12) % 12);
					g.fillStyle = black ? base02! : base06!;
					g.fillRect(x, y, KEYS_WIDE, key - 1);
					g.fillStyle = black ? base05! : base00!;
					g.fillText(pitchName(track, pitch), x + 4, y + key / 2);
				}
			}
		}
		// Names stay on screen while their row does.
		if (bottom - top < 14) continue;
		const name = track?.name ?? (sound ? "Spectrum" : "Spectrum · making the sound"), above = NAME * scale >= 14;
		const x = Math.max(8, start + 6), y = above ? (top + body) / 2 : Math.max(RULER + 8, top + 8);
		if (!above) {
			g.fillStyle = base01!;
			g.beginPath();
			g.roundRect(x - 4, y - 8, g.measureText(name).width + 8, 16, 8);
			g.fill();
		}
		g.fillStyle = track?.silent ? base04! : color;
		g.fillText(name, x, y);
	}

	g.fillStyle = base00!;
	g.fillRect(0, 0, width, RULER);
	if (span.length > 0) drawBars(g, span, area, RULER);
	g.fillStyle = base07!;
	g.fillRect(across(tick) - 1, 0, 2, height);
}
