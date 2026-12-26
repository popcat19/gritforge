#!/usr/bin/env bun
// Purpose: benchmark TS vs Rust wasm block rendering on a stress project, check parity, dump workload for the native bench.

import "./modules/load-voices.ts";
import { readFileSync, writeFileSync } from "node:fs";
import { PPQ } from "./kernel.ts";
import { createWasmRenderer, trackSpecs } from "./dsp-wasm.ts";
import type { Project, ProjectNote, ProjectTrack, ProjectVoice } from "./project.ts";
import { createBlockRenderer, type BlockRenderer } from "./render-project.ts";
import { parseProjectKdl } from "./project-kdl.ts";

const SR = 48000;
const BLOCK = 128;
const BUDGET_MS = (BLOCK / SR) * 1000;
const WASM = "dsp/target/wasm32-unknown-unknown/release/gritforge_dsp.wasm";

// 16 tracks, 8 bars of 16th-note 4-note chords at 174 bpm. Mostly 8-layer saw-lead, the most expensive voice.
function stressProject(): Project {
	const bars = 8, step = PPQ / 4, chord = [0, 3, 7, 10];
	const tracks: ProjectTrack[] = Array.from({ length: 16 }, (_, t) => {
		const notes: ProjectNote[] = [];
		for (let s = 0; s < bars * 16; s++)
			for (const iv of chord) notes.push({ start: s * step, length: step, pitch: 48 + (t % 12) + iv, attackMs: 2, releaseMs: 20 });
		const voice: ProjectVoice =
			t % 4 === 3 ? { moduleId: "fm", params: { modIndex: 3 } }
			: t % 4 === 2 ? { moduleId: "sine", params: {} }
			: { moduleId: "saw-lead", params: { layers: 8, spreadCents: 20, drive: 4 } };
		return { voice, pattern: { length: bars * 4 * PPQ, notes } };
	});
	return { format: "gritforge-project", version: 1, tempo: 174, tracks };
}

function run(r: BlockRenderer) {
	const audio = new Float32Array(r.totalSamples);
	const times: number[] = [];
	const t0 = performance.now();
	for (let s = 0; s < r.totalSamples; s += BLOCK) {
		const b0 = performance.now();
		const n = r.process(s, Math.min(BLOCK, r.totalSamples - s));
		times.push(performance.now() - b0);
		audio.set(r.out.subarray(0, n), s);
	}
	const wall = performance.now() - t0;
	times.sort((a, b) => a - b);
	return {
		audio,
		realtime: r.totalSamples / SR / (wall / 1000),
		meanMs: times.reduce((a, b) => a + b, 0) / times.length,
		p99Ms: times[Math.floor(times.length * 0.99)]!,
		maxMs: times.at(-1)!,
	};
}

function maxDiff(a: Float32Array, b: Float32Array) {
	let m = 0;
	for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i]! - b[i]!));
	return m;
}

function dumpWorkload(p: Project, path: string) {
	const specs = trackSpecs(p, SR);
	const parts: number[] = [SR, BLOCK, createBlockRenderer(p, SR, BLOCK).totalSamples, specs.length];
	for (const s of specs) parts.push(s.kind, s.params[0] ?? 0, s.params[1] ?? 0, s.params[2] ?? 0, s.events.length / 6, ...s.events);
	writeFileSync(path, new Float64Array(parts));
}

const wasm = new Uint8Array(readFileSync(WASM));
const fmt = (n: number) => n.toFixed(4).padStart(8);

for (const [name, p] of [
	["demo-project.kdl", parseProjectKdl(readFileSync("demo-project.kdl", "utf8"))],
	["stress (16 tracks, 64 voices)", stressProject()],
] as const) {
	const ts = run(createBlockRenderer(p, SR, BLOCK));
	const ws = run(await createWasmRenderer(wasm, p, SR, BLOCK));
	const diff = maxDiff(ts.audio, ws.audio);
	console.log(`\n${name}: ${ts.audio.length} samples, block ${BLOCK} (budget ${BUDGET_MS.toFixed(3)} ms)`);
	console.log(`  engine   realtime x   mean ms    p99 ms    max ms`);
	console.log(`  ts       ${ts.realtime.toFixed(1).padStart(10)}  ${fmt(ts.meanMs)}  ${fmt(ts.p99Ms)}  ${fmt(ts.maxMs)}`);
	console.log(`  wasm     ${ws.realtime.toFixed(1).padStart(10)}  ${fmt(ws.meanMs)}  ${fmt(ws.p99Ms)}  ${fmt(ws.maxMs)}`);
	console.log(`  max |ts - wasm| = ${diff.toExponential(2)}`);
	if (diff > 1e-5) {
		console.error("parity check failed");
		process.exit(1);
	}
}

dumpWorkload(stressProject(), "dsp/target/stress.bin");
console.log("\nwrote dsp/target/stress.bin for: cargo run --release --bin bench -- target/stress.bin");
