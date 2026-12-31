// Purpose: render a song and measure its spectrum on a second thread, so the viewer keeps answering. LLM-built.

import { wav16Stereo } from "../../src/render.ts";
import { openSong, readEngine } from "../../src/song-file.ts";
import { loudness } from "./loudness.ts";
import { RATE, renderSound } from "./render-sound.ts";

export type Sound = { audio: Uint8Array<ArrayBuffer>; type: string; /** Gzipped. */ loudness: Uint8Array<ArrayBuffer> };
export type SoundAnswer = { sound?: Sound; error?: string };
export type WorkerMessage = SoundAnswer | "ready";

declare const self: Worker;

// A WAV is about ten times larger, which is slow away from home.
function compress(wav: Uint8Array): Pick<Sound, "audio" | "type"> {
	const args = ["-v", "error", "-i", "-", "-c:a", "libopus", "-b:a", "128k", "-f", "ogg", "-"];
	const ffmpeg = Bun.which("ffmpeg");
	if (ffmpeg) {
		const { success, stdout } = Bun.spawnSync([ffmpeg, ...args], { stdin: wav });
		if (success) return { audio: new Uint8Array(stdout), type: "audio/ogg" };
	}
	return { audio: new Uint8Array(wav), type: "audio/wav" };
}

async function make(path: string): Promise<Sound> {
	const { song } = openSong(path);
	if (!song) throw new Error("the song has mistakes");
	const { left, right } = await renderSound(song, readEngine, song.project);
	return { ...compress(wav16Stereo(left, right, RATE)), loudness: Bun.gzipSync(loudness(left, right, RATE)) };
}

self.onmessage = async ({ data }: MessageEvent<string>) => {
	try {
		self.postMessage({ sound: await make(data) } satisfies SoundAnswer);
	} catch (error) {
		self.postMessage({ error: (error as Error).message } satisfies SoundAnswer);
	}
};
// Loading the sound folders takes a moment, and a message sent before this line would be lost.
self.postMessage("ready" satisfies WorkerMessage);
