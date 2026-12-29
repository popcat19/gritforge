// Purpose: try the whole song on one surface to drag and zoom, without panels. View only. LLM-built.

import { PPQ, ticksToSeconds } from "../../src/kernel.ts";
import { BAR_WIDTH, type Board, type Camera, drawBoard, KEYS_WIDE, layBoard, type Pick, pickAt } from "./board-draw.ts";
import { colors, type Loudness, RULER } from "./draw.ts";
import { installGestures } from "./gestures.ts";
import { type Command, installInput } from "./input.ts";
import { BAR, type Picture } from "./picture.ts";
import type { SongAnswer, SongName } from "./server.ts";

for (const [name, value] of Object.entries(colors)) document.documentElement.style.setProperty(`--${name}`, value);

const get = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const canvas = get<HTMLCanvasElement>("canvas"), dock = get("#dock"), list = get<HTMLSelectElement>("#songs");
const audio = new Audio();
audio.loop = true;

let open = "", version = -1;
let picture: Picture = { tempo: 120, length: BAR, clips: [], tracks: [] };
let board: Board = layBoard(picture);
const camera: Camera = { x: 0, y: 0, scale: 1 };
let picked: Pick | undefined;
let tick = 0, paintedTick = 0, frame = 0;
let sound: Loudness | undefined;
let playWhenReady = false;

const seconds = (ticks: number) => ticksToSeconds(ticks, PPQ, picture.tempo);
/** Room for the surface: below the bar numbers and above the dock. */
const room = () => ({ width: canvas.clientWidth, height: Math.max(1, dock.offsetTop - RULER) });
const MOST = 6, MARGIN = KEYS_WIDE + 16;
const fitting = (width: number, height: number) => Math.min((room().width - 2 * MARGIN) / width, (room().height - 2 * MARGIN) / height);

const draw = () => {
	frame ||= requestAnimationFrame(paint);
};
function paint() {
	frame = 0;
	const { width, height } = room();
	if (!audio.paused) {
		tick = Math.min(picture.length, (audio.currentTime * picture.tempo * PPQ) / 60);
		draw();
	}
	// Follows the sound off the edge, unless the view was already moved elsewhere.
	const x = (at: number) => ((at / BAR) * BAR_WIDTH - camera.x) * camera.scale;
	if (tick !== paintedTick && x(paintedTick) >= 0 && x(paintedTick) <= width && (x(tick) < 0 || x(tick) > width)) camera.x = (tick / BAR) * BAR_WIDTH - 48 / camera.scale;
	paintedTick = tick;
	camera.scale = Math.max(Math.min(1, fitting(board.width, board.height)) / 2, Math.min(MOST, camera.scale));
	// The middle of the screen never leaves the song, so it cannot get lost.
	const hold = (at: number, size: number, all: number) => Math.max(-size / 2, Math.min(all - size / 2, at));
	camera.x = hold(camera.x, width / camera.scale, board.width);
	camera.y = hold(camera.y, height / camera.scale, board.height);
	drawBoard(canvas, picture, board, camera, sound, seconds, tick, picked);
	canvas.dataset.view = [camera.x, camera.y, camera.scale].map((v) => v.toFixed(3)).join(" ");
	const beat = Math.floor(tick / PPQ), track = picked && picture.tracks[picked.track], block = track?.blocks[picked!.block];
	const line = block?.line ?? track?.line;
	get("#place").textContent = [`bar ${Math.floor(beat / 4) + 1}.${(beat % 4) + 1}`, track?.name, block?.name, line && `line ${line}`].filter(Boolean).join(" · ");
	const play = get("#play");
	play.ariaLabel = playWhenReady ? "Wait" : audio.paused ? "Play" : "Stop";
}

/** Fills the screen with a part of the surface. */
function frameOn(x: number, y: number, width: number, height: number, least = 0) {
	camera.scale = Math.max(least, Math.min(MOST, fitting(width, height)));
	const wide = room().width / camera.scale, tall = room().height / camera.scale;
	camera.x = width < wide ? x - (wide - width) / 2 : x - MARGIN / camera.scale;
	camera.y = height < tall ? y - (tall - height) / 2 : y - MARGIN / camera.scale;
	draw();
}
const showAll = () => frameOn(0, 0, board.width, board.height);

function zoom(factor: number, x = room().width / 2, y = RULER + room().height / 2) {
	const before = camera.scale;
	camera.scale = Math.max(Math.min(1, fitting(board.width, board.height)) / 2, Math.min(MOST, before * factor));
	camera.x += x / before - x / camera.scale;
	camera.y += (y - RULER) / before - (y - RULER) / camera.scale;
	draw();
}
function pan(dx: number, dy: number) {
	camera.x -= dx / camera.scale;
	camera.y -= dy / camera.scale;
	draw();
}
function moveTo(next: number) {
	tick = Math.max(0, Math.min(picture.length - 1, Math.round(next)));
	if (audio.src) audio.currentTime = seconds(tick);
	draw();
}

const tell = (text: string) => {
	get("#problem").hidden = !text;
	get("#problem").textContent = text;
};
const report = (error: unknown) => tell((error as Error).message);

async function play() {
	if (!audio.src) playWhenReady = !playWhenReady;
	else if (audio.paused) await audio.play().catch(report);
	else audio.pause();
	draw();
}

let last = { at: 0, x: 0, y: 0 };
const scrub = (x: number) => moveTo(((x / camera.scale + camera.x) / BAR_WIDTH) * BAR);
installGestures(canvas, {
	uniform: true,
	enabled: () => true,
	scrubs: (y) => y < RULER,
	scrub,
	pan,
	zoom: (factor, _, x, y) => zoom(factor, x, y),
	tap: (x, y) => {
		picked = pickAt(board, picture, x / camera.scale + camera.x, (y - RULER) / camera.scale + camera.y);
		const now = performance.now(), twice = now - last.at < 350 && Math.hypot(x - last.x, y - last.y) < 24;
		last = { at: twice ? 0 : now, x, y };
		if (!twice) return draw();
		const block = picked && picture.tracks[picked.track]!.blocks[picked.block], lane = board.lanes.find((l) => l.track === picked?.track);
		if (block && lane) frameOn((block.at / BAR) * BAR_WIDTH, lane.top, (block.length / BAR) * BAR_WIDTH, lane.height);
		else showAll();
	},
});

const commands: Partial<Record<Command, () => void>> = {
	play, overview: showAll, back: showAll,
	less: () => zoom(1 / 1.5), more: () => zoom(1.5),
	left: () => moveTo((Math.ceil(tick / BAR) - 1) * BAR), right: () => moveTo((Math.floor(tick / BAR) + 1) * BAR),
	up: () => pan(0, 80), down: () => pan(0, -80),
};
installInput((command) => commands[command]?.(), (x, y) => pan(-x * room().width, -y));
for (const [id, press] of [["#play", play], ["#less", commands.less!], ["#more", commands.more!], ["#all", showAll]] as const) get(id).addEventListener("click", press);

async function load() {
	const id = open, path = `/songs/${encodeURIComponent(id)}`;
	const read = async (url: string) => {
		const response = await fetch(url);
		if (!response.ok) throw new Error(await response.text());
		return response;
	};
	const answer: SongAnswer = await (await read(path)).json();
	if (id !== open) return;
	tell(answer.problems.slice(0, 3).join("\n"));
	if (!answer.picture || answer.version <= version) return;
	const fresh = version === -1, wanted = (version = answer.version);
	picture = { ...answer.picture, length: Math.max(1, answer.picture.length) };
	board = layBoard(picture);
	picked = undefined;
	tick = Math.min(tick, picture.length - 1);
	// A huge song starts at its first tracks, big enough to read.
	if (fresh) frameOn(0, 0, board.width, board.height, 0.3);
	draw();
	const [music, bytes] = await Promise.all([read(`${path}/audio`).then((r) => r.blob()), read(`${path}/loudness`).then((r) => r.arrayBuffer())]);
	if (id !== open || wanted !== version) return;
	const playing = !audio.paused || playWhenReady, data = new Uint8Array(bytes);
	if (audio.src) URL.revokeObjectURL(audio.src);
	audio.src = URL.createObjectURL(music);
	audio.currentTime = seconds(tick);
	sound = { bytes: data, most: data.reduce((a, b) => Math.max(a, b), 0) };
	playWhenReady = false;
	if (playing) await audio.play();
	draw();
}

function openSong(id: string) {
	audio.pause();
	if (audio.src) URL.revokeObjectURL(audio.src);
	audio.removeAttribute("src");
	sound = undefined;
	playWhenReady = false;
	open = list.value = id;
	version = -1;
	tick = paintedTick = 0;
	history.replaceState(null, "", `#${encodeURIComponent(id)}`);
	load().catch(report);
}

async function start() {
	const songs: SongName[] = await (await fetch("/songs")).json();
	list.append(...songs.map(({ id, name }) => new Option(name, id)));
	list.addEventListener("change", () => {
		openSong(list.value);
		list.blur();
	});
	const wanted = decodeURIComponent(location.hash.slice(1)), first = songs.find((s) => s.id === wanted) ?? songs[0];
	if (first) openSong(first.id);
	const saves = new EventSource("/saves");
	saves.onmessage = ({ data }) => {
		if (JSON.parse(data) === open) load().catch(report);
	};
	saves.onopen = () => load().catch(report);
}
for (const event of ["play", "pause", "seeked"]) audio.addEventListener(event, draw);
new ResizeObserver(draw).observe(canvas);
document.fonts.addEventListener("loadingdone", draw);
start().catch(report);
