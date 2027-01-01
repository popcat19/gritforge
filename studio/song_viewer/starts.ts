// Purpose: keep songs that are being listened to ready to make any second or note of them at once. LLM-built.

import type { Piece, StartAnswer, StartRequest } from "./start-worker.ts";

type Bytes = Uint8Array<ArrayBuffer>;
/** An open song holds its SoundFont in memory, so it closes this long after the last second was asked for. */
const IDLE_MS = 60_000;

export function createStarts() {
	type Start = { version: number; piece(at: Piece): Promise<Bytes | undefined>; end(): void };
	const starts = new Map<string, Start>();
	function open(path: string, version: number): Start {
		const worker = new Worker(new URL("./start-worker.ts", import.meta.url));
		const ask = (request: StartRequest) => worker.postMessage(request);
		const waiting = new Map<Piece, ((bytes?: Bytes) => void)[]>();
		let ready = false, idle: ReturnType<typeof setTimeout> | undefined;
		const start: Start = {
			version,
			piece(at) {
				clearTimeout(idle);
				idle = setTimeout(start.end, IDLE_MS);
				return new Promise((answer) => {
					const others = waiting.get(at);
					if (others) return others.push(answer);
					waiting.set(at, [answer]);
					if (ready) ask({ piece: at });
				});
			},
			end() {
				clearTimeout(idle);
				worker.terminate();
				if (starts.get(path) === start) starts.delete(path);
				for (const answers of waiting.values()) for (const answer of answers) answer();
				waiting.clear();
			},
		};
		worker.onmessage = ({ data }: MessageEvent<StartAnswer>) => {
			if (data === "ready") {
				ready = true;
				ask({ path });
				for (const piece of waiting.keys()) ask({ piece });
				return;
			}
			const answers = waiting.get(data.piece);
			waiting.delete(data.piece);
			for (const answer of answers ?? []) answer(data.bytes);
		};
		worker.onerror = start.end;
		return start;
	}
	return {
		piece(path: string, version: number, at: Piece) {
			let start = starts.get(path);
			if (start?.version !== version) {
				start?.end();
				starts.set(path, (start = open(path, version)));
			}
			return start.piece(at);
		},
		stop() {
			for (const start of [...starts.values()]) start.end();
		},
	};
}
