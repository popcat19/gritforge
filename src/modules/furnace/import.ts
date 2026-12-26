// Purpose: convert a Furnace song into a Gritforge project, listing everything left out.

import { PPQ } from "../../kernel.ts";
import type { Project, ProjectNote, ProjectTrack } from "../../project.ts";
import { type Cell, type FurnaceSong, type Instrument, type Macro, NOTE_OFF, readFurnace } from "./read.ts";

export type FurnaceImport = { project: Project; problems: string[] };

// Furnace note 0 is C-(-5), MIDI 0 is C-(-1).
const MIDI_OFFSET = 48;
const OPL = /^(opl[234]?|y8950)(-drums)?$/;
const OPL_FULL_VOLUME = 63;
const OPL_DB_PER_STEP = 0.75;
const OPL_INSTRUMENT = 14;
const VOLUME_MACRO = 0;
const ARP_MACRO = 1;
const FEEDBACK_MACRO = 9;
const RESTART_MACRO = 14;
const MULTIPLE_MACRO = 3;
const LEVEL_MACRO = 6;
// A fixed note in an arpeggio has this bit set.
const FIXED = 0x40000000;
const MAX_ARP = 8;
const MAX_MULTIPLES = 4;
/** Length of a chip fade at rate 1. Every rate above halves it. */
const FADE_MS = 39280.64;
const CUT_MS = 2;
const IGNORED: Record<number, string> = {
	0x00: "arpeggio", 0x01: "pitch slide", 0x02: "pitch slide", 0x03: "glide between notes", 0x04: "vibrato", 0x07: "tremolo",
	0x0c: "retrigger", 0x83: "pan slide", 0x84: "pan wobble", 0xe1: "pitch slide", 0xe2: "pitch slide",
	0xe6: "quick legato", 0xe8: "quick legato", 0xe9: "quick legato", 0xea: "legato",
	0xf1: "pitch slide", 0xf2: "pitch slide",
	0xf3: "fine volume slide", 0xf4: "fine volume slide", 0xf8: "volume step", 0xf9: "volume step", 0xd3: "volume glide",
	0xd4: "volume glide", 0xdc: "delayed mute",
};

type Playing = { at: number; pitch: number; instrument: number; pan: number; loud: number; levels: number; ticks: number; age: number };
type Channel = {
	instrument: number;
	volume: number;
	/** Volume steps added every tick. */
	slide: number;
	bend: number;
	left: number;
	right: number;
	/** Ticks until the note is cut. A cut longer than its row carries on into the next. */
	cut: number;
	playing?: Playing;
	last?: Placed;
};
type Placed = {
	at: number;
	end: number;
	pitch: number;
	velocity: number;
	/** Ticks from the end until the next note on the channel silences it. */
	ring?: number;
};
type Sound = { chip: string; instrument: number; pan: number; fixedFor?: number; notes: Placed[] };

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

/** The value a list of steps settles on, and the one it starts with. A longer list keeps only those two. */
function settle(macro: Macro | undefined): { start: number; end: number; ticks: number; exact: boolean } | undefined {
	if (!macro || macro.values.length === 0) return undefined;
	const [start, end] = [macro.values[0]!, macro.values.at(-1)!];
	const held = macro.values.findIndex((v) => v !== start);
	const exact = macro.plain && macro.repeat === undefined && macro.values.slice(Math.max(held, 0)).every((v) => v === end);
	return { start, end, ticks: Math.max(held, 0) * macro.speed, exact };
}

/** Ticks after the start of a note at which the sound starts again. */
const restartsAt = (macro: Macro | undefined, tick: number) => {
	if (!macro?.plain || tick === 0 || tick % macro.speed !== 0) return false;
	const { values, repeat } = macro;
	const step = tick / macro.speed;
	if (step < values.length) return values[step] === 1;
	return repeat !== undefined && values[repeat + ((step - repeat) % (values.length - repeat))] === 1;
};

/** Settings for the `opl` sound, or `undefined` when it cannot play this instrument. */
function oplParams(instrument: Instrument | undefined, tickMs: number, pitch: number, problem: (text: string) => void): Record<string, number> | undefined {
	const fm = instrument?.fm;
	if (instrument?.type !== OPL_INSTRUMENT || fm?.operators.length !== 2) return undefined;
	const params: Record<string, number> = { add: fm.algorithm & 1, feedback: fm.feedback };
	const ms = (ticks: number) => Math.round(ticks * tickMs * 1000) / 1000;
	const left = new Map<string, Macro>();
	for (const [id, macro] of instrument.macros) left.set(`${id}`, macro);
	for (const [op, macros] of instrument.operatorMacros.slice(0, 2).entries()) {
		for (const [id, macro] of macros ?? []) left.set(`${id} ${op + 1}`, macro);
	}
	for (const [i, { followsVolume: _, ...operator }] of fm.operators.entries()) {
		for (const [name, value] of Object.entries(operator)) params[`${name}${i + 1}`] = value;
	}
	const start = (key: string, param: string, convert = (v: number) => v) => {
		const settled = settle(left.get(key));
		if (!settled) return;
		params[param] = convert(settled.end);
		if (settled.ticks > 0) {
			params[`${param}Start`] = convert(settled.start);
			params[`${param}StartMs`] = ms(settled.ticks);
		}
		if (settled.exact) left.delete(key);
	};
	const louder = params.level2!;
	start(`${VOLUME_MACRO}`, "level2", (v) => clamp(louder + OPL_FULL_VOLUME - v, 0, OPL_FULL_VOLUME));
	start(`${LEVEL_MACRO} 1`, "level1");
	start(`${MULTIPLE_MACRO} 1`, "multiple1");
	start(`${FEEDBACK_MACRO}`, "feedback");
	const multiples = left.get(`${MULTIPLE_MACRO} 2`);
	if (multiples?.plain && multiples.repeat === 0 && multiples.values.length <= MAX_MULTIPLES) {
		params.multiple2Length = multiples.values.length;
		params.multiple2Ms = ms(multiples.speed);
		for (const [i, v] of multiples.values.entries()) params[`multiple2Step${i + 1}`] = v;
		left.delete(`${MULTIPLE_MACRO} 2`);
	}
	if (left.get(`${RESTART_MACRO}`)?.plain) left.delete(`${RESTART_MACRO}`);
	const arp = left.get(`${ARP_MACRO}`);
	if (arp?.plain && arp.values.length <= MAX_ARP) {
		left.delete(`${ARP_MACRO}`);
		params.arpLength = arp.values.length;
		params.arpRepeat = arp.repeat === undefined ? 0 : arp.repeat + 1;
		params.arpMs = ms(arp.speed);
		// Furnace counts a fixed note from C-0, MIDI 12.
		for (const [i, v] of arp.values.entries()) params[`arp${i + 1}`] = isFixed(v) ? Math.round((v & ~FIXED) + 12 - pitch) : v;
	}
	for (const _ of left) problem("a list of steps inside a sound is simplified");
	return params;
}

const isFixed = (v: number) => v > 0 && (v & FIXED) !== 0;

export function importFurnace(file: Uint8Array): FurnaceImport {
	return convert(readFurnace(file));
}

export function convert(song: FurnaceSong): FurnaceImport {
	const counts = new Map<string, number>();
	const problem = (text: string) => counts.set(text, (counts.get(text) ?? 0) + 1);

	const speed = song.speeds.reduce((a, b) => a + b, 0) / song.speeds.length;
	const tempo = (song.ticksPerSecond * 60) / (speed * song.rowsPerBeat);
	if (!(tempo > 0) || !Number.isFinite(tempo)) throw new RangeError("the song has no usable speed");
	const tuning = 12 * Math.log2(song.tuning / 440);
	let rate = song.ticksPerSecond;
	let speeds = song.speeds.slice();
	let turn = 0;
	/** Song position in PPQ ticks, exact until notes are placed. */
	let now = 0;

	const channels = song.channels.map((): Channel => ({
		instrument: 0,
		volume: OPL_FULL_VOLUME,
		slide: 0,
		bend: 0,
		left: 1,
		right: 1,
		cut: Number.POSITIVE_INFINITY,
	}));
	/** Notes of every instrument and pan position on a chip. */
	const sounds = new Map<string, Sound>();

	const finish = (channel: Channel, chip: string) => {
		const p = channel.playing;
		channel.playing = undefined;
		if (!p) return;
		const [at, end] = [Math.round(p.at), Math.round(now)];
		const velocity = p.ticks > 0 ? p.levels / p.ticks : p.loud;
		if (end <= at) return problem("a note with no length is dropped");
		if (velocity === 0) return problem("a note that is always silent is dropped");
		// A step to a fixed note is a different interval from every pitch, so each pitch needs its own settings.
		const fixed = song.instruments[p.instrument]?.macros.get(ARP_MACRO)?.values.some(isFixed);
		const key = `${chip} ${p.instrument} ${p.pan} ${fixed ? p.pitch : ""}`;
		let sound = sounds.get(key);
		if (!sound) sounds.set(key, (sound = { chip, instrument: p.instrument, pan: p.pan, ...(fixed && { fixedFor: p.pitch }), notes: [] }));
		channel.last = { at, end, pitch: p.pitch, velocity };
		sound.notes.push(channel.last);
	};
	const level = (channel: Channel, chip: string) => {
		if (!OPL.test(chip)) return 1;
		return channel.volume <= 0 ? 0 : 10 ** (((channel.volume - OPL_FULL_VOLUME) * OPL_DB_PER_STEP) / 20);
	};
	const begin = (channel: Channel, chip: string, cell: Cell) => {
		if (cell.instrument !== undefined) channel.instrument = cell.instrument;
		if (cell.volume !== undefined) {
			channel.volume = cell.volume;
			if (!cell.effects.some(({ id }) => id === 0x0a || id === 0xfa)) channel.slide = 0;
		}
		if (cell.note === undefined) return;
		finish(channel, chip);
		if (cell.note >= NOTE_OFF) return;
		if (channel.last) channel.last.ring = Math.round(now) - channel.last.end;
		channel.last = undefined;
		const { left, right, instrument, bend } = channel;
		const pan = left + right > 0 ? (right - left) / (right + left) : 0;
		const pitch = Math.round((cell.note - MIDI_OFFSET + bend + tuning) * 1000) / 1000;
		channel.playing = { at: now, pitch, instrument, pan, loud: level(channel, chip), levels: 0, ticks: 0, age: 0 };
	};

	const starts: number[] = [];
	const visited = new Set<number>();
	let [order, row] = [0, 0];
	let stopped = false;
	while (!stopped && order < song.orders.length) {
		if (row === 0 && visited.has(order)) break;
		visited.add(order);
		starts.push(now);
		const patterns = song.orders[order]!.map((index, channel) => song.pattern(channel, index));
		let next: [order: number, row: number] | undefined;
		for (; !next && !stopped && row < song.patternLength; row++) {
			const cells = patterns.map((rows) => rows[row]);
			for (const [c, cell] of cells.entries()) {
				const channel = channels[c]!;
				for (const { id, value = 0 } of cell?.effects ?? []) {
					if (id === 0x09 && song.grooves.length > 0) speeds = song.grooves[value]?.slice() ?? speeds;
					else if (id === 0x09 && value > 0) speeds[0] = value;
					else if (id === 0x0f && value > 0) speeds[1] = value;
					else if (id >= 0xc0 && id <= 0xc3) rate = (id - 0xc0) * 256 + value || rate;
					else if (id === 0xf0 && value > 0) rate = value / 2.5;
					else if (id === 0x0b) next = [value, 0];
					else if (id === 0x0d) next = [order + 1, value];
					else if (id === 0xff) stopped = true;
					else if (id === 0x08) [channel.left, channel.right] = [value >> 4, value & 15];
					else if (id === 0x80) [channel.left, channel.right] = [255 - value, value];
					else if (id === 0x81) channel.left = value / 17;
					else if (id === 0x82) channel.right = value / 17;
					else if (id === 0xec || id === 0xfc) channel.cut = value;
					else if (id === 0x0a || id === 0xfa) {
						const steps = value >> 4 || -(value & 15);
						channel.slide = id === 0xfa ? steps : steps / 4;
						if (steps !== 0) problem("a volume slide plays at its average level");
					} else if (id === 0xe5) channel.bend = (value - 128) / 128;
					else if (IGNORED[id] && (value > 0 || id === 0x03)) problem(`${IGNORED[id]} is ignored`);
					else if (((id >= 0x10 && id <= 0x7f) || id === 0xf5)) problem("a sound setting changed by the song is ignored");
				}
			}
			const ticks = speeds[turn % speeds.length] || 1;
			turn++;
			const tick = (tempo * PPQ) / (60 * rate);
			const rowStart = now;
			for (let t = 0; t < ticks; t++) {
				now = rowStart + t * tick;
				for (const [c, cell] of cells.entries()) {
					const channel = channels[c]!;
					const chip = song.channels[c]!;
					const delay = cell?.effects.find((e) => e.id === 0xed)?.value ?? 0;
					if (cell && t === delay) begin(channel, chip, cell);
					if (channel.cut-- === 0) finish(channel, chip);
					channel.volume = clamp(channel.volume + channel.slide, 0, OPL_FULL_VOLUME);
					const playing = channel.playing;
					if (playing && OPL.test(chip) && restartsAt(song.instruments[playing.instrument]?.macros.get(RESTART_MACRO), playing.age)) {
						finish(channel, chip);
						if (channel.last) channel.last.ring = 0;
						channel.playing = { ...playing, at: now, levels: 0, ticks: 0 };
					}
					if (channel.playing) {
						channel.playing.age++;
						channel.playing.levels += level(channel, chip);
						channel.playing.ticks++;
					}
				}
			}
			now = rowStart + ticks * tick;
		}
		[order, row] = next ?? [order + 1, 0];
	}
	for (const [c, channel] of channels.entries()) finish(channel, song.channels[c]!);

	const bounds = [...starts, now].map(Math.round);
	const project: Project = { format: "gritforge-project", version: 1, tempo, clips: {}, tracks: [] };
	const list = [...sounds.values()].sort((a, b) => a.chip.localeCompare(b.chip) || a.instrument - b.instrument || a.pan - b.pan || (a.fixedFor ?? 0) - (b.fixedFor ?? 0));
	const msPerPosition = 60000 / (tempo * PPQ);
	const silent = new Set<string>();
	const severalChips = new Set(song.channels).size > 1;
	for (const sound of list) {
		const side = sound.pan === 0 ? "" : sound.pan < 0 ? " left" : " right";
		const amount = Math.abs(sound.pan) === 1 || side === "" ? "" : ` ${Math.round(Math.abs(sound.pan) * 100)}`;
		const instrument = song.instruments[sound.instrument];
		const title = `${sound.instrument} ${instrument?.name ?? ""}`.trim();
		const params = OPL.test(sound.chip) ? oplParams(instrument, 1000 / song.ticksPerSecond, (sound.fixedFor ?? 0) - tuning, problem) : undefined;
		if (!params) silent.add(sound.chip);
		// How long the heard operator rings on, at most.
		const tailMs = params ? FADE_MS / 2 ** (Math.min(params.add ? params.release1! : 15, params.release2!) - 1) : 0;
		const name = `${severalChips ? `${sound.chip} ` : ""}${title}${side}${amount}${sound.fixedFor === undefined ? "" : ` ${Math.round(sound.fixedFor)}`}`;
		const track: ProjectTrack = {
			name,
			// The mixer pans at equal power, the chip plays each side in full.
			gain: 1 / Math.max(Math.cos(((sound.pan + 1) * Math.PI) / 4), Math.sin(((sound.pan + 1) * Math.PI) / 4)),
			pan: sound.pan,
			voice: params ? { moduleId: "opl", params } : { moduleId: `furnace-${sound.chip}`, params: {} },
			placements: [],
		};
		const clips = new Map<string, string>();
		for (let i = 0; i + 1 < bounds.length; i++) {
			const [from, to] = [bounds[i]!, bounds[i + 1]!];
			const notes: ProjectNote[] = sound.notes
				.filter((n) => n.at >= from && n.at < to)
				.map((n) => ({
					start: n.at - from,
					length: n.end - n.at,
					pitch: n.pitch,
					...(n.ring !== undefined &&
						n.ring * msPerPosition < tailMs && { releaseMs: Math.max(CUT_MS, Math.round(n.ring * msPerPosition * 1000) / 1000) }),
					...(n.velocity < 1 && { velocity: Math.round(n.velocity * 10000) / 10000 }),
				}))
				.sort((a, b) => a.start - b.start || a.pitch - b.pitch);
			if (notes.length === 0) continue;
			const length = Math.max(to - from, ...notes.map((n) => n.start + n.length));
			const key = JSON.stringify([length, notes]);
			let clip = clips.get(key);
			if (clip === undefined) {
				clip = `${name} ${clips.size + 1}`;
				clips.set(key, clip);
				project.clips![clip] = { length, notes };
			}
			track.placements!.push({ clip, at: from });
		}
		project.tracks.push(track);
	}
	for (const chip of new Set(list.map((s) => s.chip))) {
		if (silent.has(chip)) problem(`${chip} sounds that are not two-operator FM are not supported yet, their notes are kept on silent tracks`);
		if (!OPL.test(chip)) problem(`${chip} volumes are ignored`);
	}
	if (song.moreSongs > 0) problem(`only the first of ${song.moreSongs + 1} songs in the file is converted`);
	const problems = [...counts].map(([line, count]) => (count > 1 ? `${line} (${count} times)` : line));
	return { project, problems };
}
