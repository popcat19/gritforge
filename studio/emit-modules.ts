#!/usr/bin/env bun
// Purpose: emit studio/modules.json from the voice.json files, without running module code. Penpot plugin reads this to build component instances.

import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { readManifests } from "../src/modules/find-voices.ts";
import { defaults } from "../src/modules/voice-module.ts";

const { found, problems } = readManifests(fileURLToPath(new URL("../src/modules", import.meta.url)));
if (problems.length > 0) {
	for (const { folder, message } of problems) console.error(`${folder}: ${message}`);
	process.exit(1);
}
const out = found.map(({ manifest: m }) => ({ id: m.id, kind: "voice", defaultValues: defaults(m), params: m.params }));

writeFileSync("studio/modules.json", JSON.stringify(out, null, 2));
console.log(`wrote studio/modules.json with ${out.length} modules`);
