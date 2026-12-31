#!/usr/bin/env bun
// Purpose: convert a song from another music tool to project KDL, or a sound bank to SF2, and print what was left out.

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, extname } from "node:path";
import { importSong } from "./import-song.ts";
import { findVoiceModule } from "./modules/registry.ts";
import { formatProjectKdl } from "./project-kdl.ts";
import { BANKS, readBank } from "./sound-bank.ts";

const [inPath, outPath, soundfont] = process.argv.slice(2);
if (!inPath || !outPath) {
	console.error("usage: bun run import <song.json, song.fur, song.mid, song.rmi or loop.wav> <song.kdl> [sounds.sf2 for MIDI]\n       bun run import <sounds.sf3 or sounds.dls> <sounds.sf2>");
	process.exit(1);
}
try {
	const file = readFileSync(inPath);
	if (BANKS.includes(extname(inPath).toLowerCase())) {
		const { bytes, presets } = await readBank(file);
		writeFileSync(outPath, bytes, { flag: "wx" });
		console.log(`wrote ${outPath} (${presets.length} instruments)`);
	} else {
		const keepBank = (bank: Uint8Array) => {
			const path = `${outPath.replace(/\.kdl$/i, "")}.sf2`;
			writeFileSync(path, bank, { flag: "wx" });
			return path;
		};
		const { project, problems } = await importSong(inPath, file, { folder: dirname(outPath), soundfont, keepBank });
		for (const line of problems) console.error(`${inPath}: ${line}`);
		writeFileSync(outPath, formatProjectKdl(project), { flag: "wx" });
		const silent = project.tracks.filter((t) => t.voice.moduleId !== "sf2" && !findVoiceModule(t.voice.moduleId)).length;
		console.log(`wrote ${outPath} (${project.tracks.length} tracks, ${silent} silent until you pick a sound for them)`);
	}
} catch (error) {
	console.error(`${inPath}: error: ${error instanceof Error ? error.message : String(error)}`);
	process.exit(1);
}
