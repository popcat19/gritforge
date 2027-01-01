// Purpose: check that dropped files become songs in their own folder, and nothing else is written. LLM-built.

import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createTestSf2 } from "../../src/test-sf2.ts";
import { wav16 } from "../../src/render.ts";
import { type CleanAnswer, type DropAnswer, type FilesAnswer, serve, type SongAnswer, type SongName } from "./server.ts";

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
	expect(song!).toEqual({ id: "Tune é", name: "Tune é" });
	expect(((await (await send("Tune é.kdl", text)).json()) as DropAnswer).song!.id).toBe("Tune é-2");
	expect(files()).toEqual(["Tune é-2.kdl", "Tune é.kdl"]);
	const list = (await (await fetch(`${open.url}songs`)).json()) as SongName[];
	expect(list.map((s) => s.id)).toEqual(["demo-fm4", "Tune é", "Tune é-2"]);
	const answer = (await (await fetch(`${open.url}songs/${encodeURIComponent(song!.id)}`)).json()) as SongAnswer;
	expect(answer.picture!.tracks.length).toBeGreaterThan(0);
});

test("a name cannot lead out of the folder", async () => {
	const { song } = (await (await send("../../out.kdl", text)).json()) as DropAnswer;
	expect(song!.name).not.toContain("/");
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

test("a sound bank is kept once, and plays the MIDI files that name it", async () => {
	const drop = async (name: string, body: Uint8Array) => (await (await send(name, new Uint8Array(body))).json()) as DropAnswer;
	const font = createTestSf2(), midi = Uint8Array.from([...Buffer.from("MThd"), 0, 0, 0, 6, 0, 0, 0, 1, 0, 96, ...Buffer.from("MTrk"), 0, 0, 0, 12, 0, 0x90, 60, 100, 96, 0x80, 60, 0, 0, 0xff, 0x2f, 0]);
	expect(await drop("tiny.sf2", font)).toEqual({ bank: "tiny.sf2", problems: [] });
	expect((await drop("tiny.sf2", font)).bank).toBe("tiny.sf2");
	// A path in the name is cut down to a file in the same folder.
	const played = await fetch(`${open.url}songs?name=note.mid&bank=${encodeURIComponent("../tiny.sf2")}`, { method: "POST", headers: { "content-type": "application/octet-stream", origin: new URL(open.url).origin }, body: midi });
	expect(((await played.json()) as DropAnswer).song!.id).toBe("note");
	expect(readFileSync(join(folder, "note.kdl"), "utf8")).toContain('soundfont "gm" path="tiny.sf2"');
	const listed = (await (await fetch(`${open.url}soundfonts`)).json()) as { name: string; size: number }[];
	expect(listed).toContainEqual({ name: "tiny.sf2", size: font.length });
});

test("songs, their recordings and unused SoundFonts leave in one batch, and come back", async () => {
	const ask = (body: object, headers: Record<string, string> = {}) => fetch(`${open.url}files`, { method: "POST", headers: { "content-type": "application/json", origin: new URL(open.url).origin, ...headers }, body: JSON.stringify(body) });
	const ids = async () => ((await (await fetch(`${open.url}songs`)).json()) as SongName[]).map((s) => s.id), before = files(), known = await ids();
	const listed = (await (await fetch(`${open.url}files`)).json()) as FilesAnswer;
	expect(listed.fonts["tiny.sf2"]).toEqual(["note"]);
	expect((await ask({ songs: ["loop"] }, { origin: "http://evil.example" })).status).toBe(403);
	expect((await ask({ songs: ["nobody"] })).status).toBe(409);
	expect((await ask({ fonts: ["tiny.sf2"] })).status).toBe(409);
	expect((await ask({ songs: ["note"], fonts: ["../in/tiny.sf2"] })).status).toBe(409);
	expect((await ask({ back: "../.." })).status).toBe(409);
	expect(files()).toEqual(before);

	const version = ((await (await fetch(`${open.url}songs/note`)).json()) as SongAnswer).version;
	const { batch } = (await (await ask({ songs: ["note", "loop"], fonts: ["tiny.sf2"] })).json()) as CleanAnswer;
	expect(files()).toEqual([...before.filter((f) => !/^(note|loop|tiny)\./.test(f)), "removed"].sort());
	expect(await ids()).toEqual(known.filter((id) => id !== "note" && id !== "loop"));
	expect((await fetch(`${open.url}songs/note`)).status).toBe(404);
	expect((await ask({ back: batch })).status).toBe(200);
	expect(files().filter((f) => f !== "removed")).toEqual(before);
	expect((await ids()).sort()).toEqual(known.toSorted());
	// Otherwise the kept sound of the old one would play.
	expect(((await (await fetch(`${open.url}songs/note`)).json()) as SongAnswer).version).toBeGreaterThan(version);
});

test("a batch does not come back over a newer file", async () => {
	const ask = (body: object) => fetch(`${open.url}files`, { method: "POST", headers: { "content-type": "application/json", origin: new URL(open.url).origin }, body: JSON.stringify(body) });
	const { batch } = (await (await ask({ songs: ["Tune é"] })).json()) as CleanAnswer;
	await send("Tune é.kdl", `${text}\n`);
	expect((await ask({ back: batch })).status).toBe(409);
	expect(readFileSync(join(folder, "Tune é.kdl"), "utf8")).toBe(`${text}\n`);
});

test("a bundled song leaves the list but keeps its file, also after a restart", async () => {
	const ask = (body: object) => fetch(`${open.url}files`, { method: "POST", headers: { "content-type": "application/json", origin: new URL(open.url).origin }, body: JSON.stringify(body) });
	const ids = async (url = open.url) => ((await (await fetch(`${url}songs`)).json()) as SongName[]).map((s) => s.id);
	const { batch } = (await (await ask({ songs: ["demo-fm4"] })).json()) as CleanAnswer;
	expect(await ids()).not.toContain("demo-fm4");
	expect(readFileSync(demo, "utf8")).toBe(text);
	const again = serve([demo], "127.0.0.1", 0, false, folder);
	try {
		expect(await ids(again.url)).not.toContain("demo-fm4");
	} finally {
		await again.stop();
	}
	expect((await ask({ back: batch })).status).toBe(200);
	expect(await ids()).toContain("demo-fm4");
	expect(((await (await fetch(`${open.url}songs/demo-fm4`)).json()) as SongAnswer).picture!.tracks.length).toBeGreaterThan(0);
});
