// Purpose: turn a song file from another music tool into a project, picking the importer by file name. LLM-built.

import { existsSync } from "node:fs";
import { relative, resolve } from "node:path";
import { importBreak } from "./break-import.ts";
import "./modules/load-voices.ts";
import { importFurnace } from "./modules/furnace/import.ts";
import { importJukebox } from "./modules/jukebox/import.ts";
import { importMidi } from "./modules/midi/import.ts";
import type { Project } from "./project.ts";
import { readRmi } from "./sound-bank.ts";
import { readWav } from "./wav-read.ts";

export const IMPORTS = [".json", ".fur", ".mid", ".midi", ".rmi", ".wav"];
export const usualSoundFont = () => process.env.GRITFORGE_SOUNDFONT ?? new URL("../samples/timgm6mb.sf2", import.meta.url).pathname;

export type ImportOptions = {
	/** Where the project will be saved. */
	folder: string;
	soundfont?: string;
	/** Saves the sound bank that came inside a song, and returns its path. */
	keepBank(bank: Uint8Array): string;
};

/** A WAV at `path` must stay there, because the project plays it. */
export async function importSong(path: string, file: Uint8Array, { folder, soundfont = usualSoundFont(), keepBank }: ImportOptions): Promise<{ project: Project; problems: string[] }> {
	const from = (target: string) => relative(resolve(folder), resolve(target));
	const read = async () => {
		if (/\.(midi?|rmi)$/i.test(path)) {
			const { midi, bank, offset } = /\.rmi$/i.test(path) ? await readRmi(file) : { midi: file, bank: undefined, offset: 0 };
			const shared = existsSync(soundfont) ? from(soundfont) : undefined;
			if (!bank && !shared) throw new Error(`MIDI needs a SoundFont, but there is none at ${soundfont}`);
			return importMidi(midi, shared, bank && { path: from(keepBank(bank.bytes)), offset, presets: bank.presets });
		}
		if (/\.wav$/i.test(path)) {
			const { rate, data } = readWav(file), project = importBreak(from(path), data.length / rate);
			return { project, problems: [`taken as a loop at ${project.tempo} BPM, change tempo and slices if that is wrong`] };
		}
		return /\.fur$/i.test(path) ? importFurnace(file) : importJukebox(JSON.parse(new TextDecoder().decode(file)));
	};
	const made = await read();
	if (made.project.tracks.length === 0) throw new RangeError("no channel could be converted");
	return made;
}
