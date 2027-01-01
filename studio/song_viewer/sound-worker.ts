// Purpose: render a song on a second thread, then measure the parts of its spectrum that are looked at. LLM-built.

import { renderProjectWasmStereo } from "../../src/dsp-wasm.ts";
import { wav16Stereo } from "../../src/render.ts";
import { renderProject } from "../../src/render-project.ts";
import { openSong, readEngine } from "../../src/song-file.ts";
import { type Listener, listen, PART } from "./loudness.ts";

export type Sound = { audio: Uint8Array<ArrayBuffer>; type: string; frames: number; /** Close to the loudest byte of its spectrum. */ most: number };
export type SoundAnswer = { sound?: Sound; error?: string };
/** `bytes` are gzipped. */
export type PartAnswer = { part: number; bytes: Uint8Array<ArrayBuffer> };
export type WorkerMessage = SoundAnswer | PartAnswer | "ready";

declare const self: Worker;
const RATE = 48000;
let listener: Listener | undefined;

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
	const { project, stereo, soundfonts, samples } = song;
	const mono = stereo ? undefined : renderProject(project, RATE);
	const { left, right } = mono ? { left: mono, right: mono } : await renderProjectWasmStereo(readEngine(), project, RATE, soundfonts, 256, samples);
	listener = listen(left, right, RATE);
	return { ...compress(wav16Stereo(left, right, RATE)), frames: listener.frames, most: listener.most };
}

/** First the path of a song, then the numbers of the parts to measure. */
self.onmessage = async ({ data }: MessageEvent<string | number>) => {
	if (typeof data === "number") {
		self.postMessage({ part: data, bytes: Bun.gzipSync(listener!.measure(data * PART, (data + 1) * PART)) } satisfies PartAnswer);
		return;
	}
	try {
		self.postMessage({ sound: await make(data) } satisfies SoundAnswer);
		// This thread stays for the spectrum, but a big SoundFont need not.
		Bun.gc(true);
	} catch (error) {
		self.postMessage({ error: (error as Error).message } satisfies SoundAnswer);
	}
};
// Loading the sound folders takes a moment, and a message sent before this line would be lost.
self.postMessage("ready" satisfies WorkerMessage);
