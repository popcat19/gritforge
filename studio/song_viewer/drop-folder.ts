// Purpose: save a song or sound bank that was dropped on the viewer, converted to what the engine reads, without replacing anything. LLM-built.

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, extname, join } from "node:path";
import { IMPORTS, importSong, usualSoundFont } from "../../src/import-song.ts";
import { formatProjectKdl } from "../../src/project-kdl.ts";
import { BANKS, readBank } from "../../src/sound-bank.ts";
import { openSong } from "../../src/song-file.ts";

export const DROPPABLE = [".kdl", ...IMPORTS, ...BANKS];
/** `bank` is the file name of a sound bank, to be named with the MIDI files it should play. */
export type Dropped = { path?: string; bank?: string; problems: string[] };

/** Only a file name is taken from the browser, so nothing in it may lead out of the folder. */
export const clean = (name: string) => name.replace(/[^\p{L}\p{N}._ -]+/gu, "-").replace(/^[. -]+/, "").slice(0, 80).trim();

export type SoundFontFile = { name: string; size: number };
/** Every SoundFont a song here can play, the usual one first. */
export function soundFontsIn(folder: string): SoundFontFile[] {
	const usual = usualSoundFont(), kept = existsSync(folder) ? readdirSync(folder).filter((f) => f.endsWith(".sf2")).sort().map((f) => join(folder, f)) : [];
	const paths = [...(existsSync(usual) && !kept.some((p) => basename(p) === basename(usual)) ? [usual] : []), ...kept];
	return paths.map((path) => ({ name: basename(path), size: statSync(path).size }));
}
/** Where the SoundFont of that name is. One in the folder wins over the usual one. */
export function soundFontAt(folder: string, name: string): string | undefined {
	const usual = usualSoundFont();
	return [join(folder, clean(name)), ...(name === basename(usual) ? [usual] : [])].find((path) => path.endsWith(".sf2") && existsSync(path));
}

export async function saveDrop(folder: string, dropped: string, bytes: Uint8Array, bank?: string): Promise<Dropped> {
	const ending = extname(dropped).toLowerCase();
	if (!DROPPABLE.includes(ending)) throw new RangeError(`cannot open ${ending || "this kind of"} files yet, only ${DROPPABLE.join(" ")}`);
	const name = clean(dropped.slice(0, -ending.length)) || "song";
	mkdirSync(folder, { recursive: true });

	const made: string[] = [];
	/** Writes under the first free name. With `share`, the same file from before is used again. */
	const keep = (ending: string, data: string | Uint8Array, share = false): string => {
		for (let i = 1; ; i++) {
			const path = join(folder, `${name}${i > 1 ? `-${i}` : ""}${ending}`);
			try {
				writeFileSync(path, data, { flag: "wx" });
				made.push(path);
				return path;
			} catch (error) {
				if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
				if (share && statSync(path).size === data.length && readFileSync(path).equals(data as Uint8Array)) return path;
			}
		}
	};
	try {
		if (BANKS.includes(ending)) {
			const { bytes: sounds, changed } = await readBank(bytes);
			return { bank: basename(keep(".sf2", sounds, true)), problems: changed ? ["converted to SF2"] : [] };
		}
		if (ending === ".kdl") {
			const path = keep(ending, bytes), { song, problems } = openSong(path);
			if (!song) throw new RangeError(problems.map((p) => (p.line === undefined ? p.message : `line ${p.line}: ${p.message}`)).join("\n") || "not a song");
			return { path, problems: [] };
		}
		// The song plays the recording itself, so that is kept too.
		const source = ending === ".wav" ? keep(ending, bytes) : dropped;
		const soundfont = bank === undefined ? undefined : soundFontAt(folder, bank);
		const { project, problems } = await importSong(source, bytes, { folder, soundfont, keepBank: (own) => keep(".sf2", own, true) });
		return { path: keep(".kdl", formatProjectKdl(project)), problems };
	} catch (error) {
		for (const path of made) rmSync(path);
		throw error;
	}
}
