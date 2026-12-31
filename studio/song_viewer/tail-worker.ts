// Purpose: keep the last played song ready, and render how it rings out from the moment it is paused. LLM-built.

import { PPQ, ticksToSeconds } from "../../src/kernel.ts";
import { releaseNotes } from "../../src/release-notes.ts";
import { wav16Stereo } from "../../src/render.ts";
import { openSong, readEngine, type Song } from "../../src/song-file.ts";
import { RATE, renderSound } from "./render-sound.ts";

/** Without `at`, in seconds, the song is only made ready. */
export type TailRequest = { id: number; path: string; version: number; at?: number };
export type TailAnswer = { id: number; wav?: Uint8Array<ArrayBuffer> };

declare const self: Worker;
/** Seconds of tail at most, and of song before the pause that echoes may still carry. */
const LONGEST = 6, ECHOES = 3, NOTES = 0.5;
const SILENT = 0.0003;

let engine: Uint8Array | undefined, ready: { key: string; song: Song | undefined } | undefined;

async function tail(song: Song, at: number): Promise<Uint8Array<ArrayBuffer>> {
	const ticks = (seconds: number) => Math.round((seconds * song.project.tempo * PPQ) / 60);
	const before = song.project.tracks.some((t) => t.effects?.length) ? ECHOES : NOTES;
	const { project, lead } = releaseNotes(song.project, ticks(at), ticks(before), ticks(LONGEST));
	const { left, right } = await renderSound(song, () => (engine ??= readEngine()), project);
	const from = Math.round(ticksToSeconds(lead, PPQ, project.tempo) * RATE);
	let end = left.length;
	while (end > from + 1 && Math.abs(left[end - 1]!) < SILENT && Math.abs(right[end - 1]!) < SILENT) end--;
	const cut = [left, right].map((side) => side.slice(from, end)), fade = Math.min(RATE / 4, end - from);
	// Only a tail longer than the limit still sounds here.
	if (end === left.length) for (const side of cut) for (let i = 1; i <= fade; i++) side[side.length - i]! *= i / fade;
	return new Uint8Array(wav16Stereo(cut[0]!, cut[1]!, RATE));
}

self.onmessage = async ({ data: { id, path, version, at } }: MessageEvent<TailRequest>) => {
	let wav: TailAnswer["wav"];
	try {
		const key = `${version} ${path}`;
		if (ready?.key !== key) ready = { key, song: openSong(path).song };
		// The first render of a recording splits it, which is slow, so that happens before anyone waits.
		if (ready.song) wav = await tail(ready.song, at ?? 0);
	} catch {
		// The page then fades the sound out itself.
	}
	self.postMessage({ id, wav: at === undefined ? undefined : wav } satisfies TailAnswer);
};
self.postMessage("ready");
