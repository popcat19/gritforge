// Purpose: describe the JukeBox and Slarmoo's Box noise sound as a patch.
// Level and envelope formulas come from Slarmoo's Box, MIT, see ../jukebox/LICENSE.md.

import type { Input, Part, Patch } from "../../patch.ts";
import { addNoteFilters } from "../jukebox/note-filter.ts";
import { NOISES, noiseTable } from "./waves.ts";

const TAU = 2 * Math.PI;
// Base noise level times that of a lone voice, over the engine's own 0.2 gain and centre pan.
const BASE = (0.19 * 1.4 * Math.SQRT2) / 0.2;

export function patch(v: Record<string, number>): Patch {
	const noise = NOISES[v.wave! - 1]!;
	const table = noiseTable(noise);
	const rootHz = 440 * 2 ** ((v.root! - 69) / 12);
	// The source reads one value per cycle of the note.
	const speed = 2 ** ((noise.base - v.root!) / 12);

	const parts: Record<string, Part> = {
		start: { type: "random", seed: 1 },
		phase: { type: "mix", inputs: [["start", TAU]] },
		noise: { type: "osc", shape: table, ratio: speed / table.length, phase: "phase" },
		keyLevel: { type: "key-level", hz: rootHz, power: -12 / noise.halving },
		twang: { type: "twang", speed: v.twang!, level: "keyLevel" },
		fades: {
			type: "envelope",
			stages: [{ ms: v.fadeInMs!, to: 1 }],
			release: { ms: v.fadeOutMs!, to: 0, bend: -1.2 },
			level: "twang",
		},
	};
	if (noise.soften < 1024) {
		parts.cutoff = { type: "key-level", hz: TAU / (speed * noise.soften), power: 1 };
		parts.soft = { type: "filter", pass: "soft", input: "noise", hz: "cutoff" };
	}

	let level: Input = "fades";
	const shape = (name: string, part: Part) => {
		parts[name] = part;
		parts[`${name}Level`] = { type: "mix", inputs: [[level, name]] };
		level = `${name}Level`;
	};
	const release = { ms: v.fadeOutMs!, to: 0 };
	if (v.decay! > 0) shape("decay", { type: "fade", start: 1, end: 0, ms: 1000 / (v.decay! * Math.LN2) });
	if (v.linear! > 0) shape("linear", { type: "envelope", stages: [{ ms: 0, to: 1 }, { ms: 16000 / v.linear!, to: 0 }], release });
	if (v.blip! > 0) {
		const ms = 250 / Math.sqrt(v.blip!);
		shape("blip", { type: "envelope", stages: [{ ms: 0, to: 1 }, { ms, to: 1 }, { ms: 0, to: 0 }], release });
	}
	if (v.punch! > 0) shape("punch", { type: "envelope", stages: [{ ms: 0, to: 2 }, { ms: 100, to: 1 }], release });

	parts.loud = { type: "mix", inputs: [[parts.soft ? "soft" : "noise", BASE * noise.level]] };
	parts.out = { type: "mix", inputs: [[addNoteFilters(parts, "loud", v), level]] };
	return { parts, output: "out" };
}
