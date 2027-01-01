// Purpose: check that the first seconds of a song are kept, and made again once it changes. LLM-built.

import { afterAll, expect, test } from "bun:test";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
