// Purpose: make one second of a song at a time, so it is heard long before the whole song is made. LLM-built.

import { createLiveSong } from "../../src/live-song.ts";
import type { LiveSong } from "../../src/live-player.ts";
import { oneNote } from "../../src/one-note.ts";
import { openSong, readEngine, type Song } from "../../src/song-file.ts";
import { START_RATE } from "./song-stream.ts";

/** A second of the song by number, or `track pitch` for one note. */
export type Piece = number | `${number} ${number}`;
/** First the path of a song, then the pieces wanted. A new version is asked for the same way. */
export type StartRequest = { path: string; version: number } | { piece: Piece };
/** "ready" once the worker listens, and only a version once that song is open. */
export type StartAnswer = "ready" | { version: number } | { version: number; piece: Piece; bytes?: Uint8Array<ArrayBuffer> };

declare const self: Worker;
const BLOCK = 256;
type Opened = Promise<{ song: Song; live: LiveSong } | undefined>;
let opened: Opened | undefined, current = 0;

async function open(path: string) {
	const { song } = openSong(path);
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

async function make(piece: Piece, from: Opened | undefined) {
	const made = await from;
	if (!made) return undefined;
	if (typeof piece === "number") {
		const from = piece * START_RATE, frames = Math.min(START_RATE, made.live.totalSamples - from);
		return frames > 0 ? render(made.live, from, frames) : undefined;
	}
	const [track, pitch] = piece.split(" ").map(Number) as [number, number], project = oneNote(made.song.project, track, pitch);
	if (!project) return undefined;
	const live = await createLiveSong({ ...made.song, project }, readEngine, START_RATE, BLOCK);
	return render(live, 0, live.totalSamples);
}

self.onmessage = async ({ data }: MessageEvent<StartRequest>) => {
	if ("path" in data) {
		const { version } = data;
		current = version;
		opened = open(data.path).catch(() => undefined);
		await opened;
		self.postMessage({ version } satisfies StartAnswer);
		return;
	}
	const { piece } = data, version = current, bytes = await make(piece, opened).catch(() => undefined);
	self.postMessage({ version, piece, bytes } satisfies StartAnswer);
};
self.postMessage("ready" satisfies StartAnswer);
