// Purpose: use the song viewer by keyboard, simulated gamepad and touch in Chromium, on a copy of two demo songs. LLM-built.

import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type Page } from "playwright-core";
import { serve } from "./server.ts";

const root = join(import.meta.dir, "../..");
const dir = mkdtempSync(join(tmpdir(), "gritforge-view-"));
for (const name of ["demo-fm4.kdl", "demo-kick.kdl"]) copyFileSync(join(root, name), join(dir, name));
const file = join(dir, "demo-fm4.kdl");
const shots = process.env.SHOTS;

const place = (page: Page) => page.locator("#place").innerText();
const panel = (page: Page) => page.locator("section[data-current]").getAttribute("id");
async function until(what: string, check: () => Promise<boolean>) {
	for (let i = 0; i < 150; i++) {
		if (await check()) return;
		await Bun.sleep(100);
	}
	assert.fail(`never happened: ${what}`);
}
const placeHas = (page: Page, text: string) => until(`place has "${text}"`, async () => (await place(page)).includes(text));
const panelIs = (page: Page, id: string) => until(`panel is ${id}`, async () => (await panel(page)) === id);
const soundReady = (page: Page) => until("sound is ready", () => page.evaluate(() => !document.querySelector("#play")!.textContent!.includes("Wait")));

/** The current panel is whole on screen, and nothing else changed size. */
async function inView(page: Page) {
	await until("panel is in view", () =>
		page.locator("section[data-current]").evaluate((node) => {
			const { left, right } = node.getBoundingClientRect();
			return left >= -1 && right <= innerWidth + 1;
		}),
	);
}
const widths = (page: Page) => page.locator("section").evaluateAll((all) => all.map((node) => (node as HTMLElement).offsetWidth));

async function keyboard(page: Page) {
	const before = await widths(page);
	await panelIs(page, "song");
	await placeHas(page, "bar 1.1");
	await page.keyboard.press("ArrowRight");
	await placeHas(page, "bar 2.1");
	await page.keyboard.press("ArrowDown");
	await placeHas(page, "Bass fm-ratio");
	const line = /line (\d+)/.exec(await place(page))![1]!;
	assert.match(readFileSync(file, "utf8").split("\n")[Number(line) - 1]!, /place clip="bass"/);
	await page.keyboard.press("Enter");
	await panelIs(page, "notes");
	await inView(page);
	await page.keyboard.press("e");
	await panelIs(page, "spectrum");
	await inView(page);
	await page.keyboard.press("e");
	await panelIs(page, "spectrum");
	await page.keyboard.press("Escape");
	await panelIs(page, "song");
	assert.deepEqual(await widths(page), before);
	await page.keyboard.press("o");
	assert(await page.locator("section").evaluateAll((all) => all.every((n) => n.getBoundingClientRect().right <= innerWidth && n.getBoundingClientRect().left >= 0)));
	if (shots) await page.screenshot({ path: `${shots}/overview.png` });
	await page.keyboard.press("Escape");
	assert.deepEqual(await widths(page), before);
	await page.keyboard.press("Space");
	await until("playing moves the place", async () => !(await place(page)).includes("bar 2.1"));
	await page.keyboard.press("Space");
	await until("it stopped", async () => (await page.locator("#play").innerText()) === "Play");
}

async function saving(page: Page) {
	const text = readFileSync(file, "utf8");
	const where = await place(page);
	writeFileSync(file, text.replace('track "Bass fm-ratio"', 'track "Deep bass"'));
	await placeHas(page, "Deep bass");
	assert.equal((await place(page)).split(" · ")[0], where.split(" · ")[0]);
	writeFileSync(file, text.replace("length=7680", "lenth=7680"));
	await page.locator("#problem").waitFor({ state: "visible" });
	assert.match(await page.locator("#problem").innerText(), /demo-fm4\.kdl:\d+/);
	assert.match(await place(page), /Deep bass/);
	writeFileSync(file, text);
	await page.locator("#problem").waitFor({ state: "hidden" });
	await placeHas(page, "Bass fm-ratio");
}

async function gamepad(page: Page) {
	const press = async (button: number) => {
		await page.evaluate((b) => (window as unknown as { hold(b: number, on: boolean): void }).hold(b, true), button);
		await page.waitForTimeout(60);
		await page.evaluate((b) => (window as unknown as { hold(b: number, on: boolean): void }).hold(b, false), button);
		await page.waitForTimeout(60);
	};
	const [A, B, LB, RB, , RT, SELECT, START] = [0, 1, 4, 5, 6, 7, 8, 9];
	const [UP, DOWN, , RIGHT] = [12, 13, 14, 15];
	await panelIs(page, "song");
	await press(RIGHT!);
	await placeHas(page, "bar 2.1");
	await press(DOWN!);
	await placeHas(page, "Bass fm-ratio");
	await press(A!);
	await panelIs(page, "notes");
	await press(RT!);
	await press(RB!);
	await panelIs(page, "spectrum");
	await press(LB!);
	await panelIs(page, "notes");
	await press(SELECT!);
	assert.equal(await page.locator("#strip[data-overview]").count(), 1);
	await press(UP!);
	await press(A!);
	assert.equal(await page.locator("#strip[data-overview]").count(), 0);
	await panelIs(page, "songs");
	await press(DOWN!);
	await press(A!);
	await panelIs(page, "song");
	await placeHas(page, "Kick");
	await soundReady(page);
	assert.match(await page.locator("#hints").innerText(), /Start play/);
	await press(START!);
	await until("Start plays", async () => (await page.locator("#play").innerText()) === "Stop");
	await placeHas(page, "bar 2");
	await press(START!);
	await until("Start stops", async () => (await page.locator("#play").innerText()) === "Play");
}

async function touch(page: Page) {
	assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
	for (const name of ["Notes", "Spectrum", "Songs", "Song"]) {
		await page.locator("#tabs").getByRole("button", { name, exact: true }).tap();
		await panelIs(page, name.toLowerCase());
		await inView(page);
		if (shots) await page.screenshot({ path: `${shots}/touch-${page.viewportSize()!.width}-${name}.png` });
		const small = await page.locator("nav button, section[data-current] button").evaluateAll((all) =>
			all.filter((n) => n.getBoundingClientRect().width < 44 || n.getBoundingClientRect().height < 44).map((n) => n.outerHTML),
		);
		assert.deepEqual(small, []);
	}
	const canvas = (await page.locator("#song canvas").boundingBox())!;
	await page.touchscreen.tap(canvas.x + canvas.width * 0.8, canvas.y + 30);
	await until("a tap moves the place", async () => !(await place(page)).includes("bar 1.1"));
	await page.locator("#play").tap();
	await until("Play plays", async () => (await page.locator("#play").innerText()) === "Stop");
	await page.locator("#play").tap();
}

const server = serve([dir], "127.0.0.1", 0);
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH ?? Bun.which("chromium") ?? undefined });
try {
	for (const [name, viewport, check] of [
		["keyboard and saving", { width: 1280, height: 720 }, async (page: Page) => { await keyboard(page); await saving(page); }],
		["gamepad", { width: 1280, height: 720 }, gamepad],
		["touch 360", { width: 360, height: 740 }, touch],
		["touch 320", { width: 320, height: 640 }, touch],
		["touch sideways", { width: 740, height: 360 }, touch],
	] as const) {
		const hasTouch = name.startsWith("touch");
		const page = await browser.newPage({ viewport, hasTouch, isMobile: hasTouch });
		page.setDefaultTimeout(5000);
		const errors: string[] = [];
		page.on("pageerror", (error) => errors.push(error.message));
		if (name === "gamepad") {
			await page.addInitScript(() => {
				const buttons = Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 }));
				const pad = { id: "fake", index: 0, connected: true, mapping: "standard", axes: [0, 0, 0, 0], buttons };
				navigator.getGamepads = () => [pad] as unknown as Gamepad[];
				Object.assign(window, { hold: (b: number, on: boolean) => Object.assign(buttons[b]!, { pressed: on, value: Number(on) }) });
			});
		}
		await page.goto(`${server.url}#demo-fm4`);
		await placeHas(page, "Pluck fm-ratio");
		await soundReady(page);
		await check(page);
		assert.deepEqual(errors, []);
		if (shots) await page.screenshot({ path: `${shots}/${name.replaceAll(" ", "-")}.png` });
		await page.close();
		console.log(`${name}: passed`);
	}
} finally {
	await browser.close();
	await server.stop();
	rmSync(dir, { recursive: true });
}
process.exit(0);
