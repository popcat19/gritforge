// Purpose: move through a song's panels and play it. Clips and notes can be edited when the server allows it. LLM-built.

import { PPQ, ticksToSeconds } from "../../src/kernel.ts";
import { colors, drawNotes, forgetSong, drawSong, drawSpectrum, noteArea, noteRange, pitchName, pitchRange, rowHeight, RULER, songArea, SPLIT, type Area, type Down, type Loudness, type Span } from "./draw.ts";
import { installGestures } from "./gestures.ts";
import { type Command, type InputKind, installInput } from "./input.ts";
import { installKeysList } from "./keys-list.ts";
import { installNodes } from "./node-canvas.ts";
import { withNote } from "./note-drag.ts";
import { installNoteTool } from "./note-tool.ts";
import { BAR, notesBetween, type Picture } from "./picture.ts";
import { createPlayer } from "./player.ts";
import { FRAMES_PER_SECOND, SOUND_FACTS } from "./loudness.ts";
import { createSpectrum, type Spectrum } from "./spectrum-parts.ts";
import { createStream } from "./song-stream.ts";
import { createSteadyClock } from "./steady-clock.ts";
import { installScrollBars } from "./scroll-bars.ts";
import type { NoteEdit } from "../../src/note-edit.ts";
import type { ClipEdit } from "../../src/song-edit.ts";
import { installDrops } from "./file-drop.ts";
import type { BankEdit, DropAnswer, EditAnswer, SongAnswer, SongName } from "./server.ts";

for (const [name, value] of Object.entries(colors)) document.documentElement.style.setProperty(`--${name}`, value);

const PANELS = ["songs", "song", "notes", "spectrum"] as const;
type Panel = (typeof PANELS)[number];
type Drawn = Exclude<Panel, "songs">;
const DRAWN = ["song", "notes", "spectrum"] as const;
/** Song and Notes share one frame of the strip, so they share a tab too. */
const TABS = { songs: "Songs", song: "Song", spectrum: "Spectrum" } as const;
const tabOf = (p: Panel) => (p === "notes" ? "song" : p);

const get = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const section = Object.fromEntries(PANELS.map((p) => [p, get(`#${p}`)])) as Record<Panel, HTMLElement>;
const canvasOf = (panel: Panel) => section[panel].querySelector("canvas")!;
const strip = get("#strip"), pair = get("#pair"), divider = get("#split");
const frameOf = (p: Panel) => (tabOf(p) === "song" ? pair : section[p]);
// The last frame lands just short of the end, so Play would otherwise resume there.
const player = createPlayer(() => draw(), () => moveTo(0));

let songs: SongName[] = [];
let picked = 0;
let open = "";
let version = -1;
let picture: Picture = { tempo: 120, length: BAR, clips: [], tracks: [] };
/** As the server last sent it. `picture` also has the notes that are still being saved. */
let saved = picture;
let drafts: NoteEdit[] = [];
let panel: Panel = "song";
let overview = false;
let track = 0;
/** What was tapped, as places in the current track's lists. -1 is nothing. `spot` is an empty bar, in ticks. */
const NOTHING = { block: -1, note: -1, spot: -1 };
let chosen = NOTHING;
/** Counts taps on Song, so a save that comes back late does not undo a newer choice. */
let taps = 0;
/** Missing when the server only shows songs. */
let edits: SongAnswer["edits"];
let saving = false;
/** What keys sound like since `version`. */
let keySounds = { version: -1, sounds: new Map<string, Promise<ArrayBuffer | undefined>>() };
/** The edit being saved only moves notes or clips. */
let soundsStay = false;
/** Edits pressed while another one is saving. A tap on Song in between drops those meant for the clip chosen before. */
let waiting: { press: () => void; taps: number; track: number; history: boolean }[] = [];
/** Says so at once, not at the next repaint. */
function setSaving(next: boolean) {
	saving = next;
	get("#edit").ariaBusy = String(next);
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
/** How far a finger has pulled the chosen block, in ticks. */
let pulled = 0;
/** The one place in the song. Playing moves it, and moving it moves the sound. */
let tick = 0;
let sound: Spectrum | undefined;
let soundProblem = "";
/** The version of the song that is heard. The old sound plays on until the new one is made. */
let heard = -1;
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

/** As in JukeBox, following waits this long after the view was touched. */
const FOLLOW_WAIT = 3000;
let following = localStorage.getItem("follow") !== "off";
let touchedAt = -FOLLOW_WAIT, followedAt = 0;
/** Keeps the place in the middle, except near the ends of the song. Glides over a short jump and cuts to a far one, like a loop back to the start. */
function centre(view: Span, width: number, seconds: number) {
	const middle = (at: number) => Math.max(0, Math.min(at - view.length / 2, picture.length - view.length));
	const moved = tick - paintedTick, jumped = moved < 0 || moved > PPQ;
	// How far off the view was, so a view that was right stays exactly right, also at the ends.
	const off = view.from - middle(jumped ? tick : paintedTick);
	view.from = middle(tick);
	if (Math.abs(off) <= view.length && (Math.abs(off) / view.length) * width >= 1) view.from += off * (1 - Math.min(1, seconds * 10));
}

const KEY_HEIGHT = 16;
/** Pixels for the rows on screen, and for all rows at their usual height. */
function heights(p: Drawn) {
	const height = canvasOf(p).clientHeight, room = Math.max(1, height * (p === "spectrum" ? SPLIT : 1) - RULER);
	if (p === "spectrum") return { room, usual: room, most: 4 };
	if (p === "song") {
		const tracks = Math.max(1, picture.tracks.length), usual = tracks * rowHeight(tracks, height);
		return { room, usual, most: Math.max(160 * tracks, 2 * room) / usual };
	}
	// Keys keep their height, so a bigger panel shows more of them.
	const { low, high } = noteRange(picture.tracks[track]);
	return { room, usual: (high - low + 1) * KEY_HEIGHT, most: 4 };
}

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
	view.length = Math.max(Math.min(2 * PPQ, picture.length), Math.min(Math.max(picture.length, old), old / across));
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
	const [first, end] = notesBetween(notes, tick, tick + 1);
	for (let i = first; i < end; i++) if (tick < notes[i]![0] + notes[i]![1]) found = i;
	return found;
}

let frame = 0;
let paintedTick = 0;
let notesWidth = 0;
const clock = createSteadyClock();
const draw = () => {
	frame ||= requestAnimationFrame(paint);
};

function paint(now: number) {
	frame = 0;
	if (!player.paused) {
		tick = Math.min(picture.length, (clock.at(player.time, now) * picture.tempo * PPQ) / 60);
		draw();
	} else clock.stop();
	// A wider Notes panel shows more time, even past the end of a short song.
	const wide = areaOf("notes").width;
	if (wide > 0) {
		if (notesWidth) span.near.length *= wide / notesWidth;
		notesWidth = wide;
	}
	// Follow the sound out of view, unless the view was already moved elsewhere.
	const follows = following && !player.paused && now - touchedAt >= FOLLOW_WAIT;
	for (const [p, view] of [["song", span.song], ["notes", span.near]] as const) {
		if (follows) centre(view, areaOf(p).width, Math.min(0.1, (now - followedAt) / 1000));
		else if (inView(view, paintedTick)) keepInView(view);
	}
	followedAt = now;
	paintedTick = tick;
	const note = noteAt(), current = picture.tracks[track];
	const block = current?.blocks.find((b) => tick >= b.at && tick < b.at + b.length);

	drawSong(canvasOf("song"), pulled ? withPull() : picture, span.song, track, downOf("song"), chosen.block, chosen.spot);
	showEdits();
	const { held } = noteTool, pen = noteTool.pen();
	drawNotes(canvasOf("notes"), held ? withNote(picture, held) : picture, span.near, track, held ? -1 : tick, downOf("notes"), chosen.note, ghosts, glowing ? sound : undefined, seconds, pen);
	const frameAt = (at: number) => seconds(at) * FRAMES_PER_SECOND;
	sound?.look(frameAt(span.near.from), frameAt(span.near.from + span.near.length), frameAt(tick));
	drawSpectrum(canvasOf("spectrum"), span.near, sound, seconds, tick, downOf("spectrum"));
	for (const p of DRAWN) {
		const area = areaOf(p), view = spanOf(p), head = section[p].querySelector<HTMLElement>(".playhead")!;
		head.style.transform = `translateX(${area.left + ((tick - view.from) / view.length) * area.width}px)`;
		head.hidden = !inView(view, tick);
		if (p === "spectrum") {
			head.style.bottom = `calc(var(--bar, 0px) + (100% - var(--bar, 0px)) * ${1 - SPLIT})`;
			head.style.visibility = sound ? "" : "hidden";
		}
		bars[p].update(area.left, p === "spectrum" ? SPLIT : 1);
		const here = section[p].querySelector<HTMLElement>(".here")!, before = tick < view.from;
		here.hidden = !head.hidden || overview;
		here.toggleAttribute("data-before", before);
		const bar = `bar ${Math.floor(tick / BAR) + 1}`;
		set(here, before ? `← ${bar}` : `${bar} →`);
	}

	const picked = current?.blocks[chosen.block], pickedNote = held?.to ? pen?.note : current?.notes[chosen.note];
	const line = (picked ?? block)?.line ?? current?.line;
	const pick = pickedNote ? `${pitchName(current!, pickedNote[2])} at ${barBeat(pickedNote[0])}` : picked ? `${picked.name || current!.name} at ${barBeat(picked.at + pulled)}` : chosen.spot >= 0 && `empty at ${barBeat(chosen.spot)}`;
	const parts = [
		barBeat(tick),
		current?.name,
		current?.silent && "no sound",
		block?.name !== current?.name && block?.name,
		note >= 0 && pitchName(current!, current!.notes[note]![2]),
	];
	set(get("#place"), parts.filter(Boolean).join(" · "));
	set(get("#title"), soundProblem || [pick ?? open, line && `line ${line}`, heard >= 0 && heard !== version && "making the new sound"].filter(Boolean).join(" · "));
	set(section.song.querySelector("p")!, open);
	set(section.notes.querySelector("p")!, current?.name ?? "");
	set(section.spectrum.querySelector("p")!, "whole song, low to high");
	get("#play").ariaLabel = playWhenReady ? "Wait" : player.paused ? "Play" : "Stop";
}

function barBeat(at: number) {
	const beat = Math.floor(at / PPQ);
	return `bar ${Math.floor(beat / 4) + 1}.${(beat % 4) + 1}`;
}

function set(element: Element, text: string) {
	if (element.textContent !== text) element.textContent = text;
}

function moveTo(next: number) {
	tick = Math.max(0, Math.min(picture.length - 1, Math.round(next)));
	player.seek(seconds(tick));
	keepInView(span.song);
	keepInView(span.near);
	draw();
}

function revealNote() {
	const { low, high } = noteRange(picture.tracks[track]), notes = picture.tracks[track]?.notes ?? [];
	const note = notes[noteAt()] ?? notes.find((n) => n[0] >= tick) ?? notes.at(-1);
	if (note) revealRow("notes", high - note[2], high - low + 1);
}

function centreNotes() {
	const current = picture.tracks[track];
	if (!current) return;
	const { low, high } = noteRange(current), used = pitchRange(current, 1);
	down.notes.from = (high - (used.low + used.high) / 2 + 0.5) / (high - low + 1) - downOf("notes").length / 2;
	revealNote();
}

function pickTrack(next: number, fresh = false) {
	const before = track;
	track = Math.max(0, Math.min(picture.tracks.length - 1, next));
	revealRow("song", track, Math.max(1, picture.tracks.length));
	if (fresh || track !== before) {
		chosen = NOTHING;
		centreNotes();
	}
	draw();
}

/** A finger or wheel moved the strip itself, so the panel it stops on becomes the current one. */
let swiped = false;

function show(next: Panel, smooth = true) {
	panel = next;
	swiped = false;
	if (nodes.on) nodes.show(next);
	for (const p of PANELS) section[p].toggleAttribute("data-current", p === panel);
	for (const tab of document.querySelectorAll<HTMLElement>("#tabs button")) tab.setAttribute("aria-pressed", String(tab.dataset.panel === tabOf(panel)));
	if (!overview && !nodes.on) {
		const { offsetLeft, offsetWidth } = frameOf(panel);
		const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
		strip.scrollTo({ left: offsetLeft - (strip.clientWidth - offsetWidth) / 2, behavior: smooth && !calm ? "smooth" : "instant" });
	}
	showHints();
	draw();
}

/** Song's share of the height it has together with Notes. */
let share = 0.5;
/** A phone on its side has no height to share, so Notes sits beside Song. Matches viewer.css. */
const beside = matchMedia("(max-height: 560px)");
const pairSize = () => Math.max(1, beside.matches ? pair.clientWidth - divider.offsetWidth : pair.clientHeight - divider.offsetHeight);
function setShare(next: number) {
	if (nodes.on) return;
	// Each side keeps its names or bar numbers and a little more.
	const least = Math.min(0.5, (beside.matches ? 140 : edits ? 88 : 52) / pairSize());
	share = Math.max(least, Math.min(1 - least, next));
	pair.style.setProperty("--shares", `minmax(0, ${share}fr) auto minmax(0, ${1 - share}fr)`);
	divider.ariaOrientation = beside.matches ? "vertical" : "horizontal";
	divider.ariaValueNow = String(Math.round(share * 100));
	draw();
}
/** Even, then mostly Song, then mostly Notes. */
const nextShare = () => setShare(share < 0.4 ? 0.5 : share > 0.6 ? 0 : 0.8);

function setOverview(next: boolean) {
	overview = next;
	strip.toggleAttribute("data-overview", overview);
	get("#overview").setAttribute("aria-pressed", String(overview));
	show(panel, false);
}

/** The same panels as nodes on a canvas, for screens with room to spare. */
const nodes = installNodes({
	stage: strip,
	sections: section,
	titles: { songs: "Songs", song: "Song", notes: "Notes", spectrum: "Spectrum" },
	tracks: () => picture.tracks.length,
	pick: (next) => {
		panel = next;
		for (const p of PANELS) section[p].toggleAttribute("data-current", p === panel);
		nodes.select(next);
		showHints();
	},
	draw,
});
/** Matches viewer.css. */
const roomy = matchMedia("(min-width: 900px) and (min-height: 561px)");
let wantsCanvas = (localStorage.getItem("layout") ?? (matchMedia("(pointer: coarse)").matches ? "panels" : "canvas")) === "canvas";
/** On the canvas every control sits in the one dock. Panels keep them where a thumb or the panel needs them. */
const homes = ["#play", "#where", "#history", "#draw", "#ghosts", "#glow", "#zooms", "#loop", "#follow", "#layout", "#keys-button"].map((selector) => {
	const node = get(selector), mark = document.createComment(selector);
	node.before(mark);
	return { node, mark };
});
function placeControls(inDock: boolean) {
	if (inDock === (homes[0]!.node.parentElement === nodes.tools)) return;
	for (const { node, mark } of homes) inDock ? nodes.tools.append(node) : mark.after(node);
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

function setLoop(next: boolean) {
	player.loop = next;
	get("#loop").setAttribute("aria-pressed", String(next));
}

function setFollow(next: boolean) {
	following = next;
	touchedAt = -FOLLOW_WAIT;
	localStorage.setItem("follow", next ? "on" : "off");
	get("#follow").setAttribute("aria-pressed", String(next));
	draw();
}

/** On unless turned off in this browser, as in JukeBox. */
let ghosts = localStorage.getItem("ghosts") !== "off";
function setGhosts(next: boolean) {
	ghosts = next;
	localStorage.setItem("ghosts", next ? "on" : "off");
	get("#ghosts").setAttribute("aria-pressed", String(next));
	draw();
}

/** The song's loudness behind the notes. */
let glowing = localStorage.getItem("glow") !== "off";
function setGlow(next: boolean) {
	glowing = next;
	localStorage.setItem("glow", next ? "on" : "off");
	get("#glow").setAttribute("aria-pressed", String(next));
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
	back: () => (overview ? setOverview(false) : nodes.focused ? nodes.toggleFocus() : show(panel === "song" ? "songs" : "song")),
	previous: () => show(besides(-1)),
	next: () => show(besides(1)),
	less: () => zoom(0.5),
	more: () => zoom(2),
	shorter: () => zoom(1, 1 / 1.5),
	taller: () => zoom(1, 1.5),
	split: () => (nodes.on ? nodes.toggleFocus() : nextShare()),
	canvas: () => {
		if (!roomy.matches) return;
		wantsCanvas = !wantsCanvas;
		localStorage.setItem("layout", wantsCanvas ? "canvas" : "panels");
		setLayout();
	},
	tidy: () => nodes.on && nodes.arrange(),
	ghosts: () => setGhosts(!ghosts),
	glow: () => setGlow(!glowing),
	draw: () => edits && noteTool.toggle(),
	follow: () => setFollow(!following),
	loop: () => setLoop(!player.loop),
	play: () => play(),
	earlier: () => inTurn(() => nudge(-1)),
	later: () => inTurn(() => nudge(1)),
	copy: () => inTurn(copyBlock),
	delete: () => inTurn(deleteBlock),
	undo: () => inTurn(() => save("undo"), true),
	redo: () => inTurn(() => save("redo"), true),
	keys: installKeysList(),
	overview: () => (nodes.on ? nodes.all() : setOverview(!overview)),
};

const NAMES: Record<"keyboard" | "gamepad", string[]> = {
	keyboard: ["Enter", "Esc", "Q E", "- +", "[ ]", "S", "L", "Space", "O"],
	gamepad: ["A", "B", "LB RB", "LT RT", "X Y", "R3", "L3", "Start", "Select"],
};
function showHints() {
	const kind = document.documentElement.dataset.input === "gamepad" ? "gamepad" : "keyboard";
	const main = overview || panel === "songs" ? "open" : panel === "song" ? "notes" : "play";
	const does = [main, "back", "panels", "zoom", "height", nodes.on ? "focus" : "split", "loop", "play", overview ? "close all" : "see all"];
	const editing = edits && kind === "keyboard" && panel === "song" && !overview ? [", . move", "D copy", "Del delete", "Ctrl Z undo"] : [];
	const ghostly = kind === "keyboard" && panel === "notes" && !overview ? [...(edits ? [noteTool.active ? "P stop drawing" : "P draw"] : []), ...(noteTool.active ? ["Ctrl fine", "Ctrl Z undo"] : []), "G ghosts", "H sound"] : [];
	const layout = kind === "keyboard" && roomy.matches ? [nodes.on ? "T tidy" : "", `C ${nodes.on ? "panels" : "canvas"}`].filter(Boolean) : [];
	set(get("#hints"), [...editing, ...ghostly, ...(kind === "keyboard" && !overview ? ["F follow"] : []), ...NAMES[kind].map((name, i) => `${name} ${does[i]}`), ...layout].join(" · "));
}

function run(command: Command, from: InputKind) {
	const root = document.documentElement;
	root.dataset.input = from;
	root.toggleAttribute("data-gamepad-active", from === "gamepad");
	commands[command]();
	showHints();
	pickSong(picked);
}

/** Heard within moments, while the whole song is still being made. */
function streamSound(id: string, made: number) {
	const url = `/songs/${encodeURIComponent(id)}/seconds/${made}`, playing = !player.paused || playWhenReady;
	const fetchSecond = async (second: number) => {
		const answer = await fetch(`${url}/${second}`);
		return answer.ok ? answer.arrayBuffer() : undefined;
	};
	player.stream(createStream(seconds(picture.length), fetchSecond, draw, () => moveTo(0)), seconds(tick));
	playWhenReady = false;
	const isHeard = () => {
		if (id === open && made === version) heard = made;
		draw();
	};
	if (playing) play(true).then(isHeard);
	else isHeard();
}

async function loadSound() {
	const id = open, wanted = version;
	const stale = () => id !== open || wanted !== version;
	streamSound(id, wanted);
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
let hiddenProblem = "";
function showProblem(text: string) {
	if (text !== hiddenProblem) hiddenProblem = "";
	get("#problem").hidden = !text || text === hiddenProblem;
	set(get("#problem p"), text);
}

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
	get("#draw").hidden = !edits;
	draw();
	showProblem([...(lost.get(open) ?? []), ...answer.problems.slice(0, 3)].join("\n"));
	if (!answer.picture || answer.version === version) return false;
	const fresh = version === -1;
	version = answer.version;
	if (fresh || !soundsStay) keySounds = { version, sounds: new Map() };
	const whole = span.song.length >= picture.length;
	const kept = fresh ? undefined : picture.tracks[track]?.blocks[chosen.block];
	saved = answer.picture;
	saved.length = Math.max(1, saved.length);
	picture = drafts.reduce(withNote, saved);
	if (fresh || whole) span.song.length = picture.length;
	span.song.length = Math.min(span.song.length, picture.length);
	if (fresh) span.near.length = Math.min(4 * BAR, picture.length);
	soundProblem = "";
	tick = Math.min(tick, picture.length - 1);
	if (fresh) for (const p of DRAWN) down[p] = { zoom: 1, from: 0 };
	hold(span.song);
	hold(span.near);
	// A save can move notes, so the old choice may now be another one. A clip is the same one if it kept its name and place.
	chosen = { ...NOTHING, block: kept ? (picture.tracks[track]?.blocks.findIndex((b) => b.name === kept.name && b.at === kept.at) ?? -1) : -1 };
	pulled = 0;
	pickTrack(track, fresh);
	if (fresh) {
		setShare(share);
		nodes.resized();
		showHints();
	}
	return true;
}

/** The chosen block, or the one at the place, so keys work without tapping. */
function editable(): number {
	const current = picture.tracks[track];
	if (!edits || saving || !current || current.inline) return -1;
	return chosen.block >= 0 ? chosen.block : chosen.spot >= 0 ? -1 : current.blocks.findLastIndex((b) => tick >= b.at && tick < b.at + b.length);
}

async function save(edit: ClipEdit | NoteEdit | BankEdit | "undo" | "redo") {
	if (!edits || saving) return;
	const id = open, asked = taps, from = track;
	soundsStay = typeof edit === "object" && edit.kind !== "soundfont";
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
		pulled = 0;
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
function saveNote(edit: NoteEdit) {
	drafts.push(edit);
	picture = withNote(picture, edit);
	chosen = { ...chosen, note: -1 };
	draw();
	inTurn(() => save(edit), true);
}

/** Whole bars, so a clip that starts between bars stays as far off as it was. */
const moved = (at: number, by: number) => {
	const next = at + Math.round(by / BAR) * BAR;
	return next < 0 ? at % BAR : next;
};

function moveBlock(by: number) {
	const place = editable(), block = picture.tracks[track]?.blocks[place];
	if (!block || moved(block.at, by) === block.at) return;
	save({ kind: "move", track, place, at: moved(block.at, by) });
}
const nudge = (bars: number) => moveBlock(bars * BAR);

/** Into the first gap after the clip, since two on top of each other look like one. */
function copyBlock() {
	const place = editable(), blocks = picture.tracks[track]?.blocks ?? [], block = blocks[place];
	if (!block) return;
	let at = block.at + block.length;
	for (const b of blocks.toSorted((a, b) => a.at - b.at)) if (b.at < at + block.length && at < b.at + b.length) at = b.at + b.length;
	save({ kind: "copy", track, place, at });
}

function deleteBlock() {
	const place = editable();
	if (place >= 0) save({ kind: "delete", track, place });
}

/** The song as it would be if the finger let go now. */
function withPull(): Picture {
	const current = picture.tracks[track], block = current?.blocks[chosen.block];
	if (!current || !block) return picture;
	const notes = current.notes.map((n): typeof n => (n[3] === chosen.block ? [n[0] + pulled, n[1], n[2], n[3]] : n));
	const blocks = current.blocks.with(chosen.block, { ...block, at: block.at + pulled });
	return { ...picture, tracks: picture.tracks.with(track, { ...current, blocks, notes: notes.sort((a, b) => a[0] - b[0]) }) };
}

const editButtons = ([["←", "Move earlier", "earlier"], ["→", "Move later", "later"], ["Copy", "Copy clip", "copy"], ["Delete", "Delete clip", "delete"], ["↶", "Undo", "undo"], ["↷", "Redo", "redo"]] as const).map(
	([text, name, command]) => {
		const made = button(text, () => commands[command]());
		made.ariaLabel = name;
		made.title = `${name} (${{ earlier: ",", later: ".", copy: "D", delete: "Delete", undo: "Ctrl+Z", redo: "Ctrl+Y" }[command]})`;
		get(command === "undo" || command === "redo" ? "#history" : "#edit").append(made);
		return { made, command };
	},
);
const adder = get<HTMLSelectElement>("#edit select");
adder.addEventListener("change", () => {
	const clip = adder.value, at = chosen.spot;
	adder.selectedIndex = 0;
	if (clip && at >= 0) save({ kind: "add", track, clip, at });
});

function showEdits() {
	get("#edit").hidden = get("#history").hidden = !edits;
	if (!edits) return;
	const current = picture.tracks[track], block = chosen.block >= 0 && !current?.inline, adding = chosen.spot >= 0 && !current?.inline;
	for (const { made, command } of editButtons) {
		const history = command === "undo" || command === "redo";
		made.hidden = !history && !block;
		// While saving, the count is about to change, so the press waits for it.
		made.disabled = !saving && history && edits[command] === 0;
	}
	adder.hidden = !adding;
	adder.disabled = saving;
	const options = ["Add clip", ...picture.clips];
	if (adding && options.join("\n") !== [...adder.options].map((o) => o.text).join("\n")) adder.replaceChildren(...options.map((name, i) => new Option(name, i ? name : "")));
	const hint = get("#edit p");
	hint.hidden = block || adding;
	set(hint, current?.inline ? "This track has notes but no clips" : "Tap a clip or a gap");
}

const report = (error: unknown) => {
	showProblem(`Cannot reach the song server. ${(error as Error).message}`);
};

function openSong(id: string) {
	// Drawn notes are saved first.
	if (id !== open && drafts.length) return inTurn(() => openSong(id), true);
	if (id !== open) {
		player.unload();
		sound = undefined;
		heard = -1;
		edits = undefined;
		waiting = [];
		noteTool.cancel();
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

/** The note under a finger, or the closest one a little beside it. */
function noteNear(x: number, y: number, slop = 14): number {
	const { low, high } = noteRange(picture.tracks[track]), { from, length } = downOf("notes"), { room } = heights("notes"), area = areaOf("notes");
	const step = room / length / (high - low + 1), top = RULER - (from / length) * room;
	const outside = (at: number, start: number, size: number) => Math.max(start - at, 0, at - start - size);
	let best = -1, least = slop;
	(picture.tracks[track]?.notes ?? []).forEach(([start, size, pitch], i) => {
		const left = area.left + ((start - span.near.from) / span.near.length) * area.width;
		const off = Math.hypot(outside(x, left, (size / span.near.length) * area.width), outside(y, top + (high - pitch) * step, step));
		if (off < least) [best, least] = [i, off];
	});
	return best;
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

const notesCanvas = canvasOf("notes");
const noteTool = installNoteTool({
	canvas: notesCanvas,
	button: get("#draw"),
	allowed: () => !!edits && !overview,
	track: () => ({ index: track, track: picture.tracks[track], block: chosen.block }),
	at: (x, y) => {
		const area = areaOf("notes"), { low, high } = noteRange(picture.tracks[track]), { from, length } = downOf("notes");
		if (x < area.left || y < RULER) return undefined;
		return { at: span.near.from + ((x - area.left) / area.width) * span.near.length, pitch: high - Math.floor((from + ((y - RULER) / heights("notes").room) * length) * (high - low + 1)) };
	},
	noteNear,
	ticksPerPixel: () => span.near.length / areaOf("notes").width,
	keyHeight: () => {
		const { low, high } = noteRange(picture.tracks[track]);
		return heights("notes").room / downOf("notes").length / (high - low + 1);
	},
	save: saveNote,
	sound: soundKey,
	ready: (pitch) => player.paused && version >= 0 && void keySound(pitch),
	noClip: () => showProblem("There is no clip here to draw in. Add one in Song."),
	draw,
});

const bars = Object.fromEntries(DRAWN.map((p) => [p, installScrollBars(section[p].querySelector<HTMLElement>(".stage")!, {
	across: () => ({ from: spanOf(p).from / picture.length, length: Math.min(1, spanOf(p).length / picture.length) }),
	down: () => downOf(p),
	mark: () => tick / picture.length,
	scroll: (axis, from) => {
		if (axis === "down") down[p].from = from;
		else {
			spanOf(p).from = from * picture.length;
			hold(spanOf(p));
		}
		draw();
	},
})])) as Record<Drawn, ReturnType<typeof installScrollBars>>;
const touched = (event: PointerEvent | WheelEvent) => {
	const inPanel = event.target instanceof Element && event.target.closest(".stage");
	if (inPanel && (event.type !== "pointermove" || event.buttons)) touchedAt = performance.now();
};
strip.addEventListener("pointerdown", touched, { capture: true });
strip.addEventListener("pointermove", touched, { capture: true });
strip.addEventListener("wheel", touched, { capture: true, passive: true });

function button(text: string, press: () => void) {
	const made = document.createElement("button");
	made.className = "button";
	made.type = "button";
	made.textContent = text;
	made.addEventListener("click", press);
	return made;
}

for (const [p, title] of Object.entries(TABS) as [Panel, string][]) {
	const tab = button(title, () => {
		if (overview) setOverview(false);
		show(p);
	});
	tab.dataset.panel = p;
	get("#tabs").append(tab);
}
for (const p of PANELS) {
	section[p].addEventListener("click", () => {
		if (nodes.on) return;
		if (!overview) return p !== panel && show(p);
		panel = p;
		setOverview(false);
	});
	if (p === "songs") continue;
	const here = button("", () => {
		touchedAt = -FOLLOW_WAIT;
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
		tap: (x, y, event) => {
			if (p === "notes") {
				if (x < areaOf(p).left && y >= RULER) {
					const { low, high } = noteRange(picture.tracks[track]), { from, length } = downOf(p);
					return void soundKey(high - Math.floor((from + ((y - RULER) / heights(p).room) * length) * (high - low + 1)));
				}
				if (noteTool.active) return noteTool.tap(x, y, event.pointerType === "touch", event.ctrlKey || event.metaKey);
				chosen = { ...chosen, note: noteNear(x, y) };
				return draw();
			}
			if (p !== "song") return;
			taps++;
			const { from, length } = downOf(p), row = Math.floor((from + ((y - RULER) / heights(p).room) * length) * picture.tracks.length);
			if (row >= picture.tracks.length) return;
			pickTrack(row);
			const at = span.song.from + across(x) * span.song.length;
			const block = across(x) < 0 ? -1 : picture.tracks[row]!.blocks.findLastIndex((b) => at >= b.at && at < b.at + b.length);
			const empty = across(x) >= 0 && block < 0 && !!edits && !picture.tracks[row]!.inline;
			chosen = { ...NOTHING, block, spot: empty ? Math.floor(at / BAR) * BAR : -1 };
			// Show the notes of the block without moving the sound.
			if (block >= 0) span.near.from = picture.tracks[row]!.blocks[block]!.at;
			hold(span.near);
			draw();
		},
		grab: (x, y, touch) => {
			if (p === "notes") return noteTool.grab(x, y, touch);
			const block = picture.tracks[track]?.blocks[chosen.block];
			if (p !== "song" || !block || editable() < 0 || across(x) < 0) return false;
			const { from, length } = downOf(p), row = Math.floor((from + ((y - RULER) / heights(p).room) * length) * picture.tracks.length);
			const at = span.song.from + across(x) * span.song.length;
			return row === track && at >= block.at && at < block.at + block.length;
		},
		drag: (dx, dy, fine) => {
			if (p === "notes") return noteTool.drag(dx, dy, fine);
			const block = picture.tracks[track]?.blocks[chosen.block];
			// A save from elsewhere can take the block away in the middle of a drag.
			if (block) pulled = moved(block.at, (dx / areaOf(p).width) * span.song.length) - block.at;
			draw();
		},
		drop: (done) => {
			if (p === "notes") return noteTool.drop(done);
			// The block stays where it was dropped until the save is back.
			if (done && pulled) return moveBlock(pulled);
			pulled = 0;
			draw();
		},
		pan: (dx, dy) => pan(p, dx, dy),
		// With every row in view already, the wheel moves through the song.
		scroll: (dx, dy) => (dx || downOf(p).length < 0.999 ? pan(p, dx, dy) : pan(p, dy, 0)),
		zoom: (wide, tall, x, y) =>
			zoomAt(p, wide, tall, Math.max(0, Math.min(1, across(x))), Math.max(0, Math.min(1, (y - RULER) / heights(p).room))),
	});
}
get("#play").addEventListener("click", () => play());
get("#problem button").addEventListener("click", () => {
	hiddenProblem = get("#problem p").textContent!;
	showProblem(hiddenProblem);
});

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
get("#loop").addEventListener("click", commands.loop);
setLoop(true);
get("#follow").addEventListener("click", commands.follow);
setFollow(following);
get("#ghosts").addEventListener("click", commands.ghosts);
setGhosts(ghosts);
get("#glow").addEventListener("click", commands.glow);
setGlow(glowing);
get("#draw").addEventListener("click", commands.draw);
get("#overview").addEventListener("click", commands.overview);
get("#keys-button").addEventListener("click", commands.keys);
get("#layout").addEventListener("click", commands.canvas);
roomy.addEventListener("change", setLayout);
setLayout();
for (const [text, name, command] of [["−", "Zoom out", "less"], ["+", "Zoom in", "more"]] as const) {
	const made = button(text, () => commands[command]());
	made.ariaLabel = name;
	made.title = `${name} inside the panel (${command === "less" ? "-" : "+"})`;
	get("#zooms").append(made);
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
	const off = (p: Panel) => Math.abs(frameOf(p).offsetLeft + frameOf(p).offsetWidth / 2 - middle);
	// Starting from the current panel keeps Notes when its frame has not moved.
	show(PANELS.reduce((best, p) => (off(p) < off(best) ? p : best), panel));
});
new ResizeObserver(() => {
	if (nodes.on) return nodes.resized();
	setShare(share);
	show(panel, false);
	draw();
}).observe(strip);
document.fonts.addEventListener("loadingdone", () => {
	forgetSong(canvasOf("song"));
	draw();
});

const hasGamepads = installInput(run, (x, y) => {
	if (panel === "songs" || overview) return;
	if (x) moveTo(tick + (x / areaOf(panel).width) * spanOf(panel).length);
	if (y) pan(panel, 0, -y);
});
document.documentElement.dataset.input = matchMedia("(pointer: coarse)").matches ? "touch" : "keyboard";

function songItem({ id, name }: SongName) {
	const item = document.createElement("li");
	item.append(button(name, () => openSong(id)));
	return item;
}

/** Opens the last file that could be read, and says what went wrong with the others. */
async function dropFiles(files: File[]) {
	const wrong: string[] = [], isBank = (file: File) => /\.(sf[23]|dls)$/i.test(file.name);
	let last: string | undefined, bank: string | undefined;
	// Sound banks go first, so the MIDI files dropped with them can use them.
	for (const file of files.toSorted((a, b) => Number(isBank(b)) - Number(isBank(a)))) {
		showProblem(`Opening ${file.name}`);
		try {
			const response = await fetch(`/songs?name=${encodeURIComponent(file.name)}${bank === undefined ? "" : `&bank=${encodeURIComponent(bank)}`}`, { method: "POST", headers: { "content-type": "application/octet-stream" }, body: file });
			if (!response.ok) throw new Error(response.status === 413 ? "larger than 1 GB" : await response.text());
			const { song, bank: saved, problems }: DropAnswer = await response.json();
			bank = saved ?? bank;
			if (!song) continue;
			songs.push(song);
			get("#song-list").append(songItem(song));
			lost.set(song.id, problems.slice(0, 4).map((p) => `${file.name}: ${p}`));
			last = song.id;
		} catch (error) {
			wrong.push(`${file.name}: ${(error as Error).message}`);
		}
	}
	if (last) {
		lost.set(last, [...wrong, ...lost.get(last)!]);
		openSong(last);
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
	const list = await fetch("/songs");
	songs = await list.json();
	get("#song-list").append(...songs.map(songItem));
	installDrops({ accepts: list.headers.get("accept-post") ?? "", send: dropFiles, refuse: showProblem });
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
