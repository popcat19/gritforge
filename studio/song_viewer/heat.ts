// Purpose: turn loudness into hot colours, from the panel's own dark to near white. LLM-built.

import { hexToRgb, safeOklchToRgb } from "pmd-base16/oklch";

/** Lightness, chroma and hue, each on a tick of the PMD ruler: 0.128, 0.032 and 40 degrees. Hue runs on past 360. */
export const HEAT = [
	[0.256, 0.128, 280],
	[0.384, 0.16, 320],
	[0.512, 0.192, 360],
	[0.64, 0.192, 400],
	[0.768, 0.128, 440],
	[0.896, 0.096, 440],
	[1, 0, 440],
] as const;

/** 256 colours as bytes, red green blue in turn. Silence is `dark`, so it melts into the panel. */
export function heatColors(dark: string): Uint8Array {
	const out = new Uint8Array(256 * 3), { r, g, b } = hexToRgb(dark), first = safeOklchToRgb(...HEAT[0]);
	for (let level = 0; level < 256; level++) {
		const at = (level / 255) * HEAT.length, i = Math.min(HEAT.length - 1, Math.floor(at)), part = at - i;
		const mix = (from: number, to: number) => from + (to - from) * part;
		if (i === 0) {
			out.set([mix(r, first.r), mix(g, first.g), mix(b, first.b)], level * 3);
			continue;
		}
		const [l, c, h] = HEAT[i - 1]!, [toL, toC, toH] = HEAT[i]!;
		const color = safeOklchToRgb(mix(l, toL), mix(c, toC), mix(h, toH));
		out.set([color.r, color.g, color.b], level * 3);
	}
	return out;
}
