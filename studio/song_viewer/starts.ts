// Purpose: keep the first seconds of every song, and make any other second or note of an open one at once. LLM-built.

import type { ReadSong } from "../../src/song-file.ts";
import type { Piece, StartAnswer, StartRequest } from "./start-worker.ts";

type Bytes = Uint8Array<ArrayBuffer>;
/** An open song holds its SoundFont in memory, so it closes this long after the last second was asked for. */
const IDLE_MS = 60_000;
/** Seconds kept after a song closes, next to its ending. Longer than the slowest song takes to open again, and about 1 MB. */
export const OPENING = 6;

/** `opening` is how many seconds from the start are made without being asked for, and kept. `read` gives a song that was already read. */
export function createStarts(opening = 0, read?: (path: string, version: number) => ReadSong | undefined) {
	type Start = { version: number; used: boolean; ready: Promise<void>; change(version: number): void; piece(at: Piece): Promise<Bytes | undefined>; end(): void };
	const starts = new Map<string, Start>(), openings = new Map<string, { version: number; seconds: Map<Piece, Bytes> }>();

	function open(path: string, first: number): Start {
		const worker = new Worker(new URL("./start-worker.ts", import.meta.url));
		const ask = (request: StartRequest) => worker.postMessage(request);
		const waiting = new Map<Piece, ((bytes?: Bytes) => void)[]>();
		let booted = false, idle: ReturnType<typeof setTimeout> | undefined, settle = () => {};
		const giveUp = () => {
			settle();
			const all = [...waiting.values()];
			waiting.clear();
			for (const answers of all) for (const answer of answers) answer();
		};
		const begin = () => {
			ask({ path, version: start.version, read: read?.(path, start.version) });
			for (const piece of waiting.keys()) ask({ piece });
		};
		const rest = () => {
			clearTimeout(idle);
			idle = setTimeout(start.end, IDLE_MS);
		};
		const start: Start = {
			version: first,
			used: false,
			ready: Promise.resolve(),
			/** The worker stays, because a warm one opens the song much faster. */
			change(version) {
				giveUp();
				start.version = version;
				start.ready = new Promise((done) => (settle = done));
				if (opening) openings.set(path, { version, seconds: new Map() });
				if (booted) begin();
				rest();
			},
			piece(at) {
				rest();
				return new Promise((answer) => {
					const others = waiting.get(at);
					if (others) return others.push(answer);
					waiting.set(at, [answer]);
					if (booted) ask({ piece: at });
				});
			},
			end() {
				clearTimeout(idle);
				worker.terminate();
				if (starts.get(path) === start) starts.delete(path);
				giveUp();
			},
		};
		worker.onmessage = ({ data }: MessageEvent<StartAnswer>) => {
			if (data === "ready") {
				booted = true;
				return begin();
			}
			if (data.version !== start.version) return;
			if (!("piece" in data)) return settle();
			const { piece, bytes } = data, answers = waiting.get(piece), kept = openings.get(path);
			waiting.delete(piece);
			if (bytes && (piece === "ending" || (typeof piece === "number" && piece < opening)) && kept?.version === start.version) kept.seconds.set(piece, bytes);
			for (const answer of answers ?? []) answer(bytes);
		};
		worker.onerror = start.end;
		return start;
	}
	function get(path: string, version: number): Start {
		let start = starts.get(path);
		if (start?.version === version) return start;
		if (!start) starts.set(path, (start = open(path, version)));
		const known = openings.get(path);
		start.change(version);
		if (known?.version === version) openings.set(path, known);
		return start;
	}
	const openingOf = (path: string, version: number) => {
		const known = openings.get(path);
		return known?.version === version ? known.seconds : undefined;
	};
	/** One at a time, so a second that is waited for comes in between. */
	async function makeOpening(path: string, version: number, start: Start) {
		for (let at = 0; at < opening; at++) {
			if (starts.get(path) !== start || start.version !== version) return;
			if (!openingOf(path, version)?.has(at)) await start.piece(at);
		}
	}
	return {
		/** Opens the song, for when it will soon be played. Done when it can make sound. */
		open(path: string, version: number): Promise<void> {
			const isOpen = starts.get(path)?.version === version, start = get(path, version);
			start.used = true;
			if (!isOpen) makeOpening(path, version, start);
			return start.ready;
		},
		piece(path: string, version: number, at: Piece): Promise<Bytes | undefined> {
			const kept = openingOf(path, version)?.get(at);
			// Also when it is kept, because the seconds after it are wanted next.
			this.open(path, version);
			return kept ? Promise.resolve(kept) : starts.get(path)!.piece(at);
		},
		/** Makes the first seconds of a song nobody opened yet, and closes it again. */
		async prepare(path: string, version: number) {
			if (openingOf(path, version)) return;
			const start = get(path, version);
			await makeOpening(path, version, start);
			if (!start.used) start.end();
		},
		stop() {
			for (const start of [...starts.values()]) start.end();
		},
	};
}
