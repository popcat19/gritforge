// Purpose: describe a hi-hat as noise with the lows cut away and a quick fade.

import type { Patch } from "../../patch.ts";

export const patch = (v: Record<string, number>): Patch => ({
	parts: {
		hiss: { type: "noise", seed: 1 },
		thin: { type: "filter", pass: "high", input: "hiss", hz: v.toneHz! },
		bright: { type: "filter", pass: "high", input: "thin", hz: v.toneHz!, resonance: 1.5 },
		decay: { type: "fade", start: 1, end: 0, ms: v.decayMs! },
		edges: { type: "envelope", stages: [{ ms: 0.5, to: 1 }], release: { ms: 5, to: 0 }, level: "decay" },
		out: { type: "mix", inputs: [["bright", "loud"]] },
		loud: { type: "mix", inputs: [["edges", 0.6]] },
	},
	output: "out",
});
