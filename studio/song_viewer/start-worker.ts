// Purpose: make one second of a song at a time, so it is heard long before the whole song is made. LLM-built.

import { createLiveSong } from "../../src/live-song.ts";
import type { LiveSong } from "../../src/live-player.ts";
import { oneNote } from "../../src/one-note.ts";
import { loadSounds, openSong, readEngine, type ReadSong, type Song } from "../../src/song-file.ts";
import { START_RATE } from "./song-stream.ts";

/** A second of the song by number, what rings after its end, or `track pitch` for one note. */
export type Piece = number | "ending" | `${number} ${number}`;
/** First the path of a song, then the pieces wanted. A new version is asked for the same way. With `read` the file is not read again. */
export type StartRequest = { path: string; version: number; read?: ReadSong } | { piece: Piece };
/** "ready" once the worker listens, and only a version once that song is open. */
export type StartAnswer = "ready" | { version: number } | { version: number; piece: Piece; bytes?: Uint8Array<ArrayBuffer> };

declare const self: Worker;
const BLOCK = 256;
/** Longest ending in seconds, and how long it fades when it still sounds then. */
const LONGEST = 8, FADE = 0.5;
/** Seconds played before the end, so echoes are as full as they would be there. */
const FILL = 30;
/** About -70 dB of full scale. */
const SILENT = 10;
/** The ending is made in turns this long, so seconds asked for meanwhile do not wait. */
const TURN_MS = 15;
type Opened = Promise<{ song: Song; live: LiveSong } | undefined>;
let opened: Opened | undefined, current = 0;

async function open(path: string, read?: ReadSong) {
	const song = read ? loadSounds(read, path) : openSong(path).song;
	return song && { song, live: await createLiveSong(song, readEngine, START_RATE, BLOCK) };
}

/** Interleaved 16-bit stereo. */
function render(live: LiveSong, from: number, frames: number) {
	const pairs = new Int16Array(2 * frames);
	for (let at = 0; at < frames; at += BLOCK) {
		const count = Math.min(BLOCK, frames - at), { left, right } = live.render(from + at, count);
		for (let i = 0; i < count; i++) {
			pairs[2 * (at + i)] = Math.max(-1, Math.min(1, left[i]!)) * 32767;
			pairs[2 * (at + i) + 1] = Math.max(-1, Math.min(1, right[i]!)) * 32767;
		}
	}
	return new Uint8Array(pairs.buffer);
}

/** What rings after the end, until it is silent. Nothing when a new version came in between. */
async function renderEnding(song: Song, wanted: () => boolean) {
	// An engine of its own, because one that jumps back and forth starts over each time.
	const most = LONGEST * START_RATE, live = await createLiveSong(song, readEngine, START_RATE, BLOCK, most), end = live.totalSamples;
	// Echoes and EQs forget all at a jump. Notes do not, whichever voice plays them.
	const remembers = song.project.tracks.some((t) => t.eq?.length || t.effects?.length);
	let turn = performance.now();
	for (let at = remembers ? Math.max(0, end - FILL * START_RATE) : end; at < end; at += BLOCK) {
		live.render(at, Math.min(BLOCK, end - at));
		if (performance.now() - turn < TURN_MS) continue;
		await new Promise((done) => setTimeout(done));
		if (!wanted()) return undefined;
		turn = performance.now();
	}
	const bytes = render(live, end, most), pairs = new Int16Array(bytes.buffer);
	const frames = Math.ceil((pairs.findLastIndex((v) => Math.abs(v) >= SILENT) + 1) / 2), fade = FADE * START_RATE;
	// Only an ending that was cut at the limit is still heard here.
	if (frames > most - fade) for (let i = 2 * (most - fade); i < pairs.length; i++) pairs[i] = pairs[i]! * ((most - (i >> 1)) / fade);
	return bytes.slice(0, 4 * frames);
}

async function make(piece: Piece, from: Opened | undefined, wanted: () => boolean) {
	const made = await from;
	if (!made) return undefined;
	if (typeof piece === "number") {
		const from = piece * START_RATE, frames = Math.min(START_RATE, made.live.totalSamples - from);
		return frames > 0 ? render(made.live, from, frames) : undefined;
	}
	if (piece === "ending") return renderEnding(made.song, wanted);
	const [track, pitch] = piece.split(" ").map(Number) as [number, number], project = oneNote(made.song.project, track, pitch);
	if (!project) return undefined;
	const live = await createLiveSong({ ...made.song, project }, readEngine, START_RATE, BLOCK);
	return render(live, 0, live.totalSamples);
}

self.onmessage = async ({ data }: MessageEvent<StartRequest>) => {
	if ("path" in data) {
		const { version } = data;
		current = version;
		opened = open(data.path, data.read).catch(() => undefined);
		await opened;
		self.postMessage({ version } satisfies StartAnswer);
		return;
	}
	const { piece } = data, version = current, bytes = await make(piece, opened, () => current === version).catch(() => undefined);
	self.postMessage({ version, piece, bytes } satisfies StartAnswer);
};
self.postMessage("ready" satisfies StartAnswer);
