// Purpose: tests that sound folders are found, and that broken or clashing ones are left out with a reason. LLM-built.

import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findVoices, readManifests } from "./find-voices.ts";
import { instantiate } from "./voice-module.ts";

const roots: string[] = [];
afterEach(() => {
	for (const root of roots.splice(0)) rmSync(root, { recursive: true });
});

const knob = { id: "size", label: "Size", min: 0, max: 2, default: 1 };
const manifest = (id: string, extra = {}) => ({ id, description: "", params: [knob], ...extra });
const code = "export const create = (v) => () => v.size;";

function folders(files: Record<string, unknown>) {
	const root = mkdtempSync(join(tmpdir(), "gritforge-voices-"));
	roots.push(root);
	for (const [path, content] of Object.entries(files)) {
		mkdirSync(join(root, path, ".."), { recursive: true });
		writeFileSync(join(root, path), typeof content === "string" ? content : JSON.stringify(content));
	}
	return root;
}

test("a dropped-in folder plays with no other edit", async () => {
	const root = folders({ "b/voice.json": manifest("bee"), "b/voice.ts": code, "a/voice.json": manifest("ant"), "notes/x.md": "" });
	const { voices, problems } = await findVoices(root);
	expect(problems).toEqual([]);
	expect(voices.map((v) => v.id)).toEqual(["ant", "bee"]);
	expect(instantiate(voices[1]!, { size: 9 })(440, 0, 48000)).toBe(2);
});

test("a broken folder is left out and the others still load", async () => {
	const root = folders({
		"crash/voice.json": manifest("crash"),
		"crash/voice.ts": 'throw new Error("boom")',
		"empty/voice.json": manifest("empty"),
		"empty/voice.ts": "export const x = 1;",
		"half/voice.json": '{ "id": ',
		"ok/voice.json": manifest("ok"),
		"ok/voice.ts": code,
	});
	const { voices, problems } = await findVoices(root);
	expect(voices.map((v) => v.id)).toEqual(["ok"]);
	expect(problems.map(({ folder, id }) => [folder, id])).toEqual([["half", undefined], ["crash", "crash"], ["empty", "empty"]]);
	expect(problems[1]!.message).toBe("boom");
	expect(problems[2]!.message).toContain("must export create or patch");
});

test("two folders with one name are both left out", async () => {
	const root = folders({ "x/voice.json": manifest("same"), "y/voice.json": manifest("same"), "z/voice.json": manifest("other") });
	const { found, problems } = readManifests(root);
	expect(found.map((f) => f.manifest.id)).toEqual(["other"]);
	expect(problems.map((p) => p.message)).toEqual(["the name same is also used by y", "the name same is also used by x"]);
});

test("reading descriptions runs no module code", () => {
	const root = folders({ "a/voice.json": manifest("a"), "a/voice.ts": "globalThis.ranModuleCode = true;" });
	expect(readManifests(root).found).toHaveLength(1);
	expect("ranModuleCode" in globalThis).toBe(false);
});

for (const [reason, bad] of [
	["id must be", manifest("My Sound")],
	["taken by the engine", manifest("sf2")],
	["needs description", { id: "a", params: [] }],
	["unknown field colour", manifest("a", { colour: 1 })],
	["listed twice", manifest("a", { params: [knob, knob] })],
	["rising order", manifest("a", { params: [{ ...knob, default: 3 }] })],
	["rising order", manifest("a", { params: [{ ...knob, max: "2" }] })],
	["letters and digits", manifest("a", { params: [{ ...knob, id: "a b" }] })],
] as const) {
	test(`voice.json is refused: ${reason}, ${JSON.stringify(bad).length}`, () => {
		const { found, problems } = readManifests(folders({ "a/voice.json": bad }));
		expect(found).toEqual([]);
		expect(problems[0]!.message).toContain(reason);
	});
}
