#!/usr/bin/env bun
// Purpose: fit synth drums to hits in a WAV file, save their settings and a file that plays each real hit then its synth.

import { readFileSync, writeFileSync } from "node:fs";
import { createPatchPlayer } from "./dsp-wasm.ts";
import { rms } from "./drum-compare.ts";
import { cutHit, drumPatch, findStart, fitDrum, LEAD_SECONDS } from "./drum-fit.ts";
import { wav16 } from "./render.ts";
import { readEngine } from "./song-file.ts";
import { readWav } from "./wav-read.ts";

const [inPath, outPath, ...hits] = process.argv.slice(2);
const wanted = hits.map((h) => /^([\w-]+)=([\d.]+)\+([\d.]+)$/.exec(h));
if (!inPath || !outPath || hits.length === 0 || wanted.includes(null)) {
	console.error("usage: bun run fit <drums.wav> <drums.json> <name>=<start seconds>+<length ms> ...");
	process.exit(1);
}
const { rate, data } = readWav(new Uint8Array(readFileSync(inPath)));
const play = await createPatchPlayer(readEngine(), rate, Math.round(LEAD_SECONDS * rate));
const drums: Record<string, object> = {};
const pairs: Float32Array[] = [];
for (const [, name, at, ms] of wanted as RegExpExecArray[]) {
	const start = findStart(data, rate, Number(at));
	const { hit, before } = cutHit(data, rate, start, Number(ms) / 1000);
	const seed = Number(process.env.FIT_SEED ?? 1);
	const { tones, knobs, difference } = fitDrum(hit, rate, play, { before, seed });
	drums[name!] = { start: start / rate, ms: Number(ms), tones, difference, knobs };
	console.log(`${name}: ${difference.band.toFixed(1)} dB from the recording, ${difference.loud.toFixed(1)} dB in its loud parts`);
	pairs.push(hit, play(drumPatch(knobs, tones), hit.length));
}
const short = (_: string, v: unknown) => (typeof v === "number" ? Number(v.toPrecision(6)) : v);
writeFileSync(outPath, `${JSON.stringify({ drums }, short, "\t")}\n`);
const gap = Math.round(0.6 * rate), row = new Float32Array(gap * pairs.length);
pairs.forEach((wave, i) => {
	const level = 0.12 / rms(wave), fadeOut = 0.005 * rate;
	wave.forEach((v, k) => (row[i * gap + k] = v * level * Math.min(1, (wave.length - k) / fadeOut)));
});
const loudest = row.reduce((most, v) => Math.max(most, Math.abs(v)), 0);
const listenPath = outPath.replace(/(\.json)?$/, ".wav");
writeFileSync(listenPath, wav16(row.map((v) => (v * 0.95) / Math.max(0.95, loudest)), rate));
console.log(`wrote ${outPath} and ${listenPath}`);
