// Purpose: check that what rings after a song's end can be played on, and is the same as in a full render. LLM-built.

import { expect, test } from "bun:test";
import { createWasmRenderer } from "./dsp-wasm.ts";
import { createLiveSong } from "./live-song.ts";
import { parseProjectKdl } from "./project-kdl.ts";
import { createBlockRenderer } from "./render-project.ts";
import { readEngine, type Song } from "./song-file.ts";
import { createTestSf2 } from "./test-sf2.ts";

const SR = 48000, BLOCK = 256, AFTER = SR;
const head = `gritforge-project version=1 tempo=120\n\nsoundfont "gm" path="x.sf2" sha256="${"a".repeat(64)}"\n`;
/** One beat, which is 24,000 samples, with a note up to its end. */
const track = (voice: string, more = "") => `track pan=0 ${voice === "sf2" ? 'soundfont="gm" ' : ""}{\n    voice "${voice}"\n${more}    pattern length=960 {\n        note start=480 length=480 pitch=69\n    }\n}\n`;
const songOf = (text: string, stereo = true): Song => ({ project: parseProjectKdl(head + text), stereo, soundfonts: stereo ? { gm: createTestSf2() } : {}, samples: {} });
const songs = { patch: track("fm4"), echo: track("sine", '    effect "echo" beats=0.25\n'), eq: track("fm4", "    eq { low-pass hz=300 resonance=4; }\n"), soundfont: track("sf2") };

async function play(song: Song, from: number, after = AFTER) {
	const live = await createLiveSong(song, readEngine, SR, BLOCK, after), end = live.totalSamples + after, out = new Float32Array(end - from);
	for (let at = from; at < end; at += BLOCK) out.set(live.render(at, Math.min(BLOCK, end - at)).left.subarray(0, Math.min(BLOCK, end - at)), at - from);
	return { out, total: live.totalSamples };
}

for (const [name, text] of Object.entries(songs)) {
	test(`${name}: time after the end changes nothing before it, and is silent unless asked for`, async () => {
		const plain = await play(songOf(text), 0, 0), { out, total } = await play(songOf(text), 0);
		expect(total).toBe(24000);
		expect(plain.total).toBe(total);
		expect(out.subarray(0, total)).toEqual(plain.out);
		const stopped = await createWasmRenderer(readEngine(), songOf(text).project, SR, BLOCK, { gm: createTestSf2() });
		stopped.process(total, BLOCK);
		if (name === "patch" || name === "soundfont") expect(stopped.outL.every((v) => v === 0)).toBe(true);
	});
}

test("what rings after the end is heard", async () => {
	for (const text of [songs.patch, songs.echo, songs.soundfont]) {
		const { out, total } = await play(songOf(text), 0);
		expect(out.subarray(total).some((v) => Math.abs(v) > 0.001)).toBe(true);
	}
});

test("notes and SoundFonts sound the same after a jump to the end", async () => {
	for (const text of [songs.patch, songs.soundfont]) {
		const { out, total } = await play(songOf(text), 0);
		expect((await play(songOf(text), total)).out).toEqual(out.subarray(total));
	}
});

test("the TypeScript voices are silent after the end, which is not an error", () => {
	const { project } = songOf(track("sine"), false), mono = createBlockRenderer(project, SR, BLOCK, AFTER);
	expect(mono.totalSamples).toBe(24000);
	mono.process(23900, BLOCK);
	expect(mono.out.subarray(0, 90).some((v) => v !== 0)).toBe(true);
	expect(mono.out.subarray(100).every((v) => v === 0)).toBe(true);
});

test("a TypeScript voice plays a note past the end only when asked for", () => {
	const { project } = songOf(track("sine"), false);
	project.tracks[0]!.pattern!.notes[0]!.length = 960;
	const heard = (after?: number) => {
		const mono = createBlockRenderer(project, SR, BLOCK, after);
		mono.process(24000, BLOCK);
		return mono.out.some((v) => v !== 0);
	};
	expect([heard(), heard(AFTER)]).toEqual([false, true]);
});

test("a note that starts after the end is never heard, and one held past it is", async () => {
	const late = songs.patch.replace("    }\n}", "        note start=960 length=480 pitch=40 velocity=1\n    }\n}"), held = songs.patch.replace("length=480", "length=1440");
	const ending = async (text: string) => (await play(songOf(text), 24000)).out;
	expect(await ending(late)).toEqual(await ending(songs.patch));
	expect((await ending(held)).subarray(12000, 24000).some((v) => Math.abs(v) > 0.01)).toBe(true);
});
