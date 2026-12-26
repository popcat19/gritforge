// Purpose: check the OPL sound against the chip's rules for level, tuning, fades and waves.

import { expect, test } from "bun:test";
import { renderProjectWasmStereo } from "../../dsp-wasm.ts";
import type { ProjectNote } from "../../project.ts";
import { readEngine } from "../../song-file.ts";
import { getVoiceModule } from "../registry.ts";

const SR = 48000;
const engine = readEngine();
// First operator silent, second a held sine.
const PLAIN = { level1: 63, feedback: 0, decay2: 0, release2: 15, toneHz: 20000 };

async function play(params: Record<string, number>, note: Partial<ProjectNote> = {}, tail = 0) {
	const notes = [{ start: 0, length: 960, pitch: 69, ...note }];
	const track = { voice: { moduleId: "opl", params: { ...PLAIN, ...params } }, pattern: { length: 960 + tail, notes } };
	return (await renderProjectWasmStereo(engine, { format: "gritforge-project", version: 1, tempo: 120, tracks: [track] }, SR)).left;
}
const rms = (wave: Float32Array, fromMs = 0, toMs = Infinity) => {
	const part = wave.subarray((fromMs * SR) / 1000, Math.min(wave.length, (toMs * SR) / 1000));
	return Math.sqrt(part.reduce((sum, v) => sum + v * v, 0) / part.length);
};
const db = (a: number, b: number) => 20 * Math.log10(a / b);
const crossings = (wave: Float32Array) => wave.reduce((n, v, i) => n + (i > 0 && wave[i - 1]! < 0 && v >= 0 ? 1 : 0), 0);

test("levels lose 0.75 dB a step and multiples set the pitch", async () => {
	const full = await play({});
	expect(db(rms(await play({ level2: 8 })), rms(full))).toBeCloseTo(-6, 1);
	expect(crossings(full)).toBeWithin(218, 222);
	expect(crossings(await play({ multiple2: 0 }))).toBeWithin(108, 112);
	expect(crossings(await play({ multiple2: 3 }))).toBeWithin(658, 662);
});

test("fades run at the chip's speed, faster on high notes, and holding stops at the sustain level", async () => {
	// Rate 4 loses 96 dB in 4910 ms, sped up by (440 / 48.5) ^ 0.125 on this note.
	const speed = (440 / (14318180 / 288 / 1024)) ** 0.125;
	const falling = await play({ decay2: 4, sustain2: 15 });
	expect(db(rms(falling, 390, 410), rms(falling, 90, 110))).toBeCloseTo((-96 * 300 * speed) / 4910, 0);
	const held = await play({ decay2: 9, sustain2: 4, hold2: 1 });
	expect(db(rms(held, 400, 480), rms(await play({}), 400, 480))).toBeCloseTo(-12, 1);
	const scaled = await play({ decay2: 4, sustain2: 15, keyRate2: 1 });
	expect(rms(scaled, 400, 480)).toBeLessThan(rms(falling, 400, 480) / 4);
	expect(rms(await play({ attack2: 4 }), 0, 20)).toBeLessThan(rms(await play({ attack2: 4 }), 400, 480) / 50);
	expect(rms(await play({ attack2: 0 }))).toBe(0);
});

test("a note's releaseMs cuts a long tail", async () => {
	const params = { release2: 3 };
	const free = await play(params, {}, 960);
	const cut = await play(params, { releaseMs: 50 }, 960);
	expect(rms(free, 700, 900)).toBeGreaterThan(0.01);
	expect(cut.subarray(0, (545 * SR) / 1000)).toEqual(free.subarray(0, (545 * SR) / 1000));
	expect(rms(cut, 551, 900)).toBe(0);
});

test("starting values, looping multiples and arpeggios step on time", async () => {
	const level = await play({ level2: 20, level2Start: 0, level2StartMs: 100 });
	expect(db(rms(level, 0, 95), rms(level, 110, 480))).toBeCloseTo(15, 0);
	const loop = await play({ multiple2Length: 2, multiple2Ms: 100, multiple2Step1: 2, multiple2Step2: 1 });
	expect(crossings(loop.subarray(0, 4800))).toBeWithin(86, 90);
	expect(crossings(loop.subarray(4800, 9600))).toBeWithin(42, 46);
	expect(crossings(loop.subarray(9600, 14400))).toBeWithin(86, 90);
	const arp = await play({ arpLength: 2, arpMs: 100, arp1: 12, arp2: 0 });
	expect(crossings(arp.subarray(0, 4800))).toBeWithin(86, 90);
	expect(crossings(arp.subarray(9600, 14400))).toBeWithin(42, 46);
});

test("every wave, wiring and extreme setting stays finite and centred", async () => {
	const { params } = getVoiceModule("opl");
	for (let wave = 0; wave < 8; wave++) {
		for (const add of [0, 1]) {
			const sound = await play({ wave1: wave, wave2: wave, level1: 10, feedback: 7, add });
			expect(sound.every(Number.isFinite)).toBe(true);
			expect(rms(sound)).toBeGreaterThan(0.005);
			expect(Math.abs(sound.subarray(SR / 10).reduce((sum, v) => sum + v, 0) / sound.length)).toBeLessThan(0.01);
		}
	}
	for (const end of ["min", "max"] as const) {
		const sound = await play(Object.fromEntries(params.map((p) => [p.id, p[end]])));
		expect(sound.every(Number.isFinite)).toBe(true);
	}
});
