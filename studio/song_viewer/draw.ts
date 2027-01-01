// Purpose: draw the song, note and spectrum panels on canvases. LLM-built.

import tokens from "pmd-base16/tokens.json";
import { heatColors, rampColors } from "./heat.ts";
import { BANDS, FRAMES_PER_SECOND, KEY_COUNT, LOW_KEY, STEPS, bandAt } from "./loudness.ts";
import { PPQ } from "../../src/kernel.ts";
import { BAR, notesBetween, type Picture, type PictureNote, type PictureTrack } from "./picture.ts";

export const colors = Object.fromEntries(Object.entries(tokens["pmd/dark"]).map(([name, { $value }]) => [name, $value]));
const { base00, base01, base02, base03, base04, base05, base06, base07 } = colors as Record<string, string>;
const TRACK_COLORS = ["base0C", "base0D", "base09", "base05", "base0E", "base04"].map((name) => colors[name]!);
const FONT = "500 12px Fredoka, system-ui, sans-serif";

export const RULER = 28;
/** The part of the song a panel shows, in ticks. */
export type Span = { from: number; length: number };
/** The part of a panel in view from top to bottom, where 1 is all of its rows. */
export type Down = { from: number; length: number };
export type Area = { left: number; width: number };

const trackColor = (picture: Picture, track: number) => (picture.tracks[track]!.silent ? base03! : TRACK_COLORS[track % TRACK_COLORS.length]!);
const NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
export function pitchName(track: PictureTrack, pitch: number): string {
	if (track.sound === "slices") return `slice ${pitch}`;
	const key = Math.round(pitch);
	return `${NAMES[((key % 12) + 12) % 12]}${Math.floor(key / 12) - 1}`;
}

/** More pixels than this cost too much memory, so a far zoomed panel gets softer instead. */
const MOST_PIXELS = 16e6;

export function fitCanvas(canvas: HTMLCanvasElement) {
	const { clientWidth: width, clientHeight: height } = canvas, zoomed = canvas.getBoundingClientRect().width / width || 1;
	const scale = Math.min(devicePixelRatio * (visualViewport?.scale ?? 1) * zoomed, Math.sqrt(MOST_PIXELS / Math.max(1, width * height)));
	const w = Math.round(width * scale), h = Math.round(height * scale);
	if (canvas.width !== w || canvas.height !== h) Object.assign(canvas, { width: w, height: h });
	const g = canvas.getContext("2d")!;
	g.setTransform(scale, 0, 0, scale, 0, 0);
	g.clearRect(0, 0, width, height);
	g.font = FONT;
	g.textBaseline = "middle";
	return { g, width, height };
}

const place = (tick: number, span: Span, area: Area) => area.left + ((tick - span.from) / span.length) * area.width;

function drawBars(g: CanvasRenderingContext2D, span: Span, area: Area, height: number) {
	const beat = (PPQ / span.length) * area.width;
	if (beat >= 48) {
		for (let at = Math.ceil(span.from / PPQ); at * PPQ < span.from + span.length; at++) {
			if (at % 4 === 0) continue;
			const x = place(at * PPQ, span, area);
			g.fillStyle = base02!;
			g.fillRect(x, RULER * 0.7, 1, height - RULER * 0.7);
			g.fillStyle = base03!;
			g.fillText(`${Math.floor(at / 4) + 1}.${(at % 4) + 1}`, x + 3, RULER / 2);
		}
	}
	const every = 2 ** Math.max(0, Math.ceil(Math.log2(36 / ((BAR / span.length) * area.width))));
	const first = Math.ceil(span.from / BAR / every) * every;
	for (let bar = first; bar * BAR < span.from + span.length; bar += every) {
		const x = place(bar * BAR, span, area);
		g.fillStyle = base02!;
		g.fillRect(x, RULER, 1, height - RULER);
		g.fillStyle = base04!;
		g.fillText(String(bar + 1), x + 3, RULER / 2);
	}
}

const ranges = new WeakMap<PictureNote[], { low: number; high: number }>();
export const pitchRange = ({ notes }: PictureTrack, least: number) => {
	let range = ranges.get(notes);
	if (!range) {
		range = { low: Infinity, high: -Infinity };
		for (const [, , pitch] of notes) range = { low: Math.min(range.low, pitch), high: Math.max(range.high, pitch) };
		ranges.set(notes, range);
	}
	const { low, high } = range;
	const spare = Math.max(0, least - 1 - (high - low)) / 2;
	return notes.length ? { low: Math.floor(low - spare), high: Math.ceil(high + spare) } : { low: 60, high: 60 + least };
};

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

/** Every row of the Notes panel: all piano keys, or all slices of a recording. */
export const noteRange = (track: PictureTrack | undefined) => {
	const { low, high } = track ? pitchRange(track, 1) : { low: 60, high: 60 };
	return { low: Math.min(0, low), high: Math.max(track?.sound === "slices" ? 15 : 127, high) };
};

/** Set while notes can be drawn. `note` is the one held, or the one a click would add. */
export type Pen = { step: number; note?: PictureNote };

const KEYS = 44;
export const noteArea = (width: number): Area => ({ left: KEYS, width: width - KEYS });

/** Notes that sound at `tick` are lit, in every track shown. */
export function drawNotes(canvas: HTMLCanvasElement, picture: Picture, span: Span, current: number, tick: number, down: Down, chosen: number, ghosts: boolean, sound?: Loudness, seconds: (tick: number) => number = () => 0, pen?: Pen) {
	const { g, width, height } = fitCanvas(canvas), area = noteArea(width);
	const track = picture.tracks[current];
	if (!track) return;
	const { low, high } = noteRange(track), content = (height - RULER) / down.length, step = content / (high - low + 1);
	const top = RULER - down.from * content;
	const lit = ([start, length]: PictureNote) => tick >= start && tick < start + length;
	const inView = (notes: PictureNote[]) => notesBetween(notes, span.from, span.from + span.length);
	const sounding = new Set(track.notes.slice(...notesBetween(track.notes, tick, tick + 1)).filter(lit).map((n) => n[2]));
	const label = Math.ceil(14 / step), sliced = track.sound === "slices";
	for (let pitch = low; pitch <= high; pitch++) {
		const y = top + (high - pitch) * step;
		if (y > height || y + step < RULER) continue;
		const black = !sliced && [1, 3, 6, 8, 10].includes(((pitch % 12) + 12) % 12);
		if (!black) {
			g.fillStyle = base01!;
			g.fillRect(area.left, y, area.width, Math.max(1, step - 1));
		}
		const played = sounding.has(pitch);
		g.fillStyle = sliced ? base02! : base06!;
		g.fillRect(0, y, KEYS - 2, Math.max(1, step - 1));
		if (black) {
			g.fillStyle = base00!;
			g.fillRect(0, y, KEYS * 0.6, Math.max(1, step - 1));
		}
		if (played) {
			g.fillStyle = trackColor(picture, current);
			g.fillRect(0, y, black ? KEYS * 0.6 : KEYS - 2, Math.max(1, step - 1));
		}
		const named = sliced ? pitch >= 0 && pitch % label === 0 : pitch % 12 === 0 || (label === 1 && !black);
		if (named) {
			g.fillStyle = sliced && !played ? base05! : base00!;
			g.fillText(sliced ? String(pitch) : pitchName(track, pitch), sliced ? 6 : 20, y + step / 2);
		}
	}
	if (pen && (pen.step / span.length) * area.width >= 10) {
		g.fillStyle = base02!;
		for (let at = Math.ceil(span.from / pen.step); at * pen.step < span.from + span.length; at++) if ((at * pen.step) % PPQ) g.fillRect(place(at * pen.step, span, area), RULER, 0.5, height);
	}
	// Only keys have a place on the pitch scale. Slices and drum kits number their sounds.
	const glowing = !!sound?.bytes.length && track.kind === "keys";
	if (glowing) {
		// Keeps the lighter of the two, so quiet places still show the rows.
		g.globalCompositeOperation = "lighten";
		drawLoudness(g, sound, glow, span, seconds, 0, BANDS, area, top + (high - (LOW_KEY + KEY_COUNT - 1)) * step, KEY_COUNT * step);
		g.globalCompositeOperation = "source-over";
	}
	// Rows scroll below the bar numbers.
	g.fillStyle = base00!;
	g.fillRect(0, 0, width, RULER);
	drawBars(g, span, area, height);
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
		else g.roundRect(x, y, w, Math.max(3, step - 1), Math.min(4, step / 3));
		if (glowing && !light) {
			g.globalAlpha = 0.3;
			g.fill();
			g.globalAlpha = 1;
			g.strokeStyle = g.fillStyle;
			g.lineWidth = 1.5;
			g.stroke();
		} else g.fill();
		if (i === chosen) {
			g.strokeStyle = base07!;
			g.lineWidth = 3;
			g.stroke();
		}
	}
	if (pen?.note) {
		const [start, length, pitch] = pen.note;
		g.strokeStyle = base07!;
		g.lineWidth = 2;
		g.beginPath();
		g.roundRect(place(start, span, area), top + (high - pitch) * step, Math.max(3, (length / span.length) * area.width - 1), Math.max(3, step - 1), Math.min(4, step / 3));
		g.stroke();
	}
	g.restore();
}

/** `each` frames share a pixel. */
type Painted = { from: number; count: number; each: number; canvas: OffscreenCanvas };
/** The song's loudness as far as it was looked at, about its loudest byte, and the part of it last painted in each set of colours. */
export type Loudness = { bytes: Uint8Array; most: number; painted: Map<Uint8Array, Painted> };
const heat = heatColors(base00!);
/** One hue, and never as light as a playing note. */
const glow = rampColors([base00!, base00!, base02!, base03!, base04!, base05!]);
/** The loudest moment of a song is the hottest colour, so quiet songs show as much. */
const heatAt = (level: number, most: number) => 3 * Math.min(255, Math.round((255 * level) / Math.max(1, most)));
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
function drawLoudness(g: CanvasRenderingContext2D, sound: Loudness, colors: Uint8Array, span: Span, seconds: (tick: number) => number, firstBand: number, bands: number, area: Area, top: number, height: number) {
	const from = seconds(span.from) * FRAMES_PER_SECOND, frames = seconds(span.length) * FRAMES_PER_SECOND;
	const first = Math.floor(from), count = Math.ceil(from + frames) - first + 1, image = paintLoudness(sound, colors, first, count);
	g.imageSmoothingEnabled = true;
	g.drawImage(image.canvas, (from - image.from) / image.each, firstBand, frames / image.each, bands, area.left, top, area.width, height);
}

const PITCH_MARKS = [[100, "100"], [300, "300"], [1000, "1k"], [3000, "3k"], [10000, "10k"]] as const;

/** Share of the spectrum panel above the loudness bars. */
export const SPLIT = 0.6;

export function drawSpectrum(
	canvas: HTMLCanvasElement,
	span: Span,
	sound: Loudness | undefined,
	seconds: (tick: number) => number,
	tick: number,
	down: Down,
) {
	const { g, width, height } = fitCanvas(canvas), area = noteArea(width);
	const split = Math.round(height * SPLIT);
	if (!sound?.bytes.length) {
		g.fillStyle = base04!;
		g.fillText("Making the sound", 12, RULER * 1.5);
		return;
	}
	drawLoudness(g, sound, heat, span, seconds, down.from * BANDS, down.length * BANDS, area, RULER, split - RULER);

	const step = (split - RULER) / down.length / KEY_COUNT, top = RULER - down.from * step * KEY_COUNT;
	g.save();
	g.beginPath();
	g.rect(0, RULER, width, split - RULER);
	g.clip();
	g.fillStyle = base06!;
	g.fillRect(0, RULER, KEYS - 2, split - RULER);
	for (let key = 0; key < KEY_COUNT; key++) {
		const y = top + (KEY_COUNT - 1 - key) * step, note = key % 12;
		g.fillStyle = base00!;
		if ([1, 3, 6, 8, 10].includes(note)) g.fillRect(0, y, KEYS * 0.6, Math.max(1, step - 1));
		// Two white keys meet only here.
		if (note === 0 || note === 5) g.fillRect(0, y + step - 0.5, KEYS - 2, 1);
		if (note === 0) g.fillText(`C${(LOW_KEY + key) / 12 - 1}`, KEYS * 0.6 - 1, y + step / 2 - Math.max(0, 6 - step / 2));
	}
	g.restore();
	drawBars(g, span, area, RULER);

	const frame = Math.min(sound.bytes.length / BANDS - 1, Math.floor(seconds(tick) * FRAMES_PER_SECOND));
	const bottom = height - RULER, room = bottom - split - 8, wide = (width - 16) / KEY_COUNT;
	for (let key = 0; key < KEY_COUNT; key++) {
		const level = sound.bytes.subarray((frame * KEY_COUNT + key) * STEPS).subarray(0, STEPS).reduce((a, b) => Math.max(a, b), 0);
		const size = Math.max(1, (level / 255) * room), color = heatAt(level, sound.most);
		g.fillStyle = `rgb(${heat.subarray(color, color + 3).join(" ")})`;
		g.fillRect(8 + key * wide, bottom - size, Math.max(1, wide - 1), size);
	}
	g.fillStyle = base04!;
	for (const [hz, name] of PITCH_MARKS) g.fillText(name, 8 + (bandAt(hz) / STEPS) * wide, height - RULER / 2);
}
