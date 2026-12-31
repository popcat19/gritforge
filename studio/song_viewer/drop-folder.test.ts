// Purpose: check that dropped files become songs in their own folder, and nothing else is written. LLM-built.

import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { wav16 } from "../../src/render.ts";
import { type DropAnswer, serve, type SongAnswer, type SongName } from "./server.ts";

const dir = mkdtempSync(join(tmpdir(), "gritforge-drop-")), folder = join(dir, "in");
const demo = join(import.meta.dir, "../../demo-fm4.kdl");
const open = serve([demo], "127.0.0.1", 0, false, folder), closed = serve([demo], "127.0.0.1", 0);
afterAll(async () => {
	await open.stop();
	await closed.stop();
	rmSync(dir, { recursive: true });
});
const send = (name: string, body: string | Uint8Array<ArrayBuffer>, headers: Record<string, string> = {}, url = open.url) =>
	fetch(`${url}songs?name=${encodeURIComponent(name)}`, { method: "POST", headers: { "content-type": "application/octet-stream", origin: new URL(url).origin, ...headers }, body });
const text = readFileSync(demo, "utf8");
const files = () => readdirSync(folder).sort();

test("only its own page can drop files, and only when a folder is given", async () => {
	expect((await send("a.kdl", text, {}, closed.url)).status).toBe(403);
	expect((await send("a.kdl", text, { origin: "http://evil.example" })).status).toBe(403);
	expect((await send("a.kdl", text, { "content-type": "text/plain" })).status).toBe(403);
	expect(files()).toEqual([]);
	expect((await fetch(`${closed.url}songs`)).headers.get("accept-post")).toBeNull();
});

test("a dropped song joins the list, and a second one keeps the first", async () => {
	const { song } = (await (await send("Tune é.kdl", text)).json()) as DropAnswer;
	expect(song).toEqual({ id: "Tune é", name: "Tune é" });
	expect(((await (await send("Tune é.kdl", text)).json()) as DropAnswer).song.id).toBe("Tune é-2");
	expect(files()).toEqual(["Tune é-2.kdl", "Tune é.kdl"]);
	const list = (await (await fetch(`${open.url}songs`)).json()) as SongName[];
	expect(list.map((s) => s.id)).toEqual(["demo-fm4", "Tune é", "Tune é-2"]);
	const answer = (await (await fetch(`${open.url}songs/${encodeURIComponent(song.id)}`)).json()) as SongAnswer;
	expect(answer.picture!.tracks.length).toBeGreaterThan(0);
});

test("a name cannot lead out of the folder", async () => {
	const { song } = (await (await send("../../out.kdl", text)).json()) as DropAnswer;
	expect(song.name).not.toContain("/");
	expect(existsSync(join(dir, "..", "out.kdl")) || existsSync(join(dir, "out.kdl"))).toBe(false);
});

test("a loop is kept beside its song, and broken files leave nothing", async () => {
	const before = files();
	for (const [name, body, says] of [["x.kdl", "nonsense {", ""], ["x.wav", "no", "RIFF"], ["x.json", "{}", "JukeBox"], ["x.mid", "no", "MIDI"], ["x.xm", "", "cannot open .xm"]] as const) {
		const response = await send(name, body);
		expect(response.status).toBe(422);
		expect(await response.text()).toContain(says);
	}
	expect(files()).toEqual(before);
	const loop = new Uint8Array(wav16(new Float32Array(88200).fill(0.1), 44100));
	const { problems } = (await (await send("loop.wav", loop)).json()) as DropAnswer;
	expect(problems[0]).toContain("BPM");
	expect(files()).toEqual([...before, "loop.kdl", "loop.wav"].sort());
	expect(((await (await fetch(`${open.url}songs/loop`)).json()) as SongAnswer).problems).toEqual([]);
});
