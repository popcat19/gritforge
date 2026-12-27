// Purpose: check a track's EQ and the moving filters of the JukeBox sounds, from song text to sound.

import { expect, test } from "bun:test";
import { parse } from "@bgotink/kdl";
import { renderProjectWasmStereo } from "./dsp-wasm.ts";
import { checkProject } from "./project-check.ts";
import { formatProjectKdl, parseProjectKdl } from "./project-kdl.ts";
import { renderProject } from "./render-project.ts";
import { readEngine } from "./song-file.ts";

const SR = 48000;
const track = (eq: string, voice = '"sine"', pan = 0) => `track gain=1 pan=${pan} {
    voice ${voice}
${eq ? `    eq {\n${eq.split("\n").map((line) => `        ${line}`).join("\n")}\n    }\n` : ""}    pattern length=1920 {
        note start=0 length=1920 pitch=69
    }
}
`;
const song = (...tracks: string[]) => `gritforge-project version=1 tempo=120\n\n${tracks.join("\n")}`;
const render = (text: string, block?: number) => renderProjectWasmStereo(readEngine(), parseProjectKdl(text), SR, {}, block);
const level = (wave: Float32Array, from = 0.3, to = 0.9) => {
	const part = wave.subarray(from * SR, to * SR);
	return Math.sqrt(part.reduce((sum, v) => sum + v * v, 0) / part.length);
};
const db = (a: number, b: number) => 20 * Math.log10(a / b);

test("an eq survives reading and writing, and mistakes in it are pointed out", () => {
	const text = song(track("low-pass hz=8000 resonance=0.5\nhigh-pass hz=60\npeak hz=440 db=-6"));
	const project = parseProjectKdl(text);
	expect(project.tracks[0]!.eq).toEqual([
		{ type: "low-pass", hz: 8000, resonance: 0.5 }, { type: "high-pass", hz: 60 }, { type: "peak", hz: 440, db: -6 },
	]);
	expect(formatProjectKdl(project)).toBe(text);
	const message = (eq: string) => checkProject(parse(song(track(eq)))).issues.map((issue) => issue.message)[0];
	expect(message("peak hz=440")).toBe('node "peak": missing property db');
	expect(message("peak hz=440 db=99")).toBe('node "peak": db must be -60..60');
	expect(message("low-pass hz=0")).toBe('node "low-pass": hz must be 1..24000');
	expect(message("low-pass hz=9 resonance=0")).toBe('node "low-pass": resonance must be 0.05..50');
	expect(message("low-pass hz=9 db=1")).toBe('node "low-pass": unknown property db');
	expect(message("shelf hz=9")).toBe('node "eq": unknown child shelf');
	expect(message("peak hz=440 db=6")).toBeUndefined();
});

test("it changes its own track only, on both sides, at any block size", async () => {
	const [plain, quiet] = [await render(song(track("", '"sine"', -0.5))), await render(song(track("peak hz=440 db=-12", '"sine"', -0.5)))];
	expect(db(level(quiet.left), level(plain.left))).toBeCloseTo(-12, 1);
	expect(db(level(quiet.right), level(plain.right))).toBeCloseTo(-12, 1);
	const other = track("", '"saw-lead"', 0.5);
	const [both, alone] = [await render(song(track("peak hz=440 db=-12", '"sine"', -0.5), other)), await render(song(other))];
	const rest = both.left.map((v, i) => v - quiet.left[i]! - alone.left[i]!);
	expect(Math.max(...rest.map(Math.abs))).toBeLessThan(1e-6);
	expect((await render(song(track("peak hz=440 db=-12", '"sine"', -0.5), other), 77)).left).toEqual(both.left);
});

test("only the Rust engine plays it", () => {
	const text = song(track("low-pass hz=800")).replace("gain=1 pan=0 ", "");
	expect(checkProject(parse(text)).stereo).toBe(true);
	expect(() => renderProject(parseProjectKdl(text), SR)).toThrow("only the Rust engine plays an eq");
});

test("the JukeBox sounds can open and close filters during a note", async () => {
	const fm = (knobs: string) => song(track("", `"jukebox-fm" ${knobs}`));
	const plain = (await render(fm(""))).left;
	const filtered = async (knobs: string) => {
		const wave = (await render(fm(knobs))).left;
		return [0.005, 0.8].map((from) => db(level(wave, from, from + 0.05), level(plain, from, from + 0.05)));
	};
	const [start, end] = await filtered("filter1=1 filter1Hz=4000 filterTwang=40");
	expect(start).toBeGreaterThan(-6);
	expect(end).toBeLessThan(-15);
	const [low, high] = await filtered("filter1=1 filter1Hz=2000 filterSwell=2");
	expect(low!).toBeLessThan(high! - 6);
	const [, peak] = await filtered("filter2=3 filter2Hz=440 filter2Gain=2");
	expect(peak).toBeCloseTo(6, 1);
	// Twice as high for the first tenth of a second.
	const [punch, after] = await filtered("filter1=2 filter1Hz=440 filterPunch=1");
	expect(punch!).toBeLessThan(after! - 3);
});
