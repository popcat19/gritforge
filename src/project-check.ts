// Purpose: Find problems that would stop or distort a render, shared by the CLI and editor. LLM-built.

import type { Document, Entry, Identifier, Node, Value } from "@bgotink/kdl";
import { hasWasmVoice } from "./dsp-wasm.ts";
import { findEffectModule, findVoiceModule, leftOut, leftOutEffects } from "./modules/registry.ts";
import { normalizeParamValue, type ParamSpec } from "./modules/voice-module.ts";
import { hasMoves } from "./pattern.ts";
import { type Project, type ProjectSoundFont, type ProjectTrack, resolveTrackPattern } from "./project.ts";
import { EQ_NODES, MOVE_NODES, ProjectKdlError, parseProjectDocument } from "./project-kdl.ts";
import type { SoundFontProblem } from "./soundfont-file.ts";

// SF2 uses trackSpecs directly rather than the built-in module registry.
export const soundFontKeys = ["bank", "preset", "channel"];

// Severity follows LSP: 1 stops the render, 2 is a warning.
export type Issue = { element?: Identifier | Value | Entry; message: string; severity: 1 | 2 };

export type CheckOptions = {
	stereo?: boolean;
	soundFontProblem?: (spec: ProjectSoundFont, what: "soundfont" | "sample") => SoundFontProblem | undefined;
};

export type CheckResult = { issues: Issue[]; stereo: boolean; project?: Project };

function rustOnly(id: string): boolean {
	return id === "sf2" || (findVoiceModule(id) !== undefined && !findVoiceModule(id)?.create);
}

export function needsStereo(p: Project): boolean {
	const moves = (t: ProjectTrack) => resolveTrackPattern(p, t).notes.some(hasMoves);
	return p.tracks.some((t) => rustOnly(t.voice.moduleId) || t.pan !== undefined || t.gain !== undefined || !!t.eq?.length || !!t.effects?.length || moves(t));
}

export function bounds(p: ParamSpec): string {
	return `${p.integer ? "integer" : "number"} ${p.min}..${p.max}, default ${p.default}`;
}

function checkNumbers(node: Node): Issue[] {
	const issues: Issue[] = [];
	for (const [key, entry] of node.getPropertyEntryMap()) {
		const value = entry.getValue();
		if (typeof value === "number" && !Number.isFinite(value)) {
			issues.push({ element: entry.value, message: `${key} must be finite`, severity: 1 });
		}
	}
	const known = node.children?.nodes.filter((n) => ["pattern", "place", "note", "voice", "eq", "effect", ...EQ_NODES, ...MOVE_NODES].includes(n.getName())) ?? [];
	return [...issues, ...known.flatMap(checkNumbers)];
}

function checkKnobs(node: Node, id: unknown, params: ParamSpec[], others: string[] = []): Issue[] {
	const issues: Issue[] = [];
	for (const [key, entry] of node.getPropertyEntryMap()) {
		const param = params.find((p) => p.id === key);
		const value = entry.getValue();
		if (!param && !others.includes(key)) {
			issues.push({ element: entry.name ?? entry, message: `unknown param ${key} for ${id}`, severity: 1 });
		} else if (param && typeof value === "number" && Number.isFinite(value)) {
			const actual = normalizeParamValue(param, value);
			if (actual !== value) {
				issues.push({ element: entry.value, message: `${key} renders as ${actual} (${bounds(param)})`, severity: 2 });
			}
		}
	}
	return issues;
}

function checkEffects(track: Node): Issue[] {
	return (track.children?.findNodesByName("effect") ?? []).flatMap((node) => {
		const id = String(node.getArgument(0));
		const module = findEffectModule(id);
		if (module) return checkKnobs(node, id, module.params);
		const reason = leftOutEffects.get(id);
		const what = reason ? `effect ${id} could not load (${reason})` : `no effect named ${id}`;
		return [{ element: node.getArgumentEntry(0)?.value, message: `${what}: this track plays without it, its settings are kept`, severity: 2 as const }];
	});
}

function checkVoice(track: Node, stereo: boolean): Issue[] {
	const voice = track.children?.findNodeByName("voice");
	if (!voice) return [];
	const issues: Issue[] = [];
	const id = voice.getArgument(0);
	const name = voice.getArgumentEntry(0)?.value;
	const module = findVoiceModule(String(id));
	if (id === "sf2") {
		if (!track.hasProperty("soundfont")) {
			issues.push({ element: name, message: "sf2 track requires a soundfont id", severity: 1 });
		}
	} else if (!module) {
		const reason = leftOut.get(String(id));
		const what = reason ? `sound ${id} could not load (${reason})` : `no sound named ${id}`;
		return [{ element: name, message: `${what}: this track is silent, its settings are kept`, severity: 2 }];
	} else if (!module.create && !hasWasmVoice(module.id)) {
		issues.push({ element: name, message: `${id} has no sound yet: its folder needs a voice.ts`, severity: 1 });
	} else if (!hasWasmVoice(module.id)) {
		issues.push(
			stereo
				? { element: name, message: `${id} cannot play in stereo yet`, severity: 1 }
				: { element: name, message: `${id} is mono only: --stereo, gain and pan will fail`, severity: 2 },
		);
	}
	return [...issues, ...checkKnobs(voice, id, module?.params ?? [], id === "sf2" ? soundFontKeys : [])];
}

function checkIgnoredFades(track: Node, p: Project, index: number): Issue[] {
	const t = p.tracks[index];
	const module = t && findVoiceModule(t.voice.moduleId);
	const voice = track.children?.findNodeByName("voice")?.getArgumentEntry(0)?.value;
	if (t?.voice.moduleId === "sf2" && resolveTrackPattern(p, t).notes.some(hasMoves)) {
		return [{ element: voice, message: "sf2 ignores bend, volume and vibrato lines", severity: 2 }];
	}
	if (!module?.ownsEnvelope) return [];
	const ignored = resolveTrackPattern(p, t).notes.some((n) => n.attackMs !== undefined);
	if (!ignored) return [];
	return [{ element: voice, message: `${module.id} ignores note attackMs`, severity: 2 }];
}

function checkSlices(track: Node, p: Project, index: number): Issue[] {
	const t = p.tracks[index];
	if (t?.voice.moduleId !== "slices") return [];
	const element = track.children?.findNodeByName("voice")?.getArgumentEntry(0)?.value;
	if (t.sample === undefined) return [{ element, message: 'slices needs a recording: add sample="id" to the track', severity: 1 }];
	const last = (p.samples?.[t.sample]?.slices ?? 1) - 1;
	const { notes } = resolveTrackPattern(p, t);
	const issues: Issue[] = [];
	const lost = notes.find((n) => !Number.isInteger(n.pitch) || n.pitch < 0 || n.pitch > last);
	if (lost) issues.push({ element, message: `no slice for pitch ${lost.pitch}: ${t.sample} has 0..${last}`, severity: 2 });
	if (notes.some((n) => n.offset !== undefined || n.rate !== undefined)) {
		issues.push({ element, message: "slices ignores note offset and rate, use a bend line to change speed", severity: 2 });
	}
	return issues;
}

export function checkProject(document: Document, options: CheckOptions = {}): CheckResult {
	let project: Project;
	try {
		project = parseProjectDocument(document);
	} catch (error) {
		if (!(error instanceof ProjectKdlError)) throw error;
		return { issues: [{ element: error.element, message: error.message, severity: 1 }], stereo: !!options.stereo };
	}
	const stereo = options.stereo || needsStereo(project);
	const issues: Issue[] = [];
	if (!(project.tempo > 0 && Number.isFinite(project.tempo))) {
		const element = document.nodes[0].getPropertyEntry("tempo")?.value;
		issues.push({ element, message: "tempo must be a positive number", severity: 1 });
	}
	let trackIndex = 0;
	for (const node of document.nodes) {
		const name = node.getName();
		if (name === "track") {
			issues.push(...checkVoice(node, stereo), ...checkEffects(node), ...checkIgnoredFades(node, project, trackIndex), ...checkSlices(node, project, trackIndex));
			trackIndex++;
		}
		if (name === "track" || name === "clip") issues.push(...checkNumbers(node));
		if ((name === "soundfont" || name === "sample") && stereo) {
			const files = name === "sample" ? project.samples : project.soundfonts;
			const spec = files?.[String(node.getArgument(0))];
			const problem = spec && options.soundFontProblem?.(spec, name);
			if (problem) {
				issues.push({ element: node.getPropertyEntry(problem.key)?.value, message: problem.message, severity: 1 });
			}
		}
	}
	return { issues, stereo, project };
}
