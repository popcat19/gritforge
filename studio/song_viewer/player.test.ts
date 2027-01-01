// Purpose: check when a song's ending is heard and when it is taken back, with a pretend sound card that only keeps time. LLM-built.

import { afterAll, beforeEach, expect, test } from "bun:test";
import { createPlayer } from "./player.ts";
import { createStream, START_RATE } from "./song-stream.ts";

type Started = { at: number; duration: number; stopped?: number };
let started: Started[] = [];
const now = () => performance.now() / 1000;
const line = { value: 0, setValueAtTime: () => line, linearRampToValueAtTime: () => line, setTargetAtTime: () => line, cancelScheduledValues: () => line };
class Node {
	gain = line;
	connect = (to: unknown) => to;
	disconnect() {}
}
class Sound {
	duration: number;
	constructor(private options: { length: number; sampleRate: number }) {
		this.duration = options.length / options.sampleRate;
	}
	getChannelData = () => new Float32Array(this.options.length);
}
class Source extends Node {
	private entry?: Started;
	constructor(_: unknown, private options: { buffer: Sound }) {
		super();
	}
	start(at = now(), offset = 0) {
		started.push((this.entry = { at, duration: this.options.buffer.duration - offset }));
	}
	stop(at = now()) {
		this.entry!.stopped = at;
	}
}
class Context {
	sampleRate = START_RATE;
	destination = {};
	get currentTime() {
		return now();
	}
	resume = async () => {};
	createGain = () => new Node();
}
const fakes: Record<string, unknown> = { window: globalThis, AudioContext: Context, AudioBuffer: Sound, AudioBufferSourceNode: Source, GainNode: Node, ConvolverNode: Node, HTMLMediaElement: class {} };
const before = Object.fromEntries(Object.keys(fakes).map((key) => [key, Reflect.get(globalThis, key)]));
Object.assign(globalThis, fakes);
afterAll(() => {
	for (const [key, value] of Object.entries(before)) value === undefined ? Reflect.deleteProperty(globalThis, key) : Reflect.set(globalThis, key, value);
});
beforeEach(() => void (started = []));

const RING = 0.3, LENGTH = 1.2;
const silence = (seconds: number) => new ArrayBuffer(4 * Math.round(seconds * START_RATE));
/** Seconds of sound, so the ring is the only piece that is `RING` long. */
async function playing(loop: boolean, length = LENGTH) {
	let ends = 0;
	const player = createPlayer(() => {}, () => {});
	const fetchSecond = async (second: number) => (second < length - 1e-6 ? silence(Math.min(1, length - second)) : undefined);
	player.stream(createStream(length, fetchSecond, () => {}, () => {
		ends++;
		player.seek(0);
	}), 0);
	player.ending(silence(RING));
	player.loop = loop;
	await player.play();
	const rings = () => started.filter((s) => Math.abs(s.duration - RING) < 1e-9);
	return { player, rings, ends: () => ends, start: started[0]!.at };
}

test("the ending starts exactly where each round ends", async () => {
	const { player, rings, start } = await playing(true);
	await Bun.sleep(2200);
	player.pause();
	expect(rings().map((r) => r.at - start)).toEqual([expect.closeTo(LENGTH, 9), expect.closeTo(2 * LENGTH, 9)]);
});

test("a song that stops rings on, until it is played again", async () => {
	const { player, rings, ends } = await playing(false);
	await Bun.sleep(1350);
	expect([ends(), player.paused, rings().length]).toEqual([1, true, 1]);
	expect(rings()[0]!.stopped).toBeUndefined();
	await player.play();
	expect(rings()[0]!.stopped).toBeDefined();
	player.unload();
});

test("a pause, a jump and another song take the ending back", async () => {
	for (const act of ["pause", "seek", "unload"] as const) {
		started = [];
		const { player, rings } = await playing(true);
		await Bun.sleep(1000);
		expect(rings().length).toBe(1);
		if (act === "seek") player.seek(0.1);
		else player[act]();
		expect(rings()[0]!.stopped).toBeLessThan(rings()[0]!.at);
		await Bun.sleep(100);
		expect(rings().length).toBe(1);
		player.unload();
	}
});

test("a song that ends silent, and a length just over a whole second, still end", async () => {
	const { player, rings, ends } = await playing(false, 1.0000000000000002);
	player.ending(new ArrayBuffer(0));
	await Bun.sleep(1200);
	expect([ends(), rings().length]).toEqual([1, 0]);
	player.unload();
});
