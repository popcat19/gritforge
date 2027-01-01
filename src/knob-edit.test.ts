// Purpose: check that turning a knob changes one number and keeps comments, spacing and everything else. LLM-built.

import { expect, test } from "bun:test";
import { readKnobEdit, turnKnob } from "./knob-edit.ts";
import { type KnobPart, knobsOf } from "./knobs.ts";
import "./modules/load-voices.ts";
import { parseProjectKdl } from "./project-kdl.ts";

const notes = "pattern length=960 { note start=0 length=240 pitch=60; }";
const song = `gritforge-project version=1 tempo=120
track "Lead" gain=0.5 { // loud
    voice "fm-ratio"  modIndex=2.5 // bright
    effect "echo" beats=0.25; effect "echo"
    ${notes}
}
track { voice "no-such" x=1; ${notes}; }
`;
const turn = (track: number, part: KnobPart, id: string, value: number) => turnKnob(song, { kind: "knob", track, part, id, value }).text;

test("one number changes, or is added after the others", () => {
	expect(turn(0, "track", "gain", 0.8)).toBe(song.replace("gain=0.5", "gain=0.8"));
	expect(turn(0, "track", "pan", -0.25)).toBe(song.replace("gain=0.5", "gain=0.5 pan=-0.25"));
	expect(turn(0, "voice", "modIndex", 3)).toBe(song.replace("modIndex=2.5", "modIndex=3"));
	expect(turn(0, "voice", "modRatio", 1.5)).toBe(song.replace("modIndex=2.5", "modIndex=2.5 modRatio=1.5"));
	expect(turn(0, 1, "level", 0.1)).toBe(song.replace('; effect "echo"', '; effect "echo" level=0.1'));
	expect(turn(1, "track", "gain", 1e-7)).toBe(song.replace("track {", "track gain=1e-7 {"));
});

test("values stay in range, and a knob that stays put changes nothing", () => {
	expect(turn(0, "voice", "modIndex", 999)).toContain("modIndex=20 //");
	expect(turn(0, "voice", "modRatio", 3)).toBe(song);
	for (const [part, id] of [["voice", "nope"], [7, "level"], ["track", "name"]] as const) expect(() => turn(0, part, id, 1)).toThrow("no knob");
	expect(() => turn(9, "voice", "modIndex", 1)).toThrow("no track");
	for (const bad of [{}, { track: 0, part: "eq", id: "hz", value: 1 }, { track: 0, part: "voice", id: "modIndex", value: "1" }]) expect(() => readKnobEdit(bad)).toThrow();
});

test("knobs are listed in the order the sound passes them, and a missing sound has none", () => {
	const [lead, lost] = parseProjectKdl(song).tracks.map(knobsOf);
	expect(lead!.map(({ part, name }) => [part, name])).toEqual([["track", "Track"], ["voice", "fm-ratio"], [0, "echo"], [1, "echo"]]);
	expect(lead![1]!.knobs.map(({ id, value }) => [id, value])).toEqual([["carrierRatio", 1], ["modRatio", 3], ["modIndex", 2.5], ["modDecayMs", 120], ["modSustain", 0.1]]);
	expect(lost![1]).toEqual({ part: "voice", name: "no-such", knobs: [] });
});
