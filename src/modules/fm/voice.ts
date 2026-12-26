// Purpose: play two-operator FM with a fixed modulator pitch.

import { fm } from "../../fm-voice.ts";

// modRatio is a fixed Hz value here. The id stays so existing songs keep their sound.
export const create = (v: Record<string, number>) => fm(v.carrierRatio!, v.modRatio!, v.modIndex!);
