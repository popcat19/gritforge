// Purpose: project schema v1 to and from KDL text. Canonical file format. No host I/O.

import { type Document, format, type Identifier, type Node, parse, type Value } from "@bgotink/kdl";
import { moveProblem, type Point, type Vibrato } from "./pattern.ts";
import {
	type EqBand,
	eqProblem,
	type Project,
	type ProjectClipPlacement,
	type ProjectNote,
	type ProjectPattern,
	type ProjectSample,
	type ProjectSoundFont,
	type ProjectTrack,
	type ProjectVoice,
} from "./project.ts";

export const HEADER = "gritforge-project";
const INDENT = "    ";

// Fixed key order keeps diffs stable. Required fields first, then optional in this order.
const NOTE_REQUIRED = ["start", "length", "pitch"] as const;
const NOTE_OPTIONAL = ["velocity", "offset", "rate", "reverse", "attackMs", "releaseMs"] as const;
export const NOTE_KEYS: ReadonlySet<string> = new Set<string>([...NOTE_REQUIRED, ...NOTE_OPTIONAL]);

/** Lines inside a note, with the properties each one needs. */
export const MOVE_KEYS = { bend: ["at", "to"], volume: ["at", "to"], vibrato: ["at", "hz", "depth"] } as const;
export const MOVE_NODES = Object.keys(MOVE_KEYS) as (keyof typeof MOVE_KEYS)[];

/** Bands inside a track's eq, with their properties. The first ones are required. */
export const EQ_KEYS = { "low-pass": ["hz", "resonance"], "high-pass": ["hz", "resonance"], peak: ["hz", "db"] } as const;
export const EQ_NODES = Object.keys(EQ_KEYS) as EqBand["type"][];

function num(n: number, where: string): string {
	if (!Number.isFinite(n)) throw new RangeError(`${where}: number must be finite, got ${n}`);
	return String(n);
}

function ident(key: string): string {
	return /^[A-Za-z_][A-Za-z0-9_-]*$/.test(key) ? key : JSON.stringify(key);
}

function noteLines(n: ProjectNote): string[] {
	const parts = ["note"];
	for (const k of NOTE_REQUIRED) parts.push(`${k}=${num(n[k], `note.${k}`)}`);
	for (const k of NOTE_OPTIONAL) {
		const v = n[k];
		if (v === undefined) continue;
		parts.push(typeof v === "boolean" ? `${k}=#${v}` : `${k}=${num(v, `note.${k}`)}`);
	}
	const moves = MOVE_NODES.flatMap((kind) =>
		(n[kind] ?? []).map((move) => {
			const values = MOVE_KEYS[kind].map((k) => `${k}=${num((move as Record<string, number>)[k]!, `${kind}.${k}`)}`);
			return `${INDENT}${kind} ${values.join(" ")}`;
		}),
	);
	return moves.length > 0 ? [`${parts.join(" ")} {`, ...moves, "}"] : [parts.join(" ")];
}

function indentLines(text: string, prefix: string): string[] {
	return text
		.trimEnd()
		.split("\n")
		.map((line) => (line.length > 0 ? `${prefix}${line}` : line));
}

function assetLine(kind: "soundfont" | "sample", id: string, sf: ProjectSample): string[] {
	const parts = [kind, JSON.stringify(id), `path=${JSON.stringify(sf.path)}`];
	if (sf.slices !== undefined) parts.push(`slices=${num(sf.slices, "sample.slices")}`);
	if (sf.sha256 !== undefined) parts.push(`sha256=${JSON.stringify(sf.sha256)}`);
	return [parts.join(" ")];
}

function clipBlock(id: string, clip: ProjectPattern): string[] {
	return [
		`clip ${JSON.stringify(id)} length=${num(clip.length, `clip.${id}.length`)} {`,
		...clip.notes.flatMap(noteLines).map((line) => `${INDENT}${line}`),
		"}",
	];
}

export function moduleLine(kind: "voice" | "effect", { moduleId, params }: ProjectVoice): string {
	const knobs = Object.keys(params)
		.sort()
		.map((k) => `${ident(k)}=${num(params[k]!, `${kind}.${k}`)}`);
	return [kind, JSON.stringify(moduleId), ...knobs].join(" ");
}

export function bandLines(eq: EqBand[]): string[] {
	return eq.map((band) => {
		const values = EQ_KEYS[band.type].flatMap((k) => {
			const v = (band as Record<string, unknown>)[k];
			return v === undefined ? [] : [`${k}=${num(v as number, `${band.type}.${k}`)}`];
		});
		return [band.type, ...values].join(" ");
	});
}

function trackBlock(t: ProjectTrack): string[] {
	if (t.pattern && t.placements && t.placements.length > 0) {
		throw new RangeError("track cannot specify both inline pattern and clip placements");
	}
	const headParts = ["track"];
	if (t.name !== undefined) headParts.push(JSON.stringify(t.name));
	if (t.gain !== undefined) headParts.push(`gain=${num(t.gain, "track.gain")}`);
	if (t.pan !== undefined) headParts.push(`pan=${num(t.pan, "track.pan")}`);
	if (t.soundfont !== undefined) headParts.push(`soundfont=${JSON.stringify(t.soundfont)}`);
	if (t.sample !== undefined) headParts.push(`sample=${JSON.stringify(t.sample)}`);
	const head = `${headParts.join(" ")} {`;
	const body: string[] = [`${INDENT}${moduleLine("voice", t.voice)}`];
	if (t.eq) {
		body.push(`${INDENT}eq {`);
		for (const line of bandLines(t.eq)) body.push(`${INDENT}${INDENT}${line}`);
		body.push(`${INDENT}}`);
	}
	for (const effect of t.effects ?? []) body.push(`${INDENT}${moduleLine("effect", effect)}`);
	if (t.pattern) {
		body.push(`${INDENT}pattern length=${num(t.pattern.length, "pattern.length")} {`);
		for (const line of t.pattern.notes.flatMap(noteLines)) body.push(`${INDENT}${INDENT}${line}`);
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
			sections.push(assetLine("soundfont", id, p.soundfonts[id]));
		}
	}
	for (const id of Object.keys(p.samples ?? {}).sort()) sections.push(assetLine("sample", id, p.samples![id]!));
	if (p.clips) {
		for (const id of Object.keys(p.clips).sort()) {
			sections.push(clipBlock(id, p.clips[id]));
		}
	}
	for (const raw of p.unknownNodes ?? []) {
		sections.push(indentLines(raw, ""));
	}
	for (const t of p.tracks) {
		sections.push(trackBlock(t));
	}
	return `${[head, ...sections.flatMap((s) => ["", ...s])].join("\n")}\n`;
}

export class ProjectKdlError extends Error {
	constructor(
		message: string,
		readonly element?: Identifier | Value,
	) {
		super(message);
	}
}

function invalid(node: Node, message: string, property?: string | 0) {
	const entry =
		typeof property === "string"
			? node.getPropertyEntry(property)
			: property === 0
				? node.getArgumentEntry(0)
				: undefined;
	return new ProjectKdlError(`${at(node)}: ${message}`, entry?.value ?? node.name);
}

function unknownProperty(node: Node, key: string) {
	return new ProjectKdlError(`${at(node)}: unknown property ${key}`, node.getPropertyEntry(key)?.name ?? node.name);
}

function at(node: Node): string {
	return `node "${node.getName()}"`;
}

function numProp(node: Node, key: string, required: true): number;
function numProp(node: Node, key: string, required: false): number | undefined;
function numProp(node: Node, key: string, required: boolean): number | undefined {
	const v = node.getProperty(key);
	if (v === undefined) {
		if (required) throw invalid(node, `missing property ${key}`);
		return undefined;
	}
	if (typeof v !== "number") throw invalid(node, `${key} must be a number`, key);
	return v;
}

function onlyChildren(node: Node, allowed: string[]): Node[] {
	const kids = node.children?.nodes ?? [];
	for (const k of kids) {
		if (!allowed.includes(k.getName())) throw new ProjectKdlError(`${at(node)}: unknown child ${k.getName()}`, k.name);
	}
	return kids;
}

function parseNote(node: Node): ProjectNote {
	for (const key of node.getProperties().keys()) {
		if (!NOTE_KEYS.has(key)) throw unknownProperty(node, key);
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
			if (typeof v !== "boolean") throw invalid(node, "reverse must be #true or #false", k);
			n.reverse = v;
			continue;
		}
		const v = numProp(node, k, false);
		if (v !== undefined) n[k] = v;
	}
	const nodes: Record<string, Node[]> = {};
	for (const child of onlyChildren(node, MOVE_NODES)) {
		const kind = child.getName() as keyof typeof MOVE_KEYS;
		const keys: readonly string[] = MOVE_KEYS[kind];
		for (const key of child.getProperties().keys()) if (!keys.includes(key)) throw unknownProperty(child, key);
		const move = Object.fromEntries(keys.map((key) => [key, numProp(child, key, true)]));
		if (kind === "vibrato") (n.vibrato ??= []).push(move as Vibrato);
		else (n[kind] ??= []).push(move as Point);
		(nodes[kind] ??= []).push(child);
	}
	const problem = moveProblem(n);
	if (problem) throw invalid(nodes[problem.kind]![problem.index]!, problem.message, problem.key);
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
		if (key !== "clip" && key !== "at") throw unknownProperty(node, key);
	}
	const clip = node.getProperty("clip");
	if (typeof clip !== "string" || clip.length === 0) throw invalid(node, "clip must be a non-empty string", "clip");
	if (!clipIds.has(clip)) throw invalid(node, `unknown clip "${clip}"`, "clip");
	const atTick = numProp(node, "at", true);
	if (atTick < 0) throw invalid(node, "at must be non-negative", "at");
	return { clip, at: atTick };
}

function parseClip(node: Node): [string, ProjectPattern] {
	const id = node.getArgument(0);
	if (typeof id !== "string" || id.length === 0) throw invalid(node, "first argument must be the clip id string", 0);
	const notes = onlyChildren(node, ["note"]).map(parseNote);
	return [id, { length: numProp(node, "length", true), notes }];
}

function parseAsset(node: Node, keys: string[]): [string, ProjectSoundFont] {
	const id = node.getArgument(0);
	if (typeof id !== "string" || id.length === 0)
		throw invalid(node, `first argument must be the ${node.getName()} id string`, 0);
	for (const key of node.getProperties().keys()) {
		if (!keys.includes(key)) throw unknownProperty(node, key);
	}
	const path = node.getProperty("path");
	if (typeof path !== "string" || path.length === 0) throw invalid(node, "path must be a non-empty string", "path");
	const sha256 = node.getProperty("sha256");
	if (sha256 !== undefined && (typeof sha256 !== "string" || !/^[0-9a-fA-F]{64}$/.test(sha256))) {
		throw invalid(node, "sha256 must be a 64-char hex string", "sha256");
	}
	const sf: ProjectSoundFont = { path };
	if (sha256 !== undefined) sf.sha256 = sha256.toLowerCase();
	return [id, sf];
}

function parseSample(node: Node): [string, ProjectSample] {
	const [id, sample] = parseAsset(node, ["path", "slices", "sha256"]);
	const slices = numProp(node, "slices", false);
	if (slices === undefined) return [id, sample];
	if (!Number.isInteger(slices) || slices < 1 || slices > 256) throw invalid(node, "slices must be a whole number 1..256", "slices");
	return [id, { ...sample, slices }];
}

function parseEq(node: Node): EqBand[] {
	return onlyChildren(node, EQ_NODES).map((child) => {
		const type = child.getName() as EqBand["type"];
		const keys: readonly string[] = EQ_KEYS[type];
		for (const key of child.getProperties().keys()) if (!keys.includes(key)) throw unknownProperty(child, key);
		const hz = numProp(child, "hz", true);
		const resonance = numProp(child, "resonance", false);
		const band: EqBand =
			type === "peak" ? { type, hz, db: numProp(child, "db", true) } : { type, hz, ...(resonance !== undefined && { resonance }) };
		const problem = eqProblem(band);
		if (problem) throw invalid(child, problem.message, problem.key);
		return band;
	});
}

function parseModule(node: Node): ProjectVoice {
	const moduleId = node.getArgument(0);
	if (typeof moduleId !== "string") throw invalid(node, "first argument must be the module id string", 0);
	const params: Record<string, number> = {};
	for (const [k, val] of node.getProperties()) {
		if (typeof val !== "number") throw invalid(node, `param ${k} must be a number`, k);
		params[k] = val;
	}
	return { moduleId, params };
}

function parseTrack(node: Node, clipIds: Set<string>, soundfontIds: Set<string>, sampleIds: Set<string>): ProjectTrack {
	const nameArg = node.getArgument(0);
	if (nameArg !== undefined && typeof nameArg !== "string") throw invalid(node, "track name must be a string", 0);
	for (const key of node.getProperties().keys()) {
		if (!["gain", "pan", "soundfont", "sample"].includes(key)) throw unknownProperty(node, key);
	}
	const gain = numProp(node, "gain", false);
	if (gain !== undefined && gain < 0) throw invalid(node, "gain must be non-negative", "gain");
	const pan = numProp(node, "pan", false);
	if (pan !== undefined && (pan < -1 || pan > 1)) throw invalid(node, "pan must be in [-1, 1]", "pan");
	const soundfont = node.getProperty("soundfont");
	if (soundfont !== undefined) {
		if (typeof soundfont !== "string" || !soundfontIds.has(soundfont)) {
			throw invalid(node, `unknown soundfont "${String(soundfont)}"`, "soundfont");
		}
	}
	const sample = node.getProperty("sample");
	if (sample !== undefined && (typeof sample !== "string" || !sampleIds.has(sample))) {
		throw invalid(node, `unknown sample "${String(sample)}"`, "sample");
	}
	const kids = node.children?.nodes ?? [];
	const voice = kids.filter((k) => k.getName() === "voice");
	const pattern = kids.filter((k) => k.getName() === "pattern");
	const placeNodes = kids.filter((k) => k.getName() === "place");
	const eq = kids.filter((k) => k.getName() === "eq");
	const effects = kids.filter((k) => k.getName() === "effect");
	const unknownNodes = kids
		.filter((k) => !["voice", "eq", "effect", "pattern", "place"].includes(k.getName()))
		.map(serializeOpaqueNode);
	if (voice.length !== 1)
		throw new ProjectKdlError(`${at(node)}: needs exactly one voice`, voice[1]?.name ?? node.name);
	if (eq.length > 1) throw new ProjectKdlError(`${at(node)}: at most one eq allowed`, eq[1]!.name);
	if (pattern.length > 1) throw new ProjectKdlError(`${at(node)}: at most one inline pattern allowed`, pattern[1].name);
	if (pattern.length === 1 && placeNodes.length > 0) {
		throw new ProjectKdlError(`${at(node)}: cannot combine inline pattern and place nodes`, placeNodes[0].name);
	}
	if (pattern.length === 0 && placeNodes.length === 0) {
		throw invalid(node, "needs a pattern or at least one place node");
	}
	const track: ProjectTrack = { voice: parseModule(voice[0]) };
	if (nameArg !== undefined) track.name = nameArg;
	if (gain !== undefined) track.gain = gain;
	if (pan !== undefined) track.pan = pan;
	if (soundfont !== undefined) track.soundfont = soundfont;
	if (typeof sample === "string") track.sample = sample;
	if (eq[0]) track.eq = parseEq(eq[0]);
	if (effects.length > 0) {
		track.effects = effects.map((node) => {
			onlyChildren(node, []);
			return parseModule(node);
		});
	}
	if (pattern.length === 1) {
		const pat = pattern[0];
		track.pattern = { length: numProp(pat, "length", true), notes: onlyChildren(pat, ["note"]).map(parseNote) };
	} else {
		track.placements = placeNodes.map((pn) => parsePlace(pn, clipIds));
	}
	if (unknownNodes.length > 0) track.unknownNodes = unknownNodes;
	return track;
}

export function parseProjectKdl(text: string): Project {
	return parseProjectDocument(parse(text));
}

export function parseProjectDocument(doc: Document): Project {
	const [head, ...rest] = doc.nodes;
	if (!head || head.getName() !== HEADER) throw new ProjectKdlError(`first node must be ${HEADER}`, head?.name);
	const version = numProp(head, "version", true);
	if (version !== 1)
		throw new ProjectKdlError(`unsupported project version ${version}`, head.getPropertyEntry("version")?.value);
	const soundfonts: Record<string, ProjectSoundFont> = {};
	const soundfontIds = new Set<string>();
	const samples: Record<string, ProjectSample> = {};
	const sampleIds = new Set<string>();
	const clips: Record<string, ProjectPattern> = {};
	const clipIds = new Set<string>();
	const trackNodes: Node[] = [];
	const unknownNodes: string[] = [];
	for (const n of rest) {
		const name = n.getName();
		if (name === "soundfont") {
			const [id, sf] = parseAsset(n, ["path", "sha256"]);
			if (soundfontIds.has(id)) throw new ProjectKdlError(`duplicate soundfont "${id}"`, n.getArgumentEntry(0)?.value);
			soundfontIds.add(id);
			soundfonts[id] = sf;
		} else if (name === "sample") {
			const [id, sample] = parseSample(n);
			if (sampleIds.has(id)) throw new ProjectKdlError(`duplicate sample "${id}"`, n.getArgumentEntry(0)?.value);
			sampleIds.add(id);
			samples[id] = sample;
		} else if (name === "clip") {
			const [id, pat] = parseClip(n);
			if (clipIds.has(id)) throw new ProjectKdlError(`duplicate clip "${id}"`, n.getArgumentEntry(0)?.value);
			clipIds.add(id);
			clips[id] = pat;
		} else if (name === "track") {
			trackNodes.push(n);
		} else {
			unknownNodes.push(serializeOpaqueNode(n));
		}
	}
	const tracks = trackNodes.map((n) => parseTrack(n, clipIds, soundfontIds, sampleIds));
	const project: Project = { format: HEADER, version: 1, tempo: numProp(head, "tempo", true), tracks };
	if (soundfontIds.size > 0) project.soundfonts = soundfonts;
	if (sampleIds.size > 0) project.samples = samples;
	if (clipIds.size > 0) project.clips = clips;
	if (unknownNodes.length > 0) project.unknownNodes = unknownNodes;
	return project;
}
