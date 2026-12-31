// Purpose: check recordings in songs, from WAV file and song text to sound: slices, knobs, warnings and import.

import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { importBreak } from "./break-import.ts";
import { rms, spectrum } from "./drum-compare.ts";
import { renderProjectWasmStereo } from "./dsp-wasm.ts";
import { formatProjectKdl, parseProjectKdl } from "./project-kdl.ts";
import { wav16Stereo } from "./render.ts";
import { prepareRecordings } from "./ring-background.ts";
import { changeRing, findHits, isPrepared, prepareRecording, resample } from "./ring-split.ts";
import { openSong, readEngine } from "./song-file.ts";

const RATE = 44100, HIT = 22050;
const dir = mkdtempSync(join(tmpdir(), "gritforge-slices-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

// Four hits over two seconds, one bar at 120 BPM. Each rings at 200 Hz, quieter on the right, under a noisy snap.
let seed = 1;
const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
const left = Float32Array.from({ length: 4 * HIT }, (_, i) => {
	const t = (i % HIT) / RATE;
	return 0.4 * Math.exp(-t / 0.08) * Math.sin(2 * Math.PI * 200 * t) + 0.2 * Math.exp(-t / 0.01) * noise();
});
const right = left.map((v) => v / 2);
const sound = { rate: RATE, left, right };
writeFileSync(join(dir, "loop.wav"), wav16Stereo(left, right, RATE));

const song = (notes: string, voice = 'voice "slices"', track = 'sample="drums"', sample = 'path="loop.wav" slices=4') =>
	`gritforge-project version=1 tempo=120\nsample "drums" ${sample}\ntrack ${track} { ${voice}; pattern length=3840 { ${notes} }; }`;
const order = (...slices: number[]) => slices.map((s, i) => `note start=${i * 960} length=960 pitch=${s};`).join(" ");

function open(text: string) {
	const path = join(dir, "song.kdl");
	writeFileSync(path, text);
	return openSong(path);
}

async function play(text: string) {
	const { song: opened, problems } = open(text);
	if (!opened) throw new Error(problems.map((p) => p.message).join("; "));
	return renderProjectWasmStereo(readEngine(), opened.project, RATE, {}, 256, opened.samples);
}

const furthest = (a: Float32Array, b: Float32Array) => a.reduce((most, v, i) => Math.max(most, Math.abs(v - b[i]!)), 0);

test("slices in order give the recording back on both sides", async () => {
	const out = await play(song(order(0, 1, 2, 3)));
	expect(furthest(out.left.subarray(0, 88000), left)).toBeLessThan(1e-4);
	expect(furthest(out.right.subarray(0, 88000), right)).toBeLessThan(1e-4);
});

test("slices can change places", async () => {
	const out = await play(song(order(2, 0)));
	expect(furthest(out.left.subarray(200, 21000), left.subarray(2 * HIT + 200))).toBeLessThan(1e-4);
	expect(rms(out.left.subarray(2 * HIT + 200))).toBe(0);
});

test("hits are found where they start", () => {
	const hits = findHits(left, RATE);
	expect(hits).toHaveLength(4);
	hits.forEach((at, i) => expect(Math.abs(at - i * HIT)).toBeLessThan(0.01 * RATE));
});

test("tune moves the ringing tones and leaves the rest, neutral knobs change nothing", () => {
	expect(changeRing(sound, { tune: 0, ring: 1, body: 1 })).toBe(sound);
	const nearly = changeRing(sound, { tune: 0, ring: 1, body: 1 + 1e-9 });
	expect(furthest(nearly.left, left)).toBeLessThan(1e-5);
	const size = (wave: Float32Array, hz: number) => spectrum(wave, 2000, 8192, 8192)[Math.round((hz * 8192) / RATE)]!;
	const up = changeRing(sound, { tune: 12, ring: 1, body: 1 });
	expect(size(up.left, 400)).toBeGreaterThan(10 * size(left, 400));
	expect(size(up.left, 200)).toBeLessThan(0.1 * size(left, 200));
	expect(rms(changeRing(sound, { tune: 0, ring: 2, body: 1 }).left)).toBeGreaterThan(1.1 * rms(left));
	expect(rms(changeRing(sound, { tune: 0, ring: 1, body: 0 }).left)).toBeLessThan(0.5 * rms(left));
	// Finding the tones takes most of the default 5 seconds on a busy computer.
}, 30_000);

test("recordings prepared on the second thread are the same", async () => {
	const { song: opened } = open(song(order(0), 'voice "slices" tune=3'));
	const recording = opened!.samples.drums!, knobs = { tune: 3, ring: 1, body: 1 };
	expect(isPrepared(recording, knobs, 48000)).toBe(false);
	await prepareRecordings(opened!.project, opened!.samples, 48000);
	expect(isPrepared(recording, knobs, 48000)).toBe(true);
	expect(prepareRecording(recording, knobs, 48000)).toEqual(resample(changeRing({ ...recording }, knobs), 48000));
	// Slow on a busy computer.
}, 30_000);

test("a recording keeps its pitch and length at another rate", () => {
	const wave = Float32Array.from({ length: RATE }, (_, i) => Math.sin((2 * Math.PI * 440 * i) / RATE));
	const out = resample({ rate: RATE, left: wave, right: wave }, 48000).left;
	expect(out).toHaveLength(48000);
	for (let i = 1000; i < 47000; i += 97) expect(Math.abs(out[i]! - Math.sin((2 * Math.PI * 440 * i) / 48000))).toBeLessThan(0.002);
});

test("song text keeps the sample, and problems point at their line", () => {
	const text = song(order(0));
	const project = parseProjectKdl(text);
	expect(project.samples).toEqual({ drums: { path: "loop.wav", slices: 4 } });
	expect(parseProjectKdl(formatProjectKdl(project))).toEqual(project);
	const said = (t: string) => open(t).problems.map((p) => p.message).join("; ");
	expect(said(text)).toBe("");
	expect(said(song(order(4)))).toContain("no slice for pitch 4: drums has 0..3");
	expect(said(song(order(0), undefined, ""))).toContain("slices needs a recording");
	expect(said(song(order(0), undefined, 'sample="lost"'))).toContain('unknown sample "lost"');
	expect(said(song(order(0), undefined, undefined, 'path="gone.wav"'))).toContain("sample file missing");
	expect(said(song(order(0), undefined, undefined, 'path="loop.wav" slices=0'))).toContain("slices must be a whole number");
	expect(said(song("note start=0 length=960 pitch=0 rate=2"))).toContain("use a bend line");
	writeFileSync(join(dir, "text.wav"), "not a recording");
	expect(() => open(song(order(0), undefined, undefined, 'path="text.wav"'))).toThrow('sample "drums": not a RIFF WAVE file');
});

test("an imported loop plays back as itself when its slices do not fit whole samples", async () => {
	for (const frames of [128290, 128291, 100004]) {
		const wave = Float32Array.from({ length: frames }, () => 0.5 * noise());
		const { left: out } = await renderProjectWasmStereo(readEngine(), importBreak("x.wav", frames / RATE), RATE, {}, 256, {
			break: { rate: RATE, left: wave, right: wave },
		});
		expect(furthest(out.subarray(0, frames - 200), wave)).toBeLessThan(1e-5);
	}
});

test("a loop becomes a song with two slices per beat", () => {
	const amen = importBreak("amen.wav", 2.909);
	expect(amen.tempo).toBeCloseTo(165, 0);
	expect(amen.samples!.break!.slices).toBe(16);
	expect(amen.tracks[0]!.pattern!.notes.map((n) => n.pitch)).toEqual([...Array(16).keys()]);
	expect(importBreak("one-bar.wav", 2).tempo).toBe(120);
	expect(() => importBreak("hit.wav", 0.2)).toThrow("too short");
	expect(() => importBreak("tiny.wav", 1)).toThrow("shorter than one bar");
	expect(() => importBreak("song.wav", 240)).toThrow("too long");
});
