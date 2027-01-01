// Purpose: move files out of the drop folder in batches, and back again. Nothing is ever deleted. LLM-built.

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

/** Inside the drop folder, with a folder for each batch. Songs are only looked for outside of it. */
export const REMOVED = "removed";

/** Songs from other folders that are off the list, each with its batch. Their files stay where they are. */
const hiddenFile = (folder: string) => join(folder, REMOVED, "hidden.json");
export function readHidden(folder: string): Map<string, string> {
	const file = hiddenFile(folder);
	return new Map(existsSync(file) ? Object.entries(JSON.parse(readFileSync(file, "utf8")) as Record<string, string>) : []);
}
export function writeHidden(folder: string, hidden: ReadonlyMap<string, string>) {
	const file = hiddenFile(folder), draft = `${file}.tmp`;
	writeFileSync(draft, `${JSON.stringify(Object.fromEntries(hidden), null, "\t")}\n`);
	renameSync(draft, file);
}

/** The name of every file a song's text mentions. Comments count too, so a file is rather kept than lost. */
export function namedIn(text: string): Set<string> {
	const names = new Set<string>();
	for (const [whole, inside] of text.matchAll(/"((?:[^"\\]|\\.)*\.\w+)"/g)) {
		let path = inside!;
		try {
			path = JSON.parse(whole);
		} catch {}
		names.add(basename(path));
	}
	return names;
}

/** All or none. */
function move(names: string[], from: string, to: string) {
	const taken = names.find((name) => existsSync(join(to, name)));
	if (taken) throw new RangeError(`${taken} is there already`);
	const moved: string[] = [];
	try {
		for (const name of names) {
			renameSync(join(from, name), join(to, name));
			moved.push(name);
		}
	} catch (error) {
		for (const name of moved) renameSync(join(to, name), join(from, name));
		throw error;
	}
}

/** Gives back the name of the batch. */
export function moveOut(folder: string, names: string[]): string {
	let at = Date.now();
	while (existsSync(join(folder, REMOVED, String(at)))) at++;
	const batch = String(at), to = join(folder, REMOVED, batch);
	mkdirSync(to, { recursive: true });
	try {
		move(names, folder, to);
	} catch (error) {
		rmdirSync(to);
		throw error;
	}
	return batch;
}

export function moveBack(folder: string, batch: string): string[] {
	const from = join(folder, REMOVED, batch);
	if (!/^\d+$/.test(batch) || !existsSync(from)) throw new RangeError("nothing to bring back");
	const names = readdirSync(from);
	move(names, from, folder);
	rmdirSync(from);
	return names;
}
