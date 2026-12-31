#!/usr/bin/env bun
// Purpose: convert a song from another music tool to project KDL and print what was left out.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { importBreak } from "./break-import.ts";
import "./modules/load-voices.ts";
import { importFurnace } from "./modules/furnace/import.ts";
import { importJukebox } from "./modules/jukebox/import.ts";
import { importMidi } from "./modules/midi/import.ts";
import { findVoiceModule } from "./modules/registry.ts";
import { formatProjectKdl } from "./project-kdl.ts";
import { readWav } from "./wav-read.ts";

const [inPath, outPath, soundfont = process.env.GRITFORGE_SOUNDFONT ?? new URL("../samples/timgm6mb.sf2", import.meta.url).pathname] = process.argv.slice(2);
if (!inPath || !outPath) {
	console.error("usage: bun run import <song.json, song.fur, song.mid or loop.wav> <song.kdl> [sounds.sf2 for MIDI]");
	process.exit(1);
}
try {
	const file = readFileSync(inPath);
	const cutBreak = () => {
		const { rate, data } = readWav(new Uint8Array(file));
		const project = importBreak(relative(dirname(resolve(outPath)), resolve(inPath)), data.length / rate);
		return { project, problems: [`taken as a loop at ${project.tempo} BPM, change tempo and slices if that is wrong`] };
	};
	const playMidi = () => {
		if (!existsSync(soundfont)) throw new Error(`MIDI needs a SoundFont, but there is none at ${soundfont}`);
		return importMidi(file, relative(dirname(resolve(outPath)), resolve(soundfont)));
	};
	const { project, problems } = /\.midi?$/i.test(inPath) ? playMidi() : /\.wav$/i.test(inPath) ? cutBreak() : /\.fur$/i.test(inPath) ? importFurnace(file) : importJukebox(JSON.parse(file.toString("utf8")));
	for (const line of problems) console.error(`${inPath}: ${line}`);
	if (project.tracks.length === 0) throw new RangeError("no channel could be converted");
	writeFileSync(outPath, formatProjectKdl(project), { flag: "wx" });
	const silent = project.tracks.filter((t) => t.voice.moduleId !== "sf2" && !findVoiceModule(t.voice.moduleId)).length;
	console.log(`wrote ${outPath} (${project.tracks.length} tracks, ${silent} silent until you pick a sound for them)`);
} catch (error) {
	console.error(`${inPath}: error: ${error instanceof Error ? error.message : String(error)}`);
	process.exit(1);
}
