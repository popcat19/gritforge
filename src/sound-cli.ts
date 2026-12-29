#!/usr/bin/env bun
// Purpose: save the sound of a track under a name, and use it in a track of any song. LLM-built.

import { mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import "./modules/load-voices.ts";
import { formatProjectKdl, parseProjectKdl } from "./project-kdl.ts";
import { findTrack, readSound, soundSong, trackList, useSound } from "./sound.ts";

const FOLDER = process.env.GRITFORGE_SOUNDS ?? fileURLToPath(new URL("../sounds", import.meta.url));
const USAGE = `usage: bun run sound save <song.kdl> <track> <name>
       bun run sound use <name> <song.kdl> <track>
       bun run sound tracks <song.kdl>
       bun run sound list
A track is its name or its number.`;

function fileOf(name: string): string {
	if (!/^[\p{L}\p{N}][\p{L}\p{N} _-]*$/u.test(name)) throw new RangeError("a sound name is letters, numbers, spaces, - and _");
	return `${FOLDER}/${name}.kdl`;
}

function readSaved(name: string): string {
	const file = fileOf(name);
	try {
		return readFileSync(file, "utf8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
		throw new RangeError(`no saved sound "${name}", see them with: bun run sound list`);
	}
}

function saved(): string[] {
	try {
		return readdirSync(FOLDER).flatMap((file) => (file.endsWith(".kdl") ? [file.slice(0, -4)] : [])).sort();
	} catch {
		return [];
	}
}

function save(song: string, track: string, name: string) {
	const file = fileOf(name), project = parseProjectKdl(readFileSync(song, "utf8"));
	const text = formatProjectKdl(soundSong(project, findTrack(project, track), name));
	readSound(text);
	mkdirSync(FOLDER, { recursive: true });
	try {
		writeFileSync(file, text, { flag: "wx" });
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
		throw new RangeError(`"${name}" is already saved, pick another name or delete ${file}`);
	}
	console.log(`✓ saved "${name}"\n  hear it: bun run play "${file}"`);
}

function use(name: string, song: string, track: string) {
	const sound = readSound(readSaved(name));
	const text = readFileSync(song, "utf8"), project = parseProjectKdl(text);
	const index = findTrack(project, track);
	const made = useSound(text, index, sound);
	const file = realpathSync(song), draft = `${file}.${process.pid}.tmp`;
	writeFileSync(`${file}.bak`, text);
	// A rename replaces the song in one step, so a crash cannot leave half a file.
	writeFileSync(draft, made, { mode: statSync(file).mode });
	renameSync(draft, file);
	console.log(`✓ track ${index + 1} "${project.tracks[index]!.name ?? ""}" now plays "${name}"\n  the song as it was: ${file}.bak`);
}

const [command, ...args] = process.argv.slice(2);
try {
	if (command === "save" && args.length === 3) save(args[0]!, args[1]!, args[2]!);
	else if (command === "use" && args.length === 3) use(args[0]!, args[1]!, args[2]!);
	else if (command === "tracks" && args.length === 1) console.log(trackList(parseProjectKdl(readFileSync(args[0]!, "utf8"))));
	else if (command === "list" && args.length === 0) console.log(saved().join("\n") || "no saved sounds yet");
	else {
		console.error(USAGE);
		process.exit(1);
	}
} catch (error) {
	console.error(`error: ${error instanceof Error ? error.message : String(error)}`);
	process.exit(1);
}
