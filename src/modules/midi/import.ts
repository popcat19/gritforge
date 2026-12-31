// Purpose: convert a MIDI file into a Gritforge project that plays a SoundFont, listing everything left out. LLM-built.

import { PPQ } from "../../kernel.ts";
import type { Point, Vibrato } from "../../pattern.ts";
import type { Project, ProjectNote, ProjectTrack } from "../../project.ts";
import type { BankPreset } from "../../sound-bank.ts";
import { thinPoints } from "../../thin-points.ts";
import { type MidiSong, readMidi } from "./read.ts";

/** A sound bank that came with the song. Its banks count from `offset`, lower ones mean the shared SoundFont. */
export type OwnBank = { path: string; offset: number; presets: BankPreset[] };
export type MidiImport = { project: Project; problems: string[] };

const DRUMS = 9;
const CLIP_BARS = 4;
/** A track has one pan, so notes at more places than this share their average instead of a track each. */
const MOST_PANS = 4;
/** Controls sent closer together than this glide, others jump. */
const GLIDE = PPQ / 8;
/** What a thinned line may be off by: a fraction of full volume, and semitones. */
const NEAR_VOLUME = 0.01;
const NEAR_BEND = 0.02;
/** The mod wheel has no speed of its own. */
const WHEEL_HZ = 5;
const WHEEL_SEMITONES = 0.5;

/** `at` is in song ticks. */
type Change = { at: number; to: number };
type Channel = {
	program: number; bank: number; pan: number; volume: number; expression: number; pedal: boolean;
	bend: number; range: number; rpn: number;
	levels: Change[]; bends: Change[]; wheel: Change[];
};
type Held = { track: number; channel: number; key: number; velocity: number; start: number; end?: number; sound: string; pan: number; program: number; bank: number };

/** Adding 0 turns -0 into 0, which is what a saved song reads back. */
const round = (v: number, digits: number) => Number(v.toFixed(digits)) + 0;

/** What `changes` does during a note, as lines inside it. */
function during(changes: Change[], from: number, to: number, first: number, turn: (v: number) => number): Point[] {
	let low = 0, high = changes.length;
	while (low < high) {
		const middle = (low + high) >> 1;
		if (changes[middle]!.at <= from) low = middle + 1;
		else high = middle;
	}
	const points: Point[] = [{ at: 0, to: turn(changes[low - 1]?.to ?? first) }];
	for (let i = low; i < changes.length && changes[i]!.at < to; i++) {
		const at = changes[i]!.at - from, value = turn(changes[i]!.to), last = points.at(-1)!;
		if (last.at === at) {
			last.to = value;
			continue;
		}
		if (last.to === value) continue;
		if (at - last.at > GLIDE) points.push({ at, to: last.to });
		points.push({ at, to: value });
	}
	return points;
}

const still = (points: Point[], value: number) => points.every((p) => p.to === value);

/** `soundfont` is the path the song will point to. It may only be missing when the song has its own bank. */
export function importMidi(file: Uint8Array, soundfont: string | undefined, own?: OwnBank): MidiImport {
	return convertMidi(readMidi(file), soundfont, own);
}

export function convertMidi(song: MidiSong, soundfont: string | undefined, own?: OwnBank): MidiImport {
	const problems: string[] = [];
	const tempos = [{ at: 0, microseconds: 500_000 }];
	for (const e of song.events) if (e.type === "tempo" && e.microseconds > 0) {
		if (tempos.at(-1)!.at === e.at) tempos.pop();
		tempos.push(e);
	}
	const lasts = new Map<number, number>();
	for (const [i, { at, microseconds }] of tempos.entries()) {
		lasts.set(microseconds, (lasts.get(microseconds) ?? 0) + ((tempos[i + 1]?.at ?? song.end) - at) * microseconds);
	}
	const main = [...lasts].sort((a, b) => b[1] - a[1])[0]![0];
	if (lasts.size > 1) problems.push(`the tempo changes ${tempos.length - 1} times: notes keep their timing, but bar lines only fit the main tempo`);
	let segment = 0, passed = 0;
	/** Song ticks at the main tempo. Must be asked in order. */
	const place = (at: number) => {
		while (tempos[segment + 1] && tempos[segment + 1]!.at <= at) {
			passed += (tempos[segment + 1]!.at - tempos[segment]!.at) * tempos[segment]!.microseconds;
			segment++;
		}
		return Math.round((passed + (at - tempos[segment]!.at) * tempos[segment]!.microseconds) * (PPQ / song.division / main));
	};

	const channels = Array.from({ length: 16 }, (): Channel => ({
		program: 0, bank: 0, pan: 0, volume: 100, expression: 127, pedal: false, bend: 0, range: 2, rpn: -1, levels: [], bends: [], wheel: [],
	}));
	const notes: Held[] = [];
	/** Notes whose key is down, and those only the pedal still holds. */
	const down = new Map<number, Held[]>(), pedalled = new Map<number, Held>();
	const finish = (n: Held, at: number) => {
		n.end ??= at;
	};
	for (const e of song.events) {
		if (e.type === "tempo" || e.type === "meter") continue;
		const at = place(e.at), c = channels[e.channel]!, id = e.channel * 128 + ("key" in e ? e.key : 0);
		if (e.type === "on") {
			const before = pedalled.get(id);
			if (before) finish(before, at);
			pedalled.delete(id);
			const { program, bank, pan } = c;
			const note = { track: e.track, channel: e.channel, key: e.key, velocity: e.velocity, start: at, sound: `${e.track} ${e.channel} ${bank} ${program}`, pan, program, bank };
			notes.push(note);
			down.set(id, [...(down.get(id) ?? []), note]);
		} else if (e.type === "off") {
			const note = down.get(id)?.shift();
			if (!note) continue;
			if (c.pedal && e.channel !== DRUMS) pedalled.set(id, note);
			else finish(note, at);
		} else if (e.type === "program") c.program = e.value;
		else if (e.type === "bend") {
			c.bend = e.value / 8192;
			c.bends.push({ at, to: c.bend * c.range });
		} else {
			const { id: control, value } = e;
			if (control === 0) c.bank = value;
			else if (control === 1) c.wheel.push({ at, to: value / 127 });
			else if (control === 10) c.pan = Math.max(-1, (value - 64) / 63);
			else if (control === 64) {
				c.pedal = value >= 64;
				if (!c.pedal) for (const [key, note] of pedalled) if (note.channel === e.channel) {
					finish(note, at);
					pedalled.delete(key);
				}
			} else if (control === 101 || control === 100) c.rpn = control === 101 ? value << 7 : (Math.max(c.rpn, 0) & ~127) | value;
			else if (control === 99 || control === 98) c.rpn = -1;
			else if (control === 6 && c.rpn === 0) {
				c.range = value;
				c.bends.push({ at, to: c.bend * c.range });
			} else if (control === 7 || control === 11 || control === 121) {
				if (control === 7) c.volume = value;
				else c.expression = control === 11 ? value : 127;
				if (control === 121) {
					c.bend = 0;
					c.bends.push({ at, to: 0 });
					c.wheel.push({ at, to: 0 });
				}
				// General MIDI asks for the square.
				c.levels.push({ at, to: ((c.volume * c.expression) / (100 * 127)) ** 2 });
			}
		}
	}
	const end = place(song.end);
	for (const n of notes) finish(n, end);

	const sounds = new Map<string, Held[]>();
	for (const n of notes) {
		const same = sounds.get(n.sound);
		if (same) same.push(n);
		else sounds.set(n.sound, [n]);
	}
	const project: Project = { format: "gritforge-project", version: 1, tempo: round(60_000_000 / main, 4), soundfonts: { ...(own && { own: { path: own.path } }), ...(soundfont !== undefined && { gm: { path: soundfont } }) }, clips: {}, tracks: [] };
	const meter = song.events.find((e) => e.type === "meter");
	const clipLength = CLIP_BARS * (meter?.type === "meter" ? (PPQ * 4 * meter.beats) / meter.unit : PPQ * 4) || PPQ * 16;
	const soundOf = (channel: number, bank: number, program: number) => {
		const drums = channel === DRUMS, inside = drums ? bank : bank - (own?.offset ?? 0);
		const has = own?.presets.some((p) => (drums ? p.drums : !p.drums && p.program === program && p.bank === inside));
		return own && (has || soundfont === undefined) ? { soundfont: "own", bank: Math.max(0, inside) } : { soundfont: "gm", bank };
	};
	const used = new Map<string, number>();
	let averaged = 0, silent = 0;
	for (const all of sounds.values()) {
		const pans = [...new Set(all.map((n) => n.pan))].sort((a, b) => a - b);
		const spread = pans.length <= MOST_PANS;
		if (!spread) averaged++;
		for (const pan of spread ? pans : [all.reduce((sum, n) => sum + n.pan, 0) / all.length]) {
			const placed = spread ? all.filter((n) => n.pan === pan) : all, { channel, track, program, bank } = placed[0]!, controls = channels[channel]!;
			const lines = placed.map((n) => ({ n, levels: during(controls.levels, n.start, n.end!, 1, (v) => v) }));
			const gain = Math.max(...lines.flatMap(({ levels }) => levels.map((p) => p.to)));
			const converted = lines.flatMap(({ n, levels }): ProjectNote[] => {
				const length = n.end! - n.start;
				if (length <= 0 || still(levels, 0)) {
					silent++;
					return [];
				}
				const volume = thinPoints(levels.map(({ at, to }) => ({ at, to: round(to / gain, 4) })), NEAR_VOLUME);
				const bend = channel === DRUMS ? [] : thinPoints(during(controls.bends, n.start, n.end!, 0, (v) => round(v, 3)), NEAR_BEND);
				const vibrato = during(controls.wheel, n.start, n.end!, 0, (v) => round(v * WHEEL_SEMITONES, 3))
					.filter((p, i, list) => list[i + 1]?.at !== p.at)
					.map(({ at, to }): Vibrato => ({ at, hz: WHEEL_HZ, depth: to }));
				return [{
					start: n.start, length, pitch: n.key, velocity: round(n.velocity / 127, 4),
					...(!still(bend, 0) && { bend }),
					...(!still(volume, 1) && { volume }),
					...(channel !== DRUMS && vibrato.some((v) => v.depth > 0) && { vibrato }),
				}];
			});
			if (converted.length === 0) continue;
			const title = song.names[track] || (channel === DRUMS ? "drums" : `channel ${channel + 1}`);
			const count = (used.get(title) ?? 0) + 1;
			used.set(title, count);
			const name = count > 1 ? `${title} ${count}` : title, sound = soundOf(channel, bank, program);
			project.tracks.push({
				name, gain: round(gain, 4), pan: round(pan, 3), soundfont: sound.soundfont,
				voice: { moduleId: "sf2", params: { bank: sound.bank, preset: program, channel: channel === DRUMS ? DRUMS : 0 } },
				placements: cut(project, name, converted, clipLength),
			});
		}
	}
	for (const id of Object.keys(project.soundfonts!)) if (!project.tracks.some((t) => t.soundfont === id)) delete project.soundfonts![id];
	if (averaged > 0) problems.push(`pan moves on ${averaged} ${averaged === 1 ? "track" : "tracks"} are replaced by their average`);
	if (silent > 0) problems.push(`${silent} notes with no length or no volume are dropped`);
	if (song.events.some((e) => e.type === "control" && (e.id === 91 || e.id === 93) && e.value > 0)) problems.push("reverb and chorus are left out");
	return { project, problems };
}

/** Puts notes into clips of a few bars. Bars that repeat use one clip. */
function cut(project: Project, name: string, notes: ProjectNote[], length: number): ProjectTrack["placements"] {
	const bars = new Map<number, ProjectNote[]>(), known = new Map<string, string>();
	for (const n of notes) {
		const at = Math.floor(n.start / length) * length;
		if (!bars.has(at)) bars.set(at, []);
		bars.get(at)!.push({ ...n, start: n.start - at });
	}
	return [...bars].sort((a, b) => a[0] - b[0]).map(([at, inside]) => {
		inside.sort((a, b) => a.start - b.start || a.pitch - b.pitch);
		const clip = { length: Math.max(length, ...inside.map((n) => n.start + n.length)), notes: inside };
		const key = JSON.stringify(clip);
		if (!known.has(key)) {
			let id = `${name} ${known.size + 1}`;
			while (project.clips![id]) id += "'";
			known.set(key, id);
			project.clips![id] = clip;
		}
		return { clip: known.get(key)!, at };
	});
}
