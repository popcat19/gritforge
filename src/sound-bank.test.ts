// Purpose: check that sound banks the engine cannot read become ones it can, and that RMI songs play their own bank. LLM-built.

import { expect, test } from "bun:test";
import { BasicMIDI, SoundBankLoader } from "spessasynth_core";
import { renderProjectWasmStereo } from "./dsp-wasm.ts";
import { importMidi } from "./modules/midi/import.ts";
import type { Project } from "./project.ts";
import { readBank, readRmi } from "./sound-bank.ts";
import { readEngine } from "./song-file.ts";
import { createTestSf2 } from "./test-sf2.ts";

const buffer = (bytes: Uint8Array) => bytes.slice().buffer as ArrayBuffer;
const midi = Uint8Array.from([...Buffer.from("MThd"), 0, 0, 0, 6, 0, 0, 0, 1, 0, 96, ...Buffer.from("MTrk"), 0, 0, 0, 12, 0, 0x90, 69, 100, 96, 0x80, 69, 0, 0, 0xff, 0x2f, 0]);
async function peak(project: Project, bank: Uint8Array) {
	const fonts = Object.fromEntries(Object.keys(project.soundfonts!).map((id) => [id, bank]));
	const { left } = await renderProjectWasmStereo(readEngine(), project, 48000, fonts, 256, {});
	return left.reduce((a, b) => Math.max(a, Math.abs(b)), 0);
}

test("a bank the engine reads is kept byte for byte", async () => {
	const font = createTestSf2(), { bytes, changed, presets } = await readBank(font);
	expect(changed).toBe(false);
	expect(bytes).toBe(font);
	expect(presets).toEqual([{ bank: 0, program: 0, drums: false }]);
});

test("DLS banks and loops past the end become SF2 banks that sound", async () => {
	const project = importMidi(midi, "x.sf2").project, bank = SoundBankLoader.fromArrayBuffer(buffer(createTestSf2()));
	const plain = await peak(project, createTestSf2());
	const dls = await readBank(new Uint8Array(bank.writeDLS()));
	expect(dls.changed).toBe(true);
	expect(await peak(project, dls.bytes)).toBeGreaterThan(plain / 4);
	bank.instruments[0]!.zones[0]!.setGenerator(45, -9000);
	const fixed = await readBank(new Uint8Array(bank.writeSF2()));
	expect(fixed.changed).toBe(true);
	expect(await peak(project, fixed.bytes)).toBeGreaterThan(plain / 4);
});

test("an RMI song uses its own bank, and the shared one for sounds it lacks", async () => {
	const rmi = new Uint8Array(BasicMIDI.fromArrayBuffer(buffer(midi)).writeRMIDI(buffer(createTestSf2()), { correctBankOffset: false }));
	const { midi: song, bank, offset } = await readRmi(rmi);
	const own = { path: "own.sf2", offset, presets: bank!.presets };
	const { project } = importMidi(song, "gm.sf2", own);
	expect(project.soundfonts).toEqual({ own: { path: "own.sf2" } });
	expect(project.clips).toEqual(importMidi(midi, "gm.sf2").project.clips);
	expect(await peak(project, bank!.bytes)).toBeGreaterThan(0.01);
	expect(importMidi(song, "gm.sf2", { ...own, offset: 1 }).project.soundfonts).toEqual({ gm: { path: "gm.sf2" } });
	expect(importMidi(song, undefined, { ...own, offset: 1 }).project.soundfonts).toEqual({ own: { path: "own.sf2" } });
});
