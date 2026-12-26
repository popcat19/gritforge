// Purpose: Check that songs which cannot render are rejected with the source token at fault. LLM-built.

import { afterAll, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getLocation, parse } from "@bgotink/kdl";
import { checkProject } from "./project-check.ts";
import { soundFontProblem } from "./soundfont-file.ts";
import { createTestSf2 } from "./test-sf2.ts";

const dir = mkdtempSync(join(tmpdir(), "gritforge-check-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const header = "gritforge-project version=1 tempo=120\n";
const pattern = "pattern length=960 { note start=0 length=480 pitch=60; }";
const chip = `${header}track { voice "beepbox-chip"; ${pattern}; }`;

function check(text: string, stereo = false) {
	const { issues, ...rest } = checkProject(parse(text, { storeLocations: true }), {
		stereo,
		soundFontProblem: (spec) => soundFontProblem(spec, dir),
	});
	const found = issues.map(({ element, message, severity }) => {
		const at = element && getLocation(element);
		return { message, severity, token: at && text.slice(at.start.offset, at.end.offset) };
	});
	return { ...rest, issues: found };
}

test("a mono-only voice warns in mono and fails in stereo, whether forced or implied", () => {
	const issue = { token: '"beepbox-chip"', message: expect.stringContaining("stereo") };
	expect(check(chip)).toMatchObject({ stereo: false, issues: [{ ...issue, severity: 2 }] });
	expect(check(chip, true)).toMatchObject({ stereo: true, issues: [{ ...issue, severity: 1 }] });
	const panned = chip.replace("track {", "track pan=0.5 {");
	expect(check(panned)).toMatchObject({ stereo: true, issues: [{ ...issue, severity: 1 }] });
	expect(check(chip.replace("beepbox-chip", "sine"), true).issues).toEqual([]);
});

for (const [name, text, token] of [
	["zero tempo", chip.replace("tempo=120", "tempo=0"), "0"],
	["negative tempo", chip.replace("tempo=120", "tempo=-5"), "-5"],
	["infinite pitch", chip.replace("pitch=60", "pitch=#inf"), "#inf"],
	["non-number gain", chip.replace("track {", "track gain=#nan {"), "#nan"],
	["infinite clip note", `${chip}\nclip "a" length=960 { note start=#inf length=1 pitch=60; }`, "#inf"],
] as const) {
	test(`reject ${name}`, () => {
		expect(check(text).issues).toContainEqual(expect.objectContaining({ severity: 1, token }));
	});
}

test("a Rust-only voice renders in stereo and warns about ignored note fades", () => {
	const kick = chip.replace("beepbox-chip", "kick");
	expect(check(kick)).toMatchObject({ stereo: true, issues: [] });
	const faded = kick.replace("pitch=60", "pitch=60 attackMs=5");
	expect(check(faded).issues).toEqual([
		{ token: '"kick"', message: "kick ignores note attackMs and releaseMs", severity: 2 },
	]);
	const mixed = check(`${kick}\n` + chip.slice(header.length));
	expect(mixed.issues).toMatchObject([{ token: '"beepbox-chip"', severity: 1 }]);
});

test("SoundFont files are checked for presence and hash, only when the song loads them", () => {
	const bytes = createTestSf2();
	writeFileSync(join(dir, "ok.sf2"), bytes);
	const digest = createHash("sha256").update(bytes).digest("hex");
	const song = (props: string) => `${header}soundfont "gm" ${props}\ntrack soundfont="gm" { voice "sf2"; ${pattern}; }`;
	expect(check(song(`path="ok.sf2" sha256="${digest}"`)).issues).toEqual([]);
	expect(check(song('path="ok.sf2"')).issues).toEqual([]);
	expect(check(song('path="lost.sf2"')).issues).toMatchObject([{ severity: 1, token: '"lost.sf2"' }]);
	expect(check(song('path="."')).issues).toMatchObject([{ severity: 1, token: '"."' }]);
	const wrong = "0".repeat(64);
	expect(check(song(`path="ok.sf2" sha256="${wrong}"`)).issues).toMatchObject([
		{ severity: 1, token: `"${wrong}"`, message: expect.stringContaining(digest) },
	]);

	const unused = `${header}soundfont "gm" path="lost.sf2"\ntrack { voice "sine"; ${pattern}; }`;
	expect(check(unused).issues).toEqual([]);
	expect(check(unused, true).issues).toHaveLength(1);
});

test("a replaced SoundFont is hashed again", () => {
	const path = "swap.sf2";
	const sha256 = createHash("sha256").update("one").digest("hex");
	writeFileSync(join(dir, path), "one");
	expect(soundFontProblem({ path, sha256 }, dir)).toBeUndefined();
	writeFileSync(join(dir, path), "three");
	expect(soundFontProblem({ path, sha256 }, dir)?.key).toBe("sha256");
});

function cli(text: string, ...flags: string[]) {
	const song = join(dir, "song.kdl");
	writeFileSync(song, text);
	const run = Bun.spawnSync(["bun", join(import.meta.dir, "render-project-cli.ts"), ...flags, song]);
	return { code: run.exitCode, err: run.stderr.toString(), out: run.stdout.toString() };
}

test("check reports file, line and column, and exits nonzero only on errors", async () => {
	expect(cli(chip, "--check")).toMatchObject({ code: 0, err: expect.stringContaining("song.kdl:2:15: warning:") });
	expect(cli(chip, "--check", "--stereo")).toMatchObject({
		code: 1,
		err: expect.stringContaining("song.kdl:2:15: error:"),
	});
	expect(cli(`${header}track {`, "--check")).toMatchObject({
		code: 1,
		err: expect.stringMatching(/song\.kdl:2:\d+: error:/),
	});
	writeFileSync(join(dir, "bad.sf2"), "not a soundfont");
	const bad = `${header}soundfont "gm" path="bad.sf2"\ntrack soundfont="gm" { voice "sf2"; ${pattern}; }`;
	expect(cli(bad, "--check")).toMatchObject({ code: 1, err: expect.stringContaining("failed to parse soundfont") });
	expect([...new Bun.Glob("*.wav").scanSync(dir)]).toEqual([]);
});
