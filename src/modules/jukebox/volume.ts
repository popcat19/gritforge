// Purpose: how loud a JukeBox or Slarmoo's Box note is over time, as parts of its patch.
// Formulas come from Slarmoo's Box, MIT, see LICENSE.md.

import type { Input, Part } from "../../patch.ts";

/** Each is a knob. */
export const VOLUME_ENVELOPES = ["twang", "decay", "linear", "blip", "punch"];

/** Notes at `hz` play at full level, and `power` sets how much quieter higher ones get. */
export function addVolume(parts: Record<string, Part>, v: Record<string, number>, hz: number, power: number): Input {
	parts.keyLevel = { type: "key-level", hz, power };
	parts.twang = { type: "twang", speed: v.twang!, level: "keyLevel" };
	parts.fades = {
		type: "envelope",
		stages: [{ ms: v.fadeInMs!, to: 1 }],
		release: { ms: v.fadeOutMs!, to: 0, bend: -1.2 },
		level: "twang",
	};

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
	return level;
}
