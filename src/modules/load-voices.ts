// Purpose: fill the registry from the folders beside this file. Import it once in every Bun entry point. LLM-built.

import { findVoices } from "./find-voices.ts";
import { leftOut, voiceModules } from "./registry.ts";

const { voices, problems } = await findVoices(import.meta.dir);
voiceModules.push(...voices);
for (const { folder, id, message } of problems) {
	if (id) leftOut.set(id, message);
	console.error(`sound folder ${folder} left out: ${message}`);
}
