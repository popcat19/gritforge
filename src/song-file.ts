// Purpose: open a song file with everything a render needs, or list its problems with line numbers. LLM-built.

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { getLocation, InvalidKdlError, parse } from "@bgotink/kdl";
import "./modules/load-voices.ts";
import type { WasmSoundFontMap } from "./dsp-wasm.ts";
import type { Project } from "./project.ts";
import { checkProject } from "./project-check.ts";
import { soundFontProblem } from "./soundfont-file.ts";

export type SongProblem = { severity: 1 | 2; message: string; line?: number; column?: number };
export type Song = { project: Project; stereo: boolean; soundfonts: WasmSoundFontMap };

/** `song` is missing when a problem has severity 1. */
export function openSong(path: string, stereo = false): { problems: SongProblem[]; song?: Song } {
	const baseDir = dirname(resolve(path));
	const text = readFileSync(path, "utf8");
	try {
		const checked = checkProject(parse(text, { storeLocations: true }), {
			stereo,
			soundFontProblem: (spec) => soundFontProblem(spec, baseDir),
		});
		const problems = checked.issues.map(({ element, message, severity }): SongProblem => {
			const at = element && getLocation(element)?.start;
			return { severity, message, line: at?.line, column: at?.column };
		});
		const { project } = checked;
		if (!project || problems.some((p) => p.severity === 1)) return { problems };
		// Mono renders never read SoundFonts, so a missing file is not reported there.
		const files = checked.stereo ? Object.entries(project.soundfonts ?? {}) : [];
		const soundfonts = Object.fromEntries(
			files.map(([id, spec]) => [id, new Uint8Array(readFileSync(resolve(baseDir, spec.path)))]),
		);
		return { problems, song: { project, stereo: checked.stereo, soundfonts } };
	} catch (error) {
		if (!(error instanceof InvalidKdlError)) throw error;
		const problems = [...error.flat()].map(
			({ message, start }): SongProblem => ({ severity: 1, message, line: start?.line, column: start?.column }),
		);
		return { problems };
	}
}

export function describeProblem(path: string, { severity, message, line, column }: SongProblem): string {
	const place = line === undefined ? path : `${path}:${line}:${column}`;
	return `${place}: ${severity === 1 ? "error" : "warning"}: ${message}`;
}

export function readEngine(): Uint8Array {
	const url = new URL("../dsp/target/wasm32-unknown-unknown/release/gritforge_dsp.wasm", import.meta.url);
	try {
		return new Uint8Array(readFileSync(url));
	} catch {
		throw new Error("the sound engine is not built yet, run: bun run build:dsp");
	}
}
