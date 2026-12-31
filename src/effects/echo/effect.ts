// Purpose: repeat what a track plays, each time quieter and duller. LLM-built.

import type { Patch } from "../../patch.ts";

/** Makes the repeats lose treble as they do in JukeBox, within the bounds checked in effects.test.ts. */
const HIGHS_HZ = 1900;
/** The engine's limit. Only very slow songs reach it. */
const LONGEST_MS = 60_000;

export const patch = (v: Record<string, number>, { beatMs }: { beatMs: number }): Patch => ({
	parts: {
		sound: { type: "sound" },
		line: { type: "delay", input: "fed", ms: Math.min(LONGEST_MS, v.beats! * beatMs) },
		dull: { type: "filter", pass: "soft", input: "line", hz: HIGHS_HZ },
		repeats: { type: "mix", inputs: [["line", v.highs!], ["dull", 1 - v.highs!]] },
		fed: { type: "mix", inputs: [["sound", v.level!], ["repeats", v.repeat!]] },
		out: { type: "mix", inputs: [["sound", 1], ["repeats", 1]] },
	},
	output: "out",
});
