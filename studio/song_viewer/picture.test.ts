import { expect, test } from "bun:test";
import { parseProjectKdl } from "../../src/project-kdl.ts";
import { makePicture, notesBetween, type PictureNote, openingTrack } from "./picture.ts";
import { getRelativeLuminance, isInGamut, suggestElectronTick } from "pmd-base16";
import { HEAT, heatColors } from "./node_kit/heat.ts";
import { BANDS, FRAMES_PER_SECOND, PART, bandAt, listen } from "./loudness.ts";
import { partsFor } from "./spectrum-parts.ts";

const loudness = (left: Float32Array, right: Float32Array, rate: number) => {
	const { frames, measure } = listen(left, right, rate);
	return measure(0, frames);
};

test("a search between two ticks finds every note that sounds there", () => {
	const notes = Array.from({ length: 200 }, (_, i): PictureNote => [i * 100, i === 3 ? 5000 : 80, 60, 0]);
	for (const [from, to] of [[0, 1], [4000, 4500], [19_900, 30_000], [50_000, 50_001]] as const) {
		const [first, end] = notesBetween(notes, from, to), sounds = (n: PictureNote) => n[0] < to && n[0] + n[1] > from;
		expect(notes.slice(first, end).filter(sounds)).toEqual(notes.filter(sounds));
	}
	expect(notesBetween([], 0, 10)).toEqual([0, 0]);
});

const song = `gritforge-project version=1 tempo=120

clip "riff" length=960 {
    note start=0 length=480 pitch=60
}

track "Lead" {
    voice "sine"
    place clip="riff" at=0
    place clip="riff" at=960
}
track "Lost" {
    voice "not-installed"
    pattern length=3840 {
        note start=10 length=20 pitch=40
    }
}
`;

test("blocks and notes sit where the song places them, with their line in the file", () => {
	const { length, tracks } = makePicture(parseProjectKdl(song), song);
	expect(length).toBe(3840);
	expect(tracks[0]!.knobs.map((group) => group.name)).toEqual(["Track", "sine"]);
	expect(tracks[0]).toMatchObject({
		name: "Lead",
		sound: "sine",
		kind: "keys",
		silent: false,
		line: 7,
		blocks: [
			{ name: "riff", at: 0, length: 960, line: 9 },
			{ name: "riff", at: 960, length: 960, line: 10 },
		],
		notes: [[0, 480, 60, 0], [960, 480, 60, 1]],
	});
	expect(tracks[1]).toMatchObject({ name: "Lost", silent: true, line: 12, notes: [[10, 20, 40, 0]] });
});

test("only tracks whose pitches mean the same share a kind", () => {
	const kinds = (voices: string[]) => {
		const text = `gritforge-project version=1 tempo=120
sample "a" path="a.wav" slices=4
sample "b" path="b.wav" slices=4
${voices.map((v) => `track ${v}; pattern length=960 {}; }`).join("\n")}`;
		return makePicture(parseProjectKdl(text), text).tracks.map((t) => t.kind);
	};
	const [sine, lost, kick, noise, kit, piano, a, again, b] = kinds([
		'{ voice "sine"', '{ voice "not-installed"', '{ voice "kick"', '{ voice "jukebox-noise"', '{ voice "sf2" channel=9', '{ voice "sf2"',
		'sample="a" { voice "slices"', 'sample="a" { voice "slices"', 'sample="b" { voice "slices"',
	]);
	expect([lost, piano]).toEqual([sine, sine]);
	expect([noise, kit]).toEqual([kick, kick]);
	expect(again).toBe(a!);
	expect(new Set([sine, kick, a, b]).size).toBe(4);
});

test("a tone is loudest in its own band, only while it plays", () => {
	const rate = 44100;
	const wave = Float32Array.from({ length: rate * 2 }, (_, i) => (i < rate ? 0.5 * Math.sin((2 * Math.PI * 1000 * i) / rate) : 0));
	const bytes = loudness(wave, wave, rate);
	expect(bytes.length).toBe(2 * FRAMES_PER_SECOND * BANDS);
	const at = (second: number) => [...bytes.subarray(second * FRAMES_PER_SECOND * BANDS).subarray(0, BANDS)];
	const playing = at(0.5);
	expect(playing.indexOf(Math.max(...playing))).toBe(bandAt(1000));
	expect(Math.max(...at(1.5))).toBe(0);
});

test("a part measured alone is the same as in the whole", () => {
	const rate = 48000, wave = Float32Array.from({ length: rate * 8 }, (_, i) => Math.sin(i * i * 1e-7) * (i / rate / 8));
	const { frames, most, measure } = listen(wave, wave, rate), whole = measure(0, frames);
	expect(measure(PART, 2 * PART)).toEqual(whole.slice(PART * BANDS, 2 * PART * BANDS));
	const loudest = whole.reduce((a, b) => Math.max(a, b), 0);
	expect(most).toBeLessThanOrEqual(loudest);
	expect(most).toBeGreaterThan(loudest * 0.97);
});

test("only the parts in view, the next one and the one playing are fetched, nearest first", () => {
	expect(partsFor(3 * PART, 5 * PART - 1, 4 * PART, 100 * PART)).toEqual([4, 3, 5]);
	expect(partsFor(3 * PART, 4 * PART, 50 * PART, 100 * PART)).toEqual([50, 5, 4, 3]);
	expect(partsFor(-9, 9 * PART, 0, PART + 1)).toEqual([0, 1]);
	expect(partsFor(0, 10, 0, 0)).toEqual([]);
});

test("a third of a semitone is one band, low and high", () => {
	const rate = 48000;
	for (const key of [45, 57, 69, 81, 93, 105]) {
		const loudest = [0, 1 / 3, 2 / 3, 1].map((part) => {
			const hz = 440 * 2 ** ((key + part - 69) / 12), wave = Float32Array.from({ length: rate / 2 }, (_, i) => 0.5 * Math.sin((2 * Math.PI * hz * i) / rate));
			const frame = [...loudness(wave, wave, rate).subarray(10 * BANDS, 11 * BANDS)];
			return frame.indexOf(Math.max(...frame)) - bandAt(440 * 2 ** ((key - 69) / 12));
		});
		expect(loudest).toEqual([0, 1, 2, 3]);
	}
});

test("tones are as loud as an ear hears them", () => {
	const rate = 48000, level = (near: number) => {
		// In the middle of its band. Between two bands a tone loses up to 2 dB.
		const hz = 440 * 2 ** ((24 + (bandAt(near) - 1) / 3 - 69) / 12);
		const wave = Float32Array.from({ length: rate / 2 }, (_, i) => 0.5 * Math.sin((2 * Math.PI * hz * i) / rate));
		return (loudness(wave, wave, rate)[10 * BANDS + bandAt(hz)]! * 72) / 255 - 72;
	};
	// Half of full scale is -6 dB. The rest is the A-weighting table of IEC 61672.
	for (const [hz, weight] of [[100, -19.1], [200, -10.9], [500, -3.2], [1000, 0], [4000, 1], [10_000, -2.5]] as const) expect(Math.abs(level(hz) + 6 - weight)).toBeLessThan(0.5);
});

test("a very low tone is loudest within two bands of where it belongs", () => {
	const rate = 48000;
	for (let key = 24; key < 45; key += 1 / 3) {
		const hz = 440 * 2 ** ((key - 69) / 12), wave = Float32Array.from({ length: rate / 2 }, (_, i) => 0.5 * Math.sin((2 * Math.PI * hz * i) / rate));
		const frame = loudness(wave, wave, rate).subarray(10 * BANDS, 11 * BANDS);
		// Its peak is wide, and the weighting favours the upper side of it.
		expect(Math.abs(frame.indexOf(Math.max(...frame)) - bandAt(hz))).toBeLessThanOrEqual(2);
	}
});

test("hot colours sit on the PMD ruler and only get lighter", () => {
	const adapter = { domain: "linear", quantum: 0.001, origin: 0 } as const;
	for (const [l, c, h] of HEAT) {
		if (l < 1) expect(suggestElectronTick(l, { min: 0, max: 1 }, adapter)!.delta).toBe(0);
		expect(suggestElectronTick(c, { min: 0, max: 0.25 }, adapter)!.delta).toBe(0);
		expect(suggestElectronTick(h % 360, { min: 0, max: 360 }, { domain: "circular", quantum: 1, origin: 0, period: 360 })!.delta).toBe(0);
		expect(isInGamut(l, c, h) || c === 0).toBe(true);
	}
	const colors = heatColors("#110A0A");
	const light = Array.from({ length: 256 }, (_, i) => getRelativeLuminance({ r: colors[i * 3]!, g: colors[i * 3 + 1]!, b: colors[i * 3 + 2]! }));
	expect(light.every((v, i) => i === 0 || v >= light[i - 1]! - 0.002)).toBe(true);
});

test("a song opens on its first melody that can be heard, not on drums", () => {
	const track = (kind: string, silent = false, notes = 1) => ({ name: "", sound: "", kind, silent, blocks: [], knobs: [], notes: Array.from({ length: notes }, (): [number, number, number, number] => [0, 1, 60, 0]) });
	const opens = (...tracks: ReturnType<typeof track>[]) => openingTrack({ tempo: 120, length: 1, clips: [], tracks });
	expect(opens(track("drums"), track("keys", true), track("keys", false, 0), track("keys"))).toBe(3);
	expect(opens(track("keys", true), track("drums"))).toBe(1);
	expect(opens(track("drums", true, 0), track("keys", true))).toBe(1);
	expect(opens()).toBe(0);
});
