// Purpose: check that a sound saved from one song plays the same in another, and that nothing else there changes. LLM-built.

import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderProjectWasmStereo } from "./dsp-wasm.ts";
import { formatProjectKdl, parseProjectKdl } from "./project-kdl.ts";
import { findTrack, readSound, type Sound, soundOf, soundSong, useSound } from "./sound.ts";
import { readEngine } from "./song-file.ts";

const source = parseProjectKdl(`gritforge-project version=1 tempo=100
clip "late" length=3840 { note start=960 length=9999 pitch=40; }
track "Bass" gain=0.5 pan=-1 {
    voice "filter-bass" cutoffHz=700
    eq { low-pass hz=2000 resonance=2; peak hz=300 db=-6; }
    place clip="late" at=7680
    place clip="late" at=38400
}
track "bass" { voice "sine"; pattern length=960 { }; }
track "Lost" { voice "jukebox-harmonics"; pattern length=960 { }; }
track "Break" { voice "slices"; pattern length=960 { }; }
`);
const full: Sound = { voice: { moduleId: "saw-lead", params: { drive: 2 } }, eq: [{ type: "peak", hz: 300, db: -6 }], gain: 0.25 };
const plain: Sound = { voice: { moduleId: "sine", params: {} } };

const song = `gritforge-project version=1 tempo=120
// 🎵 mine
track "One" gain=0.7 pan=0.5 { // head
    voice   "sine" // the voice
    // above
    eq { // old
        high-pass hz=50
    }
    pattern length=960 { note start=0 length=960 pitch=60; } // notes
}
track { voice "sine"; pattern length=960 { note start=0 length=960 pitch=62; }; }
track "Three" pan=0 { voice "sine"; eq { peak hz=1 db=1 }; pattern length=960 { note start=0 length=960 pitch=64; }; }
`;

test("a track is found by number or name", () => {
	expect(findTrack(source, "3")).toBe(2);
	expect(findTrack(source, "lost")).toBe(2);
	expect(() => findTrack(source, "bass")).toThrow("several tracks");
	expect(() => findTrack(source, "9")).toThrow("no track");
});

test("a saved sound is a two-bar song with the sound and its first notes", () => {
	const saved = soundSong(source, 0, "deep");
	expect(saved.tempo).toBe(100);
	expect(saved.tracks[0]!.pattern).toEqual({ length: 7680, notes: [{ start: 960, length: 6720, pitch: 40 }] });
	expect(saved.tracks[0]!.pan).toBeUndefined();
	expect(readSound(formatProjectKdl(saved))).toEqual(soundOf(source.tracks[0]!));
	expect(soundSong(source, 1, "empty").tracks[0]!.pattern!.notes).toHaveLength(1);
});

test("silent tracks and sounds with files are refused", () => {
	expect(() => soundSong(source, 2, "x")).toThrow("silent");
	expect(() => soundSong(source, 3, "x")).toThrow("separate file");
	expect(() => readSound('gritforge-project version=1 tempo=1\ntrack { voice "sine" wat=1; pattern length=1 { }; }')).toThrow("unknown param wat");
});

test("using a sound changes only the voice, eq and gain", () => {
	expect(useSound(song, 0, full)).toBe(
		song.replace("gain=0.7", "gain=0.25").replace('voice   "sine"', 'voice "saw-lead" drive=2').replace("{ // old\n        high-pass hz=50\n", "{\n        peak hz=300 db=-6\n"),
	);
	expect(useSound(song, 0, plain)).toBe(
		song.replace("gain=0.7", "gain=1").replace('voice   "sine"', 'voice "sine"').replace("    eq { // old\n        high-pass hz=50\n    }\n", ""),
	);
	expect(useSound(song, 1, full)).toContain('track gain=0.25 { eq { peak hz=300 db=-6 }; voice "saw-lead" drive=2; pattern');
	expect(useSound(song, 1, plain)).toBe(song);
	expect(useSound(song, 2, plain)).toBe(song.replace("eq { peak hz=1 db=1 }; ", ""));
	expect(() => useSound(song, 3, plain)).toThrow("no track 4");
});

test("a new eq goes below the voice and its comment, with the line endings of the song", () => {
	const bare = useSound(song, 0, plain);
	const line = 'voice "sine" // the voice\n';
	expect(useSound(bare, 0, { ...plain, eq: full.eq })).toBe(bare.replace(line, `${line}    eq {\n        peak hz=300 db=-6\n    }\n`));
	const windows = song.replaceAll("\n", "\r\n");
	expect(useSound(windows, 0, full)).toBe(useSound(song, 0, full).replaceAll("\n", "\r\n"));
});

test("a sound plays the same in another song", async () => {
	const other = `gritforge-project version=1 tempo=100\ntrack "Lead" pan=-1 { voice "fm"; pattern length=7680 { note start=960 length=960 pitch=40; }; }\n`;
	const used = parseProjectKdl(useSound(other, 0, soundOf(source.tracks[0]!)));
	const direct = { ...source, clips: undefined, tracks: [{ ...source.tracks[0]!, placements: undefined, pattern: used.tracks[0]!.pattern }] };
	const [a, b] = await Promise.all([used, direct].map((p) => renderProjectWasmStereo(readEngine(), p, 44100)));
	expect(Math.max(...a!.left.slice(0, 80000).map(Math.abs))).toBeGreaterThan(0.01);
	expect(a!.left).toEqual(b!.left);
});

test("the command saves, refuses to overwrite, and keeps the old song", () => {
	const dir = mkdtempSync(join(tmpdir(), "gritforge-sound-"));
	const run = (...args: string[]) => {
		const { exitCode, stdout, stderr } = Bun.spawnSync(["bun", "src/sound-cli.ts", ...args], { env: { ...process.env, GRITFORGE_SOUNDS: join(dir, "sounds") } });
		return { exitCode, said: `${stdout}${stderr}` };
	};
	try {
		const from = join(dir, "from.kdl"), to = join(dir, "to.kdl");
		writeFileSync(from, formatProjectKdl(source));
		writeFileSync(to, song);
		expect(run("list").said).toContain("no saved sounds yet");
		expect(run("save", from, "1", "../deep").exitCode).toBe(1);
		expect(run("save", from, "1", "deep").exitCode).toBe(0);
		expect(run("save", from, "2", "deep").said).toContain("already saved");
		expect(run("list").said).toBe("deep\n");
		expect(run("use", "deeper", to, "One").said).toContain("no saved sound");
		expect(readFileSync(to, "utf8")).toBe(song);
		expect(run("use", "deep", to, "One").exitCode).toBe(0);
		expect(readFileSync(to, "utf8")).toBe(useSound(song, 0, soundOf(source.tracks[0]!)));
		expect(readFileSync(`${to}.bak`, "utf8")).toBe(song);
	} finally {
		rmSync(dir, { recursive: true });
	}
});
