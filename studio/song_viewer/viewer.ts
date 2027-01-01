// Purpose: hold the open song, play it, save its edits, and give every node in nodes/ what it asks for. LLM-built.

import { PPQ, ticksToSeconds } from "../../src/kernel.ts";
import type { KnobEdit } from "../../src/knob-edit.ts";
import type { NoteEdit } from "../../src/note-edit.ts";
import type { ClipEdit } from "../../src/song-edit.ts";
import { installDrops } from "./file-drop.ts";
import { type InputKind, installInput } from "./input.ts";
import { installKeysList } from "./keys-list.ts";
import { FRAMES_PER_SECOND, SOUND_FACTS } from "./loudness.ts";
import { installNodes } from "./node-canvas.ts";
import { button, filledIcon, glyph, icon, iconButton, pictured, relabel, tip } from "./node_kit/button.ts";
import { withNote } from "./node_kit/draft-note.ts";
import type { Choice, Chosen, Commands, Host, KeyGroup, Mounted, Setting, SongState, Cleaner, Picks, SoundFonts } from "./node_kit/node.ts";
import { barBeat, colors, pitchName, type Span } from "./node_kit/paint.ts";
import { installNotice } from "./notice.ts";
import { nodeModules } from "./nodes/registry.ts";
import { BAR, noteAt, type Picture, openingTrack } from "./picture.ts";
import { createPlayer } from "./player.ts";
import { installProgress } from "./progress.ts";
import type { BankEdit, CleanAnswer, DropAnswer, EditAnswer, SongAnswer, SongName } from "./server.ts";
import { add, mix, orderOf, type Queue, readQueue, remove, step, unmix } from "./song-queue.ts";
import { createStream } from "./song-stream.ts";
import { createSpectrum, type Spectrum } from "./spectrum-parts.ts";
import { createSteadyClock } from "./steady-clock.ts";

for (const [name, value] of Object.entries(colors)) document.documentElement.style.setProperty(`--${name}`, value);

const get = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const strip = get("#strip");

type Panel = { id: string; title: string; enter?: string; section: HTMLElement; node: Mounted; about: HTMLElement };
/** In the order of nodes/registry.ts. */
const panels: Panel[] = [];
const panelOf = (id: string) => panels.find((p) => p.id === id)!;
// The last frame lands just short of the end, so Play would otherwise resume there.
const player = createPlayer(() => draw(), () => songEnded());

let songs: SongName[] = [];
/** Missing when the server takes no files. */
let takeFiles: ((files: File[]) => void) | undefined;
let hasGamepads = true;
let open = "", openedCount = 0;
let version = -1;
let picture: Picture = { tempo: 120, length: BAR, clips: [], tracks: [] };
/** As the server last sent it. `picture` also has the notes that are still being saved. */
let saved = picture;
let drafts: NoteEdit[] = [];
/** The current node. */
let panel = nodeModules.find((m) => m.slot === "under")?.id ?? nodeModules[0]!.id;
let overview = false;
let track = 0;
/** What was tapped, as places in the current track's lists. -1 is nothing. `spot` is an empty bar, in ticks. */
const NOTHING: Chosen = { block: -1, note: -1, spot: -1 };
let chosen = NOTHING;
/** Counts choices made by hand, so a save that comes back late does not undo a newer choice. */
let taps = 0;
/** Missing when the server only shows songs. */
let edits: SongAnswer["edits"];
let saving = false;
/** What keys sound like since `version`. */
let keySounds = { version: -1, sounds: new Map<string, Promise<ArrayBuffer | undefined>>() };
/** The edit being saved only moves notes or clips. */
let soundsStay = false;
/** Edits pressed while another one is saving. Another choice in between drops those meant for the clip chosen before. */
let waiting: { press: () => void; taps: number; track: number; history: boolean }[] = [];
/** Says so at once, not at the next repaint. */
function setSaving(next: boolean) {
	saving = next;
	strip.ariaBusy = String(next);
}
function inTurn(press: () => void, history = false) {
	if (saving) waiting.push({ press, taps, track, history });
	else press();
}
function nextInTurn() {
	while (!saving && waiting.length) {
		const next = waiting.shift()!;
		if (next.history || (next.taps === taps && next.track === track)) next.press();
	}
}
/** The one place in the song. Playing moves it, and moving it moves the sound. */
let tick = 0;
let sound: Spectrum | undefined;
let soundProblem = "";
/** The version of the song that is heard. The old sound plays on until the new one is made. */
let heard = -1;
let playWhenReady = false;
/** The stretches of the song in view, far off and close up. */
const far: Span = { from: 0, length: BAR }, near: Span = { from: 0, length: 4 * BAR };

const seconds = (ticks: number) => ticksToSeconds(ticks, PPQ, picture.tempo);
const inView = (view: Span, at: number) => at >= view.from && at < view.from + view.length;
const hold = (view: Span) => {
	view.from = Math.max(0, Math.min(view.from, picture.length - view.length));
};
/** Pages only when the place is out of view, so the picture stands still while you look at it. */
function keepInView(view: Span) {
	const unit = view.length < BAR ? PPQ : BAR;
	if (!inView(view, tick)) view.from = Math.floor(tick / unit) * unit;
	hold(view);
}

let following = localStorage.getItem("follow") !== "off", followedAt = 0;
const follows = () => following && !player.paused;
/** Keeps the place in the middle, except near the ends of the song. Glides over a short jump and cuts to a far one, like a loop back to the start. */
function centre(view: Span, width: number, seconds: number) {
	const middle = (at: number) => Math.max(0, Math.min(at - view.length / 2, picture.length - view.length));
	const moved = tick - paintedTick, jumped = moved < 0 || moved > PPQ;
	// How far off the view was, so a view that was right stays exactly right, also at the ends.
	const off = view.from - middle(jumped ? tick : paintedTick);
	view.from = middle(tick);
	if (Math.abs(off) <= view.length && (Math.abs(off) / view.length) * width >= 1) view.from += off * (1 - Math.min(1, seconds * 10));
}

let frame = 0;
let paintedTick = 0;
const widths = new Map<Span, number>();
const clock = createSteadyClock(), showProgress = installProgress(get("#progress"), (to) => moveTo(to));
const draw = () => {
	frame ||= requestAnimationFrame(paint);
};

function paint(now: number) {
	frame = 0;
	if (!player.paused) {
		tick = Math.min(picture.length, (clock.at(player.time, now) * picture.tempo * PPQ) / 60);
		draw();
	} else clock.stop();
	const shown = new Map<Span, number>();
	const open = panels.filter(({ id }) => nodes.isOpen(id));
	for (const { node: { time } } of open) if (time && !shown.has(time.span)) shown.set(time.span, time.width());
	// A wider close-up shows more time, even past the end of a short song.
	const wide = shown.get(near) ?? 0, before = widths.get(near) ?? 0;
	if (wide > 0) {
		if (before) near.length *= wide / before;
		widths.set(near, wide);
	}
	// Follow the sound out of view, unless the view was already moved elsewhere.
	for (const view of [far, near]) {
		if (follows()) centre(view, Math.max(1, shown.get(view) ?? 1), Math.min(0.1, (now - followedAt) / 1000));
		else if (inView(view, paintedTick)) keepInView(view);
	}
	followedAt = now;
	paintedTick = tick;
	const current = picture.tracks[track], note = current ? noteAt(current.notes, tick) : -1;
	const block = current?.blocks.find((b) => tick >= b.at && tick < b.at + b.length);
	const frameAt = (at: number) => seconds(at) * FRAMES_PER_SECOND;
	sound?.look(frameAt(near.from), frameAt(near.from + near.length), frameAt(tick));
	for (const { node, about } of open) {
		node.draw();
		set(about, node.about?.() ?? "");
	}

	showProgress(tick, picture.length, seconds);
	showFit();
	const said = panels.map(({ node }) => node.says?.()).findLast((text) => text);
	const line = (current?.blocks[chosen.block] ?? block)?.line ?? current?.line;
	const parts = [
		barBeat(tick),
		current?.name,
		current?.silent && "no sound",
		block?.name !== current?.name && block?.name,
		note >= 0 && pitchName(current!, current!.notes[note]![2]),
	];
	set(get("#place"), parts.filter(Boolean).join(" · "));
	set(get("#title"), soundProblem || [said ?? state.id, line && `line ${line}`, heard >= 0 && heard !== version && "making the new sound"].filter(Boolean).join(" · "));
	const act = playWhenReady ? "Wait" : player.paused ? "Play" : "Pause", made = get("#play");
	if (made.ariaLabel !== act || !made.firstChild) {
		made.ariaLabel = act;
		made.replaceChildren(filledIcon(act === "Play" ? "play" : "pause"));
	}
}

function set(element: Element, text: string) {
	if (element.textContent !== text) element.textContent = text;
}

function moveTo(next: number) {
	tick = Math.max(0, Math.min(picture.length - 1, Math.round(next)));
	player.seek(seconds(tick));
	keepInView(far);
	keepInView(near);
	draw();
}

function pickTrack(next: number) {
	const before = track;
	track = Math.max(0, Math.min(picture.tracks.length - 1, next));
	if (track !== before) chosen = NOTHING;
	draw();
}

const choices = new Map<string, Choice<string>>();
/** A choice this browser remembers, shared by all who ask for the same name. */
function choice<T extends string>(name: string, among: readonly T[], usual: T): Choice<T> {
	const made = choices.get(name);
	if (made) return made as Choice<T>;
	let value = among.find((known) => known === localStorage.getItem(name)) ?? usual;
	const next: Choice<T> = {
		get value() {
			return value;
		},
		set value(to) {
			value = to;
			localStorage.setItem(name, to);
		},
	};
	choices.set(name, next as Choice<string>);
	return next;
}
function setting(name: string, usual: boolean): Setting {
	const word = choice(name, ["on", "off"], usual ? "on" : "off");
	return {
		get value() {
			return word.value === "on";
		},
		set value(next) {
			word.value = next ? "on" : "off";
		},
	};
}

/** `on` is this song. */
const LOOPS = ["on", "off", "queue"] as const;
const looping = choice<(typeof LOOPS)[number]>("loop", LOOPS, "on"), autoplay = setting("play-imports", false);
let queue: Queue = { songs: [] };
function setQueue(next: Queue) {
	// Looping one song would never reach what was just lined up.
	if (!queue.songs.length && next.songs.length && looping.value === "on") looping.value = "queue";
	queue = next;
	localStorage.setItem("queue", JSON.stringify(queue));
	showLoop();
	draw();
}
/** Three rows of words would take a fifth of a phone. Matches viewer.css. */
const short = matchMedia("(max-width: 639px)");
function showShort() {
	pictured(get("#loop"), short.matches ? glyph(looping.value === "queue" ? "loopQueue" : "loop") : undefined);
	pictured(get("#follow"), short.matches ? glyph("follow") : undefined);
	pictured(get("#overview"), short.matches ? icon("grid") : undefined);
	pictured(get("#keys-button"), short.matches ? glyph("help") : undefined);
}
short.addEventListener("change", showShort);
function showLoop() {
	const { value } = looping;
	// A queue with nothing else in it goes round like a song, without a gap.
	player.loop = value === "on" || (value === "queue" && queue.songs.every((id) => id === open));
	relabel(get("#loop"), `Loop ${value}`);
	showShort();
	get("#loop").ariaPressed = String(value !== "off");
	get<HTMLButtonElement>("#skip").disabled = !step(queue, value !== "off");
}
function songEnded() {
	const next = looping.value === "on" ? undefined : step(queue, looping.value === "queue");
	if (!next || next.at === open) return moveTo(0);
	setQueue(next);
	openSong(next.at!, { playing: true, ringOut: true });
}
/** The next song of the queue, playing if this one was. */
function skip() {
	const next = step(queue, looping.value !== "off");
	if (!next) return;
	setQueue(next);
	openSong(next.at!, { playing: playWhenReady || !player.paused });
}

/** Live, so a node always sees the song as it is now. */
const state: SongState = {
	get id() { return open; },
	get opened() { return openedCount; },
	get picture() { return picture; },
	get track() { return track; },
	get tick() { return tick; },
	get chosen() { return chosen; },
	get sound() { return sound; },
	get edits() { return edits; },
	get saving() { return saving; },
};
const host: Host = {
	song: state,
	get songs() { return songs; },
	queue: {
		get order() { return orderOf(queue); },
		get shuffled() { return !!queue.mixed; },
		toggle: (id) => setQueue(queue.songs.includes(id) ? remove(queue, id) : add(queue, id, open)),
		fill() {
			const all = songs.reduce<Queue>((made, { id }) => add(made, id, open), { ...queue, at: queue.at ?? open });
			setQueue(queue.mixed ? mix(all) : all);
		},
		clear: () => void cleaner.remove({ queue: [...queue.songs], songs: [], fonts: [] }),
		shuffle: () => setQueue(queue.mixed ? unmix(queue) : mix(queue)),
		play(id) {
			if (id === open) return void (player.paused && !playWhenReady && play());
			openSong(id, { playing: true });
		},
	},
	far,
	near,
	get follows() { return follows(); },
	get small() { return overview; },
	get touch() { return document.documentElement.dataset.input === "touch"; },
	get takesFiles() { return !!takeFiles; },
	get notice() { return hasGamepads ? "" : "This browser hides gamepads on this address. Chrome and Chromium show them."; },
	seconds,
	setting,
	choice,
	redraw: () => draw(),
	moveTo,
	pickTrack,
	choose(next) {
		taps++;
		chosen = { ...chosen, ...next };
		draw();
	},
	hold,
	bringBack(view) {
		keepInView(view);
		draw();
	},
	next: () => show(besides(1)),
	run: (command) => commandNamed(command)?.(),
	inTurn,
	save: (edit) => (edit.kind === "note" ? saveNote(edit) : edit.kind === "knob" ? new Promise((done) => inTurn(() => save(edit).finally(done), true)) : save(edit)),
	get soundFonts() { return soundFonts; },
	get cleaner() { return cleaner; },
	hear: (pitch) => void soundKey(pitch),
	ready: (pitch) => player.paused && version >= 0 && void keySound(pitch),
	problem: (text) => showProblem(text),
	openSong: (id) => openSong(id, { go: true }),
	openFiles: (files) => takeFiles?.(files),
};

const NEXT_FONT = "soundfont";
let fonts: SoundFonts["all"] = [];
async function listFonts() {
	const answer = await fetch("/soundfonts");
	if (answer.ok) fonts = await answer.json();
	draw();
}
const soundFonts: SoundFonts = {
	get all() { return fonts; },
	get active() { return picture.tracks[track]?.font ?? picture.tracks.find((t) => t.font)?.font; },
	get next() {
		const kept = localStorage.getItem(NEXT_FONT);
		return (fonts.find((f) => f.name === kept) ?? fonts[0])?.name;
	},
	use(name) {
		localStorage.setItem(NEXT_FONT, name);
		const { active } = soundFonts, swap: BankEdit = { kind: "soundfont", track, bank: name };
		if (edits && active && active !== name) inTurn(() => save(swap), true);
		draw();
	},
};

let cleanable: Cleaner["files"];
/** The last thing that was taken away. `after` is the queue it left. */
let cleaned: { says: string; batch: string; before: Queue; after: Queue; ids: string[] } | undefined;
async function listSongs() {
	const answer = await fetch("/songs");
	if (!answer.ok) return;
	songs = await answer.json();
	const known = new Set(songs.map((s) => s.id));
	if (queue.songs.some((id) => !known.has(id))) setQueue(readQueue(JSON.stringify(queue), known));
	if (!known.has(open) && songs[0]) openSong(songs[0].id);
	if (cleanable) cleanable = await (await fetch("/files")).json();
	await listFonts();
}
async function askFiles(what: object): Promise<string> {
	const answer = await fetch("/files", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(what) });
	if (!answer.ok) throw new Error(await answer.text());
	return ((await answer.json()) as CleanAnswer).batch;
}
async function clean({ queue: ids, songs: gone, fonts: banks }: Picks) {
	const before = queue, leaving = [...new Set([...ids, ...gone])].filter((id) => queue.songs.includes(id));
	const batch = gone.length || banks.length ? await askFiles({ songs: gone, fonts: banks }) : "";
	if (leaving.length) setQueue(leaving.reduce(remove, queue));
	const s = (list: string[]) => (list.length === 1 ? "" : "s");
	const says = [gone.length && `${gone.length} song${s(gone)}`, banks.length && `${banks.length} SoundFont${s(banks)}`, !gone.length && leaving.length && `${leaving.length} queued song${s(leaving)}`].filter(Boolean).join(", ");
	cleaned = { says, batch, before, after: queue, ids: leaving };
	if (batch) await listSongs();
	draw();
}
async function bringBack() {
	if (!cleaned) return;
	const { batch, before, after, ids } = cleaned;
	if (batch) {
		await askFiles({ back: batch });
		await listSongs();
	}
	cleaned = undefined;
	// What was queued since stays queued.
	const same = queue.songs === after.songs && queue.mixed === after.mixed;
	if (ids.length) setQueue(same ? { ...before, at: queue.at ?? before.at } : ids.reduce((made, id) => add(made, id, open), queue));
	draw();
}
let cleaning = Promise.resolve();
/** One at a time, so two quick presses cannot mix. */
const cleanNext = (job: () => Promise<void>) => void (cleaning = cleaning.then(job).catch((error: Error) => showProblem(`Not done: ${error.message}`)));
const cleaner: Cleaner = {
	get files() { return cleanable; },
	get last() { return cleaned?.says ?? ""; },
	look: () => cleanNext(async () => {
		cleanable = await (await fetch("/files")).json();
		draw();
	}),
	remove: (picks) => cleanNext(() => clean(picks)),
	undo: () => cleanNext(bringBack),
};

/** Main nodes and those under them share one frame of the strip, with a line between them that moves. */
const pair = Object.assign(document.createElement("div"), { id: "pair" }), divider = Object.assign(document.createElement("div"), { id: "split", role: "separator", ariaLabel: "Room for the panels beside it", tabIndex: 0 });
const sharing = nodeModules.filter(({ slot }) => slot === "under" || slot === "main").length === 2;
for (const module of nodeModules) {
	const made = document.createElement("section"), header = document.createElement("header"), heading = document.createElement("h2"), about = document.createElement("p");
	const node = module.mount(host), { id, title, enter } = module;
	made.id = id;
	made.ariaLabel = heading.textContent = title;
	header.append(heading, about);
	node.stage.classList.add("stage");
	node.bar?.classList.add("node-bar");
	for (const tool of [...(node.tools ?? []), ...(node.shared ?? [])]) tool.classList.add("node-tool");
	made.append(header, ...(node.bar ? [node.bar] : []), node.stage);
	panels.push({ id, title, enter, section: made, node, about });
	if (!sharing || (module.slot !== "under" && module.slot !== "main")) strip.append(made);
	else if (pair.childElementCount) pair.append(divider, made);
	else {
		pair.append(made);
		strip.append(pair);
	}
}
const frameOf = (id: string) => (pair.contains(panelOf(id).section) ? pair : panelOf(id).section);
/** Panels in one frame share a tab, named after the first. */
const tabOf = (id: string) => panels.find((p) => frameOf(p.id) === frameOf(id))!.id;

/** A finger or wheel moved the strip itself, so the panel it stops on becomes the current one. */
let swiped = false;

/** A node was pressed or gone to. */
function pick(next: string) {
	panel = next;
	for (const { id, section } of panels) section.toggleAttribute("data-current", id === panel);
	for (const tab of document.querySelectorAll<HTMLElement>("#tabs button")) tab.ariaPressed = String(tab.dataset.panel === tabOf(panel));
	placeZooms();
	showHints();
}

function show(next: string, smooth = true) {
	pick(next);
	swiped = false;
	if (nodes.on) nodes.show(next);
	if (!overview && !nodes.on) {
		const { offsetLeft, offsetWidth } = frameOf(panel);
		const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
		strip.scrollTo({ left: offsetLeft - (strip.clientWidth - offsetWidth) / 2, behavior: smooth && !calm ? "smooth" : "instant" });
	}
	draw();
}

/** What the first of the pair has of the room they share. */
let share = 0.5;
/** A phone on its side has no height to share, so they sit side by side. Matches viewer.css. */
const beside = matchMedia("(max-height: 560px)");
const pairSize = () => Math.max(1, beside.matches ? pair.clientWidth - divider.offsetWidth : pair.clientHeight - divider.offsetHeight);
function setShare(next: number) {
	if (nodes.on || !sharing) return;
	// Each side keeps its names or bar numbers and a little more.
	const least = Math.min(0.5, (beside.matches ? 140 : edits ? 88 : 52) / pairSize());
	share = Math.max(least, Math.min(1 - least, next));
	pair.style.setProperty("--shares", `minmax(0, ${share}fr) auto minmax(0, ${1 - share}fr)`);
	divider.ariaOrientation = beside.matches ? "vertical" : "horizontal";
	divider.ariaValueNow = String(Math.round(share * 100));
	draw();
}
/** Even, then mostly the first, then mostly the second. */
const nextShare = () => setShare(share < 0.4 ? 0.5 : share > 0.6 ? 0 : 0.8);

function setOverview(next: boolean) {
	overview = next;
	strip.toggleAttribute("data-overview", overview);
	get("#overview").setAttribute("aria-pressed", String(overview));
	show(panel, false);
}

/** The same panels as nodes on a canvas, for screens with room to spare. */
/** Keys do this elsewhere, so only a touch screen shows it. */
const toPanels = button("Panels", () => commands.canvas!(), undefined, "Panels instead of nodes (C)");
toPanels.classList.add("to-panels");
const nodes = installNodes({
	stage: strip,
	sections: Object.fromEntries(panels.map((p) => [p.id, p.section])),
	titles: Object.fromEntries(panels.map((p) => [p.id, p.title])),
	places: () => nodeModules.map(({ id, slot, least, extra }) => ({ id, slot, least, extra, rows: panelOf(id).node.rows?.() })),
	extras: [toPanels, iconButton(glyph("help"), () => commands.keys!(), "Keys", "Every key and mouse action (?)")],
	pick: (next) => {
		pick(next);
		nodes.select(next);
	},
	draw,
});
const showProblem = installNotice(get("#problem"));
/** Matches viewer.css. */
const roomy = matchMedia("(min-width: 900px) and (min-height: 561px)");
let wantsCanvas = (localStorage.getItem("layout") ?? (matchMedia("(pointer: coarse)").matches ? "panels" : "canvas")) === "canvas";
/** On the canvas the dock has what is for the whole song, and each title bar what is for that node. Panels keep them where a thumb or the panel needs them. */
const global = [get("#play"), get("#where"), ...panels.flatMap((p) => p.node.shared ?? []), get("#loop"), get("#follow")];
const homes = [...global.map((node) => ({ node, to: nodes.tools })), ...panels.flatMap((p) => [...(p.node.bar ? [p.node.bar] : []), ...(p.node.tools ?? [])].map((node) => ({ node, to: nodes.own[p.id]! }))), { node: get("#progress"), to: nodes.tools.parentElement! }, { node: get("#zooms"), to: undefined }].map(({ node, to }) => {
	const mark = document.createComment("home");
	node.before(mark);
	return { node, mark, to };
});
function placeControls(inDock: boolean) {
	if (inDock === (homes[0]!.node.parentElement === nodes.tools)) return;
	for (const { node, mark, to } of homes) inDock ? to?.append(node) : mark.after(node);
}
/** They zoom the current node, so they sit in its title bar. */
function placeZooms() {
	const zooms = get("#zooms"), to = nodes.own[panel]!;
	// Moving them while one is pressed would lose its click.
	if (nodes.on && panelOf(panel).node.time && zooms.parentElement !== to) to.append(zooms);
}

function setLayout() {
	if (roomy.matches && wantsCanvas && overview) setOverview(false);
	placeControls(roomy.matches && wantsCanvas);
	nodes.set(roomy.matches && wantsCanvas);
	get("#layout").hidden = !roomy.matches;
	get("#layout").setAttribute("aria-pressed", String(nodes.on));
	setShare(share);
	show(panel, false);
}

function firstNote() {
	const first = picture.tracks.reduce((least, { notes }) => notes.reduce((a, n) => Math.min(a, n[0]), least), Infinity);
	return Number.isFinite(first) ? first : 0;
}

for (const event of ["pointerdown", "pointerup", "keydown"] as const) addEventListener(event, () => player.wake(), { capture: true, once: true });

/** `on` keeps playing what plays already, after its sound was replaced. */
async function play(on = false) {
	if (!on && (playWhenReady || !player.paused)) {
		playWhenReady = false;
		player.pause();
	} else if (!player.ready) {
		playWhenReady = !soundProblem;
	} else {
		if (!on) {
			const from = tick >= picture.length - 1 ? 0 : tick;
			// From the top, a silent intro would only feel like a slow start. Going round the loop keeps it.
			moveTo(from === 0 ? firstNote() : from);
		}
		try {
			await player.play();
			soundProblem = "";
		} catch (error) {
			if ((error as Error).name !== "AbortError") soundProblem = "press Play again";
		}
	}
	draw();
}

/** Says what Fit does in the current node now. */
function showFit() {
	const fit = panelOf(panel).node.fit?.(), made = get<HTMLButtonElement>("#zooms .fit");
	relabel(made, `Fit ${fit ?? "off"}`);
	made.ariaPressed = String(!!fit && fit !== "off");
	made.disabled = !fit;
}

function setFollow(next: boolean) {
	following = next;
	localStorage.setItem("follow", next ? "on" : "off");
	get("#follow").setAttribute("aria-pressed", String(next));
	draw();
}

/** The ones on the page now, in order. */
const openPanels = () => panels.filter(({ id }) => nodes.isOpen(id));
function besides(by: number) {
	const open = openPanels();
	return open[Math.max(0, Math.min(open.length - 1, open.findIndex((p) => p.id === panel) + by))]!.id;
}
const first = () => openPanels()[0]!.id, usual = () => (nodeModules.find((m) => m.slot === "under" && nodes.isOpen(m.id)) ?? openPanels()[0]!).id;

/** What works everywhere. A node's own commands win while it is the current one. */
const commands: Commands = {
	up: () => pickTrack(track - 1),
	down: () => pickTrack(track + 1),
	open: () => play(),
	back: () => (nodes.focused ? nodes.toggleFocus() : show(panel === usual() ? first() : usual())),
	previous: () => show(besides(-1)),
	next: () => show(besides(1)),
	split: () => (nodes.on ? nodes.toggleFocus() : nextShare()),
	canvas: () => {
		if (!roomy.matches) return;
		wantsCanvas = !wantsCanvas;
		localStorage.setItem("layout", wantsCanvas ? "canvas" : "panels");
		setLayout();
	},
	smaller: () => nodes.scale(-1),
	larger: () => nodes.scale(1),
	tidy: () => nodes.on && nodes.arrange(),
	actual: () => nodes.actual(),
	follow: () => setFollow(!following),
	loop: () => {
		looping.value = LOOPS[(LOOPS.indexOf(looping.value) + 1) % LOOPS.length]!;
		showLoop();
	},
	skip,
	play: () => play(),
	undo: () => inTurn(() => save("undo"), true),
	redo: () => inTurn(() => save("redo"), true),
	overview: () => (nodes.on ? nodes.all() : setOverview(!overview)),
};
/** While every panel shows, arrows go from one to the next. */
const inOverview: Commands = {
	left: () => show(besides(-1)),
	right: () => show(besides(1)),
	up: () => show(besides(-2)),
	down: () => show(besides(2)),
	open: () => setOverview(false),
	back: () => setOverview(false),
};
const commandNamed = (name: string): (() => void) | undefined =>
	(overview ? inOverview[name] : panelOf(panel).node.commands?.[name]) ?? commands[name] ?? panels.find((p) => p.node.always?.[name])?.node.always![name];

const KEYS: KeyGroup[] = [
	{ title: "Play", rows: [
		{ keys: "Space", does: "Play or pause", on: { " ": "play" } },
		{ keys: "L", does: "Loop the song, nothing or the queue", on: { l: "loop" } },
		{ keys: "N", does: "Next song in the queue", on: { n: "skip" } },
		{ keys: "F", does: "Follow the place", on: { f: "follow" } },
		{ keys: "← →", does: "Step back or ahead", on: { ArrowLeft: "left", ArrowRight: "right" } },
	] },
	{ title: "Go", rows: [
		{ keys: "Q E", does: "Panel before or after", on: { q: "previous", e: "next" } },
		{ keys: "↑ ↓", does: "Track above or below", on: { ArrowUp: "up", ArrowDown: "down" } },
		{ keys: "Enter", does: "Open, or play", on: { Enter: "open" } },
		{ keys: "Esc", does: "Back", on: { Escape: "back" } },
		{ keys: "?", does: "This list", on: { "?": "keys" } },
	] },
	{ title: "View", rows: [
		{ keys: "- +", does: "Zoom time", on: { "-": "less", "=": "more", "+": "more" } },
		{ keys: "[ ]", does: "Lower or taller rows", on: { "[": "shorter", "]": "taller" } },
		{ keys: "K", does: "Keep the rows in use in view, then all, then neither", on: { k: "fit" } },
		{ keys: "Wheel on the keys", does: "Zoom rows" },
		{ keys: "Wheel on the bar numbers", does: "Zoom time" },
	] },
	{ title: "Canvas", rows: [
		{ keys: "O", does: "Show every node", on: { o: "overview" } },
		{ keys: "S or F4", does: "Focus one node", on: { s: "split", F4: "split" } },
		{ keys: "T", does: "Tidy", on: { t: "tidy" } },
		{ keys: "C", does: "Canvas or panels", on: { c: "canvas" } },
		{ keys: "Ctrl+wheel on a node", does: "Smaller or larger inside it" },
		{ keys: "{ }", does: "The same for the current node", on: { "{": "smaller", "}": "larger" } },
		{ keys: "Ctrl+wheel beside it", does: "Zoom the canvas" },
		{ keys: "0", does: "Back to 100 %", on: { 0: "actual" } },
		{ keys: "Alt+drag", does: "Move a node from anywhere" },
	] },
	...nodeModules.flatMap(({ keys }) => (keys ? [keys] : [])),
	{ title: "Edit", rows: [{ keys: "Ctrl+Z", does: "Undo" }, { keys: "Ctrl+Y", does: "Redo" }] },
];
commands.keys = installKeysList(KEYS);

const NAMES: Record<"keyboard" | "gamepad", string[]> = {
	keyboard: ["Enter", "Esc", "Q E", "- +", "[ ]", "S", "L", "Space", "O"],
	gamepad: ["A", "B", "LB RB", "LT RT", "X Y", "R3", "L3", "Start", "Select"],
};
function showHints() {
	const kind = document.documentElement.dataset.input === "gamepad" ? "gamepad" : "keyboard";
	const { enter = "play", node } = panelOf(panel);
	const does = [overview ? "open" : enter, "back", "panels", "zoom", "height", nodes.on ? "focus" : "split", "loop", "play", overview ? "close all" : "see all"];
	const keyboard = kind === "keyboard", own = keyboard && !overview ? [...(node.hints?.() ?? []), "F follow"] : [];
	const layout = keyboard && roomy.matches ? [nodes.on ? "T tidy" : "", `C ${nodes.on ? "panels" : "canvas"}`].filter(Boolean) : [];
	set(get("#hints"), [...own, ...NAMES[kind].map((name, i) => `${name} ${does[i]}`), ...layout].join(" · "));
}

function run(command: string, from: InputKind) {
	const root = document.documentElement;
	root.dataset.input = from;
	root.toggleAttribute("data-gamepad-active", from === "gamepad");
	commandNamed(command)?.();
	showHints();
	draw();
}

/** Heard within moments, while the whole song is still being made. */
function streamSound(id: string, made: number) {
	const url = `/songs/${encodeURIComponent(id)}/seconds/${made}`, playing = !player.paused || playWhenReady;
	const fetchSecond = async (second: number) => {
		const answer = await fetch(`${url}/${second}`);
		return answer.ok ? answer.arrayBuffer() : undefined;
	};
	player.stream(createStream(seconds(picture.length), fetchSecond, draw, songEnded), seconds(tick));
	playWhenReady = false;
	const isHeard = () => {
		if (id === open && made === version) heard = made;
		draw();
	};
	if (playing) play(true).then(isHeard);
	else isHeard();
}

/** What rings after the end. Without it the song only stops sooner. */
async function loadEnding(id: string, made: number, stale: () => boolean) {
	const answer = await fetch(`/songs/${encodeURIComponent(id)}/ending/${made}`).catch(() => undefined);
	const bytes = answer?.ok ? await answer.arrayBuffer().catch(() => undefined) : undefined;
	if (bytes && !stale()) player.ending(bytes);
}

async function loadSound() {
	const id = open, wanted = version;
	const stale = () => id !== open || wanted !== version;
	streamSound(id, wanted);
	// Early, because a jump can reach the end at any time.
	loadEnding(id, wanted, stale);
	try {
		const answer = await fetch(`/songs/${encodeURIComponent(id)}/audio`);
		if (!answer.ok) throw new Error(await answer.text());
		const [made, frames, most] = answer.headers.get(SOUND_FACTS)!.split(" ").map(Number) as [number, number, number];
		const music = await answer.blob();
		if (stale()) return;
		// The whole file is here, so jumping around needs no network.
		player.complete(music);
		const next = createSpectrum(`/songs/${encodeURIComponent(id)}/loudness/${made}`, frames, most, sound?.bytes, () => sound === next && draw());
		sound = next;
	} catch (error) {
		if (stale()) return;
		soundProblem = `no sound: ${(error as Error).message}`;
		playWhenReady = false;
	}
	draw();
}

/** What dropped songs lost on the way in. */
const lost = new Map<string, string[]>();

async function loadSong() {
	const id = open;
	const response = await fetch(`/songs/${encodeURIComponent(id)}`);
	if (!response.ok) throw new Error(await response.text());
	const answer: SongAnswer = await response.json();
	if (id === open && take(answer)) await loadSound();
}

/** True when there is a new picture. */
function take(answer: SongAnswer): boolean {
	// An answer sent before the last edit can arrive after it.
	if (answer.version < version) return false;
	edits = answer.edits;
	showHints();
	draw();
	showProblem([...(lost.get(open) ?? []), ...answer.problems.slice(0, 3)].join("\n"));
	if (!answer.picture || answer.version === version) return false;
	const fresh = version === -1;
	version = answer.version;
	if (fresh || !soundsStay) keySounds = { version, sounds: new Map() };
	const whole = far.length >= picture.length;
	const kept = fresh ? undefined : picture.tracks[track]?.blocks[chosen.block];
	saved = answer.picture;
	saved.length = Math.max(1, saved.length);
	picture = drafts.reduce(withNote, saved);
	if (fresh || whole) far.length = picture.length;
	far.length = Math.min(far.length, picture.length);
	if (fresh) near.length = Math.min(4 * BAR, picture.length);
	soundProblem = "";
	tick = Math.min(tick, picture.length - 1);
	hold(far);
	hold(near);
	// A save can move notes, so the old choice may now be another one. A clip is the same one if it kept its name and place.
	chosen = { ...NOTHING, block: kept ? (picture.tracks[track]?.blocks.findIndex((b) => b.name === kept.name && b.at === kept.at) ?? -1) : -1 };
	if (fresh) openedCount++;
	pickTrack(fresh ? openingTrack(picture) : track);
	if (fresh) {
		setShare(share);
		nodes.resized();
		showHints();
	}
	return true;
}

async function save(edit: ClipEdit | NoteEdit | KnobEdit | BankEdit | "undo" | "redo") {
	if (!edits || saving) return;
	const id = open, asked = taps, from = track;
	soundsStay = typeof edit === "object" && edit.kind !== "soundfont" && edit.kind !== "knob";
	setSaving(true);
	draw();
	try {
		const response = await fetch(`/songs/${encodeURIComponent(id)}/edits`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ version, edit }),
		});
		if (id !== open) return;
		if (!response.ok) {
			const message = await response.text();
			forget();
			await loadSong();
			return showProblem(`Not saved: ${message}`);
		}
		const { answer, place }: EditAnswer = await response.json();
		if (id !== open) return;
		const removed = edit !== "undo" && edit !== "redo" && edit.kind === "delete" ? picture.tracks[edit.track]?.blocks[edit.place] : undefined;
		if (typeof edit === "object" && edit.kind === "note") drafts.shift();
		const changed = take(answer);
		// News of this save can come before its answer.
		if (!changed) picture = drafts.reduce(withNote, saved);
		const same = asked === taps && from === track;
		if (same && place >= 0) chosen = { ...NOTHING, block: place };
		else if (same && removed) chosen = { ...NOTHING, spot: Math.floor(removed.at / BAR) * BAR };
		// Not waited for: the next edit need not wait for the sound of this one.
		if (changed) loadSound();
	} catch (error) {
		forget();
		report(error);
	} finally {
		soundsStay = false;
		setSaving(false);
		draw();
		nextInTurn();
	}
}

/** Gives up on edits that are not saved yet. */
function forget() {
	waiting = [];
	drafts = [];
	picture = saved;
}

/** Shows a note at once and saves it when its turn comes. */
function saveNote(edit: NoteEdit): Promise<void> {
	drafts.push(edit);
	picture = withNote(picture, edit);
	chosen = { ...chosen, note: -1 };
	draw();
	return new Promise((done) => inTurn(() => save(edit).finally(done), true));
}

const report = (error: unknown) => {
	showProblem(`Cannot reach the song server. ${(error as Error).message}`);
};

/** `go` also leaves the current node for the one that shows the song. `ringOut` lets the end of the song before ring over this one. */
function openSong(id: string, how: { go?: boolean; playing?: boolean; ringOut?: boolean } = {}) {
	// Drawn notes are saved first.
	if (id !== open && drafts.length) return inTurn(() => openSong(id, how), true);
	if (id !== open) {
		player.unload(how.ringOut);
		sound = undefined;
		heard = -1;
		edits = undefined;
		waiting = [];
		playWhenReady = !!how.playing;
		open = id;
		version = -1;
		track = tick = far.from = near.from = 0;
		history.replaceState(null, "", `#${encodeURIComponent(id)}`);
		if (queue.songs.includes(id)) setQueue({ ...queue, at: id });
		else showLoop();
		loadSong().catch(report);
	}
	if (how.go) show(usual());
	draw();
}

/** Fetches what a key of the current track sounds like, once. Moving notes and clips does not change that. */
function keySound(pitch: number): Promise<ArrayBuffer | undefined> {
	const key = `${track}/${pitch}`, from = keySounds;
	let sound = from.sounds.get(key);
	if (!sound) {
		sound = fetch(`/songs/${encodeURIComponent(open)}/notes/${from.version}/${key}`).then((answer) => (answer.ok ? answer.arrayBuffer() : undefined), () => undefined);
		from.sounds.set(key, sound);
		sound.then((bytes) => bytes || from.sounds.delete(key));
	}
	return sound;
}
let keyAsked = 0;
/** Lets a key be heard while the song is paused, as in JukeBox. */
async function soundKey(pitch: number) {
	if (!player.paused || playWhenReady || version < 0) return;
	const asked = ++keyAsked, bytes = await keySound(pitch);
	if (bytes && asked === keyAsked && player.paused) player.note(bytes);
}

for (const { id, title } of panels) {
	if (tabOf(id) !== id) continue;
	const tab = button(title, () => {
		if (overview) setOverview(false);
		show(id);
	});
	tab.dataset.panel = id;
	get("#tabs").append(tab);
}
for (const { id, section } of panels) section.addEventListener("click", () => {
	if (nodes.on) return;
	if (!overview) return id !== panel && show(id);
	panel = id;
	setOverview(false);
});
tip(get("#play"), "Play or pause (Space)");
tip(get("#skip"), "Next song in the queue (N)");
tip(get("#loop"), "Loop the song, nothing or the queue (L)");
tip(get("#follow"), "Keep the place in the middle while playing (F).");
tip(get("#overview"), "Every panel at once (O)");
tip(get("#layout"), "Panels as nodes on one canvas (C)");
tip(get("#keys-button"), "Every key and mouse action (?)");
get("#play").addEventListener("click", () => play());

const along = (event: PointerEvent) => (beside.matches ? event.clientX : event.clientY);
let grabbed: { at: number; share: number; moved: boolean } | undefined;
divider.addEventListener("pointerdown", (event) => {
	if (event.button !== 0) return;
	divider.setPointerCapture(event.pointerId);
	grabbed = { at: along(event), share, moved: false };
});
divider.addEventListener("pointermove", (event) => {
	if (!grabbed) return;
	const by = along(event) - grabbed.at;
	grabbed.moved ||= Math.abs(by) > 6;
	if (grabbed.moved) setShare(grabbed.share + by / pairSize());
});
divider.addEventListener("pointerup", () => {
	if (grabbed && !grabbed.moved) nextShare();
	grabbed = undefined;
});
divider.addEventListener("pointercancel", () => {
	grabbed = undefined;
});
divider.addEventListener("keydown", (event) => {
	const [less, more] = beside.matches ? ["ArrowLeft", "ArrowRight"] : ["ArrowUp", "ArrowDown"];
	if (event.key !== less && event.key !== more) return;
	event.preventDefault();
	event.stopPropagation();
	setShare(share + (event.key === less ? -0.1 : 0.1));
});

get("#full").hidden = !document.fullscreenEnabled;
get("#full").addEventListener("click", () => {
	const change = document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen({ navigationUI: "hide" });
	change.catch(() => {});
});
document.addEventListener("fullscreenchange", () => get("#full").setAttribute("aria-pressed", String(!!document.fullscreenElement)));
get("#loop").addEventListener("click", commands.loop!);
showLoop();
get("#skip").append(glyph("skip"));
get("#skip").addEventListener("click", skip);
get("#follow").addEventListener("click", commands.follow!);
setFollow(following);
get("#overview").addEventListener("click", commands.overview!);
get("#keys-button").addEventListener("click", commands.keys!);
get("#layout").addEventListener("click", commands.canvas!);
roomy.addEventListener("change", setLayout);
setLayout();
for (const [sign, name, command, key] of [["minus", "Zoom out", "less", "-"], ["plus", "Zoom in", "more", "+"]] as const) get("#zooms").append(iconButton(icon(sign), () => commandNamed(command)?.(), name, `${name} (${key})`));
{
	const fit = button("Fit off", () => commandNamed("fit")?.(), undefined, "Keeps the rows in use in view, then all of them, then neither (K)\nRemembered. Zooming the rows yourself turns it off.");
	fit.classList.add("fit");
	get("#zooms").append(fit);
}
const swipe = ({ target }: Event) => {
	swiped ||= !(target instanceof HTMLCanvasElement) && target !== divider;
};
strip.addEventListener("touchmove", swipe, { passive: true });
// A passive wheel event arrives after the strip has moved, so it names whatever slid under the pointer.
strip.addEventListener("wheel", swipe, { passive: false });
strip.addEventListener("scrollend", () => {
	if (!swiped || overview) return;
	const middle = strip.scrollLeft + strip.clientWidth / 2;
	const off = (id: string) => Math.abs(frameOf(id).offsetLeft + frameOf(id).offsetWidth / 2 - middle);
	// Starting from the current panel keeps the second of a pair when its frame has not moved.
	show(panels.reduce((best, { id }) => (off(id) < off(best) ? id : best), panel));
});
new ResizeObserver(() => {
	if (nodes.on) return nodes.resized();
	setShare(share);
	show(panel, false);
	draw();
}).observe(strip);
document.fonts.addEventListener("loadingdone", () => {
	for (const { node } of panels) node.forget?.();
	draw();
});

const keyCommands = Object.fromEntries(KEYS.flatMap(({ rows }) => rows.flatMap(({ on }) => Object.entries(on ?? {}))));
hasGamepads = installInput(keyCommands, run, (x, y) => !overview && panelOf(panel).node.stick?.(x, y));
document.documentElement.dataset.input = matchMedia("(pointer: coarse)").matches ? "touch" : "keyboard";

/** Opens the last file that could be read, and says what went wrong with the others. */
async function dropFiles(files: File[]) {
	const wrong: string[] = [], chosenFont = soundFonts.next, isBank = (file: File) => /\.(sf[23]|dls)$/i.test(file.name);
	let last: string | undefined, bank: string | undefined;
	const plays = () => bank ?? chosenFont;
	// Sound banks go first, so the MIDI files dropped with them can use them.
	for (const file of files.toSorted((a, b) => Number(isBank(b)) - Number(isBank(a)))) {
		showProblem(`Opening ${file.name}`);
		try {
			const response = await fetch(`/songs?name=${encodeURIComponent(file.name)}${plays() === undefined ? "" : `&bank=${encodeURIComponent(plays()!)}`}`, { method: "POST", headers: { "content-type": "application/octet-stream" }, body: file });
			if (!response.ok) throw new Error(response.status === 413 ? "larger than 1 GB" : await response.text());
			const { song, bank: saved, problems }: DropAnswer = await response.json();
			if (saved) {
				bank = saved;
				localStorage.setItem(NEXT_FONT, saved);
				await listFonts();
			}
			if (!song) continue;
			songs.push(song);
			lost.set(song.id, problems.slice(0, 4).map((p) => `${file.name}: ${p}`));
			last = song.id;
		} catch (error) {
			wrong.push(`${file.name}: ${(error as Error).message}`);
		}
	}
	if (last) {
		lost.set(last, [...wrong, ...lost.get(last)!]);
		// Browsers stay silent until the page was pressed once.
		openSong(last, { playing: autoplay.value && navigator.userActivation?.hasBeenActive !== false });
		return;
	}
	showProblem(wrong.join("\n"));
	if (bank === undefined) return;
	if (!edits) return showProblem(`Saved ${bank}, but ${open} is read only here. Drop the song too, or open a dropped one.`);
	// Alone, a sound bank is meant for the open song.
	const swap: BankEdit = { kind: "soundfont", track, bank };
	inTurn(() => save(swap), true);
}

async function start() {
	listFonts().catch(report);
	const list = await fetch("/songs");
	songs = await list.json();
	queue = readQueue(localStorage.getItem("queue"), new Set(songs.map((s) => s.id)));
	const accepts = list.headers.get("accept-post") ?? "", take = installDrops({ accepts, send: dropFiles, refuse: showProblem });
	if (accepts) takeFiles = take;
	const wanted = decodeURIComponent(location.hash.slice(1));
	const first = songs.find((s) => s.id === wanted) ?? songs[0];
	if (first) openSong(first.id);
	show(panel, false);
	const saves = new EventSource("/saves");
	saves.onmessage = ({ data }) => {
		const id: string | null = JSON.parse(data);
		if (id === null) listSongs().catch(report);
		else if (id === open) loadSong().catch(report);
	};
	// A phone that slept may have missed a save.
	saves.onopen = () => loadSong().catch(report);
}
start().catch(report);
