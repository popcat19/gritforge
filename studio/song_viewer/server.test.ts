// Purpose: check who may edit songs through the viewer, undo, and saves made elsewhere. LLM-built.

import { afterAll, expect, test } from "bun:test";
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type EditAnswer, serve, type SongAnswer } from "./server.ts";

const dir = mkdtempSync(join(tmpdir(), "gritforge-edit-"));
const file = join(dir, "song.kdl"), demo = join(import.meta.dir, "../../demo-fm4.kdl");
copyFileSync(demo, file);
const original = readFileSync(demo, "utf8");
const open = serve([file], "127.0.0.1", 0, true), closed = serve([file], "127.0.0.1", 0);
afterAll(async () => {
	await open.stop();
	await closed.stop();
	rmSync(dir, { recursive: true });
});

const get = async (url = open.url) => (await (await fetch(`${url}songs/song`)).json()) as SongAnswer;
const post = (body: unknown, headers: Record<string, string> = {}, url = open.url) =>
	fetch(`${url}songs/song/edits`, {
		method: "POST",
		headers: { "content-type": "application/json", origin: new URL(url).origin, ...headers },
		body: JSON.stringify(body),
	});
const send = async (edit: unknown) => post({ version: (await get()).version, edit });
const move = { kind: "move", track: 0, place: 0, at: 3840 };

test("only its own page can edit, and only when allowed", async () => {
	const { version } = await get();
	expect((await get(closed.url)).edits).toBeUndefined();
	expect((await post({ version, edit: move }, {}, closed.url)).status).toBe(403);
	for (const headers of <Record<string, string>[]>[{ origin: "http://evil.example" }, { origin: "null" }, { "content-type": "text/plain" }]) {
		expect((await post({ version, edit: move }, headers)).status).toBe(403);
	}
	expect(readFileSync(file, "utf8")).toBe(original);
});

test("an edit saves the file, and undo and redo go back and forth", async () => {
	const { answer, place } = (await (await send(move)).json()) as EditAnswer;
	const changed = original.replace('place clip="pluck" at=0', 'place clip="pluck" at=3840');
	expect(place).toBe(0);
	expect(answer.edits).toEqual({ undo: 1, redo: 0 });
	expect(answer.picture!.tracks[0]!.blocks[0]!.at).toBe(3840);
	expect(readFileSync(file, "utf8")).toBe(changed);
	expect((await send("undo")).status).toBe(200);
	expect(readFileSync(file, "utf8")).toBe(original);
	expect((await get()).edits).toEqual({ undo: 0, redo: 1 });
	expect((await send("redo")).status).toBe(200);
	expect(readFileSync(file, "utf8")).toBe(changed);
	expect((await send("undo")).status).toBe(200);
	expect((await send("undo")).status).toBe(409);
	expect(readdirSync(dir)).toEqual(["song.kdl"]);
});

test("the parts of one drag are undone as one, and the next drag on its own", async () => {
	const turn = (value: number, turn: number) => send({ kind: "knob", track: 0, part: "track", id: "gain", value, turn });
	for (const [value, drag] of [[0.9, 1], [0.8, 1], [0.7, 2], [0.6, 2]] as const) expect((await turn(value, drag)).status).toBe(200);
	expect((await get()).edits).toEqual({ undo: 2, redo: 0 });
	await send("undo");
	expect(readFileSync(file, "utf8")).toContain("gain=0.8");
	// After an undo the same drag starts a step of its own.
	await turn(0.5, 2);
	expect((await get()).edits).toEqual({ undo: 2, redo: 0 });
	await send("undo");
	await send("undo");
	expect(readFileSync(file, "utf8")).toBe(original);
});

test("a save from an editor is never written over", async () => {
	const { version } = await get();
	expect((await send(move)).status).toBe(200);
	expect((await post({ version, edit: move })).status).toBe(409);
	const mine = original.replace("tempo=150", "tempo=151");
	writeFileSync(file, mine);
	expect((await post({ version: version + 1, edit: "undo" })).status).toBe(409);
	expect((await get()).edits).toEqual({ undo: 0, redo: 0 });
	expect(readFileSync(file, "utf8")).toBe(mine);
	const broken = original.replace("tempo=150", "tempo=0");
	writeFileSync(file, broken);
	expect((await send(move)).status).toBe(409);
	expect(readFileSync(file, "utf8")).toBe(broken);
	writeFileSync(file, original);
});

test("a linked song stays a link", async () => {
	const links = mkdtempSync(join(tmpdir(), "gritforge-link-"));
	symlinkSync(file, join(links, "song.kdl"));
	const server = serve([join(links, "song.kdl")], "127.0.0.1", 0, true);
	const { version } = await get(server.url);
	expect((await post({ version, edit: move }, {}, server.url)).status).toBe(200);
	expect(readFileSync(file, "utf8")).toContain('place clip="pluck" at=3840');
	expect(readdirSync(links, { withFileTypes: true })[0]!.isSymbolicLink()).toBe(true);
	await server.stop();
	rmSync(links, { recursive: true });
	writeFileSync(file, original);
});

test("every page hears of a save, also when a request finds it first", async () => {
	await get();
	const reader = (await fetch(`${open.url}saves`)).body!.getReader(), decoder = new TextDecoder();
	await reader.read();
	writeFileSync(file, `${readFileSync(file, "utf8")}\n`);
	// Right after the save, so before the folder is looked at again.
	await get();
	const late = Bun.sleep(1000).then(() => "nothing");
	const news = (async () => {
		for (;;) {
			const { value, done } = await reader.read();
			if (done) return "closed";
			const text = decoder.decode(value);
			if (text.includes("data:")) return text.trim();
		}
	})();
	expect(await Promise.race([news, late])).toBe('data: "song"');
	await reader.cancel();
});

test("the ending of a song is served for the version on screen only", async () => {
	const { version } = await get(), ending = await fetch(`${open.url}songs/song/ending/${version}`);
	expect(ending.status).toBe(200);
	const size = (await ending.arrayBuffer()).byteLength;
	expect(size).toBeGreaterThan(0);
	expect(size % 4).toBe(0);
	expect((await fetch(`${open.url}songs/song/ending/${version + 1}`)).status).toBe(404);
	expect((await fetch(`${open.url}songs/other/ending/1`)).status).toBe(404);
});
