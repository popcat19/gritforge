// Purpose: find sound folders by their voice.json and effect folders by their effect.json, and leave out broken or clashing ones with a reason. LLM-built.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { EffectModule, ParamSpec, VoiceManifest, VoiceModule } from "./voice-module.ts";

type Found = { folder: string; manifest: VoiceManifest };
/** `id` is set when the folder got far enough to name its sound. */
export type FolderProblem = { folder: string; id?: string; message: string };

type Kind = "voice" | "effect";
// The engine plays these without the registry.
const RESERVED = ["sf2"];

function fields(value: unknown, what: string, required: string[], optional: string[]): Record<string, unknown> {
	if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error(`${what} must be an object`);
	for (const key of required) if (!(key in value)) throw new Error(`${what} needs ${key}`);
	for (const key of Object.keys(value)) {
		if (!required.includes(key) && !optional.includes(key)) throw new Error(`${what} has an unknown field ${key}`);
	}
	return value as Record<string, unknown>;
}

function readParam(value: unknown): ParamSpec {
	const p = fields(value, "a param", ["id", "label", "min", "max", "default"], ["integer"]);
	const { id, label, min, max, default: start, integer } = p;
	if (typeof id !== "string" || !/^[a-zA-Z][a-zA-Z0-9]*$/.test(id)) throw new Error("a param id must be letters and digits");
	if (typeof label !== "string") throw new Error(`param ${id} needs a text label`);
	const numbers = [min, start, max].every((v) => typeof v === "number" && Number.isFinite(v));
	if (!numbers || !((min as number) <= (start as number) && (start as number) <= (max as number) && min !== max)) {
		throw new Error(`param ${id} needs min, default and max in rising order`);
	}
	if (integer !== undefined && typeof integer !== "boolean") throw new Error(`param ${id}: integer must be true or false`);
	return p as ParamSpec;
}

function readManifest(text: string, kind: Kind): VoiceManifest {
	const m = fields(JSON.parse(text), `${kind}.json`, ["id", "description", "params"], kind === "voice" ? ["ownsEnvelope"] : []);
	if (typeof m.id !== "string" || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(m.id)) throw new Error("id must be like my-sound");
	if (RESERVED.includes(m.id)) throw new Error(`the name ${m.id} is taken by the engine`);
	if (typeof m.description !== "string") throw new Error("description must be text");
	if (m.ownsEnvelope !== undefined && typeof m.ownsEnvelope !== "boolean") throw new Error("ownsEnvelope must be true or false");
	if (!Array.isArray(m.params)) throw new Error("params must be a list");
	const params = m.params.map(readParam);
	const repeated = params.find((p, i) => params.findIndex((q) => q.id === p.id) !== i);
	if (repeated) throw new Error(`param ${repeated.id} is listed twice`);
	return { ...m, params } as VoiceManifest;
}

/** Runs no module code. Folders without a manifest are ignored. */
export function readManifests(root: string, kind: Kind = "voice"): { found: Found[]; problems: FolderProblem[] } {
	const all: Found[] = [];
	const problems: FolderProblem[] = [];
	const folders = readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isDirectory());
	for (const folder of folders.map((entry) => entry.name).sort()) {
		const file = join(root, folder, `${kind}.json`);
		if (!existsSync(file)) continue;
		try {
			all.push({ folder, manifest: readManifest(readFileSync(file, "utf8"), kind) });
		} catch (error) {
			problems.push({ folder, message: (error as Error).message });
		}
	}
	// Picking one of two modules with the same name could quietly change a song, so neither loads.
	const found = all.filter(({ folder, manifest: { id } }) => {
		const others = all.filter((o) => o.manifest.id === id && o.folder !== folder).map((o) => o.folder);
		if (others.length > 0) problems.push({ folder, id, message: `the name ${id} is also used by ${others.join(", ")}` });
		return others.length === 0;
	});
	return { found, problems };
}

/** Without a voice.ts the Rust engine must know the sound by name. */
export async function findVoices(root: string): Promise<{ voices: VoiceModule[]; problems: FolderProblem[] }> {
	const { found, problems } = readManifests(root);
	const voices: VoiceModule[] = [];
	for (const { folder, manifest } of found) {
		const file = join(root, folder, "voice.ts");
		try {
			const { create, patch } = existsSync(file) ? await import(pathToFileURL(file).href) : {};
			if (existsSync(file) && typeof create !== "function" && typeof patch !== "function") {
				throw new Error("voice.ts must export create or patch");
			}
			voices.push({ ...manifest, ...(create && { create }), ...(patch && { patch }) });
		} catch (error) {
			problems.push({ folder, id: manifest.id, message: (error as Error).message });
		}
	}
	return { voices, problems };
}

export async function findEffects(root: string): Promise<{ effects: EffectModule[]; problems: FolderProblem[] }> {
	const { found, problems } = readManifests(root, "effect");
	const effects: EffectModule[] = [];
	for (const { folder, manifest } of found) {
		try {
			const { patch } = await import(pathToFileURL(join(root, folder, "effect.ts")).href);
			if (typeof patch !== "function") throw new Error("effect.ts must export patch");
			effects.push({ ...manifest, patch });
		} catch (error) {
			problems.push({ folder, id: manifest.id, message: (error as Error).message });
		}
	}
	return { effects, problems };
}
