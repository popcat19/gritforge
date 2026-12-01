import { expect, test } from "bun:test";
import { prepareEvents, render, renderInto } from "./render.ts";
import type { Event } from "./schedule.ts";
import { sine, type Voice } from "./voice.ts";

const SR = 48000;
const events: Event[] = [
	{ startSample: 0, endSample: 4800, pitch: 60 },
	{ startSample: 2400, endSample: 9600, pitch: 69 },
];

function reference(evs: Event[], total: number): Float32Array {
	const out = new Float32Array(total);
	const fade = Math.round(SR * 0.005);
	for (const e of evs) {
		const f = 440 * 2 ** ((e.pitch - 69) / 12), len = e.endSample - e.startSample;
		for (let i = 0; i < len && e.startSample + i < total; i++) {
			const env = Math.min(1, i / fade, (len - i) / fade);
			out[e.startSample + i] += 0.2 * env * Math.sin((2 * Math.PI * f * i) / SR);
		}
	}
	return out;
}

test("default voice matches the pre-extraction sine output", () => {
	expect(render(events, 10000, SR)).toEqual(reference(events, 10000));
});

test("explicit sine voice equals the default", () => {
	expect(render(events, 10000, SR, sine)).toEqual(render(events, 10000, SR));
});

test("sine voice is sin(2*pi*f*i/sr)", () => {
	expect(sine(440, 0, SR)).toBe(0);
	expect(sine(12000, 1, SR)).toBeCloseTo(1, 12);
});

test("render uses the supplied voice", () => {
	const dc: Voice = () => 1;
	const out = render([{ startSample: 0, endSample: 1000, pitch: 69 }], 1000, SR, dc);
	expect(out[500]).toBeCloseTo(0.2, 6);
});

test("render passes offset, rate and reverse to the voice with defaults", () => {
	const seen: unknown[] = [];
	const spy: Voice = (_f, _i, _sr, ctx) => (seen.push(ctx), 0);
	render([{ startSample: 0, endSample: 2, pitch: 69 }], 2, SR, spy);
	render([{ startSample: 0, endSample: 1, pitch: 69, offset: 0.25, rate: 2, reverse: true }], 1, SR, spy);
	expect(seen[0]).toEqual({ offset: 0, rate: 1, reverse: false });
	expect(seen.at(-1)).toEqual({ offset: 0.25, rate: 2, reverse: true });
});

test("render scales a note by velocity", () => {
	const dc: Voice = () => 1;
	const out = render([{ startSample: 0, endSample: 1000, pitch: 69, velocity: 0.5 }], 1000, SR, dc);
	expect(out[500]).toBeCloseTo(0.1, 6);
});

test("attackMs 0 starts at full level and default attack ramps from zero", () => {
	const dc: Voice = () => 1;
	const hard = render([{ startSample: 0, endSample: 1000, pitch: 69, attackMs: 0 }], 1000, SR, dc);
	const soft = render([{ startSample: 0, endSample: 1000, pitch: 69 }], 1000, SR, dc);
	expect(hard[0]).toBeCloseTo(0.2, 6);
	expect(soft[0]).toBe(0);
});

test("attackMs and releaseMs set the ramp lengths", () => {
	const dc: Voice = () => 1;
	const out = render([{ startSample: 0, endSample: 1000, pitch: 69, attackMs: 10, releaseMs: 10 }], 1000, SR, dc);
	expect(out[240]).toBeCloseTo(0.1, 6);
	expect(out[760]).toBeCloseTo(0.1, 6);
});

test("gain option replaces the 0.2 default", () => {
	const dc: Voice = () => 1;
	const out = render([{ startSample: 0, endSample: 1000, pitch: 69 }], 1000, SR, dc, { gain: 0.5 });
	expect(out[500]).toBeCloseTo(0.5, 6);
});

test("renderInto in 128-sample blocks equals one-shot render exactly", () => {
	const evs: Event[] = [
		{ startSample: 0, endSample: 4800, pitch: 60, attackMs: 0 },
		{ startSample: 2400, endSample: 9600, pitch: 69, velocity: 0.7, releaseMs: 20 },
		{ startSample: 9000, endSample: 12000, pitch: 72 },
	];
	const total = 10000;
	const whole = render(evs, total, SR);
	const prepared = prepareEvents(evs, SR);
	const blocks = new Float32Array(total + 200);
	const block = new Float32Array(128);
	for (let s = 0; s < blocks.length; s += 128) {
		block.fill(0);
		renderInto(block, s, prepared, total, SR, sine);
		blocks.set(block.subarray(0, Math.min(128, blocks.length - s)), s);
	}
	expect(Array.from(blocks.subarray(0, total))).toEqual(Array.from(whole));
	expect(blocks.subarray(total).every((v) => v === 0)).toBe(true);
});

test("renderInto throws when a voice emits NaN or Infinity", () => {
	const nanVoice: Voice = (_f, i) => (i === 5 ? Number.NaN : 0.1);
	const infVoice: Voice = (_f, i) => (i === 3 ? Number.POSITIVE_INFINITY : 0.1);
	const evs: Event[] = [{ startSample: 0, endSample: 32, pitch: 69 }];
	expect(() => render(evs, 32, SR, nanVoice)).toThrow(/non-finite/i);
	expect(() => render(evs, 32, SR, infVoice)).toThrow(/non-finite/i);
});

test("renderInto throws when an existing output slot is non-finite or overflowed", () => {
	const out = new Float32Array(32);
	out[2] = Number.NaN;
	const prepared = prepareEvents([{ startSample: 0, endSample: 32, pitch: 69 }], SR);
	expect(() => renderInto(out, 0, prepared, 32, SR, sine)).toThrow(/non-finite/i);
});
