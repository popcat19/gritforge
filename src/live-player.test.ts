// Purpose: tests that a looping song survives edits without gaps, clicks or losing its place. LLM-built.

import { expect, test } from "bun:test";
import { createLivePlayer, type LiveSong } from "./live-player.ts";

const SR = 48000;

function song(value: (sample: number) => number, totalSamples = SR, tempo = 120): LiveSong {
	const render = (start: number, frames: number) => {
		const left = Float32Array.from({ length: frames }, (_, i) => value(start + i));
		return { left, right: left.map((v) => -v) };
	};
	return { totalSamples, tempo, render };
}

function play(player: ReturnType<typeof createLivePlayer>, frames: number, block = 512) {
	const all: number[] = [];
	for (let done = 0; done < frames; done += block) {
		const out = new Float32Array(Math.min(block, frames - done) * 2);
		player.fill(out);
		for (let i = 0; i < out.length; i += 2) {
			expect(out[i + 1]! + out[i]!).toBe(0);
			all.push(out[i]!);
		}
	}
	return all;
}

test("silent before the first song and when a song is empty", () => {
	const player = createLivePlayer(SR);
	expect(play(player, 600).every((v) => v === 0)).toBe(true);
	player.swap(song(() => 1, 0));
	expect(play(player, 600).every((v) => v === 0)).toBe(true);
});

test("loops at the exact length and fades the last 5 ms", () => {
	const player = createLivePlayer(SR);
	player.swap(song((i) => i + 1, 1000));
	const out = play(player, 2500);
	expect(out.slice(0, 760)).toEqual(Array.from({ length: 760 }, (_, i) => i + 1));
	expect(out[999]).toBeLessThan(5);
	expect(out.slice(1000, 1760)).toEqual(out.slice(0, 760));
});

test("an edit fades in over 20 ms and keeps the place", () => {
	const player = createLivePlayer(SR);
	player.swap(song(() => 0.2));
	play(player, 5000);
	player.swap(song(() => 0.8));
	const out = play(player, 2000, 300);
	const steps = out.slice(1).map((v, i) => Math.abs(v - out[i]!));
	expect(out[0]).toBeLessThan(0.21);
	expect(Math.max(...steps)).toBeLessThan(0.001);
	expect(out[960]).toBeCloseTo(0.8, 6);
	expect(player.seconds).toBeCloseTo(7000 / SR, 9);
});

test("saving an unchanged sound is inaudible", () => {
	const wave = (i: number) => Math.sin(i / 20);
	const [edited, plain] = [createLivePlayer(SR), createLivePlayer(SR)];
	for (const p of [edited, plain]) p.swap(song(wave));
	play(edited, 1234);
	play(plain, 1234);
	edited.swap(song(wave));
	const expected = play(plain, 3000);
	expect(Math.max(...play(edited, 3000).map((v, i) => Math.abs(v - expected[i]!)))).toBeLessThan(1e-6);
});

test("a new tempo or a shorter song stays at the same musical moment", () => {
	const player = createLivePlayer(SR);
	player.swap(song(() => 0, SR, 120));
	play(player, 24000);
	player.swap(song(() => 0, SR / 2, 240));
	expect(player.seconds).toBe(0.25);
	player.swap(song(() => 0, 5000, 240));
	expect(player.seconds).toBe(2000 / SR);
});
