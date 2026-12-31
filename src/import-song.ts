// Purpose: turn a song file from another music tool into a project, picking the importer by file name. LLM-built.

import { existsSync } from "node:fs";
import { relative, resolve } from "node:path";
import { importBreak } from "./break-import.ts";
import "./modules/load-voices.ts";
import { importFurnace } from "./modules/furnace/import.ts";
import { importJukebox } from "./modules/jukebox/import.ts";
import { importMidi } from "./modules/midi/import.ts";
import type { Project } from "./project.ts";
import { readWav } from "./wav-read.ts";

export const IMPORTS = [".json", ".fur", ".mid", ".midi", ".wav"];
export const usualSoundFont = () => process.env.GRITFORGE_SOUNDFONT ?? new URL("../samples/timgm6mb.sf2", import.meta.url).pathname;

/** `folder` is where the project will be saved. A WAV at `path` must stay there, because the project plays it. */
export function importSong(path: string, file: Uint8Array, folder: string, soundfont = usualSoundFont()): { project: Project; problems: string[] } {
	const read = () => {
		if (/\.midi?$/i.test(path)) {
			if (!existsSync(soundfont)) throw new Error(`MIDI needs a SoundFont, but there is none at ${soundfont}`);
			return importMidi(file, relative(resolve(folder), resolve(soundfont)));
		}
		if (/\.wav$/i.test(path)) {
			const { rate, data } = readWav(file), project = importBreak(relative(resolve(folder), resolve(path)), data.length / rate);
			return { project, problems: [`taken as a loop at ${project.tempo} BPM, change tempo and slices if that is wrong`] };
		}
		return /\.fur$/i.test(path) ? importFurnace(file) : importJukebox(JSON.parse(new TextDecoder().decode(file)));
	};
	const made = read();
	if (made.project.tracks.length === 0) throw new RangeError("no channel could be converted");
	return made;
}
