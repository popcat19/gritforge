// Purpose: project schema v1 to and from KDL text. Canonical file format. No host I/O.

import { format, parse, type Node } from "@bgotink/kdl";
import type { Project, ProjectClipPlacement, ProjectNote, ProjectPattern, ProjectSoundFont, ProjectTrack } from "./project.ts";

const HEADER = "gritforge-project";
const INDENT = "    ";

// Fixed key order keeps diffs stable. Required fields first, then optional in this order.
const NOTE_REQUIRED = ["start", "length", "pitch"] as const;
const NOTE_OPTIONAL = ["velocity", "offset", "rate", "reverse", "attackMs", "releaseMs"] as const;
const NOTE_KEYS = new Set<string>([...NOTE_REQUIRED, ...NOTE_OPTIONAL]);

function num(n: number, where: string): string {
	if (!Number.isFinite(n)) throw new RangeError(`${where}: number must be finite, got ${n}`);
	return String(n);
}

function ident(key: string): string {
	return /^[A-Za-z_][A-Za-z0-9_-]*$/.test(key) ? key : JSON.stringify(key);
}

function noteLine(n: ProjectNote): string {
	const parts = ["note"];
	for (const k of NOTE_REQUIRED) parts.push(`${k}=${num(n[k], `note.${k}`)}`);
	for (const k of NOTE_OPTIONAL) {
		const v = n[k];
		if (v === undefined) continue;
		parts.push(typeof v === "boolean" ? `${k}=#${v}` : `${k}=${num(v, `note.${k}`)}`);
	}
	return parts.join(" ");
}

function indentLines(text: string, prefix: string): string[] {
	return text.trimEnd().split("\n").map((line) => (line.length > 0 ? `${prefix}${line}` : line));
}

function soundfontLine(id: string, sf: ProjectSoundFont): string[] {
	const parts = ["soundfont", JSON.stringify(id), `path=${JSON.stringify(sf.path)}`];
	if (sf.sha256 !== undefined) parts.push(`sha256=${JSON.stringify(sf.sha256)}`);
	return [parts.join(" ")];
}

function clipBlock(id: string, clip: ProjectPattern): string[] {
	return [
		`clip ${JSON.stringify(id)} length=${num(clip.length, `clip.${id}.length`)} {`,
		...clip.notes.map((n) => `${INDENT}${noteLine(n)}`),
		"}",
	];
}

function trackBlock(t: ProjectTrack): string[] {
	if (t.pattern && t.placements && t.placements.length > 0) {
		throw new RangeError("track cannot specify both inline pattern and clip placements");
	}
	const params = Object.keys(t.voice.params)
		.sort()
		.map((k) => `${ident(k)}=${num(t.voice.params[k]!, `voice.${k}`)}`);
	const headParts = ["track"];
	if (t.name !== undefined) headParts.push(JSON.stringify(t.name));
	if (t.gain !== undefined) headParts.push(`gain=${num(t.gain, "track.gain")}`);
	if (t.pan !== undefined) headParts.push(`pan=${num(t.pan, "track.pan")}`);
	if (t.soundfont !== undefined) headParts.push(`soundfont=${JSON.stringify(t.soundfont)}`);
	const head = `${headParts.join(" ")} {`;
	const body: string[] = [`${INDENT}${["voice", JSON.stringify(t.voice.moduleId), ...params].join(" ")}`];
	if (t.pattern) {
		body.push(`${INDENT}pattern length=${num(t.pattern.length, "pattern.length")} {`);
		for (const n of t.pattern.notes) body.push(`${INDENT}${INDENT}${noteLine(n)}`);
		body.push(`${INDENT}}`);
	} else if (t.placements) {
		for (const pl of t.placements) {
			body.push(`${INDENT}place clip=${JSON.stringify(pl.clip)} at=${num(pl.at, "place.at")}`);
		}
	}
	for (const raw of t.unknownNodes ?? []) {
		body.push(...indentLines(raw, INDENT));
	}
	return [head, ...body, "}"];
}

export function formatProjectKdl(p: Project): string {
	const head = `${HEADER} version=${p.version} tempo=${num(p.tempo, "tempo")}`;
	const sections: string[][] = [];
	if (p.soundfonts) {
		for (const id of Object.keys(p.soundfonts).sort()) {
			sections.push(soundfontLine(id, p.soundfonts[id]!));
		}
	}
	if (p.clips) {
		for (const id of Object.keys(p.clips).sort()) {
			sections.push(clipBlock(id, p.clips[id]!));
		}
	}
	for (const raw of p.unknownNodes ?? []) {
		sections.push(indentLines(raw, ""));
	}
	for (const t of p.tracks) {
		sections.push(trackBlock(t));
	}
	return [head, ...sections.flatMap((s) => ["", ...s])].join("\n") + "\n";
}

function at(node: Node): string {
	return `node "${node.getName()}"`;
}

function numProp(node: Node, key: string, required: true): number;
function numProp(node: Node, key: string, required: false): number | undefined;
function numProp(node: Node, key: string, required: boolean): number | undefined {
	const v = node.getProperty(key);
	if (v === undefined) {
		if (required) throw new Error(`${at(node)}: missing property ${key}`);
		return undefined;
	}
	if (typeof v !== "number") throw new Error(`${at(node)}: ${key} must be a number`);
	return v;
}

function onlyChildren(node: Node, allowed: string[]): Node[] {
	const kids = node.children?.nodes ?? [];
	for (const k of kids) {
		if (!allowed.includes(k.getName())) throw new Error(`${at(node)}: unknown child ${k.getName()}`);
	}
	return kids;
}

function parseNote(node: Node): ProjectNote {
	for (const key of node.getProperties().keys()) {
		if (!NOTE_KEYS.has(key)) throw new Error(`${at(node)}: unknown property ${key}`);
	}
	const n: ProjectNote = {
		start: numProp(node, "start", true),
		length: numProp(node, "length", true),
		pitch: numProp(node, "pitch", true),
	};
	for (const k of NOTE_OPTIONAL) {
		if (k === "reverse") {
			const v = node.getProperty(k);
			if (v === undefined) continue;
			if (typeof v !== "boolean") throw new Error(`${at(node)}: reverse must be #true or #false`);
			n.reverse = v;
			continue;
		}
		const v = numProp(node, k, false);
		if (v !== undefined) n[k] = v;
	}
	return n;
}

function serializeOpaqueNode(node: Node): string {
	const raw = format(node).replace(/^\n+/, "").trimEnd();
	const lines = raw.split("\n");
	const indents = lines.filter((l) => l.trim().length > 0).map((l) => l.match(/^[ \t]*/)?.[0].length ?? 0);
	const minIndent = indents.length > 0 ? Math.min(...indents) : 0;
	return lines.map((l) => (l.trim().length > 0 ? l.slice(minIndent) : "")).join("\n");
}

function parsePlace(node: Node, clipIds: Set<string>): ProjectClipPlacement {
	for (const key of node.getProperties().keys()) {
		if (key !== "clip" && key !== "at") throw new Error(`${at(node)}: unknown property ${key}`);
	}
	const clip = node.getProperty("clip");
	if (typeof clip !== "string" || clip.length === 0) throw new Error(`${at(node)}: clip must be a non-empty string`);
	if (!clipIds.has(clip)) throw new Error(`${at(node)}: unknown clip "${clip}"`);
	const atTick = numProp(node, "at", true);
	if (atTick < 0) throw new Error(`${at(node)}: at must be non-negative`);
	return { clip, at: atTick };
}

function parseClip(node: Node): [string, ProjectPattern] {
	const id = node.getArgument(0);
	if (typeof id !== "string" || id.length === 0) throw new Error(`${at(node)}: first argument must be the clip id string`);
	const notes = onlyChildren(node, ["note"]).map(parseNote);
	return [id, { length: numProp(node, "length", true), notes }];
}

function parseSoundFont(node: Node): [string, ProjectSoundFont] {
	const id = node.getArgument(0);
	if (typeof id !== "string" || id.length === 0) throw new Error(`${at(node)}: first argument must be the soundfont id string`);
	for (const key of node.getProperties().keys()) {
		if (key !== "path" && key !== "sha256") throw new Error(`${at(node)}: unknown property ${key}`);
	}
	const path = node.getProperty("path");
	if (typeof path !== "string" || path.length === 0) throw new Error(`${at(node)}: path must be a non-empty string`);
	const sha256 = node.getProperty("sha256");
	if (sha256 !== undefined && (typeof sha256 !== "string" || !/^[0-9a-fA-F]{64}$/.test(sha256))) {
		throw new Error(`${at(node)}: sha256 must be a 64-char hex string`);
	}
	const sf: ProjectSoundFont = { path };
	if (sha256 !== undefined) sf.sha256 = sha256.toLowerCase();
	return [id, sf];
}

function parseTrack(node: Node, clipIds: Set<string>, soundfontIds: Set<string>): ProjectTrack {
	const nameArg = node.getArgument(0);
	if (nameArg !== undefined && typeof nameArg !== "string") throw new Error(`${at(node)}: track name must be a string`);
	for (const key of node.getProperties().keys()) {
		if (key !== "gain" && key !== "pan" && key !== "soundfont") throw new Error(`${at(node)}: unknown property ${key}`);
	}
	const gain = numProp(node, "gain", false);
	if (gain !== undefined && gain < 0) throw new Error(`${at(node)}: gain must be non-negative`);
	const pan = numProp(node, "pan", false);
	if (pan !== undefined && (pan < -1 || pan > 1)) throw new Error(`${at(node)}: pan must be in [-1, 1]`);
	const soundfont = node.getProperty("soundfont");
	if (soundfont !== undefined) {
		if (typeof soundfont !== "string" || !soundfontIds.has(soundfont)) {
			throw new Error(`${at(node)}: unknown soundfont "${String(soundfont)}"`);
		}
	}
	const kids = node.children?.nodes ?? [];
	const voice = kids.filter((k) => k.getName() === "voice");
	const pattern = kids.filter((k) => k.getName() === "pattern");
	const placeNodes = kids.filter((k) => k.getName() === "place");
	const unknownNodes = kids
		.filter((k) => k.getName() !== "voice" && k.getName() !== "pattern" && k.getName() !== "place")
		.map(serializeOpaqueNode);
	if (voice.length !== 1) throw new Error(`${at(node)}: needs exactly one voice`);
	if (pattern.length > 1) throw new Error(`${at(node)}: at most one inline pattern allowed`);
	if (pattern.length === 1 && placeNodes.length > 0) {
		throw new Error(`${at(node)}: cannot combine inline pattern and place nodes`);
	}
	if (pattern.length === 0 && placeNodes.length === 0) {
		throw new Error(`${at(node)}: needs a pattern or at least one place node`);
	}
	const v = voice[0]!;
	const moduleId = v.getArgument(0);
	if (typeof moduleId !== "string") throw new Error(`${at(v)}: first argument must be the module id string`);
	const params: Record<string, number> = {};
	for (const [k, val] of v.getProperties()) {
		if (typeof val !== "number") throw new Error(`${at(v)}: param ${k} must be a number`);
		params[k] = val;
	}
	const track: ProjectTrack = { voice: { moduleId, params } };
	if (nameArg !== undefined) track.name = nameArg;
	if (gain !== undefined) track.gain = gain;
	if (pan !== undefined) track.pan = pan;
	if (soundfont !== undefined) track.soundfont = soundfont;
	if (pattern.length === 1) {
		const pat = pattern[0]!;
		track.pattern = { length: numProp(pat, "length", true), notes: onlyChildren(pat, ["note"]).map(parseNote) };
	} else {
		track.placements = placeNodes.map((pn) => parsePlace(pn, clipIds));
	}
	if (unknownNodes.length > 0) track.unknownNodes = unknownNodes;
	return track;
}

export function parseProjectKdl(text: string): Project {
	const doc = parse(text);
	const [head, ...rest] = doc.nodes;
	if (!head || head.getName() !== HEADER) throw new Error(`first node must be ${HEADER}`);
	const version = numProp(head, "version", true);
	if (version !== 1) throw new Error(`unsupported project version ${version}`);
	const soundfonts: Record<string, ProjectSoundFont> = {};
	const soundfontIds = new Set<string>();
	const clips: Record<string, ProjectPattern> = {};
	const clipIds = new Set<string>();
	const trackNodes: Node[] = [];
	const unknownNodes: string[] = [];
	for (const n of rest) {
		const name = n.getName();
		if (name === "soundfont") {
			const [id, sf] = parseSoundFont(n);
			if (soundfontIds.has(id)) throw new Error(`duplicate soundfont "${id}"`);
			soundfontIds.add(id);
			soundfonts[id] = sf;
		} else if (name === "clip") {
			const [id, pat] = parseClip(n);
			if (clipIds.has(id)) throw new Error(`duplicate clip "${id}"`);
			clipIds.add(id);
			clips[id] = pat;
		} else if (name === "track") {
			trackNodes.push(n);
		} else {
			unknownNodes.push(serializeOpaqueNode(n));
		}
	}
	const tracks = trackNodes.map((n) => parseTrack(n, clipIds, soundfontIds));
	const project: Project = { format: HEADER, version: 1, tempo: numProp(head, "tempo", true), tracks };
	if (soundfontIds.size > 0) project.soundfonts = soundfonts;
	if (clipIds.size > 0) project.clips = clips;
	if (unknownNodes.length > 0) project.unknownNodes = unknownNodes;
	return project;
}
