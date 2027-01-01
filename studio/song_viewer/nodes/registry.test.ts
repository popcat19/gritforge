// Purpose: check that nodes stay portable: a folder each, no reach into the page or into other nodes. LLM-built.

import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";

const root = join(import.meta.dir, "..");
const read = (folder: string) => readdirSync(join(root, folder), { recursive: true, encoding: "utf8" }).filter((f) => /\.(ts|css)$/.test(f)).map((f) => join(folder, f));
const imports = (file: string) => [...readFileSync(join(root, file), "utf8").matchAll(/(?:from|import) "(\.[^"]+)"/g)].map(([, to]) => relative(root, join(root, dirname(file), to!)));
/** What nodes and the kit may use of the viewer itself: pure facts about songs and sound. */
const SHARED = ["picture.ts", "loudness.ts"];

test("a node uses only its own folder, the kit and pure song facts", () => {
	for (const id of readdirSync(import.meta.dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name)) {
		const files = read(`nodes/${id}`);
		expect(files).toContain(`nodes/${id}/node.ts`);
		expect(readFileSync(join(root, `nodes/${id}/node.ts`), "utf8")).toContain(`id: "${id}"`);
		for (const file of files) {
			for (const to of imports(file)) expect({ file, to, fine: to.startsWith(`nodes/${id}/`) || to.startsWith("node_kit/") || to.startsWith("../../src/") || SHARED.includes(to) }).toMatchObject({ fine: true });
			if (file.endsWith(".ts") && !file.endsWith(".test.ts")) expect({ file, reaches: /document\.(querySelector|getElementById|body)|localStorage|fetch\(/.exec(readFileSync(join(root, file), "utf8"))?.[0] }).toEqual({ file, reaches: undefined });
		}
	}
});

test("the kit, the canvas and the page know no node", () => {
	for (const file of read("node_kit")) for (const to of imports(file)) expect({ file, to, fine: to.startsWith("node_kit/") || to.startsWith("../../src/") || SHARED.includes(to) }).toMatchObject({ fine: true });
	for (const file of ["viewer.ts", "node-canvas.ts", "node-view.ts", "keys-list.ts", "viewer.css"]) {
		expect(imports(file).filter((to) => to.startsWith("nodes/") && to !== "nodes/registry.ts")).toEqual([]);
		expect({ file, names: /#(songs|song|notes|spectrum)\b|"(songs|song|notes|spectrum)"/.exec(readFileSync(join(root, file), "utf8"))?.[0] }).toEqual({ file, names: undefined });
	}
});
