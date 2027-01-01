// Purpose: check that the first seconds of a song are kept, and made again once it changes, and that its ending is what really rings. LLM-built.

import { afterAll, expect, test } from "bun:test";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLiveSong } from "../../src/live-song.ts";
import { openSong, readEngine } from "../../src/song-file.ts";
import { START_RATE } from "./song-stream.ts";
import { createStarts } from "./starts.ts";

const dir = mkdtempSync(join(tmpdir(), "gritforge-starts-")), file = join(dir, "song.kdl");
copyFileSync(join(import.meta.dir, "../../demo-fm4.kdl"), file);
const starts = createStarts(2);
afterAll(() => {
	starts.stop();
	rmSync(dir, { recursive: true });
});

test("the first seconds outlive the open song, and are the same as when asked for", async () => {
	await starts.prepare(file, 1);
	const kept = await starts.piece(file, 1, 0), fresh = createStarts();
	expect(kept!.some((byte) => byte !== 0)).toBe(true);
	expect(await fresh.piece(file, 1, 0)).toEqual(kept!);
	fresh.stop();
	expect((await starts.piece(file, 1, 2))!.length).toBe(kept!.length);
});

test("a saved song is not heard as it was before", async () => {
	const before = await starts.piece(file, 1, 0);
	writeFileSync(file, readFileSync(file, "utf8").replace(/tempo=\d+/, "tempo=77"));
	await starts.open(file, 2);
	const after = await starts.piece(file, 2, 0);
	expect(after).toBeDefined();
	expect(after).not.toEqual(before);
});

/** What the song sounds like after its end, from one render that starts at the beginning. */
async function ringOf(path: string) {
	const after = 8 * START_RATE, live = await createLiveSong(openSong(path).song!, readEngine, START_RATE, 480, after), rest = [];
	for (let at = 0; at < live.totalSamples + after; at += 480) {
		const { left, right } = live.render(at, 480);
		for (let i = 0; i < 480; i++) if (at + i >= live.totalSamples && rest.length < 2 * after) rest.push(left[i]! * 32767, right[i]! * 32767);
	}
	return [...Int16Array.from(rest)];
}
const pairsOf = (bytes: Uint8Array<ArrayBuffer>) => [...new Int16Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 2)];
const noteSong = (voice: string, effects: string) =>
	`gritforge-project version=1 tempo=120\n\ntrack pan=0.3 {\n    voice "${voice}"\n${effects}    pattern length=3840 {\n        note start=0 length=480 pitch=50\n        note start=3360 length=480 pitch=69\n    }\n}\n`;

test("an ending is what a render from the start plays after the end, until it is silent", async () => {
	for (const text of [readFileSync(join(import.meta.dir, "../../demo-fm4.kdl"), "utf8"), noteSong("fm4", '    effect "echo" beats=3 repeat=0.5\n'), noteSong("fm4", "    eq { low-pass hz=90 resonance=20; }\n")]) {
		const path = join(dir, "ending.kdl");
		writeFileSync(path, text);
		const fresh = createStarts(), made = pairsOf((await fresh.piece(path, 1, "ending"))!), ring = await ringOf(path);
		fresh.stop();
		expect(made.length).toBeGreaterThan(1000);
		const same = Math.min(made.length, 2 * 7.5 * START_RATE);
		expect(made.slice(0, same)).toEqual(ring.slice(0, same));
		expect(ring.slice(made.length).every((v) => Math.abs(v) < 10)).toBe(true);
	}
});

test("an ending is empty when nothing rings, and fades when it never stops", async () => {
	const path = join(dir, "edges.kdl"), fresh = createStarts();
	writeFileSync(path, noteSong("sine", ""));
	expect((await fresh.piece(path, 1, "ending"))!.length).toBe(0);
	writeFileSync(path, noteSong("sine", '    effect "echo" beats=0.5 level=1 repeat=0.95 highs=1\n'));
	const long = pairsOf((await fresh.piece(path, 2, "ending"))!), loudest = (from: number, to: number) => Math.max(...long.slice(2 * from * START_RATE, 2 * to * START_RATE).map(Math.abs));
	fresh.stop();
	expect(long.length).toBeLessThanOrEqual(16 * START_RATE);
	expect(loudest(7, 7.5)).toBeGreaterThan(1000);
	expect(Math.abs(long.at(-1)!)).toBeLessThan(20);
});

test("a second is made while an ending still is, and an ending outlives the open song", async () => {
	const path = join(dir, "long.kdl");
	writeFileSync(path, noteSong("fm4", '    effect "echo"\n').replace("length=3840", "length=960000"));
	const fresh = createStarts(1), order: string[] = [];
	await fresh.open(path, 1);
	const ending = fresh.piece(path, 1, "ending").then((bytes) => (order.push("ending"), bytes));
	await fresh.piece(path, 1, 5).then(() => order.push("second"));
	const first = await ending, again = performance.now();
	expect(order).toEqual(["second", "ending"]);
	expect(await fresh.piece(path, 1, "ending")).toBe(first);
	expect(performance.now() - again).toBeLessThan(20);
	fresh.stop();
});
