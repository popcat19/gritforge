#!/usr/bin/env bun
// Purpose: show songs in a browser, and again whenever their files are saved. Changes clips and notes only when started with --edit. LLM-built.

import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, watch, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import { editNote, readNoteEdit } from "../../src/note-edit.ts";
import { editClips, readClipEdit } from "../../src/song-edit.ts";
import { describeProblem, openSong } from "../../src/song-file.ts";
import { swapSoundFont } from "../../src/soundfont-edit.ts";
import { clean, DROPPABLE, saveDrop } from "./drop-folder.ts";
import page from "./index.html";
import { makePicture, type Picture } from "./picture.ts";
import type { Sound, SoundAnswer, WorkerMessage } from "./sound-worker.ts";
import { createTails } from "./tails.ts";

export type SongAnswer = { version: number; picture?: Picture; problems: string[]; edits?: { undo: number; redo: number } };
export type EditAnswer = { answer: SongAnswer; place: number };
export type SongName = { id: string; name: string };
/** `bank` is the name of a sound bank in the folder for dropped files. */
export type BankEdit = { kind: "soundfont"; track: number; bank: string };
/** `problems` is what the song lost on the way in. */
export type DropAnswer = { song?: SongName; bank?: string; problems: string[] };

type Entry = SongName & { path: string; text?: string; good?: string; undo: string[]; redo: string[]; written?: string; answer: SongAnswer; sound?: { version: number; made: Promise<SoundAnswer> } };

const SETTLE_MS = 30;

/** Sound banks can be this large. */
const MOST_DROPPED = 1024 ** 3;

function findSongs(paths: string[]) {
	const files = paths.flatMap((path) =>
		statSync(path).isDirectory() ? readdirSync(path).filter((f) => f.endsWith(".kdl")).sort().map((f) => join(path, f)) : [path],
	);
	const songs: Entry[] = [];
	const add = (path: string): Entry => {
		const name = basename(path, ".kdl"), taken = (id: string) => songs.some((s) => s.id === id);
		let id = name;
		for (let count = 2; taken(id); count++) id = `${name}-${count}`;
		const song: Entry = { id, name, path: resolve(path), undo: [], redo: [], answer: { version: 0, problems: [] } };
		songs.push(song);
		return song;
	};
	for (const path of new Set(files.map((f) => resolve(f)))) add(path);
	return { songs, add };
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
		if (picture) song.good = text;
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

const MOST_UNDO = 30;

function write(song: Entry, text: string) {
	// A rename replaces the song in one step, so a crash cannot leave half a file.
	const file = realpathSync(song.path), draft = `${file}.${process.pid}.tmp`;
	writeFileSync(draft, text, { mode: statSync(file).mode });
	renameSync(draft, file);
	song.written = text;
	look(song);
}

/** Undo only covers edits made here, so a save from another program ends it. */
function edits(song: Entry) {
	if (song.text !== song.written) song.undo = song.redo = [];
	return { undo: song.undo.length, redo: song.redo.length };
}

/** `version` is what the page was showing, because an edit names clips by their order. */
function make(song: Entry, text: string, edit: unknown, drops?: string) {
	const { kind, track, bank } = (edit ?? {}) as { kind?: unknown; track?: unknown; bank?: unknown };
	if (kind === "note") return editNote(text, readNoteEdit(edit));
	if (kind !== "soundfont") return editClips(text, readClipEdit(edit));
	if (!drops || typeof bank !== "string" || typeof track !== "number") throw new RangeError("unknown edit");
	const path = resolve(drops, clean(bank));
	if (!existsSync(path)) throw new RangeError(`no sound bank ${bank}`);
	return swapSoundFont(text, track, relative(dirname(realpathSync(song.path)), path));
}

function change(song: Entry, version: unknown, edit: unknown, drops?: string): number {
	look(song);
	edits(song);
	if (version !== song.answer.version) throw new RangeError("the song changed meanwhile, try again");
	const text = song.text!;
	if (edit === "undo" || edit === "redo") {
		const [from, to] = edit === "undo" ? [song.undo, song.redo] : [song.redo, song.undo];
		const back = from.pop();
		if (back === undefined) throw new RangeError(`nothing to ${edit}`);
		to.push(text);
		write(song, back);
		return -1;
	}
	if (text !== song.good) throw new RangeError("the file has a mistake, fix that first");
	const made = make(song, text, edit, drops);
	if (made.text !== text) {
		song.undo = [...song.undo, text].slice(-MOST_UNDO);
		song.redo = [];
		write(song, made.text);
	}
	return made.place;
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

export function serve(paths: string[], hostname: string, port: number, editable = false, drops?: string) {
	if (drops) mkdirSync(drops, { recursive: true });
	const { songs, add } = findSongs(drops ? [...paths, drops] : paths);
	const listeners = new Set<ReadableStreamDefaultController<string>>();
	const tell = (id: string) => {
		for (const listener of listeners) listener.enqueue(`data: ${JSON.stringify(id)}\n\n`);
	};
	const watchers = [...new Set([...songs.map((s) => dirname(s.path)), ...(drops ? [resolve(drops)] : [])])].map((dir) => {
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

	// Other websites open in the same browser must not reach the songs.
	const own = (request: Request) => {
		const origin = request.headers.get("origin");
		return origin !== null && URL.canParse(origin) && new URL(origin).host === request.headers.get("host");
	};
	const tails = createTails();
	const missing = () => new Response("no such song", { status: 404 });
	/** Dropped songs are copies made here, so changing them is always fine. */
	const canEdit = (song: Entry) => editable || (!!drops && dirname(song.path) === resolve(drops));
	const answerOf = (song: Entry): SongAnswer => (canEdit(song) ? { ...song.answer, edits: edits(song) } : song.answer);
	const find = (id: string) => songs.find((s) => s.id === id);
	async function part(id: string, pick: (sound: Sound) => Response): Promise<Response> {
		const song = find(id);
		if (!song) return missing();
		look(song);
		const { sound, error } = await soundOf(song);
		// So the first pause need not wait for the song to be read.
		if (sound) tails.ask({ path: song.path, version: song.answer.version });
		return sound ? pick(sound) : new Response(error, { status: 500 });
	}

	const server = Bun.serve({
		hostname,
		port,
		development: false,
		// Rendering a long song takes longer than the default 10 seconds.
		idleTimeout: 120,
		maxRequestBodySize: MOST_DROPPED,
		routes: {
			"/": page,
			"/songs": {
				GET: () => Response.json(songs.map(({ id, name }): SongName => ({ id, name })), { headers: drops ? { "accept-post": DROPPABLE.join(",") } : {} }),
				POST: async (request) => {
					if (!drops) return new Response("this server was started without --drops <folder>, so it takes no files", { status: 403 });
					if (!own(request) || request.headers.get("content-type") !== "application/octet-stream") return new Response("not from this page", { status: 403 });
					try {
						const asked = new URL(request.url).searchParams;
						const { path, bank, problems } = await saveDrop(drops, asked.get("name") ?? "", await request.bytes(), asked.get("bank") ?? undefined);
						const made = path === undefined ? undefined : add(path);
						return Response.json({ song: made && { id: made.id, name: made.name }, bank, problems } satisfies DropAnswer);
					} catch (error) {
						return new Response((error as Error).message, { status: 422 });
					}
				},
			},
			"/songs/:id": {
				GET: ({ params }) => {
					const song = find(params.id);
					if (!song) return missing();
					look(song);
					return Response.json(answerOf(song));
				},
			},
			"/songs/:id/edits": {
				POST: async (request) => {
					if (!own(request) || request.headers.get("content-type") !== "application/json") return new Response("not from this page", { status: 403 });
					const song = find(request.params.id);
					if (!song) return missing();
					if (!canEdit(song)) return new Response("this server only shows this song", { status: 403 });
					try {
						const { version, edit } = (await request.json()) as { version?: unknown; edit?: unknown };
						const place = change(song, version, edit, drops);
						tell(song.id);
						return Response.json({ answer: answerOf(song), place } satisfies EditAnswer);
					} catch (error) {
						return new Response((error as Error).message, { status: 409 });
					}
				},
			},
			"/songs/:id/audio": { GET: ({ params }) => part(params.id, (s) => new Response(s.audio, { headers: { "content-type": s.type } })) },
			"/songs/:id/loudness": { GET: ({ params }) => part(params.id, (s) => new Response(s.loudness, { headers: { "content-encoding": "gzip" } })) },
			"/songs/:id/tail": {
				GET: async (request) => {
					const song = find(request.params.id), at = Number(new URL(request.url).searchParams.get("at") ?? Number.NaN);
					if (!song) return missing();
					if (!(at >= 0 && at < 1e5)) return new Response("at must be seconds into the song", { status: 400 });
					const wav = await tails.ask({ path: song.path, version: song.answer.version, at });
					return wav ? new Response(wav, { headers: { "content-type": "audio/wav" } }) : new Response("nothing to ring out", { status: 500 });
				},
			},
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
		tails.stop();
		for (const watcher of watchers) watcher.close();
		await server.stop(true);
	};
	return { url: server.url.href, count: songs.length, stop };
}

if (import.meta.main) {
	const { values, positionals } = parseArgs({
		args: process.argv.slice(2),
		allowPositionals: true,
		options: { host: { type: "string", default: "127.0.0.1" }, port: { type: "string", default: "3960" }, edit: { type: "boolean", default: false }, drops: { type: "string" } },
	});
	const paths = positionals.length ? positionals : ["."];
	const wrong = paths.find((path) => !existsSync(path));
	if (wrong) {
		console.error(`no such file: ${wrong}`);
		process.exit(1);
	}
	const { url, count } = serve(paths, values.host, Number(values.port), values.edit, values.drops);
	console.log(`${count} songs at ${url}${values.edit ? ", anyone who opens it can edit them" : ""}${values.drops ? `, dropped files are saved in ${values.drops}` : ""}`);
}
