import { expect, test } from "bun:test";
import { parseProjectKdl } from "../../src/project-kdl.ts";
import { makePicture } from "./picture.ts";
import { BANDS, FRAMES_PER_SECOND, bandAt, loudness } from "./loudness.ts";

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
	expect(tracks[0]).toEqual({
		name: "Lead",
		sound: "sine",
		silent: false,
		line: 7,
		blocks: [
			{ name: "riff", at: 0, length: 960, line: 9 },
			{ name: "riff", at: 960, length: 960, line: 10 },
		],
		notes: [[0, 480, 60], [960, 480, 60]],
	});
	expect(tracks[1]).toMatchObject({ name: "Lost", silent: true, line: 12, notes: [[10, 20, 40]] });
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
