// Purpose: Complete song KDL and locate project and voice diagnostics without rendering. LLM-built.
import { getLocation, type Node } from "@bgotink/kdl";
import type { Cursor, Diagnostic, Provider, Source, Suggestion } from "authoring-kit";
import { diagnostic } from "authoring-kit/diagnostics";
import { positionAt } from "authoring-kit/source";
import { voiceModules } from "./modules/builtin-voices.ts";
import { normalizeParamValue, type ParamSpec } from "./modules/voice-module.ts";
import { HEADER, NOTE_KEYS, ProjectKdlError, parseProjectDocument } from "./project-kdl.ts";

// SF2 uses trackSpecs directly rather than the built-in module registry.
const soundFontKeys = ["bank", "preset", "channel"];

function diagnose({ document, text }: Source): Diagnostic[] {
	if (document.nodes[0]?.getName() !== HEADER) return [];
	try {
		parseProjectDocument(document);
	} catch (error) {
		if (!(error instanceof ProjectKdlError)) throw error;
		return [diagnostic(text, error.element, error.message)];
	}
	const issues: Diagnostic[] = [];
	for (const track of document.findNodesByName("track")) {
		const voice = track.children?.findNodeByName("voice");
		if (!voice) continue;
		const id = voice.getArgument(0);
		const name = voice.getArgumentEntry(0)?.value;
		const module = voiceModules.find((m) => m.id === id);
		if (id === "sf2") {
			if (!track.hasProperty("soundfont")) issues.push(diagnostic(text, name, "sf2 track requires a soundfont id"));
		} else if (!module) {
			issues.push(diagnostic(text, name, `unknown module ${id}`));
			continue;
		}
		for (const [key, entry] of voice.getPropertyEntryMap()) {
			const param = module?.params.find((p) => p.id === key);
			const value = entry.getValue();
			if (!param && !(id === "sf2" && soundFontKeys.includes(key))) {
				issues.push(diagnostic(text, entry.name ?? entry, `unknown param ${key} for ${id}`));
			} else if (typeof value === "number" && !Number.isFinite(value)) {
				issues.push(diagnostic(text, entry.value, `${key} must be finite`));
			} else if (param && typeof value === "number") {
				const actual = normalizeParamValue(param, value);
				if (actual !== value) {
					const issue = diagnostic(text, entry.value, `${key} renders as ${actual} (${bounds(param)})`);
					issues.push({ ...issue, severity: 2 });
				}
			}
		}
	}
	return issues;
}

function bounds(p: ParamSpec) {
	return `${p.integer ? "integer" : "number"} ${p.min}..${p.max}, default ${p.default}`;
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
	const ids = used.has("voice") ? [] : ["voice"];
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
	if (kind === "node") {
		if (root) return names(["soundfont", "clip", "track"]);
		if (inTrack) return trackChildren(parents[0], node);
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
			if (inTrack && name === "voice") return [...voiceModules.map((m) => quoted(m.id)), quoted("sf2")];
			if (root && (name === "clip" || name === "soundfont")) return [];
			if (root && name === "track" && /^#*"/.test(text.slice(location.start.offset))) return [];
		}
	}
	if (root) {
		if (node === head) return keys(["version", "tempo"]);
		if (name === "soundfont") return keys(["path", "sha256"]);
		if (name === "clip") return keys(["length"]);
		if (name === "track") {
			if (kind === "value" && property === "soundfont") return references("soundfont");
			return keys(["gain", "pan", "soundfont"]);
		}
	}
	if (inPattern && name === "note") {
		if (kind === "value" && property === "reverse") return names(["#true", "#false"]);
		return keys(NOTE_KEYS);
	}
	if (!inTrack) return [];
	if (name === "pattern") return keys(["length"]);
	if (name === "place") {
		if (kind === "value" && property === "clip") return references("clip");
		return keys(["clip", "at"]);
	}
	if (name !== "voice") return [];
	const id = node.getArgument(0);
	if (id === "sf2") return keys(soundFontKeys);
	const params = voiceModules.find((m) => m.id === id)?.params ?? [];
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

export const projectProvider: Provider = {
	accepts: (uri) => uri.endsWith(".kdl"),
	diagnose,
	complete(source, cursor) {
		return suggestions(source, cursor).filter((item) => item.label.startsWith(cursor.prefix));
	},
};
