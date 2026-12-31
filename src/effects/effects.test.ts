// Purpose: check effect folders, the echo they start with, and its import from JukeBox, from song text to sound. LLM-built.

import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse } from "@bgotink/kdl";
import { renderProjectWasmStereo } from "../dsp-wasm.ts";
import { findEffects } from "../modules/find-voices.ts";
import { importJukebox } from "../modules/jukebox/import.ts";
import { checkProject } from "../project-check.ts";
import { formatProjectKdl, parseProjectKdl } from "../project-kdl.ts";
import { renderProject } from "../render-project.ts";
import { readEngine } from "../song-file.ts";
import { soundOf, useSound } from "../sound.ts";

const SR = 48000;
// At 120 BPM a beat is 24,000 samples.
const track = (effects = "", voice = "sine", pan = 0, tail = 5760) =>
	`track pan=${pan} {\n    voice "${voice}"\n${effects}    pattern length=${tail} {\n        note start=0 length=240 pitch=69\n    }\n}\n`;
const song = (...tracks: string[]) => `gritforge-project version=1 tempo=120\n\n${tracks.join("\n")}`;
const line = (knobs = "") => `    effect "echo"${knobs && ` ${knobs}`}\n`;
const render = (text: string, block?: number) => renderProjectWasmStereo(readEngine(), parseProjectKdl(text), SR, {}, block);
const furthest = (a: ArrayLike<number>, b: ArrayLike<number>) => {
	let most = 0;
	for (let i = 0; i < a.length; i++) most = Math.max(most, Math.abs(a[i]! - b[i]!));
	return most;
};

const dir = mkdtempSync(join(tmpdir(), "gritforge-effects-"));
afterAll(() => rmSync(dir, { recursive: true }));

test("song text keeps effects in order, and problems point them out", () => {
	const text = song(track(line("beats=1") + line("level=0.2 repeat=0")));
	const project = parseProjectKdl(text);
	expect(project.tracks[0]!.effects).toEqual([{ moduleId: "echo", params: { beats: 1 } }, { moduleId: "echo", params: { level: 0.2, repeat: 0 } }]);
	expect(formatProjectKdl(project)).toBe(text);
	const said = (effect: string) => checkProject(parse(song(track(`    ${effect}\n`)))).issues.map(({ message, severity }) => `${severity} ${message}`);
	expect(said('effect "echo"')).toEqual([]);
	expect(said('effect "echo" size=1')).toEqual(["1 unknown param size for echo"]);
	expect(said('effect "echo" repeat=2')).toEqual(["2 repeat renders as 0.95 (number 0..0.95, default 0.4)"]);
	expect(said('effect "blur" size=1')).toEqual(["2 no effect named blur: this track plays without it, its settings are kept"]);
	expect(said("effect")).toEqual(['1 node "effect": first argument must be the module id string']);
	expect(said('effect "echo" { note; }')).toEqual(['1 node "effect": unknown child note']);
});

test("repeats land on the beat, each as loud as its knobs say", async () => {
	const dry = (await render(song(track()))).left;
	const wet = (await render(song(track(line("beats=0.5 level=0.5 repeat=0.25 highs=1"))))).left;
	const expected = dry.map((v, i) => v + 0.5 * (dry[i - 12000] ?? 0) + 0.125 * (dry[i - 24000] ?? 0) + 0.03125 * (dry[i - 36000] ?? 0) + 0.0078125 * (dry[i - 48000] ?? 0));
	expect(furthest(wet.subarray(0, 60000), expected)).toBeLessThan(1e-6);
	expect(Math.max(...wet.subarray(12000, 18000))).toBeGreaterThan(0.05);
});

test("it changes its own track only, on both sides, at any block size and after a jump", async () => {
	const wet = track(line(), "saw-lead", -0.5), other = track("", "sine", 0.5);
	const [both, alone, rest] = await Promise.all([render(song(wet, other)), render(song(wet)), render(song(other))]);
	expect(furthest(both.left, alone.left.map((v, i) => v + rest.left[i]!))).toBeLessThan(1e-6);
	expect(furthest(alone.right, alone.left.map((v) => v * Math.tan(Math.PI / 8)))).toBeLessThan(1e-6);
	expect((await render(song(wet, other), 77)).right).toEqual(both.right);
});

test("an effect that is missing leaves the track as it was, and mono renders refuse effects", async () => {
	expect((await render(song(track('    effect "blur"\n')))).left).toEqual((await render(song(track()))).left);
	const text = song(track(line())).replace(" pan=0", "");
	expect(checkProject(parse(text)).stereo).toBe(true);
	expect(() => renderProject(parseProjectKdl(text), SR)).toThrow("only the Rust engine plays effects");
});

test("a saved sound brings its effects along", () => {
	const from = parseProjectKdl(song(track(line("beats=1")))), plain = song(track());
	const used = useSound(plain, 0, soundOf(from.tracks[0]!));
	expect(used).toBe(song(track(line("beats=1"))));
	expect(useSound(used, 0, soundOf(parseProjectKdl(plain).tracks[0]!))).toBe(plain);
	const short = song('track { voice "sine"; effect "echo"; effect "echo" beats=2; pattern length=960 { }; }');
	expect(useSound(short, 0, soundOf(from.tracks[0]!))).toContain('track { effect "echo" beats=1; voice "sine"; pattern');
});

test("a dropped-in effect folder is found, a broken one is left out with a reason", async () => {
	for (const [name, code] of [["good", "export const patch = () => ({ parts: { sound: { type: 'sound' } }, output: 'sound' });"], ["bad", "export const x = 1;"]] as const) {
		mkdirSync(join(dir, name));
		writeFileSync(join(dir, name, "effect.json"), JSON.stringify({ id: name, description: "", params: [] }));
		writeFileSync(join(dir, name, "effect.ts"), code);
	}
	const { effects, problems } = await findEffects(dir);
	expect(effects.map((e) => e.id)).toEqual(["good"]);
	expect(problems).toEqual([{ folder: "bad", id: "bad", message: "effect.ts must export patch" }]);
});

test("JukeBox echo is imported and repeats like the source", async () => {
	const convert = (echoSustain: number, echoDelayBeats: number) =>
		importJukebox({
			key: "C", beatsPerBar: 4, ticksPerBeat: 4, beatsPerMinute: 120,
			channels: [{ type: "pitch", instruments: [{ type: "chip", wave: "square", effects: ["echo"], echoSustain, echoDelayBeats }], patterns: [{ notes: [{ pitches: [36], points: [{ tick: 0, volume: 100 }, { tick: 1, volume: 100 }] }] }], sequence: [1] }],
		});
	expect(convert(0, 1).project.tracks[0]!.effects).toBeUndefined();
	const { project, problems } = convert(43, 0.5);
	expect(problems.filter((p) => p.includes("echo"))).toEqual([]);
	const keeps = 0.9 * (3 / 8) ** 1.1;
	expect(project.tracks[0]!.effects).toEqual([{ moduleId: "echo", params: { beats: 0.5, level: Number(keeps.toFixed(4)), repeat: Number(keeps.toFixed(4)), highs: 0.7071 } }]);

	const { effects: _, ...bare } = project.tracks[0]!;
	const [wet, dry] = await Promise.all([project, { ...project, tracks: [bare] }].map((p) => renderProjectWasmStereo(readEngine(), p, SR)));
	// The first-order shelf of the source: 3 dB less above 4 kHz.
	const low = Math.SQRT1_2, t = Math.tan((Math.PI * 4000) / SR) * Math.sqrt(low), g = (t - 1) / (t + 1);
	const b0 = (1 + g + low * (1 - g)) / 2, b1 = (1 + g - low * (1 - g)) / 2;
	const source = new Float64Array(dry!.left.length);
	let before = 0, shelf = 0;
	for (let i = 0; i < source.length; i++) {
		const tap = keeps * (source[i - 12000] ?? 0);
		shelf = b0 * tap + b1 * before - g * shelf;
		before = tap;
		source[i] = dry!.left[i]! + shelf;
	}
	const power = (wave: (i: number) => number) => {
		let sum = 0;
		for (let i = 12000; i < source.length; i++) sum += wave(i) ** 2;
		return sum;
	};
	const off = 10 * Math.log10(power((i) => wet!.left[i]! - source[i]!) / power((i) => source[i]!));
	expect(off).toBeLessThan(-25);
});
