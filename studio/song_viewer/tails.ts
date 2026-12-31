// Purpose: ask the tail worker how a song rings out after a pause. LLM-built.

import type { TailAnswer, TailRequest } from "./tail-worker.ts";

export function createTails() {
	const asked = new Map<number, (wav: TailAnswer["wav"]) => void>();
	let worker: Worker | undefined, started: Promise<void> | undefined, last = 0;
	function start() {
		return (started ??= new Promise((done) => {
			worker = new Worker(new URL("./tail-worker.ts", import.meta.url));
			worker.onmessage = ({ data }: MessageEvent<TailAnswer | "ready">) => {
				if (data === "ready") return done();
				asked.get(data.id)?.(data.wav);
				asked.delete(data.id);
			};
		}));
	}
	async function ask(request: Omit<TailRequest, "id">) {
		await start();
		return new Promise<TailAnswer["wav"]>((done) => {
			const id = ++last;
			asked.set(id, done);
			worker!.postMessage({ id, ...request } satisfies TailRequest);
		});
	}
	return {
		ask,
		stop() {
			worker?.terminate();
			for (const done of asked.values()) done(undefined);
			asked.clear();
		},
	};
}
