// Purpose: describe the JukeBox and Slarmoo's Box custom chip sound as a patch.
// Level formulas come from Slarmoo's Box, MIT, see ../jukebox/LICENSE.md.

import { CHIP_LEVEL, wavePatch } from "../jukebox/tone.ts";

const VALUES = 64;
const SCALE = 0.05;

export function patch(v: Record<string, number>) {
	const drawn = Array.from({ length: VALUES }, (_, i) => v[`s${i + 1}`]!);
	const average = drawn.reduce((sum, value) => sum + value, 0) / VALUES;
	return wavePatch(v, drawn.map((value) => value - average), CHIP_LEVEL * SCALE);
}
