// Purpose: describe the JukeBox and Slarmoo's Box noise sound as a patch.
// Level and envelope formulas come from Slarmoo's Box, MIT, see ../jukebox/LICENSE.md.

import type { Part, Patch } from "../../patch.ts";
import { addNoteFilters } from "../jukebox/note-filter.ts";
import { ENGINE_GAIN, LONE_VOICE } from "../jukebox/tone.ts";
import { addVoices } from "../jukebox/unison.ts";
import { addVolume } from "../jukebox/volume.ts";
import { NOISES, noiseTable } from "./waves.ts";

const TAU = 2 * Math.PI;
const BASE = 0.19 * LONE_VOICE * ENGINE_GAIN;

export function patch(v: Record<string, number>): Patch {
	const noise = NOISES[v.wave! - 1]!;
	const table = noiseTable(noise);
	const rootHz = 440 * 2 ** ((v.root! - 69) / 12);
	// The source reads one value per cycle of the note.
	const speed = 2 ** ((noise.base - v.root!) / 12);

	const parts: Record<string, Part> = {};
	addVoices(parts, v, (ratio, n) => {
		parts[`start${n}`] = { type: "random", seed: n + 1 };
		parts[`phase${n}`] = { type: "mix", inputs: [[`start${n}`, TAU]] };
		parts[`noise${n}`] = { type: "osc", shape: table, ratio: (ratio * speed) / table.length, phase: `phase${n}` };
		return [[`noise${n}`, 1]];
	});
	if (noise.soften < 1024) {
		parts.cutoff = { type: "key-level", hz: TAU / (speed * noise.soften), power: 1 };
		parts.soft = { type: "filter", pass: "soft", input: "voices", hz: "cutoff" };
	}

	parts.loud = { type: "mix", inputs: [[parts.soft ? "soft" : "voices", BASE * noise.level]] };
	parts.out = { type: "mix", inputs: [[addNoteFilters(parts, "loud", v), addVolume(parts, v, rootHz, -12 / noise.halving)]] };
	return { parts, output: "out" };
}
