#!/usr/bin/env bun
// Purpose: check a project KDL file, then render it to WAV unless --check is given. Mono TS render or stereo Rust/WASM render with SoundFonts.

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { type Document, getLocation, InvalidKdlError, parse } from "@bgotink/kdl";
import { createWasmRenderer, renderProjectWasmStereo, type WasmSoundFontMap } from "./dsp-wasm.ts";
import type { Project } from "./project.ts";
import { checkProject } from "./project-check.ts";
import { wav16, wav16Stereo } from "./render.ts";
import { renderProject } from "./render-project.ts";
import { soundFontProblem } from "./soundfont-file.ts";

const SR = 44100;
const args = process.argv.slice(2);
const checkOnly = args.includes("--check");
const stereoFlag = args.includes("--stereo") || args.includes("--wasm");
const [inPath, outPath] = args.filter((a) => !a.startsWith("--"));
if (!inPath || (!outPath && !checkOnly)) {
	console.error("usage: bun run render:project [--stereo|--wasm] <project.kdl> <out.wav>");
	console.error("       bun run check [--stereo|--wasm] <project.kdl>");
	process.exit(1);
}

type Position = { line: number; column: number };

function report(severity: 1 | 2, message: string, at?: Position) {
	const place = at ? `${inPath}:${at.line}:${at.column}` : inPath;
	console.error(`${place}: ${severity === 1 ? "error" : "warning"}: ${message}`);
}

function parseSource(text: string): Document {
	try {
		return parse(text, { storeLocations: true });
	} catch (error) {
		if (!(error instanceof InvalidKdlError)) throw error;
		for (const part of error.flat()) report(1, part.message, part.start);
		process.exit(1);
	}
}

const baseDir = dirname(resolve(inPath));
const { issues, stereo, project } = checkProject(parseSource(readFileSync(inPath, "utf8")), {
	stereo: stereoFlag,
	soundFontProblem: (spec) => soundFontProblem(spec, baseDir),
});
for (const { element, message, severity } of issues) report(severity, message, element && getLocation(element)?.start);
if (!project || issues.some((issue) => issue.severity === 1)) process.exit(1);

function loadSoundFonts(p: Project): WasmSoundFontMap {
	const files = Object.entries(p.soundfonts ?? {});
	return Object.fromEntries(files.map(([id, spec]) => [id, new Uint8Array(readFileSync(resolve(baseDir, spec.path)))]));
}

async function run(p: Project) {
	if (stereo) {
		const wasmUrl = new URL("../dsp/target/wasm32-unknown-unknown/release/gritforge_dsp.wasm", import.meta.url);
		const wasm = new Uint8Array(readFileSync(wasmUrl));
		const soundfonts = loadSoundFonts(p);
		if (checkOnly) {
			await createWasmRenderer(wasm, p, SR, 256, soundfonts);
		} else {
			const { left, right } = await renderProjectWasmStereo(wasm, p, SR, soundfonts);
			writeFileSync(outPath, wav16Stereo(left, right, SR));
			console.log(`wrote ${outPath} (${left.length} stereo frames)`);
		}
	} else if (!checkOnly) {
		const samples = renderProject(p, SR);
		writeFileSync(outPath, wav16(samples, SR));
		console.log(`wrote ${outPath} (${samples.length} samples)`);
	}
	if (checkOnly) console.log(`${inPath}: ok (${stereo ? "stereo" : "mono"})`);
}

try {
	await run(project);
} catch (error) {
	report(1, error instanceof Error ? error.message : String(error));
	process.exit(1);
}
