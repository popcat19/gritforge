// Purpose: describe a snare as two falling tones for the drum and filtered noise for the wires.

import type { Patch } from "../../patch.ts";

export function patch(v: Record<string, number>): Patch {
	const hz = v.bodyHz!;
	return {
		parts: {
			lowPitch: { type: "curve", points: [[0, hz * 1.6], [25, hz]], between: "semitones" },
			highPitch: { type: "curve", points: [[0, hz * 2.6], [25, hz * 1.8]], between: "semitones" },
			low: { type: "osc", hz: "lowPitch" },
			high: { type: "osc", hz: "highPitch", level: 0.5 },
			bodyFade: { type: "fade", start: v.body!, end: 0, ms: 0.6 * v.decayMs! },
			hiss: { type: "noise", seed: 2 },
			wires: { type: "filter", pass: "high", input: "hiss", hz: 1500 },
			dull: { type: "filter", pass: "soft", input: "wires", hz: 5000 },
			wireFade: { type: "fade", start: 2 * v.rattle!, end: 0, ms: v.decayMs! },
			both: { type: "mix", inputs: [["low", "bodyFade"], ["high", "bodyFade"], ["dull", "wireFade"]] },
			warm: { type: "drive", input: "both", drive: 1.5 },
			edges: { type: "envelope", stages: [{ ms: 0.5, to: 1 }], release: { ms: 8, to: 0 } },
			out: { type: "mix", inputs: [["warm", "edges"]] },
		},
		output: "out",
	};
}
