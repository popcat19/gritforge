// Purpose: Find and hash-check the SoundFont and sample files a song points to. LLM-built.

import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import type { ProjectSoundFont } from "./project.ts";

export type SoundFontProblem = { key: "path" | "sha256"; message: string };

// The editor checks on every keystroke, so unchanged files are not hashed twice.
const digests = new Map<string, { stamp: string; digest: string }>();

export function soundFontProblem(spec: ProjectSoundFont, baseDir: string, what = "soundfont"): SoundFontProblem | undefined {
	const file = resolve(baseDir, spec.path);
	const stat = statSync(file, { throwIfNoEntry: false });
	if (!stat?.isFile()) return { key: "path", message: `${what} file missing at ${file}` };
	if (!spec.sha256) return undefined;
	const stamp = `${stat.mtimeMs}:${stat.size}`;
	let entry = digests.get(file);
	if (entry?.stamp !== stamp) {
		try {
			entry = { stamp, digest: createHash("sha256").update(readFileSync(file)).digest("hex") };
		} catch (error) {
			return { key: "path", message: `cannot read ${what}: ${(error as Error).message}` };
		}
		digests.set(file, entry);
	}
	if (entry.digest === spec.sha256.toLowerCase()) return undefined;
	return { key: "sha256", message: `${what} sha256 mismatch: file is ${entry.digest}` };
}
