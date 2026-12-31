// Purpose: fill the registry from the sound folders beside this file and the folders in src/effects. Import it once in every Bun entry point. LLM-built.

import { fileURLToPath } from "node:url";
import { findEffects, findVoices, type FolderProblem } from "./find-voices.ts";
import { effectModules, leftOut, leftOutEffects, voiceModules } from "./registry.ts";

function report(what: string, problems: FolderProblem[], reasons: Map<string, string>) {
	for (const { folder, id, message } of problems) {
		if (id) reasons.set(id, message);
		console.error(`${what} folder ${folder} left out: ${message}`);
	}
}

const { voices, problems } = await findVoices(import.meta.dir);
voiceModules.push(...voices);
report("sound", problems, leftOut);

const found = await findEffects(fileURLToPath(new URL("../effects", import.meta.url)));
effectModules.push(...found.effects);
report("effect", found.problems, leftOutEffects);
