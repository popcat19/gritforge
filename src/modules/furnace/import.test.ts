// Purpose: check that Furnace songs are read and turned into notes at the time, pitch and level the chip plays them.

import { expect, test } from "bun:test";
import { deflateSync } from "node:zlib";
import { resolveTrackPattern } from "../../project.ts";
import { convert, importFurnace } from "./import.ts";
import { type Cell, type FurnaceSong, NOTE_OFF, readFurnace } from "./read.ts";

const u16 = (v: number) => [v & 255, v >> 8];
const u32 = (v: number) => [...u16(v & 0xffff), ...u16(v >>> 16)];
const f32 = (v: number) => [...new Uint8Array(new Float32Array([v]).buffer)];
const text = (v: string) => [...new TextEncoder().encode(v), 0];
const zeros = (count: number) => Array<number>(count).fill(0);
const block = (id: string, body: number[]) => [...text(id).slice(0, 4), ...u32(body.length), ...body];

/** A song file with one OPL2 chip, one instrument and one pattern on channel 1. */
function file(rows: number[], { version = 232, patternBlock = "PATN" } = {}): Uint8Array {
	const build = (instrumentAt: number, patternAt: number) =>
		block("INFO", [
			0, 6, 6, 1, ...f32(60), ...u16(8), ...u16(2), 4, 16, ...u16(1), ...u16(0), ...u16(0), ...u32(1),
			0x90, ...zeros(31), ...zeros(64 + 128),
			...text("Tiny"), ...text("Me"), ...f32(440), ...zeros(20), ...u32(instrumentAt), ...u32(patternAt),
			...zeros(2 * 9), ...zeros(3 * 9), ...zeros(2 * 9 + 1), ...zeros(4 + 28), ...u16(150), ...u16(150),
			0, 0, 0, ...zeros(3), ...zeros(6), ...zeros(12), ...u32(1), ...u32(0), 1, ...zeros(8),
			2, 6, 6, ...zeros(14), 0,
		]);
	const infoAt = 24;
	const instrumentAt = infoAt + build(0, 0).length;
	const instrument = block("INS2", [...u16(version), ...u16(14), ...text("XX").slice(0, 2), ...u16(1), 9, ...text("NA").slice(0, 2), ...u16(5), ...text("bell"), ...text("EN").slice(0, 2)]);
	const pattern = block(patternBlock, [0, 0, ...u16(0), 0, ...rows]);
	const header = [...text("-Furnace module-").slice(0, 16), ...u16(version), 0, 0, ...u32(infoAt)];
	return Uint8Array.from([...header, ...build(instrumentAt, instrumentAt + instrument.length), ...instrument, ...pattern]);
}

/** One OPL3 channel at 4 rows of 5 ticks per beat, so a tick is 48 PPQ ticks. */
function song(rows: Record<number, Partial<Cell>>, more: Partial<FurnaceSong> = {}): FurnaceSong {
	const cells: Cell[] = [];
	for (const [row, cell] of Object.entries(rows)) cells[Number(row)] = { effects: [], ...cell };
	return {
		name: "", tuning: 440, ticksPerSecond: 60, speeds: [5], grooves: [], rowsPerBeat: 4, patternLength: 16,
		channels: ["opl3"], orders: [[0]], instruments: ["lead", "bass"], pattern: () => cells, moreSongs: 0, ...more,
	};
}
const fx = (id: number, value?: number) => ({ id, ...(value !== undefined && { value }) });
const C4 = 108;
const notes = (s: FurnaceSong) => {
	const { project } = convert(s);
	return project.tracks.flatMap((t) => resolveTrackPattern(project, t).notes.map((n) => [n.start, n.length, n.pitch]));
};

test("a song file is read, packed or not", () => {
	// Row 0: note, instrument, volume, two effects. Then 3 empty rows, a note off, an empty row and the end.
	const bytes = file([0x2f, 0x07, C4, 0, 0x30, 0x08, 0x10, 0x04, 0x81, 0x01, NOTE_OFF, 0x00, 0xff]);
	for (const packed of [bytes, new Uint8Array(deflateSync(bytes))]) {
		const read = readFurnace(packed);
		expect(read).toMatchObject({ name: "Tiny", tuning: 440, ticksPerSecond: 60, speeds: [6, 6], rowsPerBeat: 4, patternLength: 8 });
		expect(read.channels).toEqual(Array(9).fill("opl2"));
		expect(read.orders).toEqual([zeros(9), zeros(9)]);
		expect(read.instruments).toEqual(["bell"]);
		const rows = read.pattern(0, 0);
		expect(rows[0]).toMatchObject({ note: C4, instrument: 0, volume: 0x30 });
		expect(rows[4]).toEqual({ note: NOTE_OFF, effects: [] });
		expect(rows.filter(Boolean)).toHaveLength(2);
	}
	const { project } = importFurnace(bytes);
	expect(project.tempo).toBe(150);
	expect(project.tracks[0]!.voice.moduleId).toBe("furnace-opl2");
});

test("files that cannot be read say why", () => {
	expect(() => readFurnace(Uint8Array.of(1, 2, 3))).toThrow("not a Furnace song");
	expect(() => readFurnace(file([0xff], { version: 100 }))).toThrow("Save it again");
	expect(() => readFurnace(file([0xff], { patternBlock: "PATR" }))).toThrow("Save it again");
	expect(() => readFurnace(file([0xff], { version: 240 }))).toThrow("newer than this importer");
	expect(() => readFurnace(file([]))).toThrow("ends too early");
	expect(() => readFurnace(file([0xff]).subarray(0, 200))).toThrow("ends too early");
});

test("notes keep their time, length and pitch, and end at the next note or note off", () => {
	expect(notes(song({ 0: { note: C4 }, 2: { note: C4 + 7 }, 4: { note: NOTE_OFF } }))).toEqual([[0, 480, 60], [480, 480, 67]]);
	expect(notes(song({ 0: { note: C4 } }, { tuning: 424 }))[0]![2]).toBeCloseTo(60 + 12 * Math.log2(424 / 440), 3);
	expect(notes(song({ 0: { note: C4, effects: [fx(0xe5, 0xc0)] } }))[0]![2]).toBe(60.5);
});

test("delays and cuts land on the right tick, and a long cut carries into the next row", () => {
	expect(notes(song({ 1: { note: C4, effects: [fx(0xed, 2), fx(0xec, 4)] } }))).toEqual([[336, 96, 60]]);
	const carried = { 0: { note: C4, effects: [fx(0xec, 5)] }, 1: { note: C4 + 1 }, 2: { note: C4 + 2 } };
	expect(notes(song(carried))).toEqual([[0, 240, 60], [480, 3360, 62]]);
});

test("speed changes, jumps and the stop command move the notes after them", () => {
	const swing = { 0: { note: C4, effects: [fx(0x09, 3)] }, 1: { note: C4, effects: [fx(0x0f, 7)] }, 2: { note: C4 } };
	expect(notes(song(swing, { speeds: [5, 5] })).map((n) => n[0])).toEqual([0, 144, 480]);
	const orders = [[0], [0]];
	expect(notes(song({ 0: { note: C4 }, 3: { effects: [fx(0x0d, 0)] } }, { orders })).map((n) => n[0])).toEqual([0, 960]);
	expect(notes(song({ 0: { note: C4 }, 3: { effects: [fx(0xff)] } }, { orders }))).toEqual([[0, 960, 60]]);
	expect(notes(song({ 0: { note: C4 }, 15: { effects: [fx(0x0b, 0)] } }, { orders }))).toEqual([[0, 3840, 60]]);
});

test("volume is 0.75 dB a step, slides a quarter step a tick, and a new volume stops the slide", () => {
	const velocities = (rows: Record<number, Partial<Cell>>) => {
		const { project } = convert(song(rows));
		return project.tracks.flatMap((t) => resolveTrackPattern(project, t).notes.map((n) => n.velocity ?? 1));
	};
	const db = (steps: number) => 10 ** ((steps * 0.75) / 20);
	const end = { note: NOTE_OFF };
	expect(velocities({ 0: { note: C4, volume: 55 }, 1: end })[0]).toBeCloseTo(db(-8), 3);
	const falling = [-1, -2, -3, -4, -5].reduce((sum, s) => sum + db(s), 0) / 5;
	expect(velocities({ 0: { note: C4, volume: 63, effects: [fx(0x0a, 0x04)] }, 1: end })[0]).toBeCloseTo(falling, 3);
	const after = velocities({ 0: { note: C4, volume: 63, effects: [fx(0x0a, 0x04)] }, 1: { note: C4, volume: 63 }, 2: end });
	expect(after[1]).toBe(1);
	expect(velocities({ 0: { note: C4, volume: 0 }, 1: end })).toEqual([]);
});

test("each instrument and side gets a track, and repeated music shares a clip", () => {
	const rows = {
		0: { note: C4, instrument: 0, effects: [fx(0x08, 0x10)] },
		4: { note: C4, instrument: 0, effects: [fx(0x08, 0x01)] },
		8: { note: C4, instrument: 1, effects: [fx(0x08, 0x11)] },
		12: { note: NOTE_OFF },
	};
	const { project, problems } = convert(song(rows, { orders: [[0], [0]] }));
	expect(project.tracks.map((t) => [t.name, t.pan, t.placements!.length])).toEqual([
		["0 lead left", -1, 2], ["0 lead right", 1, 2], ["1 bass", 0, 2],
	]);
	expect(project.tracks.map((t) => +t.gain!.toFixed(3))).toEqual([1, 1, 1.414]);
	expect(Object.keys(project.clips!)).toHaveLength(3);
	expect(problems).toEqual(["opl3 sound is not supported yet, its notes are kept on silent tracks"]);
});

test("what is not converted is reported", () => {
	const effects = [fx(0x03, 0x80), fx(0x04, 0x42), fx(0x12, 1), fx(0x00, 0)];
	const { problems } = convert(song({ 0: { note: C4, effects } }, { channels: ["snes"], moreSongs: 1 }));
	expect(problems).toEqual([
		"glide between notes is ignored", "vibrato is ignored", "a sound setting changed by the song is ignored",
		"snes sound is not supported yet, its notes are kept on silent tracks", "snes volumes are ignored",
		"only the first of 2 songs in the file is converted",
	]);
});
