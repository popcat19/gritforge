// Purpose: check that MIDI files become notes with the timing, level and bends a General MIDI synth would play. LLM-built.

import { expect, test } from "bun:test";
import { formatProjectKdl, parseProjectKdl } from "../../project-kdl.ts";
import { resolveTrackPattern } from "../../project.ts";
import { importMidi } from "./import.ts";

const u32 = (v: number) => [v >>> 24, (v >> 16) & 255, (v >> 8) & 255, v & 255];
const track = (...bytes: number[]) => [...Buffer.from("MTrk"), ...u32(bytes.length + 4), ...bytes, 0, 0xff, 0x2f, 0];
/** 96 steps per quarter note. */
const file = (...tracks: number[][]) => Uint8Array.from([...Buffer.from("MThd"), ...u32(6), 0, 1, 0, tracks.length, 0, 96, ...tracks.flat()]);
const load = (...tracks: number[][]) => {
	const { project, problems } = importMidi(file(...tracks), "gm.sf2");
	return { project, problems, notes: project.tracks.map((t) => resolveTrackPattern(project, t).notes) };
};
const cc = (id: number, value: number) => [0, 0xb0, id, value];

test("notes keep their time, also with a repeated status byte", () => {
	const { project, notes } = load(track(0, 0xff, 3, 4, ...Buffer.from("Lead"), 0, 0xc0, 80, 0, 0x90, 60, 127, 48, 60, 0, 48, 62, 127, 96, 62, 0));
	expect(project.tracks[0]).toMatchObject({ name: "Lead", voice: { moduleId: "sf2", params: { bank: 0, preset: 80, channel: 0 } } });
	expect(notes[0]).toEqual([{ start: 0, length: 480, pitch: 60, velocity: 1 }, { start: 960, length: 960, pitch: 62, velocity: 1 }]);
	expect(parseProjectKdl(formatProjectKdl(project))).toEqual(project);
});

test("tempo changes keep the notes where they are heard", () => {
	// 120 BPM for one beat, then 60 BPM for four.
	const { project, notes, problems } = load(track(0, 0xff, 0x51, 3, 0x07, 0xa1, 0x20, 96, 0xff, 0x51, 3, 0x0f, 0x42, 0x40, 0, 0x90, 60, 100, 0x83, 0, 0x80, 60, 0));
	expect(project.tempo).toBe(60);
	expect(notes[0]).toMatchObject([{ start: 480, length: 3840 }]);
	expect(problems[0]).toContain("tempo changes");
});

test("volume is squared, and moves during a note", () => {
	const { project, notes } = load(track(...cc(7, 50), 0, 0x90, 60, 127, 96, 0xb0, 7, 25, 96, 0x80, 60, 0));
	expect(project.tracks[0]!.gain).toBe(0.25);
	expect(notes[0]![0]!.volume).toEqual([{ at: 0, to: 1 }, { at: 960, to: 1 }, { at: 960, to: 0.25 }]);
});

test("bends use the range the file asks for", () => {
	const { notes } = load(track(...cc(101, 0), ...cc(100, 0), ...cc(6, 12), 0, 0xe0, 0, 0, 0, 0x90, 60, 127, 96, 0x80, 60, 0));
	expect(notes[0]![0]!.bend).toEqual([{ at: 0, to: -12 }]);
});

test("the pedal holds notes until it is lifted or the key is hit again", () => {
	const { notes } = load(track(...cc(64, 127), 0, 0x90, 60, 127, 0, 0x90, 64, 127, 48, 0x80, 60, 0, 0, 0x80, 64, 0, 48, 0x90, 60, 127, 48, 0x80, 60, 0, 48, 0xb0, 64, 0));
	expect(notes[0]!.map((n) => [n.start, n.length, n.pitch])).toEqual([[0, 960, 60], [0, 1920, 64], [960, 960, 60]]);
});

test("channel 10 plays drums, and pans become tracks", () => {
	const { project } = load(track(0, 0x99, 36, 127, 48, 0x89, 36, 0), track(...cc(10, 0), 0, 0x90, 60, 127, 48, 0x80, 60, 0, ...cc(10, 127), 0, 0x90, 60, 127, 48, 0x80, 60, 0));
	expect(project.tracks.map((t) => [t.name, t.pan, t.voice.params.channel])).toEqual([["drums", 0, 9], ["channel 1", -1, 0], ["channel 1 2", 1, 0]]);
});

test("broken files say what is wrong", () => {
	expect(() => importMidi(Uint8Array.from([1, 2, 3]), "gm.sf2")).toThrow("not a MIDI file");
	expect(() => load(track().slice(0, 8).concat([0, 0x90]))).toThrow("cut off");
});
