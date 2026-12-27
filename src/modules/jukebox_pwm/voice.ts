// Purpose: describe the JukeBox and Slarmoo's Box pulse width sound as a patch.
// Level formulas come from Slarmoo's Box, MIT, see ../jukebox/LICENSE.md.

import type { Input } from "../../patch.ts";
import { tonePatch } from "../jukebox/tone.ts";

const LEVEL = 0.04725;

export function patch(v: Record<string, number>) {
	const width = v.width! / 100;
	return tonePatch(v, LEVEL, (parts, ratio, n) => {
		let now: Input = width;
		if (v.startMs! > 0) {
			const stages = [{ ms: 0, to: v.startWidth! / 100 }, { ms: v.startMs!, to: v.startWidth! / 100 }, { ms: 0, to: width }];
			parts.width = { type: "envelope", stages, release: { ms: 0, to: width } };
			now = "width";
		}
		// The source gets quieter as a pulse gets thinner, where ours keeps its peak.
		parts.narrow = { type: "mix", inputs: [[1, 1], [now, -1]] };
		parts[`pulse${n}`] = { type: "osc", shape: "pulse", width: now, ratio, level: "narrow" };
		return [[`pulse${n}`, 1]];
	});
}
