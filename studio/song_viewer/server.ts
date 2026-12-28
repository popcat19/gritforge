#!/usr/bin/env bun
// Purpose: show songs in a browser, and again whenever their files are saved. Reads songs, never writes them. LLM-built.

import { existsSync, readdirSync, readFileSync, statSync, watch } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { describeProblem, openSong } from "../../src/song-file.ts";
import page from "./index.html";
import { makePicture, type Picture } from "./picture.ts";
import type { Sound, SoundAnswer, WorkerMessage } from "./sound-worker.ts";

export type SongAnswer = { version: number; picture?: Picture; problems: string[] };
export type SongName = { id: string; name: string };

type Entry = SongName & { path: string; text?: string; answer: SongAnswer; sound?: { version: number; made: Promise<SoundAnswer> } };

const SETTLE_MS = 30;

function findSongs(paths: string[]): Entry[] {
	const files = paths.flatMap((path) =>
		statSync(path).isDirectory() ? readdirSync(path).filter((f) => f.endsWith(".kdl")).sort().map((f) => join(path, f)) : [path],
	);
	const used = new Map<string, number>();
	return files.map((path) => {
		const name = basename(path, ".kdl"), count = (used.get(name) ?? 0) + 1;
		used.set(name, count);
		return { id: count > 1 ? `${name}-${count}` : name, name, path: resolve(path), answer: { version: 0, problems: [] } };
	});
}

/** Keeps the last good picture when a save has mistakes. */
function look(song: Entry): boolean {
	let text: string;
	try {
		text = readFileSync(song.path, "utf8");
	} catch {
		return false; // Some editors remove the file for a moment while saving.
	}
	if (text === song.text) return false;
	song.text = text;
	const last = song.answer;
	try {
		const { problems, song: opened } = openSong(song.path);
		const picture = opened && makePicture(opened.project, text);
		song.answer = {
			version: picture ? last.version + 1 : last.version,
			picture: picture ?? last.picture,
			problems: problems.map((p) => describeProblem(basename(song.path), p)),
		};
	} catch (error) {
		song.answer = { ...last, problems: [(error as Error).message] };
	}
	return true;
}

let rendering: Promise<unknown> = Promise.resolve();

function render(path: string): Promise<SoundAnswer> {
	return new Promise((done) => {
		const worker = new Worker(new URL("./sound-worker.ts", import.meta.url));
		const finish = (answer: SoundAnswer) => {
			worker.terminate();
			done(answer);
		};
		worker.onmessage = ({ data }: MessageEvent<WorkerMessage>) => (data === "ready" ? worker.postMessage(path) : finish(data));
		worker.onerror = ({ message }) => finish({ error: message });
	});
}

function soundOf(song: Entry): Promise<SoundAnswer> {
	const { version } = song.answer;
	if (song.sound?.version !== version) {
		// One at a time, and a version that was saved over while waiting is skipped.
		const made = rendering.then(() => (song.answer.version === version ? render(song.path) : { error: "a newer version was saved" }));
		rendering = made;
		song.sound = { version, made };
	}
	return song.sound.made;
}

export function serve(paths: string[], hostname: string, port: number) {
	const songs = findSongs(paths);
	const listeners = new Set<ReadableStreamDefaultController<string>>();
	const tell = (id: string) => {
		for (const listener of listeners) listener.enqueue(`data: ${JSON.stringify(id)}\n\n`);
	};
	const watchers = [...new Set(songs.map((s) => dirname(s.path)))].map((dir) => {
		let timer: ReturnType<typeof setTimeout> | undefined;
		return watch(dir, () => {
			clearTimeout(timer);
			timer = setTimeout(() => {
				// Songs nobody has opened yet are read when they are.
				for (const song of songs) if (song.text !== undefined && dirname(song.path) === dir && look(song)) tell(song.id);
			}, SETTLE_MS);
		});
	});
	// Quiet connections are dropped by phones and routers.
	const ping = setInterval(() => {
		for (const listener of listeners) listener.enqueue(": still here\n\n");
	}, 15000);

	const missing = () => new Response("no such song", { status: 404 });
	const find = (id: string) => songs.find((s) => s.id === id);
	async function part(id: string, pick: (sound: Sound) => Response): Promise<Response> {
		const song = find(id);
		if (!song) return missing();
		look(song);
		const { sound, error } = await soundOf(song);
		return sound ? pick(sound) : new Response(error, { status: 500 });
	}

	const server = Bun.serve({
		hostname,
		port,
		development: false,
		// Rendering a long song takes longer than the default 10 seconds.
		idleTimeout: 120,
		routes: {
			"/": page,
			"/songs": { GET: () => Response.json(songs.map(({ id, name }): SongName => ({ id, name }))) },
			"/songs/:id": {
				GET: ({ params }) => {
					const song = find(params.id);
					if (!song) return missing();
					look(song);
					return Response.json(song.answer);
				},
			},
			"/songs/:id/audio": { GET: ({ params }) => part(params.id, (s) => new Response(s.audio, { headers: { "content-type": s.type } })) },
			"/songs/:id/loudness": { GET: ({ params }) => part(params.id, (s) => new Response(s.loudness)) },
			"/saves": {
				GET: (request) => {
					let own: ReadableStreamDefaultController<string>;
					const stream = new ReadableStream<string>({
						start(controller) {
							own = controller;
							listeners.add(own);
							own.enqueue(": hello\n\n");
						},
						cancel: () => void listeners.delete(own),
					});
					request.signal.addEventListener("abort", () => listeners.delete(own));
					return new Response(stream, { headers: { "content-type": "text/event-stream", "cache-control": "no-store" } });
				},
			},
		},
		fetch: () => new Response("not found", { status: 404 }),
	});
	const stop = async () => {
		clearInterval(ping);
		for (const watcher of watchers) watcher.close();
		await server.stop(true);
	};
	return { url: server.url.href, count: songs.length, stop };
}

if (import.meta.main) {
	const { values, positionals } = parseArgs({
		args: process.argv.slice(2),
		allowPositionals: true,
		options: { host: { type: "string", default: "127.0.0.1" }, port: { type: "string", default: "3960" } },
	});
	const paths = positionals.length ? positionals : ["."];
	const wrong = paths.find((path) => !existsSync(path));
	if (wrong) {
		console.error(`no such file: ${wrong}`);
		process.exit(1);
	}
	const { url, count } = serve(paths, values.host, Number(values.port));
	console.log(`${count} songs at ${url}`);
}
