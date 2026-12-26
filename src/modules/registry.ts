// Purpose: hold the voices a host has loaded. Reads no files, so browsers can fill it their own way. LLM-built.

import type { VoiceModule } from "./voice-module.ts";

/** Filled by load-voices.ts in Bun. */
export const voiceModules: VoiceModule[] = [];

export function getVoiceModule(id: string): VoiceModule {
	const module = voiceModules.find((voiceModule) => voiceModule.id === id);
	if (!module) throw new RangeError(`unknown module ${id}`);
	return module;
}
