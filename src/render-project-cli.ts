#!/usr/bin/env bun
// Purpose: render a project KDL file to WAV. Supports mono TS render or stereo Rust/WASM render with hash-checked SoundFonts.

import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { renderProjectWasmStereo, type WasmSoundFontMap } from "./dsp-wasm.ts";
import { parseProjectKdl } from "./project-kdl.ts";
import type { Project } from "./project.ts";
import { renderProject } from "./render-project.ts";
import { wav16, wav16Stereo } from "./render.ts";

const args = process.argv.slice(2);
const stereoFlag = args.includes("--stereo") || args.includes("--wasm");
const positional = args.filter((a) => !a.startsWith("--"));
const [inPath, outPath] = positional;
if (!inPath || !outPath) {
	console.error("usage: bun run render-project-cli.ts [--stereo|--wasm] <project.kdl> <out.wav>");
	process.exit(1);
}

function loadProjectSoundFonts(p: Project, baseDir: string): WasmSoundFontMap {
	const map: WasmSoundFontMap = {};
	for (const [id, spec] of Object.entries(p.soundfonts ?? {})) {
		const fullPath = resolve(baseDir, spec.path);
		if (!existsSync(fullPath)) throw new Error(`soundfont "${id}" missing at ${fullPath}`);
		const bytes = new Uint8Array(readFileSync(fullPath));
		if (spec.sha256) {
			const digest = createHash("sha256").update(bytes).digest("hex");
			if (digest !== spec.sha256.toLowerCase()) {
				throw new Error(`soundfont "${id}" sha256 mismatch: expected ${spec.sha256}, got ${digest}`);
			}
		}
		map[id] = bytes;
	}
	return map;
}

const project = parseProjectKdl(readFileSync(inPath, "utf8"));
const needsWasm =
	stereoFlag ||
	project.tracks.some((t) => t.voice.moduleId === "sf2" || t.pan !== undefined || t.gain !== undefined);

const SR = 44100;
if (needsWasm) {
	const wasmUrl = new URL("../dsp/target/wasm32-unknown-unknown/release/gritforge_dsp.wasm", import.meta.url);
	const wasm = new Uint8Array(readFileSync(wasmUrl));
	const soundfonts = loadProjectSoundFonts(project, dirname(resolve(inPath)));
	const { left, right } = await renderProjectWasmStereo(wasm, project, SR, soundfonts);
	writeFileSync(outPath, wav16Stereo(left, right, SR));
	console.log(`wrote ${outPath} (${left.length} stereo frames)`);
} else {
	const samples = renderProject(project, SR);
	writeFileSync(outPath, wav16(samples, SR));
	console.log(`wrote ${outPath} (${samples.length} samples)`);
}
