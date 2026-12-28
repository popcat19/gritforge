#!/usr/bin/env bun
// Purpose: loop a song through the speakers and play edits as soon as the file is saved. Needs PipeWire's pw-cat. LLM-built.

import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, openSync, readFileSync, rmSync, watch, write } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { createWasmRenderer, hasWasmVoice } from "./dsp-wasm.ts";
import { findVoiceModule } from "./modules/registry.ts";
import { createLivePlayer, type LiveSong } from "./live-player.ts";
import { createBlockRenderer } from "./render-project.ts";
import { prepareRecordings } from "./ring-background.ts";
import { describeProblem, openSong, readEngine, type Song } from "./song-file.ts";

const SR = 48000;
const FRAMES = 512;
const SETTLE_MS = 30;

const path = process.argv[2];
if (!path || !existsSync(path)) {
	console.error(path ? `no such file: ${path}` : "usage: bun run play <song.kdl>");
	process.exit(1);
}

async function load({ project, stereo, soundfonts, samples }: Song): Promise<LiveSong> {
	const { tempo } = project;
	const ids = project.tracks.map((t) => t.voice.moduleId);
	if (ids.some((id) => findVoiceModule(id) && !hasWasmVoice(id))) {
		const mono = createBlockRenderer(project, SR, FRAMES);
		const render = (start: number, frames: number) => {
			mono.process(start, frames);
			return { left: mono.out, right: mono.out };
		};
		return { totalSamples: mono.totalSamples, tempo, render };
	}
	await prepareRecordings(project, samples, SR);
	const r = await createWasmRenderer(engine, project, SR, FRAMES, soundfonts, samples);
	const render = (start: number, frames: number) => {
		r.process(start, frames);
		return stereo ? { left: r.outL, right: r.outR } : { left: r.out, right: r.out };
	};
	return { totalSamples: r.totalSamples, tempo, render };
}

function say(line: string) {
	process.stdout.write(process.stdout.isTTY ? `\r\x1b[K${line}\n` : `${line}\n`);
}

const engine = (() => {
	try {
		return readEngine();
	} catch (error) {
		console.error((error as Error).message);
		process.exit(1);
	}
})();
const player = createLivePlayer(SR);
let lastText: string | undefined;
let length = 0;

async function reload() {
	let text: string;
	try {
		text = readFileSync(path, "utf8");
	} catch {
		return; // Some editors remove the file for a moment while saving.
	}
	if (text === lastText) return;
	const first = lastText === undefined;
	lastText = text;
	try {
		const { problems, song } = openSong(path, false);
		for (const problem of problems) say(describeProblem(path, problem));
		if (!song) {
			say(length > 0 ? "✗ not playing this edit, the last good version continues" : "✗ fix the song and save to hear it");
			return;
		}
		const next = await load(song);
		// SoundFonts must play up to the current moment. One second at a time keeps the sound going meanwhile.
		for (let at = SR; at < player.startOf(next); at += SR) {
			next.render(at, 1);
			await new Promise((done) => setTimeout(done));
		}
		player.swap(next);
		length = next.totalSamples / SR;
		say(first ? `▶ ${path} loops, save it to hear edits, Ctrl+C stops` : "✓ playing your edit");
	} catch (error) {
		say(describeProblem(path, { severity: 1, message: (error as Error).message }));
	}
}

let loading = Promise.resolve();
const queueReload = () => {
	loading = loading.then(reload);
};
queueReload();
await loading;

let timer: ReturnType<typeof setTimeout> | undefined;
// Editors often replace the file, which ends a watch on the file itself.
watch(dirname(resolve(path)), (_, name) => {
	if (name !== null && name !== basename(path)) return;
	clearTimeout(timer);
	timer = setTimeout(queueReload, SETTLE_MS);
});

// A named pipe holds 0.17 s. Node's own child pipes hold about 0.4 s, so edits would arrive late.
const dir = mkdtempSync(join(tmpdir(), "gritforge-play-"));
execFileSync("mkfifo", [join(dir, "audio")]);
const pipe = openSync(join(dir, "audio"), "r+");
rmSync(dir, { recursive: true });
const format = ["--raw", "--rate", String(SR), "--channels", "2", "--format", "f32", "--latency", "20ms"];
const speaker = spawn("pw-cat", ["--playback", ...format, "-"], { stdio: [pipe, "inherit", "inherit"] });
speaker.on("error", () => {
	say("cannot play sound: pw-cat (PipeWire) is not installed");
	process.exit(1);
});
speaker.on("exit", (code) => {
	say(`sound output stopped (pw-cat exit ${code})`);
	process.exit(1);
});
const stop = () => {
	speaker.removeAllListeners("exit");
	speaker.kill();
	if (process.stdout.isTTY) process.stdout.write("\r\x1b[K");
	process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);

if (process.stdout.isTTY) {
	setInterval(() => {
		if (length > 0) process.stdout.write(`\r\x1b[K  ${player.seconds.toFixed(1)} / ${length.toFixed(1)} s`);
	}, 100);
}

const block = new Float32Array(FRAMES * 2);
const bytes = new Uint8Array(block.buffer);
const send = (offset: number) =>
	new Promise<number>((done, fail) => write(pipe, bytes, offset, (error, sent) => (error ? fail(error) : done(sent))));
for (;;) {
	player.fill(block);
	for (let sent = 0; sent < bytes.length; ) sent += await send(sent);
}
