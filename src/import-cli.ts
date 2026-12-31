#!/usr/bin/env bun
// Purpose: convert a song from another music tool to project KDL and print what was left out.

import { readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { importSong } from "./import-song.ts";
import { findVoiceModule } from "./modules/registry.ts";
import { formatProjectKdl } from "./project-kdl.ts";

const [inPath, outPath, soundfont] = process.argv.slice(2);
if (!inPath || !outPath) {
	console.error("usage: bun run import <song.json, song.fur, song.mid or loop.wav> <song.kdl> [sounds.sf2 for MIDI]");
	process.exit(1);
}
try {
	const { project, problems } = importSong(inPath, readFileSync(inPath), dirname(outPath), soundfont);
	for (const line of problems) console.error(`${inPath}: ${line}`);
	writeFileSync(outPath, formatProjectKdl(project), { flag: "wx" });
	const silent = project.tracks.filter((t) => t.voice.moduleId !== "sf2" && !findVoiceModule(t.voice.moduleId)).length;
	console.log(`wrote ${outPath} (${project.tracks.length} tracks, ${silent} silent until you pick a sound for them)`);
} catch (error) {
	console.error(`${inPath}: error: ${error instanceof Error ? error.message : String(error)}`);
	process.exit(1);
}
