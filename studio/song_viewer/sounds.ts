// Purpose: render songs one at a time, and keep the last few ready to measure the parts of their spectrum that are looked at. LLM-built.

import { PART } from "./loudness.ts";
import type { PartAnswer, Sound, WorkerMessage } from "./sound-worker.ts";

type Bytes = Uint8Array<ArrayBuffer>;
/** `part` is gzipped, and missing when there is no such part. */
export type Made = Sound & { version: number; part(place: number): Promise<Bytes | undefined>; end(): void };

/** Every open worker holds its whole song in memory. */
const MOST_OPEN = 3;
const open: { leave(): Promise<void> }[] = [];
let rendering: Promise<unknown> = Promise.resolve();

function render(path: string, version: number): Promise<Made> {
	return new Promise((done, fail) => {
		const worker = new Worker(new URL("./sound-worker.ts", import.meta.url));
		const parts = new Map<number, Promise<Bytes | undefined>>(), waiting = new Map<number, (bytes?: Bytes) => void>();
		let ended = false;
		const end = () => {
			ended = true;
			worker.terminate();
			for (const answer of waiting.values()) answer();
			waiting.clear();
			const place = open.indexOf(kept);
			if (place >= 0) open.splice(place, 1);
		};
		let count = 0;
		const part = (place: number) => {
			if (!Number.isInteger(place) || place < 0 || place >= count) return Promise.resolve(undefined);
			let made = parts.get(place);
			if (!made && !ended) {
				made = new Promise((answer) => waiting.set(place, answer));
				parts.set(place, made);
				worker.postMessage(place);
			}
			return made ?? Promise.resolve(undefined);
		};
		/** Measures the rest first, so the song never has to be rendered again just to be looked at. */
		const kept = {
			async leave() {
				await Promise.all(Array.from({ length: count }, (_, place) => part(place)));
				end();
			},
		};
		worker.onmessage = ({ data }: MessageEvent<WorkerMessage>) => {
			if (data === "ready") return worker.postMessage(path);
			if ("part" in data) {
				const { part: place, bytes }: PartAnswer = data;
				waiting.get(place)?.(bytes);
				waiting.delete(place);
				return;
			}
			if (!data.sound) {
				end();
				return fail(new Error(data.error));
			}
			count = Math.ceil(data.sound.frames / PART);
			open.push(kept);
			if (open.length > MOST_OPEN) open.shift()!.leave();
			done({ ...data.sound, version, part, end });
		};
		worker.onerror = ({ message }) => {
			end();
			fail(new Error(message));
		};
	});
}

/** `wanted` is asked when its turn comes, so a version that was saved over while waiting is skipped. */
export function makeSound(path: string, version: number, wanted: () => boolean): Promise<Made> {
	const made = rendering.then(() => {
		if (!wanted()) throw new Error("a newer version was saved");
		return render(path, version);
	});
	rendering = made.catch(() => {});
	return made;
}
