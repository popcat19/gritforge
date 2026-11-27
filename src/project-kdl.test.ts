import { describe, expect, test } from "bun:test";
import { formatProjectKdl, parseProjectKdl } from "./project-kdl.ts";
import type { Project } from "./project.ts";

const demo: Project = {
	format: "gritforge-project",
	version: 1,
	tempo: 128,
	tracks: [
		{
			voice: { moduleId: "sine", params: {} },
			pattern: {
				length: 960,
				notes: [
					{ start: 0, length: 480, pitch: 60 },
					{ start: 480, length: 480, pitch: 64 },
				],
			},
		},
		{
			voice: { moduleId: "saw-lead", params: { layers: 4, spreadCents: 12, drive: 4 } },
			pattern: { length: 960, notes: [{ start: 0, length: 960, pitch: 57 }] },
		},
	],
};

const demoText = `gritforge-project version=1 tempo=128

track {
    voice "sine"
    pattern length=960 {
        note start=0 length=480 pitch=60
        note start=480 length=480 pitch=64
    }
}

track {
    voice "saw-lead" drive=4 layers=4 spreadCents=12
    pattern length=960 {
        note start=0 length=960 pitch=57
    }
}
`;

describe("project kdl", () => {
	test("formats one note per line with sorted params", () => {
		expect(formatProjectKdl(demo)).toBe(demoText);
	});

	test("round trip keeps the project", () => {
		expect(parseProjectKdl(formatProjectKdl(demo))).toEqual(demo);
	});

	test("adding a note at the end changes one line", () => {
		const t0 = demo.tracks[0]!;
		const more: Project = {
			...demo,
			tracks: [
				{ ...t0, pattern: { ...t0.pattern, notes: [...t0.pattern.notes, { start: 720, length: 240, pitch: 67 }] } },
				demo.tracks[1]!,
			],
		};
		const a = formatProjectKdl(demo).split("\n");
		const b = formatProjectKdl(more).split("\n");
		expect(b.length - a.length).toBe(1);
		expect(b.filter((l) => !a.includes(l))).toEqual(["        note start=720 length=240 pitch=67"]);
	});

	test("optional note fields keep a fixed order and boolean syntax", () => {
		const p: Project = {
			...demo,
			tracks: [
				{
					voice: { moduleId: "sine", params: {} },
					pattern: {
						length: 960,
						notes: [{ start: 0, length: 240, pitch: 60, releaseMs: 0, reverse: true, offset: 0.25, velocity: 0.5, rate: 2, attackMs: 0 }],
					},
				},
			],
		};
		const text = formatProjectKdl(p);
		expect(text).toContain(
			"note start=0 length=240 pitch=60 velocity=0.5 offset=0.25 rate=2 reverse=#true attackMs=0 releaseMs=0",
		);
		expect(parseProjectKdl(text)).toEqual(p);
	});

	test("hand-written text with comments and any property order parses", () => {
		const text = `// lead loop
gritforge-project tempo=140 version=1
track {
    voice "fm" index=2 // bright
    pattern length=1920 {
        /- note start=0 length=480 pitch=48
        note pitch=50 length=480 start=960
    }
}
`;
		expect(parseProjectKdl(text)).toEqual({
			format: "gritforge-project",
			version: 1,
			tempo: 140,
			tracks: [
				{
					voice: { moduleId: "fm", params: { index: 2 } },
					pattern: { length: 1920, notes: [{ start: 960, length: 480, pitch: 50 }] },
				},
			],
		});
	});

	test("rejects a file without the project header", () => {
		expect(() => parseProjectKdl("track {\n}\n")).toThrow(/gritforge-project/);
	});

	test("rejects an unsupported version", () => {
		expect(() => parseProjectKdl("gritforge-project version=2 tempo=120\n")).toThrow(/version/);
	});

	test("rejects unknown nodes and note fields with their name", () => {
		expect(() => parseProjectKdl("gritforge-project version=1 tempo=120\nsection \"intro\"\n")).toThrow(/section/);
		const bad = `gritforge-project version=1 tempo=120
track {
    voice "sine"
    pattern length=960 {
        note start=0 length=480 pitch=60 pan=0.5
    }
}
`;
		expect(() => parseProjectKdl(bad)).toThrow(/pan/);
	});

	test("rejects a missing required note field", () => {
		const bad = `gritforge-project version=1 tempo=120
track {
    voice "sine"
    pattern length=960 {
        note start=0 pitch=60
    }
}
`;
		expect(() => parseProjectKdl(bad)).toThrow(/length/);
	});

	test("refuses to write non-finite numbers", () => {
		expect(() => formatProjectKdl({ ...demo, tempo: Number.NaN })).toThrow(/finite/);
	});
});
