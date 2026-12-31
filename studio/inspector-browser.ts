// Purpose: Check manifest rows, keyboard editing and disjoint touch targets in Chromium. LLM-built.

import assert from "node:assert/strict";
import { chromium, type Locator, type Page } from "playwright-core";
import "../src/modules/load-voices.ts";
import { voiceModules } from "../src/modules/registry.ts";
import { defaults } from "../src/modules/voice-module.ts";
import inspector from "./inspector.html";
import modules from "./modules.json";

function controls(page: Page, name: string) {
	const card = page.getByRole("region", { name: "saw-lead" });
	return {
		field: card.getByRole("spinbutton", { name, exact: true }),
		rail: card.getByRole("slider", { name, exact: true }),
	};
}

async function keyboard(page: Page) {
	async function tab(control: Locator, key = "Tab") {
		await page.keyboard.press(key);
		assert(
			await control.evaluate((node) => {
				const style = getComputedStyle(node);
				return node.matches(":focus-visible") && style.outlineWidth === "2px" && style.outlineStyle === "solid";
			}),
			`missing focus on ${control}`,
		);
	}
	// Tab continues from the clicked heading, so cards above it do not matter.
	await page.getByRole("heading", { name: "saw-lead" }).click();
	for (const [name, initial, next, min, max, edit, expected] of [
		["Layers", "4", "5", "1", "8", "5.7", "6"],
		["SpreadCents", "12", "13", "0", "50", "54", "50"],
		["Drive", "4", "4.1", "0.1", "20", "6.7", "6.7"],
	]) {
		const { field, rail } = controls(page, name);
		async function synced(value: string) {
			assert.equal(await field.inputValue(), value, name);
			assert.equal(await rail.inputValue(), value, name);
		}
		await tab(field);
		await synced(initial);
		await field.press("ArrowUp");
		await synced(next);
		await field.fill(edit);
		await field.press("Enter");
		await synced(expected);
		await field.fill(min);
		await field.press("Escape");
		await synced(expected);
		await field.fill("");
		await field.press("Enter");
		await synced(expected);
		await field.fill(initial);
		await tab(rail);
		await synced(initial);
		for (const [key, value] of [
			["ArrowRight", next],
			["ArrowLeft", initial],
			["Home", min],
			["End", max],
		]) {
			await rail.press(key);
			await synced(value);
			if (key === "Home" || key === "End") {
				const track = rail.locator("..").locator(".track");
				const bar = await track.boundingBox();
				const handle = await track.locator("span").boundingBox();
				assert(bar && handle);
				assert.equal(handle.x, key === "Home" ? bar.x : bar.x + bar.width - handle.width);
			}
		}
	}
	await tab(controls(page, "Drive").field, "Shift+Tab");
}

async function geometry(page: Page) {
	assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
	for (const voice of modules) {
		const card = page.getByRole("region", { name: voice.id, exact: true });
		assert.equal(await card.count(), 1);
		assert.equal(await card.locator("input").count(), voice.params.length * 2);
		for (const p of voice.params) {
			for (const role of ["spinbutton", "slider"] as const) {
				const input = card.getByRole(role, { name: p.label, exact: true });
				assert.equal(await input.inputValue(), String(p.default));
				assert.equal(await input.getAttribute("min"), String(p.min));
				assert.equal(await input.getAttribute("max"), String(p.max));
			}
		}
	}
	const targets = page.locator("label, input");
	const boxes = await targets.evaluateAll((nodes) =>
		nodes.map((node) => {
			const { left, right, top, bottom, width, height } = node.getBoundingClientRect();
			return { left, right, top, bottom, width, height };
		}),
	);
	assert.equal(boxes.length, modules.flatMap((m) => m.params).length * 3);
	for (const [i, a] of boxes.entries()) {
		assert(a.width >= 28 && a.height >= 28, `undersized target ${i}`);
		for (const b of boxes.slice(0, i)) {
			assert(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top, `overlap at ${i}`);
		}
	}
	// In one go: a round trip per target took minutes with every voice's controls.
	const blocked = await targets.evaluateAll((nodes) =>
		nodes.flatMap((node, i) => {
			node.scrollIntoView({ block: "center" });
			const r = node.getBoundingClientRect();
			const free = [r.left + 1, r.right - 1].every((x) => [r.top + 1, r.bottom - 1].every((y) => node.contains(document.elementFromPoint(x, y))));
			return free ? [] : [i];
		}),
	);
	assert.deepEqual(blocked, [], "blocked corners");
}

async function touch(page: Page) {
	const { field, rail } = controls(page, "SpreadCents");
	const session = await page.context().newCDPSession(page);
	const label = page.locator("label").filter({ hasText: "SpreadCents" });
	for (const target of [label, field]) {
		await target.scrollIntoViewIfNeeded();
		const box = await target.boundingBox();
		assert(box);
		await page.touchscreen.tap(box.x + 2, box.y + box.height - 2);
		assert(await field.evaluate((node) => node === document.activeElement));
		await field.blur();
	}
	await rail.scrollIntoViewIfNeeded();
	const r = await rail.boundingBox();
	assert(r);
	const left = r.x + 2,
		right = r.x + r.width - 2,
		y = r.y + 2;
	await page.touchscreen.tap(right, y);
	assert.equal(await field.inputValue(), "50");
	await page.touchscreen.tap(left, r.y + r.height - 2);
	assert.equal(await field.inputValue(), "0");
	await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: left, y }] });
	const move = (x: number) => session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y }] });
	await move(left + 20);
	await move((left + right) / 2);
	assert.equal(await field.inputValue(), "25");
	await move(right);
	await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
	assert.equal(await field.inputValue(), "50");
	assert.equal(await controls(page, "Layers").field.inputValue(), "4");
	assert.equal(await controls(page, "Drive").field.inputValue(), "4");
}

assert.deepEqual(
	modules,
	voiceModules.map((m) => ({ id: m.id, kind: "voice", defaultValues: defaults(m), params: m.params })),
);
const server = Bun.serve({ hostname: "127.0.0.1", port: 0, routes: { "/": inspector } });
try {
	const browser = await chromium.launch({
		executablePath: process.env.CHROMIUM_PATH ?? Bun.which("chromium") ?? undefined,
	});
	try {
		for (const width of [1280, 360, 320]) {
			const mobile = width < 600;
			const page = await browser.newPage({ viewport: { width, height: 720 }, hasTouch: mobile, isMobile: mobile });
			page.setDefaultTimeout(3000);
			await page.goto(server.url.href);
			await geometry(page);
			if (mobile) await touch(page);
			else await keyboard(page);
			await page.close();
			console.log(`${width}px: geometry and ${mobile ? "touch" : "keyboard"} passed`);
		}
	} finally {
		await browser.close();
	}
} finally {
	await server.stop(true);
}
