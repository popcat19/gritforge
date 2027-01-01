// Purpose: open a song file with everything a render needs, or list its problems with line numbers. LLM-built.

import { readFileSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { getLocation, InvalidKdlError } from "@bgotink/kdl";
import "./modules/load-voices.ts";
import type { SampleMap, WasmSoundFontMap } from "./dsp-wasm.ts";
import type { Project } from "./project.ts";
import { checkProject } from "./project-check.ts";
import type { Stereo } from "./ring-split.ts";
import { readDocument } from "./song-text.ts";
import { soundFontProblem } from "./soundfont-file.ts";
import { readWavChannels } from "./wav-read.ts";

export type SongProblem = { severity: 1 | 2; message: string; line?: number; column?: number };
export type Song = { project: Project; stereo: boolean; soundfonts: WasmSoundFontMap; samples: SampleMap };

// Playing an edited song opens it again, and finding the tones of a recording takes a second or two.
const recordings = new Map<string, { stamp: string; sound: Stereo }>();

function readRecording(id: string, file: string): Stereo {
	const { mtimeMs, size } = statSync(file), stamp = `${mtimeMs}:${size}`;
	const known = recordings.get(file);
	if (known?.stamp === stamp) return known.sound;
	try {
		const { rate, channels } = readWavChannels(new Uint8Array(readFileSync(file)));
		if (channels[0]!.length === 0) throw new Error("the file is empty");
		const sound = { rate, left: channels[0]!, right: channels[1] ?? channels[0]! };
		recordings.set(file, { stamp, sound });
		return sound;
	} catch (error) {
		throw new Error(`sample "${id}": ${(error as Error).message}`);
	}
}

/** A song that was read and checked, before its SoundFonts and recordings are. */
export type ReadSong = Pick<Song, "project" | "stereo">;

/** Mono renders never read SoundFonts, so a missing file is not reported there. */
export function loadSounds({ project, stereo }: ReadSong, path: string): Song {
	const baseDir = dirname(resolve(path)), entries = <T>(all: Record<string, T> | undefined) => (stereo ? Object.entries(all ?? {}) : []);
	const soundfonts = Object.fromEntries(entries(project.soundfonts).map(([id, spec]) => [id, new Uint8Array(readFileSync(resolve(baseDir, spec.path)))]));
	const samples = Object.fromEntries(entries(project.samples).map(([id, { path: file }]) => [id, readRecording(id, resolve(baseDir, file))]));
	return { project, stereo, soundfonts, samples };
}

/** `song` is missing when a problem has severity 1. */
export function openSong(path: string, stereo = false): { problems: SongProblem[]; song?: Song } {
	const baseDir = dirname(resolve(path));
	const text = readFileSync(path, "utf8");
	try {
		const checked = checkProject(readDocument(text), {
			stereo,
			soundFontProblem: (spec, what) => soundFontProblem(spec, baseDir, what),
		});
		const problems = checked.issues.map(({ element, message, severity }): SongProblem => {
			const at = element && getLocation(element)?.start;
			return { severity, message, line: at?.line, column: at?.column };
		});
		const { project } = checked;
		if (!project || problems.some((p) => p.severity === 1)) return { problems };
		return { problems, song: loadSounds({ project, stereo: checked.stereo }, path) };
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
