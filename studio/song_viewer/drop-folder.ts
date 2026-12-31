// Purpose: save a song file that was dropped on the viewer, converted to project KDL, without replacing anything. LLM-built.

import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { extname, join } from "node:path";
import { IMPORTS, importSong } from "../../src/import-song.ts";
import { formatProjectKdl } from "../../src/project-kdl.ts";
import { openSong } from "../../src/song-file.ts";

export const DROPPABLE = [".kdl", ...IMPORTS];

/** Writes under the first free name and returns its path. */
function writeNew(folder: string, name: string, ending: string, data: string | Uint8Array): string {
	for (let i = 1; ; i++) {
		const path = join(folder, `${name}${i > 1 ? `-${i}` : ""}${ending}`);
		try {
			writeFileSync(path, data, { flag: "wx" });
			return path;
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
		}
	}
}

/** `dropped` is only a file name from the browser, so nothing in it may lead out of `folder`. */
export function saveDrop(folder: string, dropped: string, bytes: Uint8Array): { path: string; problems: string[] } {
	const ending = extname(dropped).toLowerCase();
	if (!DROPPABLE.includes(ending)) throw new RangeError(`cannot open ${ending || "this kind of"} files yet, only ${DROPPABLE.join(" ")}`);
	const name = dropped.slice(0, -ending.length).replace(/[^\p{L}\p{N}._ -]+/gu, "-").replace(/^[. -]+/, "").slice(0, 80).trim() || "song";
	mkdirSync(folder, { recursive: true });
	if (ending === ".kdl") {
		const path = writeNew(folder, name, ending, bytes), { song, problems } = openSong(path);
		if (song) return { path, problems: [] };
		rmSync(path);
		throw new RangeError(problems.map((p) => (p.line === undefined ? p.message : `line ${p.line}: ${p.message}`)).join("\n") || "not a song");
	}
	// The song plays the recording itself, so that is kept too.
	const source = ending === ".wav" ? writeNew(folder, name, ending, bytes) : dropped;
	try {
		const { project, problems } = importSong(source, bytes, folder);
		return { path: writeNew(folder, name, ".kdl", formatProjectKdl(project)), problems };
	} catch (error) {
		if (ending === ".wav") rmSync(source);
		throw error;
	}
}
