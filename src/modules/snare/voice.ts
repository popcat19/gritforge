// Purpose: describe a snare as two falling tones for the drum and filtered noise for the wires.

import { adsr, type Patch } from "../../patch.ts";

export function patch(v: Record<string, number>): Patch {
	const hz = v.bodyHz!;
	return {
		parts: {
			lowPitch: { type: "curve", points: [[0, hz * 1.6], [25, hz]], between: "semitones" },
			highPitch: { type: "curve", points: [[0, hz * 2.6], [25, hz * 1.8]], between: "semitones" },
			low: { type: "osc", hz: "lowPitch" },
			high: { type: "osc", hz: "highPitch", level: 0.5 },
			bodyVolume: adsr(v, v.body!, 0.6 * v.decayMs!),
			hiss: { type: "noise", seed: 2 },
			wires: { type: "filter", pass: "high", input: "hiss", hz: 1500 },
			dull: { type: "filter", pass: "soft", input: "wires", hz: 5000 },
			wireVolume: adsr(v, 2 * v.rattle!),
			both: { type: "mix", inputs: [["low", "bodyVolume"], ["high", "bodyVolume"], ["dull", "wireVolume"]] },
			warm: { type: "drive", input: "both", drive: 1.5 },
		},
		output: "warm",
	};
}
