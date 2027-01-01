// Purpose: what nodes share when they draw a stretch of a song: colours, bar numbers, pitches and piano keys. LLM-built.

import tokens from "pmd-base16/tokens.json";
import { PPQ } from "../../../src/kernel.ts";
import { BAR, type Picture, type PictureNote, type PictureTrack } from "../picture.ts";

export const colors = Object.fromEntries(Object.entries(tokens["pmd/dark"]).map(([name, { $value }]) => [name, $value]));
const { base02, base03, base04, base05 } = colors as Record<string, string>;
const TRACK_COLORS = ["base0C", "base0D", "base09", "base05", "base0E", "base04"].map((name) => colors[name]!);
const FONT = "500 12px Fredoka, system-ui, sans-serif";

export const RULER = 28;
/** The part of the song a panel shows, in ticks. */
export type Span = { from: number; length: number };
/** The part of a panel in view from top to bottom, where 1 is all of its rows. */
export type Down = { from: number; length: number };
export type Area = { left: number; width: number };

export const trackColor = (picture: Picture, track: number) => (picture.tracks[track]!.silent ? base03! : TRACK_COLORS[track % TRACK_COLORS.length]!);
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

export const place = (tick: number, span: Span, area: Area) => area.left + ((tick - span.from) / span.length) * area.width;

/** Bar and beat numbers with a line at each. `clear` lines can be counted across notes and colours. */
export function drawBars(g: CanvasRenderingContext2D, span: Span, area: Area, height: number, clear = false) {
	const beat = (PPQ / span.length) * area.width;
	if (beat >= (clear ? 10 : 48)) {
		for (let at = Math.ceil(span.from / PPQ); at * PPQ < span.from + span.length; at++) {
			if (at % 4 === 0) continue;
			const x = place(at * PPQ, span, area);
			g.fillStyle = clear ? base03! : base02!;
			g.fillRect(x, RULER * 0.7, 1, height - RULER * 0.7);
			if (beat < 40) continue;
			g.fillStyle = clear ? base04! : base03!;
			g.fillText(`${Math.floor(at / 4) + 1}.${(at % 4) + 1}`, x + 3, RULER / 2);
		}
	}
	const every = 2 ** Math.max(0, Math.ceil(Math.log2(36 / ((BAR / span.length) * area.width))));
	const first = Math.ceil(span.from / BAR / every) * every;
	for (let bar = first; bar * BAR < span.from + span.length; bar += every) {
		const x = place(bar * BAR, span, area);
		g.fillStyle = clear ? base04! : base02!;
		g.fillRect(x, clear ? RULER * 0.3 : RULER, clear ? 2 : 1, height);
		g.fillStyle = clear ? base05! : base04!;
		g.fillText(String(bar + 1), x + (clear ? 5 : 3), RULER / 2);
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

/** Width of the piano keys on the left. */
export const KEYS = 44;
export const noteArea = (width: number): Area => ({ left: KEYS, width: width - KEYS });

export function barBeat(at: number) {
	const beat = Math.floor(at / PPQ);
	return `bar ${Math.floor(beat / 4) + 1}.${(beat % 4) + 1}`;
}
