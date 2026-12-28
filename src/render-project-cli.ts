#!/usr/bin/env bun
// Purpose: check a project KDL file, then render it to WAV unless --check is given. Mono TS render or stereo Rust/WASM render with SoundFonts.

import { writeFileSync } from "node:fs";
import { createWasmRenderer, renderProjectWasmStereo } from "./dsp-wasm.ts";
import { wav16, wav16Stereo } from "./render.ts";
import { renderProject } from "./render-project.ts";
import { describeProblem, openSong, readEngine, type Song } from "./song-file.ts";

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

async function run({ project, stereo, soundfonts, samples }: Song) {
	if (stereo) {
		const wasm = readEngine();
		if (checkOnly) {
			await createWasmRenderer(wasm, project, SR, 256, soundfonts, samples);
		} else {
			const { left, right } = await renderProjectWasmStereo(wasm, project, SR, soundfonts, 256, samples);
			writeFileSync(outPath, wav16Stereo(left, right, SR));
			console.log(`wrote ${outPath} (${left.length} stereo frames)`);
		}
	} else if (!checkOnly) {
		const samples = renderProject(project, SR);
		writeFileSync(outPath, wav16(samples, SR));
		console.log(`wrote ${outPath} (${samples.length} samples)`);
	}
	if (checkOnly) console.log(`${inPath}: ok (${stereo ? "stereo" : "mono"})`);
}

try {
	const { problems, song } = openSong(inPath, stereoFlag);
	for (const problem of problems) console.error(describeProblem(inPath, problem));
	if (!song) process.exit(1);
	await run(song);
} catch (error) {
	console.error(describeProblem(inPath, { severity: 1, message: error instanceof Error ? error.message : String(error) }));
	process.exit(1);
}
