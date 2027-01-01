// Purpose: list the knobs of a track, with where each one stands. Runs in a browser too. LLM-built.

import { findEffectModule, findVoiceModule } from "./modules/registry.ts";
import { normalizeParamValue, type ParamSpec, type VoiceManifest } from "./modules/voice-module.ts";
import type { ProjectTrack } from "./project.ts";

/** The track itself, its sound, or one of its effects by place. */
export type KnobPart = "track" | "voice" | number;
export type Knob = ParamSpec & { value: number };
export type KnobGroup = { part: KnobPart; name: string; about?: string; knobs: Knob[] };

/** Where the sliders end. A song may hold more, and then the slider reaches that far. */
const trackParams = ({ gain = 1 }: ProjectTrack): ParamSpec[] => [
	{ id: "gain", label: "Volume", min: 0, max: Math.max(2, Math.ceil(gain)), default: 1 },
	{ id: "pan", label: "Pan", min: -1, max: 1, default: 0 },
];

/** In the order the sound passes through them. Modules that are missing have no knobs. */
export function knobsOf(track: ProjectTrack): KnobGroup[] {
	const group = (part: KnobPart, { moduleId, params }: ProjectTrack["voice"], found: VoiceManifest | undefined): KnobGroup => ({
		part,
		name: moduleId,
		...(found && { about: found.description }),
		knobs: (found?.params ?? []).map((param) => ({ ...param, value: normalizeParamValue(param, params[param.id] ?? param.default) })),
	});
	return [
		{ part: "track", name: "Track", knobs: trackParams(track).map((param) => ({ ...param, value: track[param.id as "gain" | "pan"] ?? param.default })) },
		group("voice", track.voice, findVoiceModule(track.voice.moduleId)),
		...(track.effects ?? []).map((effect, i) => group(i, effect, findEffectModule(effect.moduleId))),
	];
}
