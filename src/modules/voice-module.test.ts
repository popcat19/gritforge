import { expect, test } from "bun:test";
import { distort, saw, sine, stack } from "../voice.ts";
import { getVoiceModule, voiceModules } from "./registry.ts";
import { defaults, instantiate, resolve } from "./voice-module.ts";

const SR = 48000;
const sineModule = getVoiceModule("sine");
const sawLeadModule = getVoiceModule("saw-lead");

test("defaults lists every declared parameter at its default", () => {
	expect(defaults(sawLeadModule)).toEqual({ layers: 4, spreadCents: 12, drive: 4 });
	expect(defaults(sineModule)).toEqual({});
});

test("every module has unique id and defaults inside min and max", () => {
	expect(new Set(voiceModules.map((m) => m.id)).size).toBe(voiceModules.length);
	for (const m of voiceModules) {
		for (const p of m.params) {
			expect(p.default).toBeGreaterThanOrEqual(p.min);
			expect(p.default).toBeLessThanOrEqual(p.max);
		}
	}
});

test("sine module builds the sine voice", () => {
	const v = instantiate(sineModule);
	for (const i of [0, 3, 77]) expect(v(440, i, SR)).toBe(sine(440, i, SR));
});

test("saw lead defaults equal the demo voice", () => {
	const v = instantiate(sawLeadModule);
	const demo = distort(stack(saw, [-12, -4, 4, 12]), 4);
	for (const i of [0, 5, 100, 999]) expect(v(220, i, SR)).toBeCloseTo(demo(220, i, SR), 12);
});

test("one layer with no spread is a distorted single saw", () => {
	const v = instantiate(sawLeadModule, { layers: 1, spreadCents: 0, drive: 2 });
	const ref = distort(saw, 2);
	for (const i of [0, 9, 400]) expect(v(330, i, SR)).toBeCloseTo(ref(330, i, SR), 12);
});

test("out of range values clamp and layers round to an integer", () => {
	const v = instantiate(sawLeadModule, { layers: 99, spreadCents: -5, drive: 1000 });
	const ref = instantiate(sawLeadModule, { layers: 8, spreadCents: 0, drive: 20 });
	for (const i of [0, 9, 400]) expect(v(330, i, SR)).toBeCloseTo(ref(330, i, SR), 12);
	const r = instantiate(sawLeadModule, { layers: 2.6 });
	const three = instantiate(sawLeadModule, { layers: 3 });
	expect(r(330, 17, SR)).toBeCloseTo(three(330, 17, SR), 12);
});

test("chip pulse width changes the duty cycle while keeping the mean at zero", () => {
	const module = getVoiceModule("beepbox-chip");
	const samples = (pulseWidth: number) => {
		const voice = instantiate(module, { pulseWidth });
		return Array.from({ length: 100 }, (_, i) => voice(480, i, SR));
	};
	for (const [width, count] of [[0.125, 13], [0.25, 25], [0.5, 50]]) {
		const cycle = samples(width);
		expect(cycle.filter((v) => v > 0)).toHaveLength(count);
		expect(cycle.reduce((sum, v) => sum + v, 0)).toBeCloseTo(0, 10);
	}
});

test("chip waveform selects distinct bounded voices", () => {
	const module = getVoiceModule("beepbox-chip");
	const cycles = [0, 1, 2].map((waveform) => {
		const voice = instantiate(module, { waveform });
		return Array.from({ length: 100 }, (_, i) => voice(480, i, SR));
	});
	for (const cycle of cycles) expect(cycle.every((v) => Math.abs(v) <= 1)).toBe(true);
	for (const [a, b] of [[0, 1], [0, 2], [1, 2]]) expect(cycles[a]).not.toEqual(cycles[b]);
});

test("unknown parameter ids are rejected", () => {
	expect(() => instantiate(sawLeadModule, { warmth: 1 })).toThrow(RangeError);
});

test("resolve returns clamped, rounded values that instantiate uses", () => {
	expect(resolve(sawLeadModule, { layers: 2.6, drive: 1000 })).toEqual({ layers: 3, spreadCents: 12, drive: 20 });
	expect(() => resolve(sawLeadModule, { warmth: 1 })).toThrow(RangeError);
});
