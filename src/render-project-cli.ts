#!/usr/bin/env bun
// Purpose: render a project KDL file to WAV. Reads file, renders, writes output.

import { readFileSync, writeFileSync } from "node:fs";
import { parseProjectKdl } from "./project-kdl.ts";
import { renderProject } from "./render-project.ts";
import { wav16 } from "./render.ts";

const [,, inPath, outPath] = process.argv;
if (!inPath || !outPath) {
	console.error("usage: bun run render-project-cli.ts <project.kdl> <out.wav>");
	process.exit(1);
}

const project = parseProjectKdl(readFileSync(inPath, "utf8"));
const samples = renderProject(project, 44100);
const wav = wav16(samples, 44100);
writeFileSync(outPath, wav);
console.log(`wrote ${outPath} (${samples.length} samples)`);
