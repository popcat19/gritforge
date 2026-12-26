// Purpose: describe the two-operator FM sound of the OPL, OPL2 and OPL3 chips as a patch, set by the chip's own numbers.

import type { Input, Part, Patch, Stage } from "../../patch.ts";

const CHIP_RATE = 14318180 / 288;
// Fades run in decibels from full level down to this, which counts as silent.
const SILENT_DB = 96;
const DB = Math.LN10 / 20;
const DECAY_MS = 39280.64;
const ATTACK_MS = 2826.24;
// Pitch below which key scaling does nothing.
const KEY_HZ = CHIP_RATE / 1024;
const MULTIPLES = [0.5, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 10, 12, 12, 15, 15];
// Loss per octave for each key level setting is 0, 3, 1.5 and 6 dB.
const KEY_POWERS = [0, -0.5, -0.25, -1];
const VIBRATO_CENTS = 12.5;
const TREMOLO_DB = 1;

// Level of one operator that makes gain 1 match Furnace, over the engine's own 0.2 gain.
const BASE = Math.SQRT2;

const gain = (db: number) => 10 ** (-db / 20);

/** One cycle of each chip wave, 1024 values. */
const WAVES = Array.from({ length: 8 }, (_, wave) =>
	Array.from({ length: 1024 }, (_, i) => {
		const sine = (at: number) => Math.sin((2 * Math.PI * (at + 0.5)) / 1024);
		const first = i < 512;
		if (wave === 0) return sine(i);
		if (wave === 1) return first ? sine(i) : 0;
		if (wave === 2) return Math.abs(sine(i));
		if (wave === 3) return i % 512 < 256 ? Math.abs(sine(i)) : 0;
		if (wave === 4) return first ? sine(2 * i) : 0;
		if (wave === 5) return first ? Math.abs(sine(2 * i)) : 0;
		if (wave === 6) return first ? 1 : -1;
		return first ? 2 ** (-i / 32) : -(2 ** (-(1023 - i) / 32));
	}),
);
/** The same waves around zero. Heard directly, an off-centre wave would thump at both ends of a note. */
const CENTRED = WAVES.map((wave) => {
	const middle = wave.reduce((sum, v) => sum + v, 0) / wave.length;
	return wave.map((v) => v - middle);
});
const TRIANGLE = [0, 0.5, 1, 0.5, 0, -0.5, -1, -0.5];

export function patch(v: Record<string, number>): Patch {
	const parts: Record<string, Part> = {};
	const semitones = [1, 2, 3, 4, 5, 6, 7, 8].slice(0, v.arpLength!).map((i) => 2 ** (v[`arp${i}`]! / 12));
	if (semitones.length > 0) {
		const repeat = v.arpRepeat! > 0 ? Math.min(v.arpRepeat!, semitones.length) - 1 : undefined;
		parts.arp = { type: "steps", values: semitones, ms: v.arpMs!, ...(repeat !== undefined && { repeat }) };
	}

	/** A setting that starts on another value for a moment, or just the settled value. */
	const settling = (id: string, convert: (v: number) => number): Input => {
		const [settled, ms] = [convert(v[id]!), v[`${id}StartMs`] ?? 0];
		if (ms === 0) return settled;
		parts[`${id}Steps`] = { type: "steps", values: [convert(v[`${id}Start`]!), settled], ms };
		return `${id}Steps`;
	};

	const envelope = (op: number, level: Input): Part => {
		const [attack, decay, sustain, release] = ["attack", "decay", "sustain", "release"].map((id) => v[`${id}${op}`]!);
		const fall = (rate: number, from: number, to: number): Stage => ({
			ms: (DECAY_MS / 2 ** (rate - 1)) * ((to - from) / SILENT_DB),
			to: to >= SILENT_DB ? 0 : gain(to),
			bend: (from - to) * DB,
		});
		const stages: Stage[] = [];
		if (attack === 15) stages.push({ ms: 0, to: 1 });
		else if (attack! > 0) {
			// The loss in decibels shrinks by the same share at every step, so the start is silent for a while.
			const STEPS = 16;
			const ms = ATTACK_MS / 2 ** (attack! - 1) / STEPS;
			for (let i = 1; i <= STEPS; i++) stages.push({ ms, to: i === STEPS ? 1 : gain(SILENT_DB * 512 ** (-i / STEPS)) });
		}
		const hold = sustain === 15 ? 93 : 3 * sustain!;
		if (attack! > 0 && (decay! > 0 || hold === 0)) {
			if (hold > 0) stages.push(fall(decay!, 0, hold));
			if (!v[`hold${op}`] && release! > 0) stages.push(fall(release!, hold, SILENT_DB));
		}
		return {
			type: "envelope",
			stages,
			release: fall(release!, 0, SILENT_DB),
			level,
			keySpeed: { hz: KEY_HZ, power: v[`keyRate${op}`] ? 0.5 : 0.125 },
		};
	};

	const multiple = (op: 1 | 2): Input => {
		if (op === 1) return settling("multiple1", (m) => MULTIPLES[m]!);
		if (v.multiple2Length === 0) return MULTIPLES[v.multiple2!]!;
		const values = [1, 2, 3, 4].slice(0, v.multiple2Length!).map((i) => MULTIPLES[v[`multiple2Step${i}`]!]!);
		parts.multiple2Steps = { type: "steps", values, ms: v.multiple2Ms!, repeat: 0 };
		return "multiple2Steps";
	};

	const operator = (op: 1 | 2, phase: Input, feedback: Input) => {
		const ratio = multiple(op);
		const pitches: [Input, Input][] = [[parts.arp ? "arp" : 1, ratio]];
		if (v[`vibrato${op}`]) {
			const level = 2 ** (VIBRATO_CENTS / 1200) - 1;
			parts[`vibrato${op}`] = { type: "osc", shape: TRIANGLE, hz: CHIP_RATE / 8192, level };
			parts[`bend${op}`] = { type: "mix", inputs: [[`vibrato${op}`, ratio]] };
			pitches.push([`bend${op}`, parts.arp ? "arp" : 1]);
		}
		if (pitches.length > 1 || parts.arp) parts[`pitch${op}`] = { type: "mix", inputs: pitches };

		let level = settling(`level${op}`, (steps) => gain(0.75 * steps));
		const power = KEY_POWERS[v[`keyLevel${op}`]!]!;
		if (power !== 0) {
			parts[`keyLevel${op}`] = { type: "key-level", hz: KEY_HZ, power };
			parts[`level${op}`] = { type: "mix", inputs: [[`keyLevel${op}`, level]] };
			level = `level${op}`;
		}
		if (v[`tremolo${op}`]) {
			const half = (1 - gain(TREMOLO_DB)) / 2;
			parts[`wobble${op}`] = { type: "osc", hz: CHIP_RATE / 13440, level: half };
			parts[`tremolo${op}`] = { type: "mix", inputs: [[level, 1 - half], [level, `wobble${op}`]] };
			level = `tremolo${op}`;
		}
		parts[`envelope${op}`] = envelope(op, level);
		const wave = v[`wave${op}`]!;
		parts[`op${op}`] = {
			type: "osc",
			shape: wave === 0 ? "sine" : (op === 2 || v.add ? CENTRED : WAVES)[wave]!,
			ratio: parts[`pitch${op}`] ? `pitch${op}` : ratio,
			phase,
			feedback,
			feedbackAverage: true,
			level: `envelope${op}`,
		};
	};

	operator(1, 0, settling("feedback", (f) => (f > 0 ? (Math.PI / 32) * 2 ** f : 0)));
	if (v.add) operator(2, 0, 0);
	else {
		// A full-level first operator moves the second one by four cycles.
		parts.phase = { type: "mix", inputs: [["op1", 8 * Math.PI]] };
		operator(2, "phase", 0);
	}
	parts.sum = { type: "mix", inputs: v.add ? [["op1", BASE], ["op2", BASE]] : [["op2", BASE]] };
	// Narrow pulses sit off-centre, which real chips lose on the way out.
	parts.centred = { type: "filter", pass: "high", input: "sum", hz: 20 };
	// Furnace's own output is softer at the top by about this much.
	parts.out = { type: "filter", pass: "low", input: "centred", hz: v.toneHz!, resonance: 0.5 };
	return { parts, output: "out" };
}
