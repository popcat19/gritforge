#!/usr/bin/env bun
// Purpose: show songs in a browser, and again whenever their files are saved. Changes clips, notes and knobs only when started with --edit. LLM-built.

import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, watch, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import { readKnobEdit, turnKnob } from "../../src/knob-edit.ts";
import { editNote, readNoteEdit } from "../../src/note-edit.ts";
import { editClips, readClipEdit } from "../../src/song-edit.ts";
import { describeProblem, openSong, type ReadSong } from "../../src/song-file.ts";
import { swapSoundFont } from "../../src/soundfont-edit.ts";
import { moveBack, moveOut, namedIn, readHidden, writeHidden } from "./clean-folder.ts";
import { DROPPABLE, saveDrop, soundFontAt, soundFontsIn } from "./drop-folder.ts";
import page from "./index.html";
import { makePicture, type Picture } from "./picture.ts";
import { SOUND_FACTS } from "./loudness.ts";
import { type Made, makeSound } from "./sounds.ts";
import { createStarts, OPENING } from "./starts.ts";

export type SongAnswer = { version: number; picture?: Picture; problems: string[]; edits?: { undo: number; redo: number } };
export type EditAnswer = { answer: SongAnswer; place: number };
export type SongName = { id: string; name: string };
/** `bank` is the name of a SoundFont from `/soundfonts`. */
export type BankEdit = { kind: "soundfont"; track: number; bank: string };
/** `problems` is what the song lost on the way in. */
export type DropAnswer = { song?: SongName; bank?: string; problems: string[] };

/** What may be taken away. Songs from outside the drop folder only leave the list. `fonts` names the songs that need each SoundFont. */
export type FilesAnswer = { songs: string[]; fonts: Record<string, string[]> };
/** `batch` brings the files back. */
export type CleanAnswer = { batch: string };

type Entry = SongName & { path: string; text?: string; good?: string; undo: string[]; redo: string[]; /** The drag that made the last edit. */ turn?: number; written?: string; answer: SongAnswer; /** What `answer` shows. */ read?: ReadSong; sound?: { version: number; made: Promise<Made> }; /** The last one that was finished. */ made?: Made };

const PMD = dirname(Bun.resolveSync("pmd-base16/package.json", import.meta.dir).replace(/package\.json$/, "x"));

const SETTLE_MS = 30;

/** Sound banks can be this large. */
const MOST_DROPPED = 1024 ** 3;

function findSongs(paths: string[]) {
	const files = paths.flatMap((path) =>
		statSync(path).isDirectory() ? readdirSync(path).filter((f) => f.endsWith(".kdl")).sort().map((f) => join(path, f)) : [path],
	);
	const songs: Entry[] = [], gone = new Map<string, number>();
	const add = (path: string): Entry => {
		const name = basename(path, ".kdl"), taken = (id: string) => songs.some((s) => s.id === id);
		let id = name;
		for (let count = 2; taken(id); count++) id = `${name}-${count}`;
		const song: Entry = { id, name, path: resolve(path), undo: [], redo: [], answer: { version: gone.get(resolve(path)) ?? 0, problems: [] } };
		songs.push(song);
		return song;
	};
	for (const path of new Set(files.map((f) => resolve(f)))) add(path);
	const drop = (song: Entry) => {
		songs.splice(songs.indexOf(song), 1);
		// Sounds are kept by path and version, so a new song of this name must not start over.
		const version = song.answer.version + 1;
		gone.set(song.path, version);
		song.answer = { version, problems: [] };
		song.made?.end();
	};
	return { songs, add, drop };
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
		if (picture) {
			song.good = text;
			song.read = { project: opened.project, stereo: opened.stereo };
		}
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
	if (kind === "knob") return turnKnob(text, readKnobEdit(edit));
	if (kind !== "soundfont") return editClips(text, readClipEdit(edit));
	if (!drops || typeof bank !== "string" || typeof track !== "number") throw new RangeError("unknown edit");
	const path = soundFontAt(drops, bank);
	if (!path) throw new RangeError(`no sound bank ${bank}`);
	return swapSoundFont(text, track, relative(dirname(realpathSync(song.path)), resolve(path)));
}

function change(song: Entry, version: unknown, edit: unknown, drops?: string): number {
	look(song);
	edits(song);
	if (version !== song.answer.version) throw new RangeError("the song changed meanwhile, try again");
	const text = song.text!, before = song.turn;
	song.turn = undefined;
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
	const { kind, turn } = (edit ?? {}) as { kind?: unknown; turn?: unknown };
	if (kind === "knob" && typeof turn === "number") song.turn = turn;
	if (made.text !== text) {
		const goesOn = song.turn !== undefined && song.turn === before && song.undo.length > 0;
		if (!goesOn) song.undo = [...song.undo, text].slice(-MOST_UNDO);
		song.redo = [];
		write(song, made.text);
	}
	return made.place;
}

function soundOf(song: Entry): Promise<Made> {
	const { version } = song.answer;
	if (song.sound?.version !== version) {
		const made = makeSound(song.path, version, () => song.answer.version === version).then((next) => {
			// Until now the page still looked at the old one.
			song.made?.end();
			return (song.made = next);
		});
		song.sound = { version, made };
	}
	return song.sound.made;
}

export function serve(paths: string[], hostname: string, port: number, editable = false, drops?: string) {
	if (drops) mkdirSync(drops, { recursive: true });
	const { songs, add, drop } = findSongs(drops ? [...paths, drops] : paths);
	const listeners = new Set<ReadableStreamDefaultController<string>>();
	/** Without an id, the list of songs is another one. */
	const tell = (id: string | null) => {
		for (const listener of listeners) listener.enqueue(`data: ${JSON.stringify(id)}\n\n`);
	};
	/** Reads a song again. Whoever finds a save first tells every page, because nobody after them will see it as new. */
	const notice = (song: Entry) => {
		const opened = song.text !== undefined;
		if (look(song) && opened) tell(song.id);
	};
	const watchers = [...new Set([...songs.map((s) => dirname(s.path)), ...(drops ? [resolve(drops)] : [])])].map((dir) => {
		let timer: ReturnType<typeof setTimeout> | undefined;
		return watch(dir, () => {
			clearTimeout(timer);
			timer = setTimeout(() => {
				// Songs nobody has opened yet are read when they are.
				for (const song of songs) if (song.text !== undefined && dirname(song.path) === dir) notice(song);
			}, SETTLE_MS);
		});
	});
	// After the watchers, so a song that comes back is watched too.
	if (drops) for (const path of readHidden(drops).keys()) {
		const song = songs.find((s) => s.path === path);
		if (song) drop(song);
	}
	// Quiet connections are dropped by phones and routers.
	const ping = setInterval(() => {
		for (const listener of listeners) listener.enqueue(": still here\n\n");
	}, 15000);

	// Other websites open in the same browser must not reach the songs.
	const own = (request: Request) => {
		const origin = request.headers.get("origin");
		return origin !== null && URL.canParse(origin) && new URL(origin).host === request.headers.get("host");
	};
	const read = (path: string, version: number) => songs.find((s) => s.path === path && s.answer.version === version)?.read;
	const starts = createStarts(OPENING, read);
	/** Apart from `starts`, so drawing a note does not reopen the song before the next one is heard. */
	const keys = createStarts(0, read);
	const missing = () => new Response("no such song", { status: 404 });
	/** Dropped songs are copies made here, so changing them is always fine. */
	const isDropped = (song: Entry) => !!drops && dirname(song.path) === resolve(drops);
	const canEdit = (song: Entry) => editable || isDropped(song);
	/** The files a song mentions, now or after an undo. */
	const needs = (song: Entry) => {
		const texts = [...song.undo, ...song.redo];
		try {
			texts.push(readFileSync(song.path, "utf8"));
		} catch {}
		return new Set(texts.flatMap((text) => [...namedIn(text)]));
	};
	function filesAnswer(): FilesAnswer {
		const needed = songs.map((song) => ({ id: song.id, names: needs(song) }));
		const fonts = drops ? readdirSync(drops).filter((f) => f.endsWith(".sf2")) : [];
		return { songs: drops ? songs.map((s) => s.id) : [], fonts: Object.fromEntries(fonts.map((f) => [f, needed.filter(({ names }) => names.has(f)).map(({ id }) => id)])) };
	}
	function clean(folder: string, ids: string[], fonts: string[]): string {
		const leaving = songs.filter((song) => ids.includes(song.id)), dropped = leaving.filter(isDropped), known = filesAnswer().fonts;
		if (leaving.length !== new Set(ids).size) throw new RangeError("no such song");
		const used = new Set(songs.filter((song) => !leaving.includes(song)).flatMap((song) => [...needs(song)]));
		for (const font of fonts) if (!Object.hasOwn(known, font) || used.has(font)) throw new RangeError(`${font} is still needed by a song`);
		// A recording goes with the last song that plays it. SoundFonts only go when asked to.
		const own = new Set(dropped.flatMap((song) => [...needs(song)])), beside = readdirSync(folder).filter((f) => own.has(f) && !used.has(f) && !/\.(sf2|kdl)$/.test(f));
		const batch = moveOut(folder, [...new Set([...dropped.map((song) => basename(song.path)), ...fonts, ...beside])]);
		try {
			const hidden = readHidden(folder);
			for (const song of leaving) if (!isDropped(song)) hidden.set(song.path, batch);
			if (leaving.length > dropped.length) writeHidden(folder, hidden);
		} catch (error) {
			moveBack(folder, batch);
			throw error;
		}
		leaving.forEach(drop);
		return batch;
	}
	const answerOf = (song: Entry): SongAnswer => (canEdit(song) ? { ...song.answer, edits: edits(song) } : song.answer);
	const find = (id: string) => songs.find((s) => s.id === id);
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
			/** PMD's styles and fonts exactly as they are in its package. */
			"/pmd/*": {
				GET: async (request) => {
					const path = resolve(PMD, `.${decodeURIComponent(new URL(request.url).pathname).slice("/pmd".length)}`), file = Bun.file(path);
					if (!path.startsWith(`${PMD}/`) || !/\.(css|woff2)$/.test(path) || !(await file.exists())) return new Response("no such style", { status: 404 });
					return new Response(file, { headers: { "cache-control": path.endsWith(".woff2") ? "max-age=604800" : "no-cache" } });
				},
			},
			"/soundfonts": { GET: () => Response.json(drops ? soundFontsIn(drops) : []) },
			"/files": {
				GET: () => Response.json(filesAnswer()),
				POST: async (request) => {
					if (!drops) return new Response("this server has no drop folder", { status: 403 });
					if (!own(request) || request.headers.get("content-type") !== "application/json") return new Response("not from this page", { status: 403 });
					try {
						const asked = (await request.json()) as { songs?: unknown; fonts?: unknown; back?: unknown };
						const names = (list: unknown) => (Array.isArray(list) ? list.map(String) : []);
						let batch = "";
						if (typeof asked.back === "string") {
							const hidden = readHidden(drops), back = [...hidden].filter(([, from]) => from === asked.back).map(([path]) => path);
							for (const name of moveBack(drops, asked.back)) if (name.endsWith(".kdl")) add(join(drops, name));
							for (const path of back) {
								hidden.delete(path);
								if (existsSync(path)) add(path);
							}
							if (back.length) writeHidden(drops, hidden);
						}
						else batch = clean(drops, names(asked.songs), names(asked.fonts));
						tell(null);
						return Response.json({ batch } satisfies CleanAnswer);
					} catch (error) {
						return new Response((error as Error).message, { status: 409 });
					}
				},
			},
			"/songs/:id": {
				GET: ({ params }) => {
					const song = find(params.id);
					if (!song) return missing();
					notice(song);
					if (song.answer.picture) starts.open(song.path, song.answer.version);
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
						notice(song);
						const place = change(song, version, edit, drops);
						tell(song.id);
						return Response.json({ answer: answerOf(song), place } satisfies EditAnswer);
					} catch (error) {
						return new Response((error as Error).message, { status: 409 });
					}
				},
			},
			"/songs/:id/audio": {
				GET: async ({ params }) => {
					const song = find(params.id);
					if (!song) return missing();
					notice(song);
					try {
						// Being heard at once comes before the whole song, which would slow it down.
						if (song.answer.picture) await starts.open(song.path, song.answer.version);
						const { audio, type, version, frames, most } = await soundOf(song);
						return new Response(audio, { headers: { "content-type": type, [SOUND_FACTS]: [version, frames, most].join(" ") } });
					} catch (error) {
						return new Response((error as Error).message, { status: 500 });
					}
				},
			},
			"/songs/:id/seconds/:version/:second": {
				GET: async ({ params }) => {
					const song = find(params.id), second = Number(params.second);
					if (!song || song.answer.version !== Number(params.version) || !Number.isInteger(second) || second < 0) return missing();
					const bytes = await starts.piece(song.path, song.answer.version, second);
					return bytes ? new Response(bytes) : new Response("no such second", { status: 404 });
				},
			},
			"/songs/:id/ending/:version": {
				GET: async ({ params }) => {
					const song = find(params.id);
					if (!song || song.answer.version !== Number(params.version)) return missing();
					// Empty for a song that ends silent.
					const bytes = await starts.piece(song.path, song.answer.version, "ending");
					return bytes ? new Response(bytes) : new Response("no such ending", { status: 404 });
				},
			},
			"/songs/:id/notes/:version/:track/:pitch": {
				GET: async ({ params }) => {
					const song = find(params.id), track = Number(params.track), pitch = Number(params.pitch);
					// The page names the version since which the sounds are the same.
					const version = Number(params.version);
					if (!song || !(version <= song.answer.version) || !Number.isInteger(track) || !(pitch >= 0 && pitch <= 127)) return missing();
					const bytes = await keys.piece(song.path, version, `${track} ${pitch}`);
					return bytes ? new Response(bytes) : new Response("no such note", { status: 404 });
				},
			},
			"/songs/:id/loudness/:version/:part": {
				GET: async ({ params }) => {
					const made = find(params.id)?.made, bytes = made?.version === Number(params.version) ? await made.part(Number(params.part)) : undefined;
					return bytes ? new Response(bytes, { headers: { "content-encoding": "gzip" } }) : new Response("no such part", { status: 404 });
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
	let stopped = false;
	/** Makes the first seconds of every song, one at a time, so that none has to be opened before it is heard. */
	const prepare = async () => {
		for (const song of [...songs]) {
			if (stopped) return;
			if (!songs.includes(song)) continue;
			if (song.text === undefined) look(song);
			if (song.answer.picture) await starts.prepare(song.path, song.answer.version);
		}
	};
	const stop = async () => {
		stopped = true;
		clearInterval(ping);
		for (const watcher of watchers) watcher.close();
		for (const song of songs) song.made?.end();
		starts.stop();
		keys.stop();
		await server.stop(true);
	};
	return { url: server.url.href, count: songs.length, prepare, stop };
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
	const { url, count, prepare } = serve(paths, values.host, Number(values.port), values.edit, values.drops);
	console.log(`${count} songs at ${url}${values.edit ? ", anyone who opens it can edit them" : ""}${values.drops ? `, dropped files are saved in ${values.drops}` : ""}`);
	await prepare();
}
