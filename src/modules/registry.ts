// Purpose: hold the voices a host has loaded. Reads no files, so browsers can fill it their own way. LLM-built.

import type { VoiceModule } from "./voice-module.ts";

/** Filled by load-voices.ts in Bun. */
export const voiceModules: VoiceModule[] = [];

/** Why a sound that exists could not load, by id. */
export const leftOut = new Map<string, string>();

/** Undefined when the sound is missing. Renderers keep such a track silent. */
export function findVoiceModule(id: string): VoiceModule | undefined {
	return voiceModules.find((voiceModule) => voiceModule.id === id);
}

export function getVoiceModule(id: string): VoiceModule {
	const module = findVoiceModule(id);
	if (!module) throw new RangeError(`unknown module ${id}`);
	return module;
}
