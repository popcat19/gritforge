// Purpose: check the order in which queued songs play. LLM-built.

import { expect, test } from "bun:test";
import { add, mix, orderOf, type Queue, readQueue, remove, step, unmix } from "./song-queue.ts";

const abc: Queue = { songs: ["a", "b", "c"] };
function played(queue: Queue, loop: boolean, most: number) {
	const out: string[] = [];
	for (let next = step(queue, loop); next && out.length < most; next = step(next, loop)) out.push(next.at!);
	return out;
}

test("a queue plays in order, then ends or goes round", () => {
	expect(played(abc, false, 9)).toEqual(["a", "b", "c"]);
	expect(played(abc, true, 5)).toEqual(["a", "b", "c", "a", "b"]);
	expect(played({ ...abc, at: "b" }, false, 9)).toEqual(["c"]);
	expect(step({ songs: [] }, true)).toBeUndefined();
});

test("adding the open song first goes on from it, and adding it later keeps what waits", () => {
	expect(played(add(add({ songs: [] }, "a", "a"), "b", "a"), false, 9)).toEqual(["b"]);
	expect(played(add(add({ songs: [] }, "b", "a"), "a", "a"), false, 9)).toEqual(["b", "a"]);
	expect(add(abc, "b", "b")).toBe(abc);
});

test("removing the song that plays goes on with the one after it", () => {
	expect(played(remove({ ...abc, at: "b" }, "b"), false, 9)).toEqual(["c"]);
	expect(played(remove({ ...abc, at: "a" }, "a"), false, 9)).toEqual(["b", "c"]);
});

test("shuffle plays each song once a round, never one twice in a row, and can be undone", () => {
	const songs = ["a", "b", "c", "d", "e"], mixed = mix({ songs, at: "c" });
	expect(orderOf(mixed)[0]).toBe("c");
	expect(orderOf(unmix(mixed))).toEqual(songs);
	const rounds = ["c", ...played(mixed, true, 499)];
	for (let i = 0; i < 500; i += 5) expect(rounds.slice(i, i + 5).toSorted()).toEqual(songs);
	for (let i = 1; i < 500; i++) expect(rounds[i]).not.toBe(rounds[i - 1]!);
});

test("a stored queue forgets songs that are gone, and anything unreadable", () => {
	const known = new Set(["a", "c"]);
	expect(readQueue(JSON.stringify({ ...mix(abc), at: "b" }), known)).toMatchObject({ songs: ["a", "c"], at: undefined });
	for (const bad of [null, "", "null", "{", '{"songs":3}']) expect(readQueue(bad, known).songs).toEqual([]);
});
