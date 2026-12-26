// Purpose: describe an FM bass whose low pass opens on each hit and closes again.

import type { Patch } from "../../patch.ts";

export const patch = (v: Record<string, number>): Patch => ({
	parts: {
		mod: { type: "osc", level: v.growl!, feedback: 0.45 },
		tone: { type: "osc", phase: "mod" },
		sub: { type: "osc", ratio: 0.5, level: 0.5 },
		both: { type: "mix", inputs: [["tone", 1], ["sub", 0.5]] },
		cutoff: { type: "fade", start: v.cutoffHz! + v.sweepHz!, end: v.cutoffHz!, ms: v.sweepMs! },
		filter: { type: "filter", pass: "low", input: "both", hz: "cutoff", resonance: v.resonance! },
		warm: { type: "drive", input: "filter", drive: 1.2 },
		edges: { type: "envelope", stages: [{ ms: 2, to: 1 }], release: { ms: 25, to: 0, bend: -2 } },
		out: { type: "mix", inputs: [["warm", "edges"]] },
	},
	output: "out",
});
