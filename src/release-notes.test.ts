// Purpose: check that a cut song lets held notes go, forgets later ones and rings out. LLM-built.

import { expect, test } from "bun:test";
import { renderProjectWasmStereo } from "./dsp-wasm.ts";
import "./modules/load-voices.ts";
import { ticksToSeconds } from "./kernel.ts";
import { parseProjectKdl } from "./project-kdl.ts";
import { releaseNotes } from "./release-notes.ts";
import { readEngine } from "./song-file.ts";

const song = parseProjectKdl(`gritforge-project version=1 tempo=120
clip "a" length=3840 {
    note start=0 length=240 pitch=50
    note start=960 length=1920 pitch=60 releaseMs=200
    note start=2400 length=480 pitch=72
}
track { voice "sine"; place clip="a" at=3840; }`);

test("held notes are let go at the cut and later ones are gone", () => {
	const { project, lead } = releaseNotes(song, 3840 + 1920, 480, 1920);
	expect(lead).toBe(960);
	expect(project.tracks[0]!.pattern).toEqual({ length: 2880, notes: [{ start: 0, length: 960 + 384, pitch: 60, releaseMs: 200 }] });
	expect(project.tracks[0]!.placements).toBeUndefined();
	expect(releaseNotes(song, 3840, 9999, 960)).toMatchObject({ lead: 3840, project: { tracks: [{ pattern: { notes: [] } }] } });
});

test("the sound goes on from the cut and fades like a released note", async () => {
	const { project, lead } = releaseNotes(song, 3840 + 1920, 480, 1920);
	const { left } = await renderProjectWasmStereo(readEngine(), project, 48000), at = ticksToSeconds(lead, 960, 120);
	const peak = (from: number, to: number) => left.subarray((at + from) * 48000, (at + to) * 48000).reduce((a, b) => Math.max(a, Math.abs(b)), 0);
	const held = peak(-0.05, 0);
	expect(held).toBeGreaterThan(0.02);
	expect(peak(0, 0.02)).toBeGreaterThan(held * 0.8);
	expect(peak(0.1, 0.12)).toBeLessThan(peak(0, 0.02));
	expect(peak(0.25, 0.9)).toBeLessThan(held / 1000);
});
