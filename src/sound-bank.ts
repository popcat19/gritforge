// Purpose: turn SF3, DLS and slightly broken SF2 sound banks into SF2 files the engine reads, and open RMI songs. LLM-built.

import { BasicMIDI, BasicSoundBank, SoundBankLoader } from "spessasynth_core";
import { readsSoundFont } from "./dsp-wasm.ts";
import { readEngine } from "./song-file.ts";

export const BANKS = [".sf2", ".sf3", ".dls"];
export type BankPreset = { bank: number; program: number; drums: boolean };
export type Bank = { bytes: Uint8Array; presets: BankPreset[]; changed: boolean };

/** Silence that SF2 files keep after every recording. */
const SPARE = 46;

const own = (bytes: Uint8Array) => bytes.slice().buffer as ArrayBuffer;

/** Keeps the bytes as they are when the engine can already read them. */
export async function readBank(bytes: Uint8Array): Promise<Bank> {
	// Compressed recordings come out silent before this.
	await BasicSoundBank.ready;
	const bank = SoundBankLoader.fromArrayBuffer(own(bytes)), engine = readEngine();
	const presets = bank.presets.map((p): BankPreset => ({ bank: p.bankMSB, program: p.program, drums: p.isGMGSDrum }));
	if (!presets.length) throw new Error("the sound bank has no instruments");
	if (await readsSoundFont(engine, bytes)) return { bytes, presets, changed: false };
	const broken = bank.samples.filter((s) => {
		s.getAudioData();
		return s["decodeFailed"];
	});
	if (broken.length) throw new Error(`${broken.length} recordings in the sound bank cannot be read`);
	repair(bank);
	const made = new Uint8Array(bank.writeSF2());
	if (!(await readsSoundFont(engine, made))) throw new Error("the engine cannot read this sound bank, even after repairs");
	return { bytes: made, presets, changed: true };
}

function repair(bank: BasicSoundBank) {
	// The engine turns the whole bank away for one place outside its recording.
	for (const sample of bank.samples) {
		const { sampleLength: length } = sample;
		if (sample.loopEnd <= length + SPARE && sample.loopStart <= length + SPARE) continue;
		sample.loopEnd = Math.min(sample.loopEnd, length);
		sample.loopStart = Math.min(sample.loopStart, sample.loopEnd);
	}
	for (const { zones, globalZone } of bank.instruments) for (const zone of zones) {
		const { sampleLength: length, loopStart, loopEnd } = zone.sample;
		for (const [fine, coarse, from] of [[0, 4, 0], [1, 12, length], [2, 45, loopStart], [3, 50, loopEnd]] as const) {
			const value = (type: typeof fine | typeof coarse) => zone.getGenerator(type, globalZone.getGenerator(type, 0));
			const at = from + value(fine) + 32768 * value(coarse);
			if (at >= 0 && at <= length + SPARE) continue;
			zone.setGenerator(fine, 0);
			zone.setGenerator(coarse, 0);
			}
	}
}

/** `offset` is what the song adds to a bank number to mean its own bank. */
export async function readRmi(bytes: Uint8Array): Promise<{ midi: Uint8Array; bank?: Bank; offset: number }> {
	const song = BasicMIDI.fromArrayBuffer(own(bytes));
	return { midi: new Uint8Array(song.writeMIDI()), bank: song.embeddedSoundBank && await readBank(new Uint8Array(song.embeddedSoundBank)), offset: song.bankOffset };
}
