// Purpose: check that Furnace songs are read and turned into notes at the time, pitch and level the chip plays them.

import { expect, test } from "bun:test";
import { deflateSync } from "node:zlib";
import { resolveTrackPattern } from "../../project.ts";
import { convert, importFurnace } from "./import.ts";
import { type Cell, type FurnaceSong, type Instrument, type Macro, NOTE_OFF, type Operator, readFurnace } from "./read.ts";

const u16 = (v: number) => [v & 255, v >> 8];
const u32 = (v: number) => [...u16(v & 0xffff), ...u16(v >>> 16)];
const f32 = (v: number) => [...new Uint8Array(new Float32Array([v]).buffer)];
const text = (v: string) => [...new TextEncoder().encode(v), 0];
const zeros = (count: number) => Array<number>(count).fill(0);
const block = (id: string, body: number[]) => [...text(id).slice(0, 4), ...u32(body.length), ...body];

/** A song file with one OPL2 chip, one instrument and one pattern on channel 1. */
function file(rows: number[], { version = 232, patternBlock = "PATN", features = [] as number[] } = {}): Uint8Array {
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
	const instrument = block("INS2", [...u16(version), ...u16(14), ...text("XX").slice(0, 2), ...u16(1), 9, ...text("NA").slice(0, 2), ...u16(5), ...text("bell"), ...features, ...text("EN").slice(0, 2)]);
	const pattern = block(patternBlock, [0, 0, ...u16(0), 0, ...rows]);
	const header = [...text("-Furnace module-").slice(0, 16), ...u16(version), 0, 0, ...u32(infoAt)];
	return Uint8Array.from([...header, ...build(instrumentAt, instrumentAt + instrument.length), ...instrument, ...pattern]);
}

const operator: Operator = {
	multiple: 1, level: 0, attack: 15, decay: 0, sustain: 15, release: 15, hold: 1, vibrato: 0, tremolo: 0, keyRate: 0, keyLevel: 0, wave: 0, followsVolume: 2,
};
const instrument = (name: string, more: Partial<Instrument> = {}): Instrument => ({
	name, type: 14, macros: new Map(), operatorMacros: [], fm: { algorithm: 0, feedback: 3, operators: [{ ...operator, level: 20 }, operator] }, ...more,
});
const macro = (values: number[], more: Partial<Macro> = {}): Macro => ({ values, speed: 1, plain: true, ...more });

/** One OPL3 channel at 4 rows of 5 ticks per beat, so a tick is 48 PPQ ticks. */
function song(rows: Record<number, Partial<Cell>>, more: Partial<FurnaceSong> = {}): FurnaceSong {
	const cells: Cell[] = [];
	for (const [row, cell] of Object.entries(rows)) cells[Number(row)] = { effects: [], ...cell };
	return {
		name: "", tuning: 440, ticksPerSecond: 60, speeds: [5], grooves: [], rowsPerBeat: 4, slideSpeed: 4, slidesSkipFirstTick: false, patternLength: 16,
		channels: ["opl3"], orders: [[0]], instruments: [instrument("lead"), instrument("bass")], pattern: () => cells, moreSongs: 0, ...more,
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
		expect(read.instruments).toEqual([{ name: "bell", type: 14, macros: new Map(), operatorMacros: [] }]);
		const rows = read.pattern(0, 0);
		expect(rows[0]).toMatchObject({ note: C4, instrument: 0, volume: 0x30 });
		expect(rows[4]).toEqual({ note: NOTE_OFF, effects: [] });
		expect(rows.filter(Boolean)).toHaveLength(2);
	}
	const { project } = importFurnace(bytes);
	expect(project.tempo).toBe(150);
	// The instrument has a name but no FM settings.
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
	expect(notes(song({ 1: { note: C4, effects: [fx(0xed, 2), fx(0xec, 4)] } }))).toEqual([[336, 192, 60]]);
	expect(notes(song({ 0: { note: C4, effects: [fx(0xec, 0)] }, 1: { note: NOTE_OFF } }))).toEqual([[0, 240, 60]]);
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
	expect(problems).toEqual([]);
});

test("what is not converted is reported", () => {
	const effects = [fx(0x07, 0x80), fx(0x83, 0x42), fx(0x12, 1), fx(0x00, 0)];
	const { problems } = convert(song({ 0: { note: C4, effects } }, { channels: ["snes"], moreSongs: 1 }));
	expect(problems).toEqual([
		"tremolo is ignored", "pan slide is ignored", "a sound setting changed by the song is ignored",
		"snes sounds that are not two-operator FM are not supported yet, their notes are kept on silent tracks", "snes volumes are ignored",
		"only the first of 2 songs in the file is converted",
	]);
});

test("instrument settings are read from the file", () => {
	const fm = [0x32, 0x35, 0, 0, 0, ...[0x82, 0x96, 0x2c, 0xc3, 0x40, 0x5a, 0, 4], ...[1, 6, 15, 7, 0x40, 0xf4, 0, 6]];
	const list = (id: number, values: number[], loop: number, size = 0) => [id, values.length, loop, 255, 0, size << 6, 0, 5, ...values];
	const features = [
		...text("FM").slice(0, 2), ...u16(fm.length), ...fm,
		...text("MA").slice(0, 2), ...u16(2 + 9 + 1), ...u16(8), ...list(1, [244], 255, 1), 255,
		...text("O2").slice(0, 2), ...u16(2 + 10 + 1), ...u16(8), ...list(3, [3, 2], 0), 255,
	];
	const [read] = readFurnace(file([0xff], { features })).instruments;
	expect(read!.fm).toEqual({
		algorithm: 3, feedback: 5,
		operators: [
			{ multiple: 2, level: 22, attack: 12, decay: 3, sustain: 5, release: 10, hold: 1, vibrato: 1, tremolo: 1, keyRate: 1, keyLevel: 2, wave: 4, followsVolume: 2 },
			{ multiple: 1, level: 6, attack: 15, decay: 7, sustain: 15, release: 4, hold: 0, vibrato: 0, tremolo: 0, keyRate: 0, keyLevel: 0, wave: 6, followsVolume: 2 },
		],
	});
	expect(read!.macros.get(1)).toEqual({ values: [-12], speed: 5, plain: true });
	expect(read!.operatorMacros[1]!.get(3)).toEqual({ values: [3, 2], repeat: 0, speed: 5, plain: true });
});

test("chip settings and step lists become knobs of the opl sound", () => {
	const lead = instrument("lead", {
		macros: new Map([[0, macro([54, 63])], [1, macro([12, 0])], [9, macro([4, 7], { speed: 2 })]]),
		operatorMacros: [new Map([[6, macro([27, 32], { speed: 3 })]]), new Map([[3, macro([3, 2], { repeat: 0, speed: 5 })]])],
	});
	const { project, problems } = convert(song({ 0: { note: C4 } }, { instruments: [lead] }));
	const { moduleId, params } = project.tracks[0]!.voice;
	expect(moduleId).toBe("opl");
	const tick = 16.667;
	expect(params).toMatchObject({
		add: 0, attack1: 15, level2: 0, level2Start: 9, level2StartMs: tick, level1: 32, level1Start: 27, level1StartMs: 50,
		feedback: 7, feedbackStart: 4, feedbackStartMs: 33.333, arpLength: 2, arp1: 12, arp2: 0, arpMs: tick,
		multiple2Length: 2, multiple2Step1: 3, multiple2Step2: 2, multiple2Ms: 83.333,
	});
	expect(problems).toEqual([]);
});

test("a step to a fixed note is turned into an interval for each pitch", () => {
	const hat = instrument("hat", { macros: new Map([[1, macro([0x40000000 + 60, 0])]]) });
	const { project } = convert(song({ 0: { note: C4 }, 4: { note: C4 + 5 } }, { instruments: [hat] }));
	expect(project.tracks.map((t) => [t.name, t.voice.params.arp1])).toEqual([["0 hat 60", 12], ["0 hat 65", 7]]);
});

test("a sound that restarts itself becomes several notes", () => {
	const again = instrument("again", { macros: new Map([[14, macro([1, 0, 0, 0, 0, 1])]]) });
	expect(notes(song({ 0: { note: C4 }, 2: { note: NOTE_OFF } }, { instruments: [again] }))).toEqual([[0, 240, 60], [240, 240, 60]]);
});

test("the next note on a channel cuts a tail that would still ring", () => {
	const releases = (rows: Record<number, Partial<Cell>>) => {
		const slow = instrument("slow", { fm: { algorithm: 0, feedback: 0, operators: [operator, { ...operator, release: 4 }] } });
		const { project } = convert(song(rows, { instruments: [slow] }));
		return project.tracks.flatMap((t) => resolveTrackPattern(project, t).notes.map((n) => n.releaseMs));
	};
	expect(releases({ 0: { note: C4 }, 2: { note: C4 } })).toEqual([2, undefined]);
	// 3 rows of 5 ticks at 60 ticks a second.
	expect(releases({ 0: { note: C4 }, 1: { note: NOTE_OFF }, 4: { note: C4 } })).toEqual([250, undefined]);
});

const played = (rows: Record<number, Partial<Cell>>, more: Partial<FurnaceSong> = {}) => {
	const { project, problems } = convert(song(rows, more));
	return { notes: project.tracks.flatMap((t) => resolveTrackPattern(project, t).notes), problems };
};
const off = { note: NOTE_OFF };

test("a pitch slide moves from the first tick, and stops when told", () => {
	// 16 units are half a semitone a tick. The line runs through the middle of every tick.
	const { notes } = played({ 0: { note: C4, effects: [fx(0x02, 16)] }, 1: { effects: [fx(0x02, 0)] }, 2: off });
	expect(notes[0]!.bend).toEqual([{ at: 0, to: -0.5 }, { at: 48, to: -0.75 }, { at: 192, to: -2.25 }, { at: 240, to: -2.5 }]);
	// Faster ones keep the steps of the chip.
	const fast = played({ 0: { note: C4, effects: [fx(0x02, 160)] }, 1: { effects: [fx(0x02, 0)] }, 2: off }).notes[0]!.bend!;
	expect(fast.slice(0, 4)).toEqual([{ at: 0, to: -5 }, { at: 48, to: -5 }, { at: 48, to: -10 }, { at: 96, to: -10 }]);
	expect(fast.at(-1)).toEqual({ at: 192, to: -25 });
	// One that is never stopped ends at the lowest note.
	expect(played({ 0: { note: C4, effects: [fx(0x02, 255)] } }).notes[0]!.bend!.at(-1)!.to).toBe(-C4);
});

test("a glide carries one note to the next pitch, and a cut one lets the next note start", () => {
	const { notes } = played({ 0: { note: C4 }, 1: { note: C4 + 7, effects: [fx(0x03, 0xff)] }, 2: { note: C4 + 2 }, 4: off });
	expect(notes.map((n) => [n.start, n.length, n.pitch])).toEqual([[0, 480, 60], [480, 480, 62]]);
	expect(notes[0]!.bend).toEqual([{ at: 240, to: 0 }, { at: 240, to: 7 }]);
	const short = played({ 0: { note: C4, effects: [fx(0xe1, 0x15)] }, 1: off, 2: { note: C4 }, 4: off }).notes;
	expect(short[0]!.bend).toBeDefined();
	expect(short[1]!.bend).toBeUndefined();
});

test("vibrato, arpeggio and legato move the pitch inside one note", () => {
	const wavy = played({ 0: { note: C4, effects: [fx(0x04, 0x48)] }, 1: { effects: [fx(0x04, 0)] }, 2: off }).notes[0]!;
	expect(wavy.vibrato).toEqual([{ at: 0, hz: 3.75, depth: 0.5 }, { at: 240, hz: 0, depth: 0 }]);
	const chord = played({ 0: { note: C4, effects: [fx(0x00, 0x47)] }, 1: off }).notes[0]!;
	expect(chord.bend!.filter((p, i, all) => all[i - 1]?.at === p.at && i > 0).map((p) => p.to)).toEqual([4, 7, 0, 4, 7]);
	const joined = played({ 0: { note: C4, effects: [fx(0xea, 1)] }, 1: { note: C4 + 1 }, 2: off }).notes;
	expect(joined).toHaveLength(1);
	expect(joined[0]!.bend).toEqual([{ at: 240, to: 0 }, { at: 240, to: 1 }]);
});

test("volume moves inside a note, and the note keeps its loudest level", () => {
	const { notes } = played({ 0: { note: C4, volume: 47, effects: [fx(0x0a, 0x40)] }, 1: { volume: 63 }, 2: off });
	expect(notes[0]!.velocity).toBeUndefined();
	const volume = notes[0]!.volume!;
	expect(volume[0]!.to).toBeCloseTo(10 ** ((-15 * 0.75) / 20), 3);
	expect(volume.slice(-2).map((p) => p.at)).toEqual([240, 240]);
	expect(volume.at(-1)!.to).toBe(1);
});

test("old slide rules are honoured or reported", () => {
	const rows = { 0: { note: C4, effects: [fx(0x02, 16)] }, 1: { effects: [fx(0x02, 0)] }, 2: off };
	expect(played(rows, { slidesSkipFirstTick: true }).notes[0]!.bend![0]).toEqual({ at: 48, to: -0.25 });
	expect(played(rows, { slideSpeed: undefined }).problems).toEqual(["a pitch slide in chip steps plays at a guessed speed"]);
});
