// Purpose: declare the JukeBox and Slarmoo's Box 4-operator FM voice. The sound is in dsp/src/jukebox.rs.

import type { ParamSpec, VoiceModule } from "../voice-module.ts";

const ops = [1, 2, 3, 4];
const ratio = (op: number): ParamSpec => ({ id: `ratio${op}`, label: `Ratio${op}`, min: 0.125, max: 250, default: 1 });
const level = (op: number): ParamSpec => ({ id: `level${op}`, label: `Level${op}`, min: -15, max: 15, default: op === 1 ? 15 : 0 });

// Order matches the values read by dsp/src/jukebox.rs. A negative level flips that operator's wave.
export const jukeboxFmModule: VoiceModule = {
	id: "jukebox-fm",
	kind: "voice",
	ownsEnvelope: true,
	params: [
		{ id: "algorithm", label: "Algorithm", min: 1, max: 15, default: 1, integer: true },
		{ id: "feedbackType", label: "FeedbackType", min: 1, max: 24, default: 1, integer: true },
		{ id: "feedback", label: "Feedback", min: 0, max: 15, default: 0 },
		...ops.map(ratio),
		...ops.map(level),
		{ id: "twang", label: "Twang", min: 0, max: 256, default: 0 },
		{ id: "fadeInMs", label: "FadeInMs", min: 0, max: 1000, default: 0 },
		{ id: "fadeOutMs", label: "FadeOutMs", min: 0, max: 10000, default: 10 },
	],
};
