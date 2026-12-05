// Purpose: BeepBox-inspired chip voice for project and Studio tests. LLM-built.

import { saw, type Voice } from "../voice.ts";
import type { VoiceModule } from "./voice-module.ts";

function pulse(width: number): Voice {
	return (frequency, index, sampleRate) => {
		const step = frequency / sampleRate;
		if (step <= 0 || step >= 0.5) return 0;

		const phase = (index * step) % 1;
		const end = phase + step;
		// Average the high portion over the sample, including any cycle wrap.
		const high = Math.min(end, width) - Math.min(phase, width)
			+ Math.min(Math.max(0, end - 1), width);
		const duty = Math.max(0, Math.min(1, high / step));
		return (duty - width) / (1 - width);
	};
}

const triangle: Voice = (frequency, index, sampleRate) => {
	const phase = ((frequency / sampleRate) * index) % 1;
	return 1 - 4 * Math.abs(phase - 0.5);
};

export const beepboxChipModule: VoiceModule = {
	id: "beepbox-chip",
	kind: "voice",
	params: [
		{ id: "waveform", label: "Waveform (0 Pulse, 1 Triangle, 2 Saw)", min: 0, max: 2, default: 0, integer: true },
		{ id: "pulseWidth", label: "Pulse Width", min: 0.125, max: 0.5, default: 0.5 },
	],
	create(values) {
		switch (values.waveform) {
			case 1: return triangle;
			case 2: return saw;
			default: return pulse(values.pulseWidth);
		}
	},
};
