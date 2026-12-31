// Purpose: Complete song KDL and locate project and voice diagnostics without rendering. LLM-built.
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { getLocation, type Node } from "@bgotink/kdl";
import type { Cursor, Diagnostic, Provider, Source, Suggestion } from "authoring-kit";
import { diagnostic } from "authoring-kit/diagnostics";
import { positionAt } from "authoring-kit/source";
import { effectModules, voiceModules } from "./modules/registry.ts";
import type { ProjectSoundFont } from "./project.ts";
import { bounds, checkProject, soundFontKeys } from "./project-check.ts";
import { EQ_KEYS, EQ_NODES, HEADER, MOVE_KEYS, MOVE_NODES, NOTE_KEYS } from "./project-kdl.ts";
import type { SoundFontProblem } from "./soundfont-file.ts";

type AssetCheck = (spec: ProjectSoundFont, baseDir: string, what?: string) => SoundFontProblem | undefined;

function diagnose({ document, text, uri }: Source, assets?: AssetCheck): Diagnostic[] {
	if (document.nodes[0]?.getName() !== HEADER) return [];
	const { issues } = checkProject(document, {
		soundFontProblem:
			assets && uri.startsWith("file:") ? (spec, what) => assets(spec, dirname(fileURLToPath(uri)), what) : undefined,
	});
	return issues.map(({ element, message, severity }) => ({ ...diagnostic(text, element, message), severity }));
}

function names(ids: string[]): Suggestion[] {
	return ids.map((label) => ({ label }));
}

function quoted(label: string): Suggestion {
	return { label, insertText: JSON.stringify(label) };
}

function trackChildren(track: Node, current: Node) {
	const siblings = track.children?.nodes.filter((n) => n !== current) ?? [];
	const used = new Set(siblings.map((n) => n.getName()));
	const ids = ["voice", "eq"].filter((id) => !used.has(id));
	ids.push("effect");
	if (!used.has("pattern")) {
		if (!used.has("place")) ids.push("pattern");
		ids.push("place");
	}
	return names(ids);
}

function suggestions({ document, text }: Source, cursor: Cursor): Suggestion[] {
	const { node, parents, kind, property } = cursor;
	const head = document.nodes[0];
	if (kind === "node" && node === head) return names([HEADER]);
	if (head?.getName() !== HEADER) return [];
	const path = parents.map((p) => p.getName());
	const name = node.getName();
	const root = path.length === 0;
	const inTrack = path.length === 1 && path[0] === "track";
	const inPattern =
		(path.length === 1 && path[0] === "clip") || (path.length === 2 && path[0] === "track" && path[1] === "pattern");
	const inEq = path.length === 2 && path[0] === "track" && path[1] === "eq";
	const inNote = path.at(-1) === "note" && (path[0] === "clip" ? path.length === 2 : path.length === 3 && path[1] === "pattern");
	if (kind === "node") {
		if (root) return names(["soundfont", "sample", "clip", "track"]);
		if (inTrack) return trackChildren(parents[0], node);
		if (inNote) return names(MOVE_NODES);
		if (inEq) return names(EQ_NODES);
		return inPattern ? names(["note"]) : [];
	}

	function keys(ids: Iterable<string>) {
		if (kind !== "entry") return [];
		return [...ids]
			.filter((id) => id === property || !node.hasProperty(id))
			.map((label) => ({ label, insertText: property === null ? `${label}=` : label }));
	}
	function references(type: string) {
		const ids = document.findNodesByName(type).map((n) => n.getArgument(0));
		return ids.filter((id): id is string => typeof id === "string" && id.length > 0).map(quoted);
	}
	const argument = node.getArgumentEntry(0);
	if (kind === "entry" && property === null && argument) {
		const location = getLocation(argument.value);
		if (!location) return [];
		const start = positionAt(text, location.start.offset);
		if (start.line === cursor.range.start.line && start.character === cursor.range.start.character) {
			if (inTrack && name === "voice") return [...voiceModules.map((m) => ({ ...quoted(m.id), detail: m.description })), quoted("sf2")];
			if (inTrack && name === "effect") return effectModules.map((m) => ({ ...quoted(m.id), detail: m.description }));
			if (root && (name === "clip" || name === "soundfont" || name === "sample")) return [];
			if (root && name === "track" && /^#*"/.test(text.slice(location.start.offset))) return [];
		}
	}
	if (root) {
		if (node === head) return keys(["version", "tempo"]);
		if (name === "soundfont") return keys(["path", "sha256"]);
		if (name === "sample") return keys(["path", "slices", "sha256"]);
		if (name === "clip") return keys(["length"]);
		if (name === "track") {
			if (kind === "value" && (property === "soundfont" || property === "sample")) return references(property);
			return keys(["gain", "pan", "soundfont", "sample"]);
		}
	}
	if (inPattern && name === "note") {
		if (kind === "value" && property === "reverse") return names(["#true", "#false"]);
		return keys(NOTE_KEYS);
	}
	if (inNote) {
		const kind = MOVE_NODES.find((id) => id === name);
		return kind ? keys(MOVE_KEYS[kind]) : [];
	}
	if (inEq) {
		const type = EQ_NODES.find((id) => id === name);
		return type ? keys(EQ_KEYS[type]) : [];
	}
	if (!inTrack) return [];
	if (name === "pattern") return keys(["length"]);
	if (name === "place") {
		if (kind === "value" && property === "clip") return references("clip");
		return keys(["clip", "at"]);
	}
	if (name !== "voice" && name !== "effect") return [];
	const id = node.getArgument(0);
	if (name === "voice" && id === "sf2") return keys(soundFontKeys);
	const params = (name === "voice" ? voiceModules : effectModules).find((m) => m.id === id)?.params ?? [];
	if (kind === "value") {
		const param = params.find((p) => p.id === property);
		return param ? [{ label: String(param.default), detail: bounds(param) }] : [];
	}
	return params
		.filter((p) => p.id === property || !node.hasProperty(p.id))
		.map((p) => ({
			label: p.id,
			insertText: property === null ? `${p.id}=${p.default}` : p.id,
			detail: `${p.label}: ${bounds(p)}`,
		}));
}

// Without an asset check the provider reads no files.
export function createProjectProvider(assets?: AssetCheck): Provider {
	return {
		accepts: (uri) => uri.endsWith(".kdl"),
		diagnose: (source) => diagnose(source, assets),
		complete(source, cursor) {
			return suggestions(source, cursor).filter((item) => item.label.startsWith(cursor.prefix));
		},
	};
}

export const projectProvider = createProjectProvider();
