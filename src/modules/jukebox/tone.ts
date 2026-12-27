// Purpose: what the chip, custom chip and pulse sounds of JukeBox and Slarmoo's Box share, from voices to volume.
// Level formulas come from Slarmoo's Box, MIT, see LICENSE.md.

import type { Input, Part, Patch } from "../../patch.ts";
import { addNoteFilters } from "./note-filter.ts";
import { addVoices } from "./unison.ts";
import { addVolume } from "./volume.ts";

/** MIDI 16, where notes play at full level. Higher notes lose half their level every four octaves. */
export const LEVEL_HZ = 20.60172230705437;
/** Undoes the engine's own 0.2 gain and centre pan, so a track at gain 1 matches the source mix. */
export const ENGINE_GAIN = Math.SQRT2 / 0.2;
/** The source plays a lone voice this much louder. */
export const LONE_VOICE = 1.4;

/** `voice` adds the parts of one voice and returns what to hear. */
export function tonePatch(v: Record<string, number>, level: number, voice: (parts: Record<string, Part>, ratio: number, n: number) => [Input, number][]): Patch {
	const parts: Record<string, Part> = {};
	addVoices(parts, v, (ratio, n) => voice(parts, ratio, n).map(([input, gain]) => [input, gain * level * LONE_VOICE * ENGINE_GAIN]));
	parts.out = { type: "mix", inputs: [[addNoteFilters(parts, "voices", v), addVolume(parts, v, LEVEL_HZ, -0.25)]] };
	return { parts, output: "out" };
}

/** A drawn wave, repeated once per cycle. */
export const wavePatch = (v: Record<string, number>, values: number[], level: number) =>
	tonePatch(v, level, (parts, ratio, n) => {
		parts[`wave${n}`] = { type: "osc", shape: values, smooth: true, ratio };
		return [[`wave${n}`, 1]];
	});

export const CHIP_LEVEL = 0.03375;
