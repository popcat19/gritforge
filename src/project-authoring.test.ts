// Purpose: Check song completions and diagnostics against real KDL cursor positions. LLM-built.

import { expect, test } from "bun:test";
import { diagnostics } from "authoring-kit/diagnostics";
import { cursorAt, positionAt } from "authoring-kit/source";
import { effectModules, voiceModules } from "./modules/registry.ts";
import { projectProvider } from "./project-authoring.ts";

const header = "gritforge-project version=1 tempo=120\n";
const uri = "file:///song.kdl";
const issues = (text: string) => diagnostics(text, projectProvider.diagnose, uri);

function complete(marked: string) {
	const offset = marked.indexOf("|");
	const text = marked.replace("|", "");
	const hit = cursorAt(text, offset);
	if (!hit) throw new Error(`No cursor for ${marked}`);
	return projectProvider.complete({ text, uri, document: hit.document }, hit.cursor);
}

const labels = (marked: string) => complete(marked).map((item) => item.label);

test("follow the project hierarchy, including unclosed tracks and opaque extensions", () => {
	expect(labels("gri|")).toEqual(["gritforge-project"]);
	expect(labels(`${header}|`)).toEqual(["soundfont", "sample", "clip", "track"]);
	expect(labels(`${header}track { |`)).toEqual(["voice", "eq", "effect", "pattern", "place"]);
	expect(labels(`${header}track { eq { |`)).toEqual(["low-pass", "high-pass", "peak"]);
	expect(labels(`${header}track { eq { peak |`)).toEqual(["hz", "db"]);
	expect(labels(`${header}track { voice sine; place clip=a at=0; |`)).toEqual(["eq", "effect", "place"]);
	expect(labels(`${header}track { effect |`)).toEqual(effectModules.map((m) => m.id));
	expect(labels(`${header}track { effect "echo" beats=1 |`)).toEqual(["level", "repeat", "highs"]);
	expect(labels(`${header}track { pattern length=960 { no|`)).toEqual(["note"]);
	expect(labels(`${header}clip riff length=960 { note pitch=60 |`)).toContain("attackMs");
	expect(labels(`${header}clip riff length=960 { note pitch=60 |`)).not.toContain("pitch");
	expect(labels(`${header}clip riff length=960 { note reverse=|`)).toEqual(["#true", "#false"]);
	expect(labels(`${header}plugin { track { voice |`)).toEqual([]);
	expect(labels(`${header}track "g|rand piano" {}`)).toEqual([]);
	expect(labels(`${header}clip l|ead length=1 {}`)).toEqual([]);
	expect(labels(`${header}soundfont p|iano`)).toEqual([]);
	expect(labels(`${header}track g|`)).toEqual(["gain"]);
	expect(labels("schema 1\nseedling action { | ")).toEqual([]);
	expect(issues("schema 1\nseedling action {}\n")).toEqual([]);
});

test("complete voice ids and only unused parameters for the selected instrument", () => {
	const voice = `${header}track { voice `;
	expect(labels(`${voice}|`)).toEqual([...voiceModules.map((m) => m.id), "sf2"]);
	expect(complete(`${voice}"sa|`)).toMatchObject([{ label: "saw-lead", insertText: '"saw-lead"' }]);
	expect(labels(`${voice}"fm" |`)).toEqual(["carrierRatio", "modRatio", "modIndex"]);
	expect(labels(`${voice}"saw-lead" layers=2 |`)).toEqual(["spreadCents", "drive"]);
	expect(complete(`${voice}"saw-lead" dr|`)).toMatchObject([
		{ label: "drive", insertText: "drive=4", detail: expect.stringContaining("0.1") },
	]);
	expect(complete(`${voice}"saw-lead" dr|vie=6`)[0].insertText).toBe("drive");
	expect(labels(`${voice}"saw-lead" drive=|`)).toEqual(["4"]);
	expect(labels(`${voice}"sf2" |`)).toEqual(["bank", "preset", "channel"]);
	expect(labels(`${voice}"sine" |`)).toEqual([]);
});

test("quote only in-file references of the right kind, including forward references", () => {
	const defs = '\nclip "bass line" length=960\nsoundfont "bank" path="local.sf2"';
	expect(complete(`${header}track { place clip="ba|" at=0; }${defs}`)).toEqual([
		{ label: "bass line", insertText: '"bass line"' },
	]);
	expect(labels(`${header}track soundfont=| {}${defs}`)).toEqual(["bank"]);
});

test("diagnostics highlight original UTF-16 keys and values, warn on normalization and clear on repair", () => {
	const source = (voice: string) => `${header}track "𝄞" { voice ${voice}; pattern length=960 {}; }`;
	for (const [voice, token, message, severity] of [
		['"invalid"', '"invalid"', "no sound named invalid", 2],
		['"saw-lead" drvie=4', "drvie", "unknown param", 1],
		['"saw-lead" layers=12', "12", "8", 2],
		['"saw-lead" layers=3.7', "3.7", "4", 2],
		['"sf2"', '"sf2"', "soundfont", 1],
		['"saw-lead" drive="loud"', '"loud"', "must be a number", 1],
	] as const) {
		const text = source(voice);
		const start = text.lastIndexOf(token);
		expect(issues(text)).toMatchObject([
			{
				severity,
				message: expect.stringContaining(message),
				range: { start: positionAt(text, start), end: positionAt(text, start + token.length) },
			},
		]);
	}
	expect(issues(source('"saw-lead" drive='))).not.toHaveLength(0);
	expect(issues(source('"saw-lead" drive=6.75'))).toEqual([]);
});

test("all shipped songs validate without loading external audio", async () => {
	for (const name of ["demo-project", "demo-beepbox-chip", "demo-fm-pluck", "demo-kick", "demo-fm4", "first-beat"]) {
		const text = await Bun.file(new URL(`../${name}.kdl`, import.meta.url)).text();
		expect(issues(text).filter((issue) => issue.severity === 1)).toEqual([]);
	}
});
