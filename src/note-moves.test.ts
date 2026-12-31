// Purpose: check bend, volume and vibrato lines inside notes, from song text to sound.

import { expect, test } from "bun:test";
import { renderProjectWasmStereo } from "./dsp-wasm.ts";
import { addNote, type Note } from "./pattern.ts";
import { formatProjectKdl, parseProjectKdl } from "./project-kdl.ts";
import { checkProject } from "./project-check.ts";
import { renderProject } from "./render-project.ts";
import { schedule } from "./schedule.ts";
import { readEngine } from "./song-file.ts";
import { parse } from "@bgotink/kdl";

const SR = 48000;
const song = (lines: string, voice = '"sine"') => `gritforge-project version=1 tempo=120

track {
    voice ${voice}
    pattern length=1920 {
        note start=0 length=960 pitch=69 {
${lines
	.split("\n")
	.map((line) => `            ${line}`)
	.join("\n")}
        }
        note start=960 length=960 pitch=69
    }
}
`;
const MOVES = "bend at=480 to=12\nbend at=480 to=0\nvolume at=960 to=0.25\nvibrato at=240 hz=6 depth=0.5";
const pitchAt = (wave: Float32Array, from: number, to: number) => {
	const rises: number[] = [];
	for (let i = from * SR; i < to * SR; i++) if (wave[i - 1]! < 0 && wave[i]! >= 0) rises.push(i);
	return ((rises.length - 1) * SR) / (rises.at(-1)! - rises[0]!);
};
const render = async (text: string) => (await renderProjectWasmStereo(readEngine(), parseProjectKdl(text), SR)).left;

test("lines inside a note survive reading and writing", () => {
	const text = song(MOVES);
	const project = parseProjectKdl(text);
	expect(project.tracks[0]!.pattern!.notes[0]).toEqual({
		start: 0, length: 960, pitch: 69,
		bend: [{ at: 480, to: 12 }, { at: 480, to: 0 }],
		volume: [{ at: 960, to: 0.25 }],
		vibrato: [{ at: 240, hz: 6, depth: 0.5 }],
	});
	expect(formatProjectKdl(project)).toBe(text);
});

test("mistakes in them point at the line and say what is wrong", () => {
	const message = (lines: string) => checkProject(parse(song(lines))).issues.map((issue) => issue.message)[0];
	expect(message("bend at=0.5 to=1")).toBe('node "bend": bend at must be whole ticks from the start of the note');
	expect(message("bend at=9 to=1\nbend at=8 to=1")).toBe('node "bend": bend lines must be in order of at');
	expect(message("bend at=9 to=999")).toBe('node "bend": bend to must be -240..240 semitones');
	expect(message("volume at=9 to=-1")).toBe('node "volume": volume to must be 0 or more');
	expect(message("vibrato at=9 hz=-1 depth=1")).toBe('node "vibrato": vibrato hz must be 0 or more');
	expect(message("vibrato at=9 hz=1")).toBe('node "vibrato": missing property depth');
	expect(message("bend at=9 to=1 hz=1")).toBe('node "bend": unknown property hz');
	expect(message("wobble at=9")).toBe('node "note": unknown child wobble');
	expect(message(MOVES)).toBeUndefined();
	const bad: Note = { start: 0, length: 1, pitch: 60, bend: [{ at: 0, to: Number.NaN }] };
	expect(() => addNote({ length: 1, notes: [] }, bad)).toThrow("bend to must be");
});

test("times turn into samples from the start of the note", () => {
	const note: Note = { start: 960, length: 960, pitch: 60, bend: [{ at: 480, to: 1 }] };
	expect(schedule({ length: 1920, notes: [note] }, 120, SR)[0]!.bend).toEqual([{ at: SR / 4, to: 1 }]);
});

test("built-in and patch sounds bend and fade, and the next note is untouched", async () => {
	for (const voice of ['"sine"', '"opl" level1=63 decay2=0 release2=15']) {
		const plain = await render(song("bend at=0 to=0", voice));
		const moved = await render(song("bend at=0 to=12\nvolume at=960 to=0", voice));
		expect(pitchAt(moved, 0.1, 0.4)).toBeWithin(878, 882);
		expect(pitchAt(moved, 0.6, 0.9)).toBeWithin(439, 441);
		const loud = (from: number, wave: Float32Array) => Math.max(...wave.subarray(from * SR, (from + 0.02) * SR));
		expect(loud(0.25, moved) / loud(0.25, plain)).toBeWithin(0.45, 0.55);
		expect(moved.subarray(0.6 * SR)).toEqual(plain.subarray(0.6 * SR));
	}
});

test("a vibrato swings the pitch both ways at its own speed", async () => {
	// 4 swings a second: up a quarter of the way in, down at three quarters.
	const wave = await render(song("vibrato at=0 hz=4 depth=1"));
	expect(pitchAt(wave, 0.045, 0.08)).toBeWithin(460, 468);
	expect(pitchAt(wave, 0.17, 0.205)).toBeWithin(413, 421);
});

test("songs with them use the Rust engine, and soundfont tracks play them too", () => {
	expect(checkProject(parse(song(MOVES))).stereo).toBe(true);
	expect(() => renderProject(parseProjectKdl(song(MOVES)), SR)).toThrow("only the Rust engine");
	const { issues } = checkProject(parse(song(MOVES, '"sf2"')));
	expect(issues.map((issue) => issue.message)).not.toContain("sf2 ignores bend, volume and vibrato lines");
});
