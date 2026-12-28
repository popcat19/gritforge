// Purpose: move through a song's panels and play it. Shows songs, never edits them. LLM-built.

import { PPQ, ticksToSeconds } from "../../src/kernel.ts";
import { colors, drawNotes, drawSong, drawSpectrum, noteArea, paintLoudness, pitchName, rowHeight, songArea, type Area, type Span } from "./draw.ts";
import { type Command, type InputKind, installInput } from "./input.ts";
import { BAR, type Picture } from "./picture.ts";
import type { SongAnswer, SongName } from "./server.ts";

for (const [name, value] of Object.entries(colors)) document.documentElement.style.setProperty(`--${name}`, value);

const PANELS = ["songs", "song", "notes", "spectrum"] as const;
type Panel = (typeof PANELS)[number];
const TITLES: Record<Panel, string> = { songs: "Songs", song: "Song", notes: "Notes", spectrum: "Spectrum" };

const get = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const section = Object.fromEntries(PANELS.map((p) => [p, get(`#${p}`)])) as Record<Panel, HTMLElement>;
const canvasOf = (panel: Panel) => section[panel].querySelector("canvas")!;
const strip = get("#strip"), scroller = get("#song .scroller"), spacer = get("#song .spacer");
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

const seconds = (ticks: number) => ticksToSeconds(ticks, PPQ, picture.tempo);
const spanOf = (p: Panel) => (p === "song" ? span.song : span.near);
const areaOf = (p: Panel): Area => (p === "song" ? songArea : noteArea)(canvasOf(p).clientWidth);

/** Pages only when the place leaves the view, so the picture stands still while you look at it. */
function keepInView(view: Span) {
	if (tick < view.from || tick >= view.from + view.length) view.from = Math.floor(tick / BAR) * BAR;
	view.from = Math.max(0, Math.min(view.from, picture.length - view.length));
}

function noteAt(): number {
	const notes = picture.tracks[track]?.notes ?? [];
	let found = -1;
	for (let i = 0; i < notes.length && notes[i]![0] <= tick; i++) if (tick < notes[i]![0] + notes[i]![1]) found = i;
	return found;
}

let frame = 0;
const draw = () => {
	frame ||= requestAnimationFrame(paint);
};

function paint() {
	frame = 0;
	if (!audio.paused) {
		tick = Math.min(picture.length, (audio.currentTime * picture.tempo * PPQ) / 60);
		draw();
	}
	keepInView(span.song);
	keepInView(span.near);
	const note = noteAt(), current = picture.tracks[track];
	const block = current?.blocks.find((b) => tick >= b.at && tick < b.at + b.length);

	const height = scroller.clientHeight, all = 20 + rowHeight(picture.tracks.length, height) * picture.tracks.length;
	spacer.style.height = `${Math.max(0, all - height)}px`;
	drawSong(canvasOf("song"), picture, span.song, track, scroller.scrollTop);
	drawNotes(canvasOf("notes"), picture, span.near, track, note);
	drawSpectrum(canvasOf("spectrum"), span.near, sound, seconds, tick);
	for (const p of ["song", "notes", "spectrum"] as const) {
		const area = areaOf(p), view = spanOf(p), head = section[p].querySelector<HTMLElement>(".playhead")!;
		head.style.transform = `translateX(${area.left + ((tick - view.from) / view.length) * area.width}px)`;
		if (p === "spectrum") head.style.bottom = "40%";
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
	draw();
}

function pickTrack(next: number) {
	track = Math.max(0, Math.min(picture.tracks.length - 1, next));
	const row = rowHeight(picture.tracks.length, scroller.clientHeight), top = track * row;
	if (top < scroller.scrollTop) scroller.scrollTop = top;
	const spare = scroller.clientHeight - 20 - row;
	if (top > scroller.scrollTop + spare) scroller.scrollTop = top - spare;
	draw();
}

function show(next: Panel, smooth = true) {
	panel = next;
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

function zoom(factor: number) {
	if (panel === "songs") return;
	const view = spanOf(panel), old = view.length;
	const least = Math.min(BAR, picture.length);
	view.length = Math.max(least, Math.min(picture.length, old * factor));
	// The place stays where it was on screen.
	view.from = Math.max(0, Math.min(tick - (tick - view.from) * (view.length / old), picture.length - view.length));
	draw();
}

function step(direction: number) {
	if (panel === "song") return moveTo((direction > 0 ? Math.floor(tick / BAR) + 1 : Math.ceil(tick / BAR) - 1) * BAR);
	if (panel === "spectrum") return moveTo((direction > 0 ? Math.floor(tick / PPQ) + 1 : Math.ceil(tick / PPQ) - 1) * PPQ);
	const starts = (picture.tracks[track]?.notes ?? []).map((n) => n[0]);
	const next = direction > 0 ? starts.find((s) => s > tick) : starts.findLast((s) => s < tick);
	if (next !== undefined) moveTo(next);
}

async function play() {
	if (playWhenReady || !audio.paused) {
		playWhenReady = false;
		audio.pause();
	} else if (!audio.src) {
		playWhenReady = !soundProblem;
	} else {
		if (tick >= picture.length - 1) moveTo(0);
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
	less: () => zoom(2),
	more: () => zoom(0.5),
	play,
	overview: () => setOverview(!overview),
};

const NAMES: Record<"keyboard" | "gamepad", string[]> = {
	keyboard: ["Enter", "Esc", "Q E", "- +", "Space", "O"],
	gamepad: ["A", "B", "LB RB", "LT RT", "Start", "Select"],
};
function showHints() {
	const kind = document.documentElement.dataset.input === "gamepad" ? "gamepad" : "keyboard";
	const main = overview || panel === "songs" ? "open" : panel === "song" ? "notes" : "play";
	const does = [main, "back", "panels", "zoom", "play", overview ? "close all" : "see all"];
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
		moveTo(tick);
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
	for (const [text, name, factor] of [["−", "Zoom out", 2], ["+", "Zoom in", 0.5]] as const) {
		const made = button(text, () => {
			show(p);
			zoom(factor);
		});
		made.ariaLabel = `${name} ${TITLES[p]}`;
		zooms.append(made);
	}
	section[p].querySelector("header")!.append(zooms);

	const canvas = canvasOf(p);
	const point = (event: MouseEvent) => {
		if (overview) return;
		const area = areaOf(p), view = spanOf(p), across = (event.offsetX - area.left) / area.width;
		if (across >= 0) moveTo(view.from + Math.min(0.999, across) * view.length);
	};
	canvas.addEventListener("pointermove", (event) => {
		if (!event.buttons || overview) return;
		canvas.setPointerCapture(event.pointerId);
		point(event);
	});
	canvas.addEventListener("click", (event) => {
		point(event);
		if (p !== "song" || overview || event.offsetY < 20) return;
		const row = rowHeight(picture.tracks.length, scroller.clientHeight);
		pickTrack(Math.floor((event.offsetY - 20 + scroller.scrollTop) / row));
	});
}
get("#play").addEventListener("click", play);
get("#overview").addEventListener("click", () => setOverview(!overview));
scroller.addEventListener("scroll", draw);
for (const event of ["play", "pause", "ended", "seeked"]) audio.addEventListener(event, draw);
new ResizeObserver(() => {
	show(panel, false);
	draw();
}).observe(strip);
document.fonts.addEventListener("loadingdone", draw);

const hasGamepads = installInput(run, (pixels) => {
	if (pixels && panel !== "songs" && !overview) moveTo(tick + (pixels / areaOf(panel).width) * spanOf(panel).length);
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
