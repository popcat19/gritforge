// Purpose: draw how loud each pitch is through a song, and at one moment as bars. LLM-built.

import { heatColors } from "../../node_kit/heat.ts";
import { drawLoudness, heatAt, type Loudness } from "../../node_kit/loudness-paint.ts";
import { colors, type Down, drawBars, fitCanvas, KEYS, noteArea, RULER, type Span } from "../../node_kit/paint.ts";
import { BANDS, bandAt, FRAMES_PER_SECOND, KEY_COUNT, LOW_KEY, STEPS } from "../../loudness.ts";

const { base00, base04, base06 } = colors as Record<string, string>;
const heat = heatColors(base00!);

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
	drawBars(g, span, area, split, true);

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
