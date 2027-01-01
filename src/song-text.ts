// Purpose: read a song's text once, however many steps of an edit ask for it. LLM-built.

import { type Document, parse } from "@bgotink/kdl";
import type { Project } from "./project.ts";
import { parseProjectDocument } from "./project-kdl.ts";

/** The song before an edit and the one after it. */
const KEPT = 2;
const recent: { text: string; document: Document }[] = [];
const projects = new WeakMap<Document, Project>();

/** With places in the text. Shared, so nobody may change it. */
export function readDocument(text: string): Document {
	const place = recent.findIndex((known) => known.text === text);
	const [found] = place < 0 ? [{ text, document: parse(text, { storeLocations: true }) }] : recent.splice(place, 1);
	recent.unshift(found!);
	recent.length = Math.min(recent.length, KEPT);
	return found!.document;
}

/** The song in a document. Shared as well. */
export function projectIn(document: Document): Project {
	let project = projects.get(document);
	if (!project) projects.set(document, (project = parseProjectDocument(document)));
	return project;
}
