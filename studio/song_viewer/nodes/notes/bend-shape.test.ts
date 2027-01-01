// Purpose: check that the drawn line of a note follows its bends, jumps and vibrato. LLM-built.

import { expect, test } from "bun:test";
import { parseProjectKdl } from "../../../../src/project-kdl.ts";
import { withNote } from "../../node_kit/draft-note.ts";
import { bentBy, makePicture } from "../../picture.ts";
import { pitchLine } from "./bend-shape.ts";

const seconds = (ticks: number) => ticks / 1920;

test("the line goes through every bend, keeps jumps and holds the last one", () => {
	const moves = { bend: [{ at: 100, to: 2 }, { at: 300, to: 2 }, { at: 300, to: -1 }] };
	expect(pitchLine(moves, 400, seconds, 4, 0, 400)).toEqual([[0, 0], [100, 2], [300, 2], [300, -1], [400, -1]]);
	expect([0, 50, 200, 299, 300, 999].map((at) => bentBy(moves, at))).toEqual([0, 1, 2, 2, -1, -1]);
	// A bend that goes on past the note is cut where the note ends.
	expect(pitchLine(moves, 50, seconds, 4, 0, 50)).toEqual([[0, 0], [50, 1]]);
});

test("a vibrato swings by its depth, and only where it can be seen", () => {
	const moves = { vibrato: [{ at: 480, hz: 5, depth: 0.5 }] };
	const line = pitchLine(moves, 1920, seconds, 8, 0, 1920), swing = line.map(([, by]) => by);
	expect(Math.max(...swing)).toBeCloseTo(0.5, 1);
	expect(Math.min(...swing)).toBeCloseTo(-0.5, 1);
	expect(line.filter(([at]) => at < 480).every(([, by]) => by === 0)).toBe(true);
	expect(pitchLine(moves, 1920, seconds, 500, 0, 1920)).toHaveLength(2);
});

test("a note keeps its bends while it is carried", () => {
	const text = `gritforge-project version=1 tempo=120
track { voice "sine"; pattern length=960 { note start=0 length=240 pitch=60 { bend at=100 to=2; }; }; }`;
	const picture = makePicture(parseProjectKdl(text), text), moves = { bend: [{ at: 100, to: 2 }] };
	expect(picture.tracks[0]!.notes).toEqual([[0, 240, 60, 0, moves]]);
	const next = withNote(picture, { kind: "note", track: 0, place: 0, from: { start: 0, length: 240, pitch: 60 }, to: { start: 240, length: 240, pitch: 62 } });
	expect(next.tracks[0]!.notes).toEqual([[240, 240, 62, 0, moves]]);
});
