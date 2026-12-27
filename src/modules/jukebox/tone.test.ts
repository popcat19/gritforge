// Purpose: check that the JukeBox chip, custom chip and pulse sounds, their voices and moving FM parts sound as described.

import { expect, test } from "bun:test";
import { renderProjectWasmStereo } from "../../dsp-wasm.ts";
import { parseProjectKdl } from "../../project-kdl.ts";
import { readEngine } from "../../song-file.ts";
import { chipWave, CHIP_WAVES } from "../jukebox_chip/waves.ts";

const SR = 48000;
const HZ = 220;
const render = async (voice: string, pitch = 57) =>
	(await renderProjectWasmStereo(readEngine(), parseProjectKdl(`gritforge-project version=1 tempo=120
track gain=1 pan=0 {
    voice ${voice}
    pattern length=1920 {
        note start=0 length=1920 pitch=${pitch}
    }
}
`), SR)).left;
/** Size of one frequency over a tenth of a second. */
const tone = (wave: Float32Array, hz: number, from = 0.5) => {
	const [start, count] = [Math.round(from * SR), SR / 10];
	let [re, im] = [0, 0];
	for (let i = 0; i < count; i++) {
		const turn = (2 * Math.PI * hz * i) / SR;
		re += wave[start + i]! * Math.cos(turn);
		im += wave[start + i]! * Math.sin(turn);
	}
	return (2 * Math.hypot(re, im)) / count;
};
const peak = (wave: Float32Array) => wave.reduce((most, v) => Math.max(most, Math.abs(v)), 0);

test("every chip wave is centred and plays", async () => {
	expect(CHIP_WAVES).toHaveLength(87);
	expect([chipWave("rounded"), chipWave("pulse wide"), chipWave("cw_amen.wav")]).toEqual([1, 4, 0]);
	for (const [i, { name, values }] of CHIP_WAVES.entries()) {
		expect(Math.abs(values.reduce((sum, v) => sum + v, 0)), name).toBeLessThan(1e-9);
		const loudest = peak(await render(`"jukebox-chip" wave=${i + 1}`));
		expect(loudest > 0.005 && loudest < 1, name).toBe(true);
	}
});

test("a drawn square, the chip square and a half pulse are the same shape", async () => {
	const drawn = Array.from({ length: 64 }, (_, i) => `s${i + 1}=${i < 32 ? 20 : -20}`).join(" ");
	for (const voice of ['"jukebox-chip" wave=3', `"jukebox-custom-chip" ${drawn}`, '"jukebox-pwm" width=50']) {
		const wave = await render(voice);
		expect(tone(wave, 3 * HZ) / tone(wave, HZ), voice).toBeCloseTo(1 / 3, 2);
		expect(tone(wave, 2 * HZ) / tone(wave, HZ), voice).toBeLessThan(0.01);
	}
	const thin = await render('"jukebox-pwm" width=25');
	expect(tone(thin, 2 * HZ) / tone(thin, HZ)).toBeCloseTo(Math.SQRT1_2, 2);
});

test("a pulse starts at its other width", async () => {
	const wave = await render('"jukebox-pwm" width=50 startWidth=25 startMs=200');
	expect(tone(wave, 2 * HZ, 0.05)).toBeGreaterThan(0.05 * tone(wave, HZ, 0.05));
	expect(tone(wave, 2 * HZ, 0.5)).toBeLessThan(0.01 * tone(wave, HZ, 0.5));
});

test("voices split around the offset", async () => {
	const wave = await render('"jukebox-chip" wave=2 voices=2 spread=6 offset=6');
	const one = await render('"jukebox-chip" wave=2');
	expect(tone(wave, HZ) / tone(one, HZ)).toBeCloseTo(0.5, 2);
	expect(tone(wave, 2 * HZ) / tone(one, HZ)).toBeCloseTo(0.5, 1);
	for (const id of ["jukebox-noise", "jukebox-pwm", "jukebox-custom-chip"]) {
		const loudest = peak(await render(`"${id}" voices=9 spread=0.22 sign=-1`));
		expect(loudest > 0 && Number.isFinite(loudest), id).toBe(true);
	}
});

test("FM levels, ratios and small shifts follow their knobs", async () => {
	const fm = (knobs: string) => render(`"jukebox-fm" algorithm=1 level1=12 level2=4 ${knobs}`);
	const [still, fading, growing] = [await fm("ratio2=2"), await fm("ratio2=2 level2Move=1 level2Speed=64"), await fm("ratio2=2 level2Move=2 level2Speed=8")];
	const side = (wave: Float32Array, from: number) => tone(wave, 3 * HZ, from) / tone(still, 3 * HZ, 0.5);
	expect(side(fading, 0.8)).toBeLessThan(0.1);
	expect(side(growing, 0.01)).toBeLessThan(side(growing, 0.8));
	// Two carriers: the second slides from three times the note to the note.
	const sliding = await render('"jukebox-fm" algorithm=13 level1=0 level2=12 ratio2=3 ratio2Move=3 ratio2Speed=40');
	expect(tone(sliding, HZ * 2 ** (0.04 / 12), 0.8)).toBeGreaterThan(20 * tone(sliding, 3 * HZ, 0.8));
	const shifted = await render('"jukebox-fm" algorithm=13 level1=0 level2=12 shift2=20');
	expect(tone(shifted, HZ + 20)).toBeGreaterThan(20 * tone(shifted, HZ));
});
