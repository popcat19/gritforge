// Purpose: read the notes, order list and instrument names of a Furnace song file.
// Layout from papers/format.md in Furnace. Written for file versions 157 to 239.

import { inflateSync } from "node:zlib";
import { CHIPS } from "./chips.ts";

export const NOTE_OFF = 180;
const RAW_FREQUENCY = 183;
const OLD = "this song was saved by an old Furnace. Save it again with Furnace 0.6.8 first";

/** `note` 0 is C-(-5), then one per semitone. From `NOTE_OFF` up, the note ends. */
export type Cell = { note?: number; instrument?: number; volume?: number; effects: { id: number; value?: number }[] };

export type FurnaceSong = {
	name: string;
	/** Hz of the A above middle C. */
	tuning: number;
	ticksPerSecond: number;
	/** Ticks per row, used in turn. */
	speeds: number[];
	grooves: number[][];
	rowsPerBeat: number;
	patternLength: number;
	/** Chip name of every channel. */
	channels: string[];
	/** Pattern index by order, then channel. */
	orders: number[][];
	instruments: string[];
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
	u16 = () => this.view.getUint16(this.step(2), true);
	u32 = () => this.view.getUint32(this.step(4), true);
	f32 = () => this.view.getFloat32(this.step(4), true);
	list = <T>(count: number, read: () => T): T[] => Array.from({ length: count }, read);
	text = () => {
		const start = this.at;
		while (this.u8() !== 0);
		return new TextDecoder().decode(this.bytes.subarray(start, this.at - 1));
	};
	/** Name of the block at a position. */
	peek(at: number): string {
		this.at = at;
		return String.fromCharCode(...this.list(4, this.u8));
	}
	/** Contents of the block at a position. */
	block(at: number, id: string): Reader {
		const found = this.peek(at);
		if (found !== id) throw new RangeError(`expected block ${id} at byte ${at}, found ${JSON.stringify(found)}`);
		const size = this.u32();
		const start = this.step(size);
		return new Reader(this.bytes.subarray(start, start + size));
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

function readInstrumentName(r: Reader): string {
	r.skip(4);
	for (;;) {
		const feature = String.fromCharCode(r.u8(), r.u8());
		if (feature === "EN") return "";
		const size = r.u16();
		if (feature === "NA") return r.text();
		r.skip(size);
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
	info.skip(20);
	const instrumentsAt = info.list(instrumentCount, info.u32);
	info.skip(4 * (waveCount + sampleCount));
	const patternsAt = info.list(patternCount, info.u32);
	const byChannel = channels.map(() => info.list(orderCount, info.u8));
	info.skip(3 * channels.length);
	for (let i = 0; i < 2 * channels.length + 1; i++) info.text();
	info.skip(4 + 28);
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
		patternLength,
		channels,
		orders: Array.from({ length: orderCount }, (_, order) => byChannel.map((list) => list[order]!)),
		instruments: instrumentsAt.map((at) => readInstrumentName(blocks.block(at, "INS2"))),
		pattern: (channel, index) => patterns.get(`${channel} ${index}`) ?? [],
		moreSongs,
	};
}
