// Purpose: read the notes, order list and instruments of a Furnace song file.
// Layout from papers/format.md in Furnace. Written for file versions 157 to 239.

import { inflateSync } from "node:zlib";
import { CHIPS } from "./chips.ts";

export const NOTE_OFF = 180;
const RAW_FREQUENCY = 183;
const OLD = "this song was saved by an old Furnace. Save it again with Furnace 0.6.8 first";

/** `note` 0 is C-(-5), then one per semitone. From `NOTE_OFF` up, the note ends. */
export type Cell = { note?: number; instrument?: number; volume?: number; effects: { id: number; value?: number }[] };

/** Chip settings of one FM operator, as stored. */
export type Operator = Record<
	"multiple" | "level" | "attack" | "decay" | "sustain" | "release" | "hold" | "vibrato" | "tremolo" | "keyRate" | "keyLevel" | "wave" | "followsVolume",
	number
>;

/** Values applied one after another, `speed` ticks apart. */
export type Macro = { values: number[]; repeat?: number; speed: number; plain: boolean };

export type Instrument = {
	name: string;
	type: number;
	fm?: { algorithm: number; feedback: number; operators: Operator[] };
	/** By Furnace's macro number. */
	macros: Map<number, Macro>;
	/** The same for each operator, with numbers of their own. */
	operatorMacros: Map<number, Macro>[];
};

export type FurnaceSong = {
	name: string;
	/** Hz of the A above middle C. */
	tuning: number;
	ticksPerSecond: number;
	/** Ticks per row, used in turn. */
	speeds: number[];
	grooves: number[][];
	rowsPerBeat: number;
	/** Pitch slides move by this many 128ths of a semitone per unit of speed. Missing in songs that slide in chip steps. */
	slideSpeed?: number;
	/** Slides rest on the first tick of every row, as on old trackers. */
	slidesSkipFirstTick: boolean;
	patternLength: number;
	/** Chip name of every channel. */
	channels: string[];
	/** Pattern index by order, then channel. */
	orders: number[][];
	instruments: Instrument[];
	/** Rows of one pattern, sparse. */
	pattern(channel: number, index: number): (Cell | undefined)[];
	moreSongs: number;
};

class Reader {
	private readonly view: DataView;
	constructor(
		private readonly bytes: Uint8Array,
		public at = 0,
	) {
		this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	}
	private step(size: number) {
		const at = this.at;
		if (at + size > this.bytes.length) throw new RangeError("the file ends too early");
		this.at += size;
		return at;
	}
	skip(size: number) {
		this.step(size);
	}
	u8 = () => this.view.getUint8(this.step(1));
	i8 = () => this.view.getInt8(this.step(1));
	i16 = () => this.view.getInt16(this.step(2), true);
	i32 = () => this.view.getInt32(this.step(4), true);
	u16 = () => this.view.getUint16(this.step(2), true);
	u32 = () => this.view.getUint32(this.step(4), true);
	f32 = () => this.view.getFloat32(this.step(4), true);
	list = <T>(count: number, read: () => T): T[] => Array.from({ length: count }, read);
	text = () => {
		const start = this.at;
		while (this.u8() !== 0);
		return new TextDecoder().decode(this.bytes.subarray(start, this.at - 1));
	};
	get done() {
		return this.at >= this.bytes.length;
	}
	slice(size: number): Reader {
		const start = this.step(size);
		return new Reader(this.bytes.subarray(start, start + size));
	}
	/** Name of the block at a position. */
	peek(at: number): string {
		this.at = at;
		return String.fromCharCode(...this.list(4, this.u8));
	}
	/** Contents of the block at a position. */
	block(at: number, id: string): Reader {
		const found = this.peek(at);
		if (found !== id) throw new RangeError(`expected block ${id} at byte ${at}, found ${JSON.stringify(found)}`);
		return this.slice(this.u32());
	}
}

function unpack(file: Uint8Array): Uint8Array {
	const magic = "-Furnace module-";
	const isSong = (bytes: Uint8Array) => new TextDecoder("latin1").decode(bytes.subarray(0, magic.length)) === magic;
	if (isSong(file)) return file;
	let bytes: Uint8Array;
	try {
		bytes = inflateSync(file);
	} catch {
		throw new RangeError("not a Furnace song");
	}
	if (!isSong(bytes)) throw new RangeError("not a Furnace song");
	return bytes;
}

function readRows(r: Reader, length: number): (Cell | undefined)[] {
	const rows: (Cell | undefined)[] = [];
	for (let row = 0; row < length; ) {
		const mask = r.u8();
		if (mask === 0xff) break;
		if (mask & 0x80) {
			row += (mask & 0x7f) + 2;
			continue;
		}
		if (mask === 0) {
			row++;
			continue;
		}
		// Two bits per effect: its id, then its value.
		let effectBits = (mask >> 3) & 3;
		if (mask & 0x20) effectBits |= r.u8();
		if (mask & 0x40) effectBits |= r.u8() << 8;
		const cell: Cell = { effects: [] };
		if (mask & 1) {
			cell.note = r.u8();
			if (cell.note === RAW_FREQUENCY) r.skip(4);
		}
		if (mask & 2) cell.instrument = r.u8();
		if (mask & 4) cell.volume = r.u8();
		for (let i = 0; i < 8; i++) {
			const bits = effectBits >> (2 * i);
			const id = bits & 1 ? r.u8() : undefined;
			const value = bits & 2 ? r.u8() : undefined;
			if (id !== undefined) cell.effects.push({ id, ...(value !== undefined && { value }) });
		}
		rows[row++] = cell;
	}
	return rows;
}

function readOperator(r: Reader): Operator {
	const [pitch, level, attack, decay, scaling, sustain] = r.list(6, r.u8) as [number, number, number, number, number, number];
	r.skip(1);
	const wave = r.u8();
	return {
		multiple: pitch & 15,
		level: level & 127,
		attack: attack & 31,
		decay: decay & 31,
		sustain: sustain >> 4,
		release: sustain & 15,
		hold: level >> 7,
		vibrato: (attack >> 5) & 1,
		tremolo: decay >> 7,
		keyRate: pitch >> 7,
		keyLevel: (decay >> 5) & 3,
		wave: wave & 7,
		followsVolume: (scaling >> 5) & 3,
	};
}

function readMacros(r: Reader): Map<number, Macro> {
	const macros = new Map<number, Macro>();
	const headerSize = r.u16();
	for (;;) {
		const start = r.at;
		const id = r.u8();
		if (id === 255) return macros;
		const [length, loop, release, mode, kind, delay, speed] = r.list(7, r.u8) as [number, number, number, number, number, number, number];
		r.at = start + headerSize;
		const values = r.list(length, [r.u8, r.i8, r.i16, r.i32][kind >> 6]!);
		// Shapes, delays and a separate part for the release are kept out, `mode` depends on the macro.
		const plain = ((kind >> 1) & 3) === 0 && delay === 0 && release >= length && mode === 0;
		macros.set(id, { values, ...(loop < length && { repeat: loop }), speed: speed || 1, plain });
	}
}

function readInstrument(r: Reader): Instrument {
	const version = r.u16();
	const instrument: Instrument = { name: "", type: r.u16(), macros: new Map(), operatorMacros: [] };
	for (;;) {
		// The last feature may be left out when nothing follows it.
		if (r.done) return instrument;
		const feature = String.fromCharCode(r.u8(), r.u8());
		if (feature === "EN") return instrument;
		const body = r.slice(r.u16());
		if (feature === "NA") instrument.name = body.text();
		else if (feature === "MA") instrument.macros = readMacros(body);
		else if (/^O[1-4]$/.test(feature)) instrument.operatorMacros[Number(feature[1]) - 1] = readMacros(body);
		else if (feature === "FM") {
			const count = body.u8() & 15;
			const wiring = body.u8();
			body.skip(1);
			// Four operators are often stored even when the chip is told to use two.
			const used = body.u8() & 0x20 ? 4 : 2;
			if (version >= 224) body.skip(1);
			const operators = body.list(count, () => readOperator(body)).slice(0, used);
			instrument.fm = { algorithm: (wiring >> 4) & 7, feedback: wiring & 7, operators };
		}
	}
}

export function readFurnace(file: Uint8Array): FurnaceSong {
	const bytes = unpack(file);
	const blocks = new Reader(bytes, 16);
	const version = blocks.u16();
	if (version > 239) throw new RangeError(`file version ${version} is newer than this importer, which reads up to 239`);
	if (version < 157) throw new RangeError(OLD);
	blocks.skip(2);
	const info = blocks.block(blocks.u32(), "INFO");
	info.skip(1);
	const twoSpeeds = [info.u8(), info.u8()];
	info.skip(1);
	const rate = info.f32();
	const patternLength = info.u16();
	const orderCount = info.u16();
	const rowsPerBeat = info.u8() || 4;
	info.skip(1);
	const [instrumentCount, waveCount, sampleCount] = [info.u16(), info.u16(), info.u16()];
	const patternCount = info.u32();
	const ids = info.list(32, info.u8);
	const chips = ids.slice(0, (ids.indexOf(0) + 33) % 33).map((id) => {
		const chip = CHIPS[id];
		if (!chip) throw new RangeError(`unknown sound chip 0x${id.toString(16)}`);
		return chip;
	});
	const channels = chips.flatMap(([chip, count]) => Array<string>(count).fill(chip));
	info.skip(32 + 32 + 128);
	const name = info.text();
	info.text();
	const tuning = info.f32();
	info.skip(1);
	const pitchRule = info.u8();
	info.skip(18);
	const instrumentsAt = info.list(instrumentCount, info.u32);
	info.skip(4 * (waveCount + sampleCount));
	const patternsAt = info.list(patternCount, info.u32);
	const byChannel = channels.map(() => info.list(orderCount, info.u8));
	info.skip(3 * channels.length);
	for (let i = 0; i < 2 * channels.length + 1; i++) info.text();
	info.skip(4 + 1);
	const slidesSkipFirstTick = info.u8() !== 0;
	info.skip(11);
	const slideSpeed = info.u8();
	info.skip(14);
	const [virtual, virtualBase] = [info.u16(), info.u16()];
	info.text();
	info.text();
	const moreSongs = info.u8();
	info.skip(3 + 4 * moreSongs);
	for (let i = 0; i < 6; i++) info.text();
	info.skip(12 * chips.length);
	info.skip(4 * info.u32() + 1 + 8);
	const speedPattern = () => {
		const count = info.u8();
		return info.list(16, info.u8).slice(0, count);
	};
	const speeds = speedPattern();
	const grooves = info.list(info.u8(), speedPattern);

	const patterns = new Map<string, (Cell | undefined)[]>();
	for (const at of patternsAt) {
		if (blocks.peek(at) === "PATR") throw new RangeError(OLD);
		const r = blocks.block(at, "PATN");
		const [subsong, channel, index] = [r.u8(), r.u8(), r.u16()];
		if (subsong !== 0) continue;
		r.text();
		patterns.set(`${channel} ${index}`, readRows(r, patternLength));
	}
	return {
		name,
		tuning,
		ticksPerSecond: virtual > 0 && virtualBase > 0 ? (rate * virtual) / virtualBase : rate,
		speeds: speeds.length > 0 ? speeds : twoSpeeds,
		grooves,
		rowsPerBeat,
		...(pitchRule === (version >= 237 ? 1 : 2) && { slideSpeed }),
		slidesSkipFirstTick,
		patternLength,
		channels,
		orders: Array.from({ length: orderCount }, (_, order) => byChannel.map((list) => list[order]!)),
		instruments: instrumentsAt.map((at) => readInstrument(blocks.block(at, "INS2"))),
		pattern: (channel, index) => patterns.get(`${channel} ${index}`) ?? [],
		moreSongs,
	};
}
