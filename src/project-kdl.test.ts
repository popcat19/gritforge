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
		const pat0 = t0.pattern!;
		const more: Project = {
			...demo,
			tracks: [
				{ ...t0, pattern: { ...pat0, notes: [...pat0.notes, { start: 720, length: 240, pitch: 67 }] } },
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

	test("rejects unknown note fields with their name", () => {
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

	test("formats and parses named clips with track placements", () => {
		const p: Project = {
			format: "gritforge-project",
			version: 1,
			tempo: 132,
			clips: {
				bass: {
					length: 960,
					notes: [
						{ start: 0, length: 480, pitch: 40, velocity: 0.9 },
						{ start: 480, length: 480, pitch: 52 },
					],
				},
			},
			tracks: [
				{
					name: "bass-line",
					voice: { moduleId: "saw-lead", params: { layers: 2, drive: 3 } },
					placements: [
						{ clip: "bass", at: 0 },
						{ clip: "bass", at: 960 },
					],
				},
			],
		};
		const text = formatProjectKdl(p);
		expect(text).toBe(`gritforge-project version=1 tempo=132

clip "bass" length=960 {
    note start=0 length=480 pitch=40 velocity=0.9
    note start=480 length=480 pitch=52
}

track "bass-line" {
    voice "saw-lead" drive=3 layers=2
    place clip="bass" at=0
    place clip="bass" at=960
}
`);
		expect(parseProjectKdl(text)).toEqual(p);
	});

	test("rejects a track mixing inline pattern and place, or unknown clip reference", () => {
		const mixed = `gritforge-project version=1 tempo=120
clip "a" length=960 {
    note start=0 length=480 pitch=60
}
track {
    voice "sine"
    pattern length=960 {
        note start=0 length=480 pitch=60
    }
    place clip="a" at=0
}
`;
		expect(() => parseProjectKdl(mixed)).toThrow(/pattern.*place|both/i);

		const unknownClip = `gritforge-project version=1 tempo=120
track {
    voice "sine"
    place clip="nope" at=0
}
`;
		expect(() => parseProjectKdl(unknownClip)).toThrow(/nope/);
	});

	test("preserves unknown opaque top-level and track extension nodes untouched across round-trip", () => {
		const src = `gritforge-project version=1 tempo=124

ruleset "pattern-text" id="arp" {
    source "c4 e4 g4 b4"
}

track "lead" {
    voice "sine"
    pattern length=960 {
        note start=0 length=480 pitch=60
    }
    modifier "groove" swing=0.6
}
`;
		const parsed = parseProjectKdl(src);
		expect(parsed.unknownNodes).toHaveLength(1);
		expect(parsed.tracks[0]!.unknownNodes).toHaveLength(1);
		const formatted = formatProjectKdl(parsed);
		expect(formatted).toContain('ruleset "pattern-text" id="arp"');
		expect(formatted).toContain('source "c4 e4 g4 b4"');
		expect(formatted).toContain('modifier "groove" swing=0.6');
		expect(parseProjectKdl(formatted)).toEqual(parsed);
	});

	test("still rejects unknown note properties by name", () => {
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
});
