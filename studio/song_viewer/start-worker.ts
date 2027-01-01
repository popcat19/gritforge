// Purpose: make one second of a song at a time, so it is heard long before the whole song is made. LLM-built.

import { createLiveSong } from "../../src/live-song.ts";
import type { LiveSong } from "../../src/live-player.ts";
import { openSong, readEngine } from "../../src/song-file.ts";
import { START_RATE } from "./song-stream.ts";

/** First the path of a song, then the numbers of the seconds wanted. */
export type StartAnswer = "ready" | { second: number; bytes?: Uint8Array<ArrayBuffer> };

declare const self: Worker;
const BLOCK = 256;
let song: Promise<LiveSong | undefined> | undefined;

async function open(path: string) {
	const { song } = openSong(path);
	return song && createLiveSong(song, readEngine, START_RATE, BLOCK);
}

self.onmessage = async ({ data }: MessageEvent<string | number>) => {
	if (typeof data === "string") {
		song = open(data).catch(() => undefined);
		return;
	}
	const live = await song, from = data * START_RATE, frames = live ? Math.min(START_RATE, live.totalSamples - from) : 0;
	if (!live || frames <= 0) return self.postMessage({ second: data } satisfies StartAnswer);
	const pairs = new Int16Array(2 * frames);
	for (let at = 0; at < frames; at += BLOCK) {
		const count = Math.min(BLOCK, frames - at), { left, right } = live.render(from + at, count);
		for (let i = 0; i < count; i++) {
			pairs[2 * (at + i)] = Math.max(-1, Math.min(1, left[i]!)) * 32767;
			pairs[2 * (at + i) + 1] = Math.max(-1, Math.min(1, right[i]!)) * 32767;
		}
	}
	self.postMessage({ second: data, bytes: new Uint8Array(pairs.buffer) } satisfies StartAnswer);
};
self.postMessage("ready" satisfies StartAnswer);
