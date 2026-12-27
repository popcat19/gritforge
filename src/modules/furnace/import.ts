// Purpose: convert a Furnace song into a Gritforge project, listing everything left out.

import { PPQ } from "../../kernel.ts";
import type { Point, Vibrato } from "../../pattern.ts";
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
const MACRO_RELEASE = 182;
const IGNORED: Record<number, string> = {
	0x07: "tremolo", 0x0c: "retrigger", 0x83: "pan slide", 0x84: "pan wobble", 0xe3: "vibrato shape", 0xe6: "quick legato",
	0xd3: "volume glide", 0xd4: "volume glide", 0xdc: "delayed mute",
};
/** Slides without a target stop at the lowest and highest note there is. */
const LOWEST = 0;
const HIGHEST = 179;
const FULL_VIBRATO = 15;
/** Slower slides are drawn as a line, faster ones as the steps the chip makes. */
const SMOOTH_SEMITONES = 1;
const SMOOTH_LEVEL = 0.35;

/** One tick of a note. `jump` marks a value that was set, so it did not slide there. */
type Tick = { at: number; pitch: number; level: number; pitchJump: boolean; levelJump: boolean };
type Note = {
	at: number;
	/** Missing while the note is held. */
	end?: number;
	pitch: number;
	instrument: number;
	pan: number;
	ticks: Tick[];
	vibrato: Vibrato[];
	/** When the next note on the channel silences this one. */
	silenced?: number;
};
type Channel = {
	/** The note last asked for, and where slides have taken the pitch. */
	note: number;
	pitch: number;
	pitchJump: boolean;
	levelJump: boolean;
	/** `glide` keeps new notes from starting over, they only move the target. A glide that saw its note end stops at the next one. */
	slide?: { speed: number; target: number; glide: boolean; ends?: boolean };
	legato: boolean;
	/** Semitones to move by once the ticks are over. */
	later?: { ticks: number; by: number };
	arp?: number[];
	/** Which step is on, and for how many more ticks. Both carry on across notes. */
	arpStep: number;
	arpLeft: number;
	arpTicks: number;
	vibrato: { rate: number; depth: number };
	vibratoRange: number;
	instrument: number;
	volume: number;
	/** Volume steps added every tick. */
	volumeSlide: number;
	bend: number;
	left: number;
	right: number;
	/** Ticks until the note is cut. A cut longer than its row carries on into the next. */
	cut: number;
	/** Ticks since the sound last started. */
	age: number;
	/** The note heard now, held or ringing on. */
	playing?: Note;
};
type Sound = { chip: string; instrument: number; pan: number; fixedFor?: number; notes: Note[] };

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

/**
 * Points through values that each last one tick, leaving out those a straight line passes within `near`.
 * `start` is the value a note has without any points.
 */
function trace(values: { at: number; to: number; jump: boolean }[], start: number, near: number, digits: number): Point[] {
	const runs: Point[][] = [[]];
	for (const [i, { at, to, jump }] of values.entries()) {
		const before = values[i - 1]?.to;
		if (before === undefined) runs[0]!.push({ at: 0, to });
		else if (jump) {
			runs.at(-1)!.push({ at, to: before });
			runs.push([{ at, to }]);
		} else runs.at(-1)!.push({ at, to: (before + to) / 2 });
	}
	const [last, second] = [values.at(-1), values.at(-2)];
	if (last && second) runs.at(-1)!.push({ at: 2 * last.at - second.at, to: last.to });
	const thin = (run: Point[]): Point[] => {
		const [first, end] = [run[0]!, run.at(-1)!];
		let [worst, off] = [0, near];
		for (const [i, p] of run.entries()) {
			const line = end.at > first.at ? first.to + ((end.to - first.to) * (p.at - first.at)) / (end.at - first.at) : p.to;
			if (Math.abs(p.to - line) > off) [worst, off] = [i, Math.abs(p.to - line)];
		}
		if (worst === 0) return run.length > 1 ? [first, end] : run;
		return [...thin(run.slice(0, worst + 1)), ...thin(run.slice(worst)).slice(1)];
	};
	const points = runs.flatMap(thin).map(({ at, to }) => ({ at: Math.round(at), to: Number(to.toFixed(digits)) }));
	return points.filter((p, i) => {
		const [before, after] = [points[i - 1], points[i + 1]];
		if (!before) return p.to !== start || after?.at === p.at;
		if (before.at === p.at && before.to === p.to) return false;
		// Repeating the value before it only matters when the next point moves away from here.
		return p.to !== before.to || (after !== undefined && after.to !== p.to);
	});
}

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

	const slideSpeed = (song.slideSpeed ?? 4) / 128;
	const channels = song.channels.map((): Channel => ({
		note: 0,
		pitch: 0,
		pitchJump: false,
		levelJump: false,
		legato: false,
		arpStep: -1,
		arpLeft: 1,
		arpTicks: 1,
		vibrato: { rate: 0, depth: 0 },
		vibratoRange: FULL_VIBRATO,
		instrument: 0,
		volume: OPL_FULL_VOLUME,
		volumeSlide: 0,
		bend: 0,
		left: 1,
		right: 1,
		cut: Number.POSITIVE_INFINITY,
		age: 0,
	}));
	/** Notes of every instrument and pan position on a chip. */
	const sounds = new Map<string, Sound>();
	const held = (channel: Channel) => channel.playing !== undefined && channel.playing.end === undefined;

	const release = (channel: Channel) => {
		if (!held(channel)) return;
		channel.playing!.end = now;
		if (channel.slide?.glide) channel.slide.ends = true;
	};
	const start = (channel: Channel, chip: string) => {
		release(channel);
		if (channel.playing) channel.playing.silenced = now;
		const { left, right, instrument, bend, note } = channel;
		const pan = left + right > 0 ? (right - left) / (right + left) : 0;
		const pitch = Math.round((note - MIDI_OFFSET + bend + tuning) * 1000) / 1000;
		channel.playing = { at: now, pitch, instrument, pan, ticks: [], vibrato: [] };
		if (channel.vibrato.depth > 0) wobble(channel);
		// A step to a fixed note is a different interval from every pitch, so each pitch needs its own settings.
		const fixed = song.instruments[instrument]?.macros.get(ARP_MACRO)?.values.some(isFixed);
		const key = `${chip} ${instrument} ${pan} ${fixed ? pitch : ""}`;
		let sound = sounds.get(key);
		if (!sound) sounds.set(key, (sound = { chip, instrument, pan, ...(fixed && { fixedFor: pitch }), notes: [] }));
		sound.notes.push(channel.playing);
	};
	/** Tells the note heard now how it vibrates from here on. */
	const wobble = (channel: Channel) => {
		const { playing, vibrato, vibratoRange } = channel;
		if (!playing) return;
		const at = now - playing.at;
		const line = {
			at,
			hz: vibrato.depth > 0 ? Math.round(((vibrato.rate * rate) / 64) * 1000) / 1000 : 0,
			depth: Math.round(((vibrato.depth * vibratoRange) / FULL_VIBRATO / 16) * 10000) / 10000,
		};
		const last = playing.vibrato.at(-1);
		if (last?.at === at) playing.vibrato.pop();
		else if ((last?.depth ?? 0) === line.depth && (last?.hz ?? 0) === line.hz) return;
		playing.vibrato.push(line);
	};
	const level = (channel: Channel, chip: string) => {
		if (!OPL.test(chip)) return 1;
		return channel.volume <= 0 ? 0 : 10 ** (((channel.volume - OPL_FULL_VOLUME) * OPL_DB_PER_STEP) / 20);
	};

	/** Everything a row does to its own channel. */
	const begin = (channel: Channel, chip: string, cell: Cell) => {
		if (cell.volume !== undefined) {
			channel.volume = cell.volume;
			channel.levelJump = true;
			if (!cell.effects.some(({ id }) => id === 0x0a || id === 0xfa)) channel.volumeSlide = 0;
		}
		const { note } = cell;
		if (note !== undefined && note >= NOTE_OFF && note !== MACRO_RELEASE) release(channel);
		let asked = note !== undefined && note < NOTE_OFF;
		if (asked) channel.note = note!;
		let shortSlide = false;
		const steps: number[] = [];
		for (const { id, value = 0 } of cell.effects) {
			const [high, low] = [value >> 4, value & 15];
			const slides = id === 0x01 || id === 0x02 || id === 0x03 || id === 0xe1 || id === 0xe2 || id === 0xf1 || id === 0xf2;
			if (slides && value > 0 && song.slideSpeed === undefined) problem("a pitch slide in chip steps plays at a guessed speed");
			if (id === 0x01 || id === 0x02) {
				channel.slide = value === 0 ? undefined : { speed: value, target: id === 0x01 ? HIGHEST : LOWEST, glide: false };
			} else if (id === 0x03) {
				channel.slide = value === 0 ? undefined : { speed: value, target: channel.note, glide: true };
				if (value > 0 && held(channel)) asked = false;
			} else if (id === 0xe1 || id === 0xe2) {
				channel.slide = { speed: high * 4, target: channel.note + (id === 0xe1 ? low : -low), glide: low !== 0 };
				shortSlide = true;
			} else if (id === 0xf1 || id === 0xf2) steps.push(id === 0xf1 ? value : -value);
			else if (id === 0x04 || id === 0xe4) {
				if (id === 0x04) channel.vibrato = { rate: high, depth: low };
				else channel.vibratoRange = value;
				wobble(channel);
			} else if (id === 0x00) {
				channel.arp = value === 0 ? undefined : [0, high, low];
				channel.pitchJump = true;
			} else if (id === 0xe0) channel.arpTicks = Math.max(1, value);
			else if (id === 0xea) channel.legato = value > 0;
			else if (id === 0xe8 || id === 0xe9) channel.later = { ticks: high, by: id === 0xe8 ? low : -low };
			else if (id === 0xe5) {
				channel.bend = (value - 128) / 128;
				channel.pitchJump = true;
			} else if (id === 0x08) [channel.left, channel.right] = [high, low];
			else if (id === 0x80) [channel.left, channel.right] = [255 - value, value];
			else if (id === 0x81) channel.left = value / 17;
			else if (id === 0x82) channel.right = value / 17;
			else if (id === 0xec || id === 0xfc) {
				if (value > 0) channel.cut = value;
			}
			else if (id === 0x0a || id === 0xfa) channel.volumeSlide = (high || -low) / (id === 0xfa ? 1 : 4);
			else if (id === 0xf3 || id === 0xf4) channel.volumeSlide = (id === 0xf3 ? value : -value) / 256;
			else if (id === 0xf8 || id === 0xf9) {
				channel.volume = clamp(channel.volume + (id === 0xf8 ? value : -value), 0, OPL_FULL_VOLUME);
				channel.levelJump = true;
			} else if (IGNORED[id] && value > 0) problem(`${IGNORED[id]} is ignored`);
			else if ((id >= 0x10 && id <= 0x7f) || id === 0xf5) problem("a sound setting changed by the song is ignored");
		}
		if (cell.instrument !== undefined && cell.instrument !== channel.instrument) {
			channel.instrument = cell.instrument;
			// The chip starts over when a glide changes the instrument.
			if (held(channel) && channel.slide?.glide && !asked) start(channel, chip);
		}
		if (asked) {
			if (channel.legato && held(channel) && !channel.slide?.glide) {
				channel.pitch = channel.note;
				channel.pitchJump = true;
			} else if (channel.slide?.glide && held(channel) && !shortSlide) channel.slide.target = channel.note;
			else {
				if (channel.slide?.ends) channel.slide = undefined;
				channel.pitch = channel.note;
				start(channel, chip);
				channel.age = 0;
			}
		}
		for (const step of steps) channel.pitch += step * slideSpeed;
	};
	const slidePitch = (channel: Channel) => {
		const { slide, later } = channel;
		if (slide && slide.speed > 0) {
			const left = slide.target - channel.pitch;
			const step = slide.speed * slideSpeed;
			if (Math.abs(left) > step) channel.pitch += Math.sign(left) * step;
			else {
				channel.pitch = slide.target;
				channel.note = slide.target;
				channel.slide = undefined;
			}
		}
		if (later && later.ticks-- <= 0) {
			channel.note += later.by;
			channel.pitch = channel.note;
			channel.pitchJump = true;
			channel.later = undefined;
		}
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
			for (const { id, value = 0 } of cells.flatMap((cell) => cell?.effects ?? [])) {
				if (id === 0x09 && song.grooves.length > 0) speeds = song.grooves[value]?.slice() ?? speeds;
				else if (id === 0x09 && value > 0) speeds[0] = value;
				else if (id === 0x0f && value > 0) speeds[1] = value;
				else if (id >= 0xc0 && id <= 0xc3) rate = (id - 0xc0) * 256 + value || rate;
				else if (id === 0xf0 && value > 0) rate = value / 2.5;
				else if (id === 0x0b) next = [value, 0];
				else if (id === 0x0d) next = [order + 1, value];
				else if (id === 0xff) stopped = true;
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
					if (channel.cut-- === 0) release(channel);
					if (t > 0 || !song.slidesSkipFirstTick) {
						channel.volume = clamp(channel.volume + channel.volumeSlide, 0, OPL_FULL_VOLUME);
						slidePitch(channel);
					}
					if (held(channel) && OPL.test(chip) && restartsAt(song.instruments[channel.playing!.instrument]?.macros.get(RESTART_MACRO), channel.age)) {
						start(channel, chip);
					}
					channel.age++;
					const { playing, arp } = channel;
					if (arp && !channel.slide && --channel.arpLeft < 1) {
						channel.arpLeft = channel.arpTicks;
						channel.arpStep = (channel.arpStep + 1) % arp.length;
					}
					if (!playing) continue;
					const up = arp?.[channel.arpStep] ?? 0;
					playing.ticks.push({
						at: now,
						pitch: channel.pitch + up + channel.bend + tuning - MIDI_OFFSET - playing.pitch,
						level: level(channel, chip),
						pitchJump: channel.pitchJump || arp !== undefined,
						levelJump: channel.levelJump,
					});
					channel.pitchJump = channel.levelJump = false;
				}
			}
			now = rowStart + ticks * tick;
		}
		[order, row] = next ?? [order + 1, 0];
	}
	for (const channel of channels) release(channel);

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
		const finished = sound.notes.flatMap((n): ProjectNote[] => {
			const end = n.end!;
			const heard = n.ticks.filter((t) => t.at < end || (t.at - end) * msPerPosition < tailMs);
			const velocity = heard.reduce((loudest, t) => Math.max(loudest, t.level), 0);
			const [from, to] = [Math.round(n.at), Math.round(end)];
			if (to <= from || velocity === 0) {
				problem(to <= from ? "a note with no length is dropped" : "a note that is always silent is dropped");
				return [];
			}
			const at = (t: Tick) => t.at - n.at;
			const moved = (a: number, b: number | undefined, most: number) => b !== undefined && Math.abs(a - b) > most;
			const bend = trace(
				heard.map((t, i) => ({ at: at(t), to: t.pitch, jump: t.pitchJump || moved(t.pitch, heard[i - 1]?.pitch, SMOOTH_SEMITONES) })),
				0, 0.02, 3,
			);
			const volume = trace(
				heard.map((t, i) => {
					const [to, before] = [t.level / velocity, heard[i - 1]];
					return { at: at(t), to, jump: before !== undefined && (t.levelJump || moved(to, before.level / velocity, SMOOTH_LEVEL)) };
				}),
				1, 0.01, 4,
			);
			const vibrato = n.vibrato.filter((v) => (n.at + v.at - end) * msPerPosition < tailMs).map((v) => ({ ...v, at: Math.round(v.at) }));
			const ringMs = n.silenced === undefined ? Number.POSITIVE_INFINITY : (n.silenced - end) * msPerPosition;
			const note = {
				start: from,
				length: to - from,
				pitch: n.pitch,
				...(ringMs < tailMs && { releaseMs: Math.max(CUT_MS, Math.round(ringMs * 1000) / 1000) }),
				...(velocity < 1 && { velocity: Math.round(velocity * 10000) / 10000 }),
				...(bend.length > 0 && { bend }),
				...(volume.length > 0 && { volume }),
				...(vibrato.length > 0 && { vibrato }),
			};
			return [note];
		});
		const clips = new Map<string, string>();
		for (let i = 0; i + 1 < bounds.length; i++) {
			const [from, to] = [bounds[i]!, bounds[i + 1]!];
			const notes: ProjectNote[] = finished
				.filter((n) => n.start >= from && n.start < to)
				.map((n) => ({ ...n, start: n.start - from }))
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
		if (track.placements!.length > 0) project.tracks.push(track);
	}
	for (const chip of new Set(list.map((s) => s.chip))) {
		if (silent.has(chip)) problem(`${chip} sounds that are not two-operator FM are not supported yet, their notes are kept on silent tracks`);
		if (!OPL.test(chip)) problem(`${chip} volumes are ignored`);
	}
	if (song.moreSongs > 0) problem(`only the first of ${song.moreSongs + 1} songs in the file is converted`);
	const problems = [...counts].map(([line, count]) => (count > 1 ? `${line} (${count} times)` : line));
	return { project, problems };
}
