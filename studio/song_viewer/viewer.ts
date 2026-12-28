// Purpose: move through a song's panels and play it. Shows songs, never edits them. LLM-built.

import { PPQ, ticksToSeconds } from "../../src/kernel.ts";
import { colors, drawNotes, drawSong, drawSpectrum, noteArea, paintLoudness, pitchName, pitchRange, rowHeight, RULER, songArea, SPLIT, type Area, type Down, type Span } from "./draw.ts";
import { installGestures } from "./gestures.ts";
import { type Command, type InputKind, installInput } from "./input.ts";
import { BAR, type Picture } from "./picture.ts";
import type { SongAnswer, SongName } from "./server.ts";

for (const [name, value] of Object.entries(colors)) document.documentElement.style.setProperty(`--${name}`, value);

const PANELS = ["songs", "song", "notes", "spectrum"] as const;
type Panel = (typeof PANELS)[number];
type Drawn = Exclude<Panel, "songs">;
const DRAWN = ["song", "notes", "spectrum"] as const;
const TITLES: Record<Panel, string> = { songs: "Songs", song: "Song", notes: "Notes", spectrum: "Spectrum" };

const get = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const section = Object.fromEntries(PANELS.map((p) => [p, get(`#${p}`)])) as Record<Panel, HTMLElement>;
const canvasOf = (panel: Panel) => section[panel].querySelector("canvas")!;
const strip = get("#strip");
const audio = new Audio();

let songs: SongName[] = [];
let picked = 0;
let open = "";
let version = -1;
let picture: Picture = { tempo: 120, length: BAR, tracks: [] };
let panel: Panel = "song";
let overview = false;
let track = 0;
/** The one place in the song. Playing moves it, and moving it moves the sound. */
let tick = 0;
let sound: { bytes: Uint8Array; image?: OffscreenCanvas } | undefined;
let soundProblem = "";
let playWhenReady = false;
const span: Record<"song" | "near", Span> = { song: { from: 0, length: BAR }, near: { from: 0, length: 4 * BAR } };

/** Height of the rows against their usual height, and the first row in view as a share of all rows. */
const down: Record<Drawn, { zoom: number; from: number }> = {
	song: { zoom: 1, from: 0 }, notes: { zoom: 1, from: 0 }, spectrum: { zoom: 1, from: 0 },
};

const seconds = (ticks: number) => ticksToSeconds(ticks, PPQ, picture.tempo);
const spanOf = (p: Panel) => (p === "song" ? span.song : span.near);
const areaOf = (p: Panel): Area => (p === "song" ? songArea : noteArea)(canvasOf(p).clientWidth);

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

/** Pixels for the rows on screen, and for all rows at their usual height. */
function heights(p: Drawn) {
	const height = canvasOf(p).clientHeight, room = Math.max(1, height * (p === "spectrum" ? SPLIT : 1) - RULER);
	if (p === "spectrum") return { room, usual: room, most: 4 };
	if (p === "song") {
		const tracks = Math.max(1, picture.tracks.length), usual = tracks * rowHeight(tracks, height);
		return { room, usual, most: Math.max(160 * tracks, 2 * room) / usual };
	}
	const { low, high } = pitches(), rows = high - low + 1, usual = Math.max(room, rows * 6);
	return { room, usual, most: Math.max(1, (64 * rows) / usual) };
}
const pitches = () => (picture.tracks[track] ? pitchRange(picture.tracks[track], 12) : { low: 60, high: 71 });

function downOf(p: Drawn): Down {
	const { room, usual, most } = heights(p), view = down[p];
	view.zoom = Math.max(Math.min(1, room / usual), Math.min(most, view.zoom));
	const length = room / (usual * view.zoom);
	view.from = Math.max(0, Math.min(view.from, 1 - length));
	return { from: view.from, length };
}

/** Scrolls just far enough to show one row. */
function revealRow(p: Drawn, row: number, rows: number) {
	const { from, length } = downOf(p);
	down[p].from = Math.max((row + 1) / rows - length, Math.min(from, row / rows));
}

function pan(p: Drawn, dx: number, dy: number) {
	const view = spanOf(p), { room } = heights(p);
	view.from -= (dx / areaOf(p).width) * view.length;
	hold(view);
	down[p].from -= (dy / room) * downOf(p).length;
	draw();
}

/** Factors above 1 zoom in. `x` and `y` are shares of the view that stay where they are. */
function zoomAt(p: Drawn, across: number, tall: number, x: number, y: number) {
	const view = spanOf(p), old = view.length;
	view.length = Math.max(Math.min(2 * PPQ, picture.length), Math.min(picture.length, old / across));
	view.from += x * (old - view.length);
	hold(view);
	const before = downOf(p).length;
	down[p].zoom *= tall;
	down[p].from += y * (before - downOf(p).length);
	draw();
}

function noteAt(): number {
	const notes = picture.tracks[track]?.notes ?? [];
	let found = -1;
	for (let i = 0; i < notes.length && notes[i]![0] <= tick; i++) if (tick < notes[i]![0] + notes[i]![1]) found = i;
	return found;
}

let frame = 0;
let paintedTick = 0;
const draw = () => {
	frame ||= requestAnimationFrame(paint);
};

function paint() {
	frame = 0;
	if (!audio.paused) {
		tick = Math.min(picture.length, (audio.currentTime * picture.tempo * PPQ) / 60);
		draw();
	}
	// Follow the sound out of view, unless the view was already moved elsewhere.
	for (const view of [span.song, span.near]) if (inView(view, paintedTick)) keepInView(view);
	paintedTick = tick;
	const note = noteAt(), current = picture.tracks[track];
	const block = current?.blocks.find((b) => tick >= b.at && tick < b.at + b.length);

	drawSong(canvasOf("song"), picture, span.song, track, downOf("song"));
	drawNotes(canvasOf("notes"), picture, span.near, track, note, downOf("notes"));
	drawSpectrum(canvasOf("spectrum"), span.near, sound, seconds, tick, downOf("spectrum"));
	for (const p of DRAWN) {
		const area = areaOf(p), view = spanOf(p), head = section[p].querySelector<HTMLElement>(".playhead")!;
		head.style.transform = `translateX(${area.left + ((tick - view.from) / view.length) * area.width}px)`;
		head.hidden = !inView(view, tick);
		if (p === "spectrum") head.style.bottom = `${(1 - SPLIT) * 100}%`;
		const here = section[p].querySelector<HTMLElement>(".here")!, before = tick < view.from;
		here.hidden = !head.hidden || overview;
		here.toggleAttribute("data-before", before);
		const bar = `bar ${Math.floor(tick / BAR) + 1}`;
		set(here, before ? `← ${bar}` : `${bar} →`);
	}

	const beat = Math.floor(tick / PPQ);
	const line = block?.line ?? current?.line;
	const parts = [
		`bar ${Math.floor(beat / 4) + 1}.${(beat % 4) + 1}`,
		current?.name,
		current?.silent && "no sound",
		block?.name !== current?.name && block?.name,
		note >= 0 && pitchName(current!, current!.notes[note]![2]),
		line && `line ${line}`,
	];
	set(get("#place"), parts.filter(Boolean).join(" · "));
	set(section.song.querySelector("p")!, open);
	set(section.notes.querySelector("p")!, current?.name ?? "");
	set(section.spectrum.querySelector("p")!, soundProblem || "whole song, low to high");
	set(get("#play"), playWhenReady ? "Wait" : audio.paused ? "Play" : "Stop");
}

function set(element: Element, text: string) {
	if (element.textContent !== text) element.textContent = text;
}

function moveTo(next: number) {
	tick = Math.max(0, Math.min(picture.length - 1, Math.round(next)));
	if (audio.src) audio.currentTime = seconds(tick);
	keepInView(span.song);
	keepInView(span.near);
	draw();
}

function revealNote() {
	const { low, high } = pitches(), notes = picture.tracks[track]?.notes ?? [];
	const note = notes[noteAt()] ?? notes.find((n) => n[0] >= tick) ?? notes.at(-1);
	if (note) revealRow("notes", high - note[2], high - low + 1);
}

function pickTrack(next: number) {
	track = Math.max(0, Math.min(picture.tracks.length - 1, next));
	revealRow("song", track, Math.max(1, picture.tracks.length));
	revealNote();
	draw();
}

/** A finger moved the strip itself, so the panel it stops on becomes the current one. */
let swiped = false;

function show(next: Panel, smooth = true) {
	panel = next;
	swiped = false;
	for (const p of PANELS) section[p].toggleAttribute("data-current", p === panel);
	for (const tab of document.querySelectorAll<HTMLElement>("#tabs button")) tab.setAttribute("aria-pressed", String(tab.dataset.panel === panel));
	if (!overview) {
		const { offsetLeft, offsetWidth } = section[panel];
		const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
		strip.scrollTo({ left: offsetLeft - (strip.clientWidth - offsetWidth) / 2, behavior: smooth && !calm ? "smooth" : "instant" });
	}
	showHints();
	draw();
}

function setOverview(next: boolean) {
	overview = next;
	strip.toggleAttribute("data-overview", overview);
	get("#overview").setAttribute("aria-pressed", String(overview));
	show(panel, false);
}

function pickSong(next: number) {
	picked = Math.max(0, Math.min(songs.length - 1, next));
	document.querySelectorAll<HTMLElement>("#song-list button").forEach((button, i) => {
		button.toggleAttribute("data-gamepad-focus", i === picked && document.documentElement.dataset.input !== "touch");
		button.setAttribute("aria-pressed", String(songs[i]!.id === open));
		if (i !== picked) return;
		// scrollIntoView would drag the strip along too.
		const list = get("#songs .stage"), top = button.offsetTop, bottom = top + button.offsetHeight;
		list.scrollTop = Math.max(bottom - list.clientHeight, Math.min(list.scrollTop, top));
	});
}

function zoom(factor: number, tall = 1) {
	if (panel === "songs") return;
	const view = spanOf(panel);
	zoomAt(panel, factor, tall, inView(view, tick) ? (tick - view.from) / view.length : 0.5, 0.5);
}

function step(direction: number) {
	if (panel === "song") return moveTo((direction > 0 ? Math.floor(tick / BAR) + 1 : Math.ceil(tick / BAR) - 1) * BAR);
	if (panel === "spectrum") return moveTo((direction > 0 ? Math.floor(tick / PPQ) + 1 : Math.ceil(tick / PPQ) - 1) * PPQ);
	const starts = (picture.tracks[track]?.notes ?? []).map((n) => n[0]);
	const next = direction > 0 ? starts.find((s) => s > tick) : starts.findLast((s) => s < tick);
	if (next === undefined) return;
	moveTo(next);
	revealNote();
}

async function play() {
	if (playWhenReady || !audio.paused) {
		playWhenReady = false;
		audio.pause();
	} else if (!audio.src) {
		playWhenReady = !soundProblem;
	} else {
		moveTo(tick >= picture.length - 1 ? 0 : tick);
		try {
			await audio.play();
			soundProblem = "";
		} catch (error) {
			if ((error as Error).name !== "AbortError") soundProblem = "press Play again";
		}
	}
	draw();
}

const besides = (by: number) => PANELS[Math.max(0, Math.min(PANELS.length - 1, PANELS.indexOf(panel) + by))]!;

const commands: Record<Command, () => void> = {
	left: () => (overview ? show(besides(-1)) : step(-1)),
	right: () => (overview ? show(besides(1)) : step(1)),
	up: () => (overview ? show(besides(-2)) : panel === "songs" ? pickSong(picked - 1) : pickTrack(track - 1)),
	down: () => (overview ? show(besides(2)) : panel === "songs" ? pickSong(picked + 1) : pickTrack(track + 1)),
	open: () => {
		if (overview) setOverview(false);
		else if (panel === "songs") songs[picked] && openSong(songs[picked].id);
		else if (panel === "song") show("notes");
		else play();
	},
	back: () => (overview ? setOverview(false) : show(panel === "song" ? "songs" : "song")),
	previous: () => show(besides(-1)),
	next: () => show(besides(1)),
	less: () => zoom(0.5),
	more: () => zoom(2),
	shorter: () => zoom(1, 1 / 1.5),
	taller: () => zoom(1, 1.5),
	play,
	overview: () => setOverview(!overview),
};

const NAMES: Record<"keyboard" | "gamepad", string[]> = {
	keyboard: ["Enter", "Esc", "Q E", "- +", "[ ]", "Space", "O"],
	gamepad: ["A", "B", "LB RB", "LT RT", "X Y", "Start", "Select"],
};
function showHints() {
	const kind = document.documentElement.dataset.input === "gamepad" ? "gamepad" : "keyboard";
	const main = overview || panel === "songs" ? "open" : panel === "song" ? "notes" : "play";
	const does = [main, "back", "panels", "zoom", "height", "play", overview ? "close all" : "see all"];
	set(get("#hints"), NAMES[kind].map((name, i) => `${name} ${does[i]}`).join(" · "));
}

function run(command: Command, from: InputKind) {
	const root = document.documentElement;
	root.dataset.input = from;
	root.toggleAttribute("data-gamepad-active", from === "gamepad");
	commands[command]();
	showHints();
	pickSong(picked);
}

async function loadSound() {
	const id = open, wanted = version;
	const stale = () => id !== open || wanted !== version;
	try {
		const [music, bytes] = await Promise.all(
			["audio", "loudness"].map(async (part) => {
				const answer = await fetch(`/songs/${encodeURIComponent(id)}/${part}`);
				if (!answer.ok) throw new Error(await answer.text());
				return answer.blob();
			}),
		);
		const data = new Uint8Array(await bytes!.arrayBuffer());
		if (stale()) return;
		const playing = !audio.paused || playWhenReady;
		if (audio.src) URL.revokeObjectURL(audio.src);
		// The whole file is here, so jumping around needs no network.
		audio.src = URL.createObjectURL(music!);
		sound = { bytes: data, image: paintLoudness(data) };
		playWhenReady = false;
		audio.currentTime = seconds(tick);
		if (playing) await play();
	} catch (error) {
		if (stale()) return;
		soundProblem = `no sound: ${(error as Error).message}`;
		playWhenReady = false;
	}
	draw();
}

async function loadSong() {
	const id = open;
	const response = await fetch(`/songs/${encodeURIComponent(id)}`);
	if (!response.ok) throw new Error(await response.text());
	const answer: SongAnswer = await response.json();
	if (id !== open) return;
	const problem = get("#problem");
	problem.hidden = answer.problems.length === 0;
	set(problem, answer.problems.slice(0, 3).join("\n"));
	if (!answer.picture || answer.version === version) return;
	const fresh = version === -1;
	version = answer.version;
	const whole = span.song.length >= picture.length;
	picture = answer.picture;
	picture.length = Math.max(1, picture.length);
	if (fresh || whole) span.song.length = picture.length;
	span.song.length = Math.min(span.song.length, picture.length);
	span.near.length = Math.min(fresh ? 4 * BAR : span.near.length, picture.length);
	soundProblem = "";
	tick = Math.min(tick, picture.length - 1);
	if (fresh) for (const p of DRAWN) down[p] = { zoom: 1, from: 0 };
	hold(span.song);
	hold(span.near);
	pickTrack(track);
	await loadSound();
}

const report = (error: unknown) => {
	get("#problem").hidden = false;
	set(get("#problem"), `Cannot reach the song server. ${(error as Error).message}`);
};

function openSong(id: string) {
	if (id !== open) {
		audio.pause();
		if (audio.src) URL.revokeObjectURL(audio.src);
		audio.removeAttribute("src");
		sound = undefined;
		playWhenReady = false;
		open = id;
		version = -1;
		track = tick = span.song.from = span.near.from = 0;
		history.replaceState(null, "", `#${encodeURIComponent(id)}`);
		loadSong().catch(report);
	}
	pickSong(songs.findIndex((s) => s.id === id));
	show("song");
}

function button(text: string, press: () => void) {
	const made = document.createElement("button");
	made.className = "button";
	made.type = "button";
	made.textContent = text;
	made.addEventListener("click", press);
	return made;
}

for (const p of PANELS) {
	const tab = button(TITLES[p], () => {
		if (overview) setOverview(false);
		show(p);
	});
	tab.dataset.panel = p;
	get("#tabs").append(tab);
	section[p].addEventListener("click", () => {
		if (!overview) return p !== panel && show(p);
		panel = p;
		setOverview(false);
	});
	if (p === "songs") continue;
	const zooms = document.createElement("div");
	zooms.className = "joined";
	for (const [text, name, factor] of [["−", "Zoom out", 0.5], ["+", "Zoom in", 2]] as const) {
		const made = button(text, () => {
			show(p);
			zoom(factor);
		});
		made.ariaLabel = `${name} ${TITLES[p]}`;
		zooms.append(made);
	}
	section[p].querySelector("header")!.append(zooms);

	const here = button("", () => {
		keepInView(spanOf(p));
		draw();
	});
	here.classList.add("here");
	section[p].querySelector(".stage")!.append(here);

	const across = (x: number) => (x - areaOf(p).left) / areaOf(p).width;
	const scrub = (x: number) => moveTo(spanOf(p).from + Math.max(0, Math.min(0.999, across(x))) * spanOf(p).length);
	installGestures(canvasOf(p), {
		enabled: () => !overview,
		scrubs: (y) => y < RULER,
		scrub,
		tap: (x, y) => {
			if (across(x) >= 0) scrub(x);
			if (p !== "song") return;
			const { from, length } = downOf(p), row = Math.floor((from + ((y - RULER) / heights(p).room) * length) * picture.tracks.length);
			if (row < picture.tracks.length) pickTrack(row);
		},
		pan: (dx, dy) => pan(p, dx, dy),
		zoom: (wide, tall, x, y) =>
			zoomAt(p, wide, tall, Math.max(0, Math.min(1, across(x))), Math.max(0, Math.min(1, (y - RULER) / heights(p).room))),
	});
}
get("#play").addEventListener("click", play);
get("#overview").addEventListener("click", () => setOverview(!overview));
for (const [text, name, command] of [["−", "Zoom out", "less"], ["+", "Zoom in", "more"]] as const) {
	const made = button(text, () => commands[command]());
	made.ariaLabel = name;
	get("#zooms").append(made);
}
strip.addEventListener("touchmove", (event) => {
	swiped ||= !(event.target instanceof HTMLCanvasElement);
}, { passive: true });
strip.addEventListener("scrollend", () => {
	if (!swiped || overview) return;
	const middle = strip.scrollLeft + strip.clientWidth / 2;
	const off = (p: Panel) => Math.abs(section[p].offsetLeft + section[p].offsetWidth / 2 - middle);
	show(PANELS.reduce((best, p) => (off(p) < off(best) ? p : best)));
});
for (const event of ["play", "pause", "ended", "seeked"]) audio.addEventListener(event, draw);
new ResizeObserver(() => {
	show(panel, false);
	draw();
}).observe(strip);
document.fonts.addEventListener("loadingdone", draw);

const hasGamepads = installInput(run, (x, y) => {
	if (panel === "songs" || overview) return;
	if (x) moveTo(tick + (x / areaOf(panel).width) * spanOf(panel).length);
	if (y) pan(panel, 0, -y);
});
document.documentElement.dataset.input = matchMedia("(pointer: coarse)").matches ? "touch" : "keyboard";

async function start() {
	songs = await (await fetch("/songs")).json();
	get("#song-list").append(
		...songs.map(({ id, name }) => {
			const item = document.createElement("li");
			item.append(button(name, () => openSong(id)));
			return item;
		}),
	);
	if (!hasGamepads) {
		const note = document.createElement("p");
		note.className = "note";
		note.textContent = "This browser hides gamepads on this address. Chrome and Chromium show them.";
		get("#songs .stage").append(note);
	}
	const wanted = decodeURIComponent(location.hash.slice(1));
	const first = songs.find((s) => s.id === wanted) ?? songs[0];
	if (first) openSong(first.id);
	show("song", false);
	const saves = new EventSource("/saves");
	saves.onmessage = ({ data }) => {
		if (JSON.parse(data) === open) loadSong().catch(report);
	};
	// A phone that slept may have missed a save.
	saves.onopen = () => loadSong().catch(report);
}
start().catch(report);
