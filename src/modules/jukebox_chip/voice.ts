// Purpose: describe the JukeBox and Slarmoo's Box chip sound as a patch.
// Level formulas come from Slarmoo's Box, MIT, see ../jukebox/LICENSE.md.

import { CHIP_LEVEL, wavePatch } from "../jukebox/tone.ts";
import { CHIP_WAVES } from "./waves.ts";

export function patch(v: Record<string, number>) {
	const wave = CHIP_WAVES[v.wave! - 1]!;
	return wavePatch(v, wave.values, CHIP_LEVEL * wave.level);
}
