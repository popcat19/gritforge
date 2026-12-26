// Purpose: play two-operator FM that follows the note, with a fading modulation amount.

import { fmRatio } from "../../fm-voice.ts";

export const create = (v: Record<string, number>) =>
	fmRatio(v.carrierRatio!, v.modRatio!, v.modIndex!, v.modDecayMs!, v.modSustain!);
