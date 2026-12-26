import { fm, fmRatio } from "../fm-voice.ts";
import { distort, saw, sine, stack } from "../voice.ts";
import { beepboxChipModule } from "./beepbox-chip.ts";
import { jukeboxFmModule } from "./jukebox/fm.ts";
import type { VoiceModule } from "./voice-module.ts";

export const sineModule: VoiceModule = {
	id: "sine",
	kind: "voice",
	params: [],
	create: () => sine,
};

const spreadCents = (layers: number, spread: number) =>
	layers === 1 ? [0] : Array.from({ length: layers }, (_, k) => spread * ((2 * k) / (layers - 1) - 1));

export const sawLeadModule: VoiceModule = {
	id: "saw-lead",
	kind: "voice",
	params: [
		{ id: "layers", label: "Layers", min: 1, max: 8, default: 4, integer: true },
		{ id: "spreadCents", label: "SpreadCents", min: 0, max: 50, default: 12 },
		{ id: "drive", label: "Drive", min: 0.1, max: 20, default: 4 },
	],
	create: (v) => distort(stack(saw, spreadCents(v.layers!, v.spreadCents!)), v.drive!),
};

// modRatio is a fixed Hz value here. The id stays so existing songs keep their sound.
export const fmModule: VoiceModule = {
	id: "fm",
	kind: "voice",
	params: [
		{ id: "carrierRatio", label: "CarrierRatio", min: 0.1, max: 8, default: 1 },
		{ id: "modRatio", label: "ModHz", min: 0.1, max: 8, default: 2 },
		{ id: "modIndex", label: "ModIndex", min: 0, max: 20, default: 5 },
	],
	create: (v) => fm(v.carrierRatio!, v.modRatio!, v.modIndex!),
};

export const fmRatioModule: VoiceModule = {
	id: "fm-ratio",
	kind: "voice",
	params: [
		{ id: "carrierRatio", label: "CarrierRatio", min: 0.1, max: 16, default: 1 },
		{ id: "modRatio", label: "ModRatio", min: 0.1, max: 16, default: 3 },
		{ id: "modIndex", label: "ModIndex", min: 0, max: 20, default: 2 },
		{ id: "modDecayMs", label: "ModDecayMs", min: 1, max: 5000, default: 120 },
		{ id: "modSustain", label: "ModSustain", min: 0, max: 1, default: 0.1 },
	],
	create: (v) => fmRatio(v.carrierRatio!, v.modRatio!, v.modIndex!, v.modDecayMs!, v.modSustain!),
};

// Patch in dsp/src/kick.rs. Ignores note pitch and needs a 400 ms note to ring in full.
export const kickModule: VoiceModule = { id: "kick", kind: "voice", params: [], ownsEnvelope: true };

// Patch in dsp/src/fm4.rs.
export const fm4Module: VoiceModule = { id: "fm4", kind: "voice", params: [], ownsEnvelope: true };

export const voiceModules: VoiceModule[] = [
	sineModule,
	sawLeadModule,
	fmModule,
	fmRatioModule,
	kickModule,
	fm4Module,
	jukeboxFmModule,
	beepboxChipModule,
];

export function getVoiceModule(id: string): VoiceModule {
	const module = voiceModules.find((voiceModule) => voiceModule.id === id);
	if (!module) throw new RangeError(`unknown module ${id}`);
	return module;
}
