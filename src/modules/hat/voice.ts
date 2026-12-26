// Purpose: describe a hi-hat as noise with the lows cut away and a quick fade.

import { adsr, type Patch } from "../../patch.ts";

export const patch = (v: Record<string, number>): Patch => ({
	parts: {
		hiss: { type: "noise", seed: 1 },
		thin: { type: "filter", pass: "high", input: "hiss", hz: v.toneHz! },
		bright: { type: "filter", pass: "high", input: "thin", hz: v.toneHz!, resonance: 1.5 },
		volume: adsr(v, 0.6),
		out: { type: "mix", inputs: [["bright", "volume"]] },
	},
	output: "out",
});
