// Purpose: project schema v1 to and from KDL text. Canonical file format. No host I/O.

import { parse, type Node } from "@bgotink/kdl";
import type { Project, ProjectNote, ProjectTrack } from "./project.ts";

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

function trackBlock(t: ProjectTrack): string[] {
	const params = Object.keys(t.voice.params)
		.sort()
		.map((k) => `${ident(k)}=${num(t.voice.params[k]!, `voice.${k}`)}`);
	return [
		"track {",
		`${INDENT}${["voice", JSON.stringify(t.voice.moduleId), ...params].join(" ")}`,
		`${INDENT}pattern length=${num(t.pattern.length, "pattern.length")} {`,
		...t.pattern.notes.map((n) => `${INDENT}${INDENT}${noteLine(n)}`),
		`${INDENT}}`,
		"}",
	];
}

export function formatProjectKdl(p: Project): string {
	const head = `${HEADER} version=${p.version} tempo=${num(p.tempo, "tempo")}`;
	return [head, ...p.tracks.flatMap((t) => ["", ...trackBlock(t)])].join("\n") + "\n";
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

function parseTrack(node: Node): ProjectTrack {
	const kids = onlyChildren(node, ["voice", "pattern"]);
	const voice = kids.filter((k) => k.getName() === "voice");
	const pattern = kids.filter((k) => k.getName() === "pattern");
	if (voice.length !== 1) throw new Error(`${at(node)}: needs exactly one voice`);
	if (pattern.length !== 1) throw new Error(`${at(node)}: needs exactly one pattern`);
	const v = voice[0]!;
	const moduleId = v.getArgument(0);
	if (typeof moduleId !== "string") throw new Error(`${at(v)}: first argument must be the module id string`);
	const params: Record<string, number> = {};
	for (const [k, val] of v.getProperties()) {
		if (typeof val !== "number") throw new Error(`${at(v)}: param ${k} must be a number`);
		params[k] = val;
	}
	const pat = pattern[0]!;
	const notes = onlyChildren(pat, ["note"]).map(parseNote);
	return { voice: { moduleId, params }, pattern: { length: numProp(pat, "length", true), notes } };
}

export function parseProjectKdl(text: string): Project {
	const doc = parse(text);
	const [head, ...rest] = doc.nodes;
	if (!head || head.getName() !== HEADER) throw new Error(`first node must be ${HEADER}`);
	const version = numProp(head, "version", true);
	if (version !== 1) throw new Error(`unsupported project version ${version}`);
	const tracks = rest.map((n) => {
		if (n.getName() !== "track") throw new Error(`unknown top-level ${at(n)}`);
		return parseTrack(n);
	});
	return { format: HEADER, version: 1, tempo: numProp(head, "tempo", true), tracks };
}
