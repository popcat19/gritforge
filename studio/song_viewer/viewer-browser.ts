// Purpose: use the song viewer by keyboard, simulated gamepad and touch in Chromium, on a copy of two demo songs. LLM-built.

import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type Page, type Route } from "playwright-core";
import { createTestSf2 } from "../../src/test-sf2.ts";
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
const soundReady = (page: Page) => until("sound is ready", () => page.evaluate(() => !document.querySelector("#play")!.ariaLabel!.includes("Wait")));

/** The current panel is whole on screen and has stopped sliding, so a tap lands where it was aimed. */
async function inView(page: Page) {
	await until("panel is in view", () =>
		page.locator("section[data-current]").evaluate(async (node) => {
			const before = node.getBoundingClientRect().left;
			await new Promise((done) => setTimeout(done, 150));
			const { left, right } = node.getBoundingClientRect();
			return left === before && left >= -1 && right <= innerWidth + 1;
		}),
	);
}
/** The current panel fills the width, and only blank edges of its neighbours show. */
async function fills(page: Page) {
	await inView(page);
	const { gaps, cut } = await page.evaluate(() => {
		const box = (n: Element) => n.getBoundingClientRect(), now = document.querySelector("section[data-current]")!;
		const cut = [...document.querySelectorAll("section .stage, section .song-edit")].filter((n) => {
			const { left, right, width } = box(n);
			const whole = left >= -1 && right <= innerWidth + 1, away = left >= innerWidth - 1 || right <= 1;
			return width > 0 && !whole && !away;
		});
		const frame = now.closest("#pair") ?? now;
		return { gaps: [box(frame).left, innerWidth - box(frame).right], cut: cut.map((n) => n.closest("section")!.id) };
	});
	assert(gaps.every((gap) => gap > 0 && gap <= 32), `room beside the panel: ${gaps}`);
	assert.deepEqual(cut, [], "no neighbour is cut");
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
	const line = /line (\d+)/.exec(await page.locator("#title").innerText())![1]!;
	assert.match(readFileSync(file, "utf8").split("\n")[Number(line) - 1]!, /place clip="bass"/);
	await page.keyboard.press("Enter");
	await panelIs(page, "notes");
	await inView(page);
	const ghost = () => page.locator(".notes-ghosts").getAttribute("aria-pressed");
	await page.keyboard.press("g");
	assert.equal(await ghost(), "false");
	await page.reload();
	await placeHas(page, "Pluck fm-ratio");
	assert.equal(await ghost(), "false", "the choice survives a reload");
	await page.keyboard.press("g");
	assert.equal(await ghost(), "true");
	await soundReady(page);
	await page.keyboard.press("ArrowRight");
	await page.keyboard.press("ArrowDown");
	await placeHas(page, "bar 2.1");
	await page.keyboard.press("Enter");
	await panelIs(page, "notes");
	await inView(page);
	await fills(page);
	await page.keyboard.press("e");
	await panelIs(page, "sound");
	await fills(page);
	await page.keyboard.press("e");
	await panelIs(page, "spectrum");
	await fills(page);
	// A sideways wheel beside the panels stops on a whole one too.
	await page.mouse.move(6, 400);
	await page.mouse.wheel(-900, 0);
	await panelIs(page, "sound");
	await fills(page);
	await page.mouse.wheel(-900, 0);
	await panelIs(page, "song");
	await fills(page);
	for (let i = 0; i < 3; i++) await page.keyboard.press("e");
	await panelIs(page, "spectrum");
	await fills(page);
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
	await until("it stopped", async () => (await page.locator("#play").getAttribute("aria-label")) === "Play");
}

async function ending(page: Page) {
	const label = () => page.locator("#play").getAttribute("aria-label");
	const nearEnd = async () => {
		const box = (await page.locator("#song canvas").boundingBox())!;
		await page.mouse.click(box.x + box.width - 12, box.y + 14);
		await placeHas(page, "bar 4.4");
	};
	assert.equal(await page.locator("#loop").getAttribute("aria-pressed"), "true");
	await nearEnd();
	await page.keyboard.press("Space");
	await placeHas(page, "bar 1.");
	assert.equal(await label(), "Pause", "a looping song plays on from the start");
	await page.keyboard.press("Space");
	await page.keyboard.press("l");
	assert.equal(await page.locator("#loop").innerText(), "Loop off");
	await nearEnd();
	await page.keyboard.press("Space");
	await placeHas(page, "bar 1.1");
	await until("it stopped at the end", async () => (await label()) === "Play");
	await page.keyboard.press("Space");
	await placeHas(page, "bar 1.3");
	assert.equal(await label(), "Pause", "Play after the end starts over");
	await page.keyboard.press("Space");
	await page.keyboard.press("l");
	await page.keyboard.press("l");
	assert.equal(await page.locator("#loop").innerText(), "Loop on");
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
	await page.locator("#problem button").click();
	await page.locator("#problem").waitFor({ state: "hidden" });
	writeFileSync(file, text.replace("tempo=150", "tempo=0"));
	await page.locator("#problem").waitFor({ state: "visible" });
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
	const rows = await page.locator("#notes canvas").evaluate((n) => (n as HTMLCanvasElement).toDataURL());
	await press(3);
	assert((await page.locator("#notes canvas").evaluate((n) => (n as HTMLCanvasElement).toDataURL())) !== rows, "Y makes rows taller");
	await press(RB!);
	await panelIs(page, "sound");
	await press(RB!);
	await panelIs(page, "spectrum");
	await press(LB!);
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
	await until("the other song opens on its melody, not its drum", async () => new URL(page.url()).hash === "#demo-kick" && (await place(page)).split(" · ")[1] === "Bass");
	await soundReady(page);
	assert.match(await page.locator("#hints").innerText(), /Start play/);
	await press(START!);
	await until("Start plays", async () => (await page.locator("#play").getAttribute("aria-label")) === "Pause");
	await placeHas(page, "bar 2");
	await press(START!);
	await until("Start stops", async () => (await page.locator("#play").getAttribute("aria-label")) === "Play");
}

/** Real browser touch events, so touch-action and pointer capture are tested too. */
async function fingers(page: Page, from: number[][], to: number[][]) {
	const cdp = await page.context().newCDPSession(page);
	const send = (type: "touchStart" | "touchMove" | "touchEnd", points: number[][]) =>
		cdp.send("Input.dispatchTouchEvent", { type, touchPoints: points.map(([x, y], id) => ({ x: x!, y: y!, id })) });
	await send("touchStart", from);
	// The browser answers each move after a frame, so they need no wait in between.
	for (let i = 1; i <= 8; i++) {
		await send("touchMove", from.map(([x, y], f) => [x! + ((to[f]![0]! - x!) * i) / 8, y! + ((to[f]![1]! - y!) * i) / 8]));
	}
	// Holding still first means no glide.
	await page.waitForTimeout(100);
	await send("touchEnd", []);
	await page.waitForTimeout(60);
	await cdp.detach();
}

async function gestures(page: Page) {
	for (const id of ["song", "notes", "spectrum"]) {
		if (id === "notes") await page.locator("#notes canvas").tap({ position: { x: 10, y: 60 } });
		else await page.locator(`#tabs [data-panel=${id}]`).tap();
		await panelIs(page, id);
		await inView(page);
		await page.waitForTimeout(400);
		const canvas = page.locator(`#${id} canvas`), box = (await canvas.boundingBox())!;
		const picture = () => canvas.evaluate((node) => (node as HTMLCanvasElement).toDataURL());
		const x = box.x + box.width * 0.6, y = box.y + box.height * 0.3;
		const where = await place(page);
		const changes = async (what: string, from: number[][], to: number[][]) => {
			const before = await picture();
			await fingers(page, from, to);
			assert((await picture()) !== before, `${id}: ${what} changes the picture`);
			assert.equal(await place(page), where, `${id}: ${what} keeps the place`);
		};
		await changes("pinch up and down", [[x, y - 30], [x, y + 30]], [[x, y - 70], [x, y + 90]]);
		// Tall screens need more before the rows outgrow the panel.
		for (let i = 0; i < 2; i++) await fingers(page, [[x, y - 30], [x, y + 30]], [[x, y - 70], [x, y + 90]]);
		await changes("scroll down", [[x, y + 60]], [[x, y]]);
		await changes("scroll up", [[x, y]], [[x, y + 40]]);
		await changes("pinch sideways", [[x - 30, y], [x + 30, y]], [[x - 90, y], [x + 90, y]]);
		await changes("scroll along", [[x + 60, y]], [[x - 100, y]]);
	}
	await page.locator("#tabs [data-panel=song]").tap();
	await inView(page);
	await page.waitForTimeout(400);
	const box = (await page.locator("#notes canvas").boundingBox())!, here = page.locator("#notes .here");
	for (let i = 0; i < 4 && !(await here.isVisible()); i++) {
		await fingers(page, [[box.x + box.width * 0.9, box.y + 100]], [[box.x + 50, box.y + 100]]);
	}
	assert(await here.isVisible());
	await here.tap();
	await here.waitFor({ state: "hidden" });
	const where = await place(page);
	await fingers(page, [[box.x + 60, box.y + 14]], [[box.x + box.width * 0.9, box.y + 14]]);
	assert.notEqual(await place(page), where, "dragging the bar numbers moves the place");
}

async function choosing(page: Page) {
	const title = () => page.locator("#title").innerText();
	const song = (await page.locator("#song canvas").boundingBox())!, notes = (await page.locator("#notes canvas").boundingBox())!;
	const where = (await place(page)).split(" · ")[0];
	// The third track of demo-fm4 plays from bar 3.
	await page.touchscreen.tap(song.x + song.width * 0.8, song.y + 28 + (song.height - 28) * 0.62);
	await until("the block is chosen", async () => (await title()).startsWith("pluck-plain at bar 3.1"));
	assert.equal((await place(page)).split(" · ")[0], where, "choosing a block keeps the place");
	const line = /line (\d+)/.exec(await title())![1]!;
	assert.match(readFileSync(file, "utf8").split("\n")[Number(line) - 1]!, /place clip="pluck-plain"/);
	let found = false;
	for (let y = notes.y + 36; y < notes.y + notes.height - 6 && !found; y += 12) {
		for (let x = notes.x + 50; x < notes.x + notes.width - 6 && !found; x += 20) {
			await page.touchscreen.tap(x, y);
			await page.waitForTimeout(20);
			found = /^[A-G]#?\d at bar/.test(await title());
		}
	}
	assert(found, "a note can be chosen");
	assert.equal((await place(page)).split(" · ")[0], where, "choosing a note keeps the place");
}

/** The third track of demo-fm4 plays the same bars as the fourth, and both are melodic. */
async function ghosts(page: Page) {
	const button = page.locator(".notes-ghosts"), picture = () => page.locator("#notes canvas").evaluate((n) => (n as HTMLCanvasElement).toDataURL());
	const settled = async () => {
		await page.waitForTimeout(100);
		return picture();
	};
	assert.equal(await button.getAttribute("aria-pressed"), "true", "ghost notes start on");
	const where = await place(page), on = await settled();
	if (shots) await page.screenshot({ path: `${shots}/ghosts-${page.viewportSize()!.width}.png` });
	await button.tap();
	assert.equal(await button.getAttribute("aria-pressed"), "false");
	const off = await settled();
	assert.notEqual(off, on, "ghost notes disappear");
	await button.tap();
	assert.equal(await settled(), on, "and come back");
	assert.equal(await place(page), where);
}

/** The sound sits behind the notes, and hiding it shows the plain rows again. */
async function glow(page: Page) {
	const button = page.locator(".notes-glow");
	/** Share of the note area's pixels that are neither row colour nor grid. */
	const lit = async () => {
		await page.waitForTimeout(100);
		return page.locator("#notes canvas").evaluate((n) => {
			const canvas = n as HTMLCanvasElement, left = Math.ceil((44 / canvas.clientWidth) * canvas.width), top = Math.ceil((28 / canvas.clientHeight) * canvas.height);
			const { data } = canvas.getContext("2d")!.getImageData(left, top, canvas.width - left, canvas.height - top);
			let count = 0;
			for (let i = 0; i < data.length; i += 4) if (data[i]! > 70) count++;
			return count / (data.length / 4);
		});
	};
	assert.equal(await button.getAttribute("aria-pressed"), "true", "the sound starts on");
	const on = await lit();
	if (shots) await page.screenshot({ path: `${shots}/glow-${page.viewportSize()!.width}.png` });
	await button.tap();
	assert.equal(await button.getAttribute("aria-pressed"), "false");
	const off = await lit();
	assert(on > off + 0.02, `the sound lights more of the panel: ${on} against ${off}`);
	await button.tap();
	assert.equal(await lit(), on, "and comes back");
}

async function split(page: Page) {
	await page.locator("#tabs [data-panel=song]").tap();
	await inView(page);
	await page.waitForTimeout(400);
	const beside = await page.evaluate(() => innerHeight <= 560);
	const size = (id: string) => page.locator(id).evaluate((node, wide) => (wide ? (node as HTMLElement).offsetWidth : (node as HTMLElement).offsetHeight), beside);
	const [song, notes] = [await size("#song"), await size("#notes")];
	assert(Math.abs(song - notes) <= 1, "Song and Notes start even");
	const box = (await page.locator("#split").boundingBox())!, x = box.x + box.width / 2, y = box.y + box.height / 2;
	const moved = beside ? [x + 40, y] : [x, y + 40];
	await fingers(page, [[x, y]], [moved]);
	assert(Math.abs((await size("#song")) - song - 40) <= 2 && Math.abs(notes - (await size("#notes")) - 40) <= 2, "the line follows the finger");
	await fingers(page, [moved], [[x, y]]);
	await page.touchscreen.tap(x, y);
	assert((await size("#song")) > 1.4 * (await size("#notes")), "a tap gives Song more room");
	await page.locator("#split").tap();
	assert((await size("#notes")) > 1.4 * (await size("#song")), "the next tap gives it to Notes");
	await page.locator("#split").tap();
	assert(Math.abs((await size("#song")) - (await size("#notes"))) <= 1, "then even again");
}

/** A phone has little room, so a message moves nothing, knobs keep their names, and controls end where the bar does. */
async function phone(page: Page) {
	const box = async (what: string) => (await page.locator(what).boundingBox())!;
	const text = readFileSync(file, "utf8"), before = await box("#strip"), width = page.viewportSize()!.width;
	writeFileSync(file, text.replace("length=7680", "lenth=7680"));
	await page.locator("#problem").waitFor({ state: "visible" });
	assert.deepEqual(await box("#strip"), before, "a message moves no panel");
	const told = await box("#problem");
	assert(told.x >= 0 && told.x + told.width <= (await page.evaluate(() => innerWidth)) && told.y > before.y + before.height / 3, `a message is low on the screen: ${JSON.stringify(told)}`);
	if (shots) await page.screenshot({ path: `${shots}/phone-${width}-message.png` });
	await page.locator("#problem button").tap();
	await page.locator("#problem").waitFor({ state: "hidden" });
	writeFileSync(file, text);
	await page.locator("#overview").tap();
	await until("every panel shows", async () => (await page.locator("#strip[data-overview]").count()) === 1);
	for (const name of await page.locator("#sound .number-slider > .field-label").all()) {
		const { width, height } = (await name.boundingBox())!;
		assert(width >= 40 && height <= 45, `${await name.innerText()} is readable: ${width} by ${height}`);
	}
	if (shots) await page.screenshot({ path: `${shots}/phone-${width}-all.png` });
	const tapped = await page.locator("#overview").evaluate((n) => [getComputedStyle(n).backgroundColor, getComputedStyle(document.querySelector("#follow")!).backgroundColor]);
	assert.equal(tapped[0], tapped[1], "no hover colour stays on what was tapped");
	await page.locator("#overview").tap();
	await until("one panel shows", async () => (await page.locator("#strip[data-overview]").count()) === 0);
	const ends = [];
	for (const what of width < 640 ? ["#zooms", "#overview", "#follow"] : ["#skip"]) { const b = await box(what); ends.push(Math.round(b.x + b.width)); }
	if (width < 480) assert((await box("#bar")).height <= 110, "the bar leaves the room to the music");
	for (const [id, name] of [["#loop", "Loop on"], ["#follow", "Follow"], ["#overview", "All"]] as const) assert.equal(await page.locator(id).evaluate((n) => n.ariaLabel ?? n.textContent), name, "a picture keeps its name");
	assert(Math.max(...ends) - Math.min(...ends) <= 1, `the bar has one right edge: ${ends}`);
}

async function touch(page: Page) {
	assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
	await phone(page);
	for (const [name, id] of [["Spectrum", "spectrum"], ["Songs", "songs"], ["Tracks", "song"]] as const) {
		await page.locator("#tabs").getByRole("button", { name, exact: true }).tap();
		await panelIs(page, id);
		await fills(page);
		if (shots) await page.screenshot({ path: `${shots}/touch-${page.viewportSize()!.width}-${name}.png` });
		const small = await page.locator("nav button, section[data-current] button").evaluateAll((all) =>
			all.filter((n) => (n as HTMLElement).offsetParent).filter((n) => n.getBoundingClientRect().width < 28 || n.getBoundingClientRect().height < 28).map((n) => n.outerHTML),
		);
		assert.deepEqual(small, []);
	}
	const canvas = (await page.locator("#song canvas").boundingBox())!;
	await page.touchscreen.tap(canvas.x + canvas.width * 0.8, canvas.y + 14);
	await until("a tap on the bar numbers moves the place", async () => !(await place(page)).includes("bar 1.1"));
	await page.locator("#play").tap();
	await until("Play plays", async () => (await page.locator("#play").getAttribute("aria-label")) === "Pause");
	await page.locator("#play").tap();
	await choosing(page);
	await ghosts(page);
	await glow(page);
	await split(page);
	await gestures(page);
}

const undoButton = (page: Page) => page.getByRole("button", { name: "Undo" });
async function editing(page: Page) {
	const text = readFileSync(file, "utf8");
	const saved = (what: string, wanted: string) => until(what, async () => readFileSync(file, "utf8") === wanted);
	const idle = () => until("the save is back", async () => (await page.locator("#strip").getAttribute("aria-busy")) === "false");
	const title = (start: string) => until(`title starts with ${start}`, async () => (await page.locator("#title").innerText()).startsWith(start));
	const press = async (name: string) => {
		await idle();
		await page.getByRole("button", { name, exact: true }).tap();
	};
	await inView(page);
	const box = (await page.locator("#song canvas").boundingBox())!;
	const left = box.width < 500 ? 84 : 148, bar = (box.width - left) / 4;
	const at = (bars: number, track: number): [number, number] => [box.x + left + bars * bar, box.y + 28 + ((box.height - 28) * (track + 0.5)) / 4];

	// Not chosen yet, so a drag only scrolls.
	await fingers(page, [at(0.5, 0)], [at(1.5, 0)]);
	assert.equal(readFileSync(file, "utf8"), text);
	await page.touchscreen.tap(...at(0.5, 0));
	await title("pluck at bar 1.1");
	const small = await page.locator(".song-edit button:visible").evaluateAll((all) => all.filter((n) => n.getBoundingClientRect().width < 28 || n.getBoundingClientRect().height < 28).length);
	assert.equal(small, 0);
	if (shots) await page.screenshot({ path: `${shots}/edit-${page.viewportSize()!.width}.png` });
	await fingers(page, [at(0.5, 0)], [at(1.5, 0)]);
	const moved = text.replace('clip="pluck" at=0', 'clip="pluck" at=3840');
	await saved("a drag moves the clip", moved);
	await title("pluck at bar 2.1");
	await press("Move later");
	await saved("a button moves it on", text.replace('clip="pluck" at=0', 'clip="pluck" at=7680'));
	await press("Undo");
	await saved("undo", moved);
	await press("Undo");
	await saved("undo again", text);

	// A tap on another clip counts even while a save is still on its way back.
	const slow = async (route: Route) => {
		const response = await route.fetch();
		await Bun.sleep(400);
		await route.fulfill({ response });
	};
	await idle();
	await page.route(/\/songs\/demo-fm4(\/edits)?$/, slow);
	await page.touchscreen.tap(...at(0.5, 0));
	await page.getByRole("button", { name: "Move later" }).tap();
	await saved("a slow save", moved);
	await page.touchscreen.tap(...at(0.5, 1));
	await page.waitForTimeout(1000);
	await title("bass at bar 1.1");
	await press("Undo");
	await saved("undo a slow save", text);
	await page.waitForTimeout(1000);
	await page.unroute(/\/songs\/demo-fm4(\/edits)?$/, slow);
	await title("bass at bar 1.1");
	await page.getByRole("button", { name: "Copy clip" }).tap();
	const line = '    place clip="bass" at=0\n';
	await saved("a copy lands after it", text.replace(line, `${line}    place clip="bass" at=7680\n`));
	await title("bass at bar 3.1");
	await press("Delete clip");
	await saved("delete", text);
	await title("empty at bar 3.1");
	await idle();
	await page.locator(".song-edit .dropdown-trigger").tap();
	if (shots) await page.screenshot({ path: `${shots}/add-${page.viewportSize()!.width}.png` });
	await page.getByRole("option", { name: "pluck-plain", exact: true }).tap();
	await page.touchscreen.tap(...at(2.5, 1));
	await saved("add", text.replace(line, `${line}    place clip="pluck-plain" at=7680\n`));
	await title("pluck-plain at bar 3.1");

	// A second finger turns a drag into a pinch and leaves the clip alone.
	const now = readFileSync(file, "utf8");
	await idle();
	const cdp = await page.context().newCDPSession(page);
	const point = ([x, y]: [number, number], id: number) => ({ x, y, id });
	const send = (type: "touchStart" | "touchMove" | "touchEnd", touchPoints: ReturnType<typeof point>[]) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints });
	await send("touchStart", [point(at(2.5, 1), 0)]);
	await send("touchMove", [point(at(1.5, 1), 0)]);
	await send("touchStart", [point(at(1.5, 1), 0), point(at(3, 2), 1)]);
	await send("touchEnd", []);
	await page.waitForTimeout(300);
	assert.equal(readFileSync(file, "utf8"), now);
	writeFileSync(file, text);
	await until("a save elsewhere ends undo", async () => !(await undoButton(page).isEnabled()));
}

async function editKeys(page: Page) {
	const text = readFileSync(file, "utf8");
	const saved = (what: string, wanted: string) => until(what, async () => readFileSync(file, "utf8") === wanted);
	const moved = text.replace('clip="pluck" at=0', 'clip="pluck" at=3840');
	await page.keyboard.press(".");
	await saved(". moves the clip", moved);
	await page.keyboard.press(",");
	await saved(", moves it back", text);
	await page.keyboard.press("Control+z");
	await saved("undo", moved);
	await page.keyboard.press("Control+Shift+z");
	await saved("redo", text);
	// Faster than any save: every press still counts, in order.
	for (const key of [".", ".", ".", "Control+z"]) await page.keyboard.press(key);
	await saved("quick presses", text.replace('clip="pluck" at=0', 'clip="pluck" at=7680'));
	for (const key of ["Control+z", "Control+z"]) await page.keyboard.press(key);
	await saved("quick undo", text);
}

const boxOf = (page: Page, id: string) => page.locator(`#${id}`).evaluate((node) => {
	const { x, y, width, height } = node.getBoundingClientRect();
	return [x, y, width, height];
});
const near = (a: number[], b: number[], what: string, slack = 9) => assert(a.every((v, i) => Math.abs(v - b[i]!) <= slack), `${what}: ${a} is not ${b}`);
/** Goes to a node, which the dock adds when it is closed. */
async function toNode(page: Page, name: string) {
	const made = page.locator(".node-switches").getByRole("button", { name, exact: true });
	if ((await made.getAttribute("aria-pressed")) === "true") await page.locator("section > header h2", { hasText: name }).click();
	else await made.click();
}
async function dragBy(page: Page, x: number, y: number, dx: number, dy: number) {
	await page.mouse.move(x, y);
	await page.mouse.down();
	await page.mouse.move(x + dx, y + dy, { steps: 5 });
	await page.mouse.up();
}

async function canvas(page: Page) {
	const isOn = async () => (await page.locator("#strip").getAttribute("data-canvas")) !== null;
	assert(await isOn(), "a large screen starts with the canvas");
	assert(!(await page.locator("#songs").isVisible()) && !(await page.locator("#spectrum").isVisible()), "it starts with what is needed to write music");
	const alone = (await boxOf(page, "notes"))[2]!;
	await toNode(page, "Spectrum");
	await panelIs(page, "spectrum");
	await toNode(page, "Songs");
	assert((await boxOf(page, "notes"))[2]! < alone, "the others make room for a new node");
	const switched = page.locator(".node-switches").getByRole("button", { name: "Songs", exact: true });
	await switched.click();
	await page.locator("#songs").waitFor({ state: "hidden" });
	assert.equal(await switched.getAttribute("aria-pressed"), "false", "one press in the dock closes a node");
	await switched.click();
	await page.locator("#songs").waitFor();
	const playing = async () => (await page.locator("#play").getAttribute("aria-label")) === "Pause";
	await soundReady(page);
	await page.keyboard.press("Space");
	await until("Space plays after a click in the dock", playing);
	assert(await page.locator("#songs").isVisible(), "and does not press that button again");
	await page.keyboard.press("Space");
	await until("Space stops", async () => !(await playing()));
	await switched.focus();
	await page.keyboard.press("Shift+Tab");
	await page.keyboard.press("Tab");
	await page.keyboard.press("Space");
	await page.locator("#songs").waitFor({ state: "hidden" });
	await page.keyboard.press("Space");
	await page.locator("#songs").waitFor();
	for (const id of ["songs", "song", "notes", "spectrum"]) {
		const [left, top, wide, tall] = (await boxOf(page, id)) as [number, number, number, number];
		assert(left >= 0 && top >= 36 && left + wide <= 1280 && top + tall <= 720, `${id} is in view`);
	}
	await page.reload();
	await placeHas(page, "Pluck fm-ratio");
	for (const [id, name] of [["songs", "Songs"], ["spectrum", "Spectrum"]] as const) {
		assert(await page.locator(`#${id}`).isVisible(), "open nodes are remembered");
		await page.getByRole("button", { name: `Close ${name}` }).click();
		await page.locator(`#${id}`).waitFor({ state: "hidden" });
	}
	const [x, y, width, height] = (await boxOf(page, "notes")) as [number, number, number, number];
	assert.equal(width, alone, "and give the room back when closed");
	assert(y < (await boxOf(page, "song"))[1]!, "notes sit above the tracks");
	await dragBy(page, x + width / 2, y - 14, 80, 40);
	near(await boxOf(page, "notes"), [x + 80, y + 40, width, height], "the title bar moves a node");
	await page.keyboard.down("Alt");
	await dragBy(page, x + 280, y + 140, -80, -40);
	await page.keyboard.up("Alt");
	near(await boxOf(page, "notes"), [x, y, width, height], "Alt moves a node from anywhere");
	await dragBy(page, x + width + 4, y + height + 4, -80, -48);
	near(await boxOf(page, "notes"), [x, y, width - 80, height - 48], "the corner resizes a node");
	await page.reload();
	await placeHas(page, "Pluck fm-ratio");
	near(await boxOf(page, "notes"), [x, y, width - 80, height - 48], "the arrangement is remembered");
	await page.keyboard.press("t");
	near(await boxOf(page, "notes"), [x, y, width, height], "Tidy puts nodes back", 1);

	const song = (await boxOf(page, "song")) as [number, number, number, number];
	const inside = () => page.locator("#notes canvas").evaluate((c) => c.getBoundingClientRect().width / c.clientWidth);
	await page.mouse.move(x + 200, y + 150);
	await page.keyboard.down("Control");
	await page.mouse.wheel(0, 200);
	await page.keyboard.up("Control");
	await until("Ctrl and the wheel make what is in a node smaller", async () => (await inside()) < 0.75);
	near(await boxOf(page, "notes"), [x, y, width, height], "and the node stays", 1);
	near(await boxOf(page, "song"), song, "like the others", 1);
	await page.reload();
	await placeHas(page, "Pluck fm-ratio");
	assert((await inside()) < 0.75, "that is remembered");
	await page.locator("#notes header").click();
	for (let i = 0; i < 2; i++) await page.keyboard.press("}");
	assert((await inside()) > 0.95, "keys do the same");
	await page.keyboard.press("t");
	assert.equal(await inside(), 1, "Tidy undoes it");
	await page.keyboard.press("q");
	await panelIs(page, "song");
	await page.mouse.move(song[0] + 300, song[1] - 14);
	await page.keyboard.down("Control");
	await page.mouse.wheel(0, -200);
	await page.keyboard.up("Control");
	const zoomed = (await boxOf(page, "song")) as [number, number, number, number];
	assert(zoomed[2] > song[2] * 1.4, "Ctrl and the wheel zoom the canvas");
	// The last bar's ruler still answers where it is drawn.
	const ruler = (await page.locator("#song canvas").boundingBox())!;
	await page.keyboard.press("t");
	assert(ruler.width > song[2]);
	await page.keyboard.press("F4");
	near([(await boxOf(page, "song"))[2]!], [1280 - 32], "focus fills the view", 1);
	await page.reload();
	await placeHas(page, "Pluck fm-ratio");
	near([(await boxOf(page, "song"))[2]!], [1280 - 32], "focus is remembered", 1);
	await page.keyboard.press("Escape");
	near(await boxOf(page, "song"), song, "focus gives the arrangement back", 1);
	await page.keyboard.press("e");
	await panelIs(page, "notes");
	const keys = () => page.locator("#notes .scroll-down i").evaluate((thumb) => ((thumb as HTMLElement).hidden ? 100 : Number.parseFloat((thumb as HTMLElement).style.height)));
	const usual = await keys();
	await page.keyboard.press("k");
	await until("K fits the keys in use", async () => (await keys()) !== usual && (await keys()) < 100);
	await page.keyboard.press("k");
	await until("then all of them", async () => (await keys()) === 100);
	await page.keyboard.press("k");
	await until("and back", async () => Math.abs((await keys()) - usual) < 0.1);
	await page.keyboard.press("c");
	assert(!(await isOn()), "C goes back to panels");
	await fills(page);
	await page.keyboard.press("c");
	near(await boxOf(page, "notes"), [x, y, width, height], "and to the same canvas", 1);
	await page.setViewportSize({ width: 800, height: 720 });
	await until("a small window shows panels", async () => !(await isOn()));
	await fills(page);
	await page.setViewportSize({ width: 1280, height: 720 });
	await until("a large one shows the canvas", isOn);
}

async function drops(page: Page) {
	const drop = (names: string[], text: string) => page.evaluate(([names, text]) => {
		const data = new DataTransfer();
		for (const name of names as string[]) data.items.add(new File([text as string], name));
		const fire = (type: string) => document.body.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data }));
		fire("dragover");
		const shown = !document.querySelector<HTMLElement>("#drop")!.hidden;
		return [shown, !fire("drop"), document.querySelector<HTMLElement>("#drop")!.hidden];
	}, [names, text] as const);
	const text = readFileSync(join(root, "demo-kick.kdl"), "utf8");
	await toNode(page, "Songs");
	await toNode(page, "Spectrum");
	await panelIs(page, "spectrum");
	// Wide enough for a message beside the dock.
	await page.setViewportSize({ width: 1700, height: 950 });
	await page.waitForTimeout(400);
	const nodesAt = () => page.locator("#strip section:visible").evaluateAll((all) => all.map((n) => { const { x, y, width, height } = n.getBoundingClientRect(); return [x, y, width, height].map(Math.round).join(" "); }));
	assert.deepEqual(await drop(["mine.kdl", "tune.xm"], text), [true, true, true], "the page says it takes files, and stays open");
	await until("the song is open", async () => new URL(page.url()).hash === "#mine");
	assert.equal(await panel(page), "spectrum", "a dropped file leaves you where you were");
	const problem = page.locator("#problem");
	await until("the other file is named", async () => /^tune\.xm\s+cannot open \.xm/.test(await problem.innerText()));
	const told = (await problem.boundingBox())!, dock = (await page.locator(".node-dock").boundingBox())!;
	assert(told.x + told.width < dock.x && told.y >= dock.y - 2 && told.y + told.height <= dock.y + dock.height + 2, `beside the dock, no taller: ${JSON.stringify([told, dock])}`);
	if (shots) await page.screenshot({ path: `${shots}/notice.png` });
	const during = await nodesAt();
	await problem.getByRole("button", { name: "Hide" }).click();
	await problem.waitFor({ state: "hidden" });
	await page.waitForTimeout(300);
	assert.deepEqual(during, await nodesAt(), "a message moves no node");
	assert.equal(await page.locator(".songs-list .songs-name").count(), 3);
	assert.equal(readFileSync(join(dir, "in/mine.kdl"), "utf8"), text);
	await page.locator(".songs-file").setInputFiles({ name: "picked.kdl", mimeType: "", buffer: Buffer.from(text) });
	await until("a picked file opens too", async () => new URL(page.url()).hash === "#picked");
	await until("no old problem is left", () => page.locator("#problem").isHidden());
}

/** Time, the bar that moves it, a Fit that stays, and songs one after another. */
async function listening(page: Page) {
	const text = (id: string) => page.locator(id).innerText(), hash = () => new URL(page.url()).hash, playing = async () => (await page.locator("#play").getAttribute("aria-label")) === "Pause";
	await soundReady(page);
	assert.deepEqual([await text("#now"), await text("#total")], ["0:00", "0:06"]);
	const bar = (await page.locator("#scrub").boundingBox())!, along = (share: number) => bar.x + bar.width * share, middle = bar.y + bar.height / 2;
	assert(bar.width > 200, "the bar is long enough to aim at");
	await page.mouse.move(along(0.1), middle);
	await page.mouse.down();
	await page.mouse.move(along(0.5), middle, { steps: 5 });
	await page.mouse.up();
	await placeHas(page, "bar 3.1");
	assert.equal(await text("#now"), "0:03");
	await page.keyboard.press("Space");
	await until("Space plays right after a drag", playing);
	await page.keyboard.press("Space");

	await toNode(page, "Notes");
	const fit = page.locator("#zooms .fit"), keys = () => page.locator("#notes .scroll-down i").evaluate((thumb) => (thumb as HTMLElement).style.height);
	assert.equal(await fit.innerText(), "Fit off");
	const usual = await keys();
	await fit.click();
	await until("Fit says what it keeps in view", async () => (await fit.innerText()) === "Fit used");
	await until("the rows in use fill the node", async () => (await keys()) !== usual);
	await page.reload();
	await soundReady(page);
	await toNode(page, "Notes");
	await until("Fit is remembered", async () => (await fit.innerText()) === "Fit used");
	await until("and done again", async () => (await keys()) !== usual);
	await page.keyboard.press("]");
	await until("zooming rows by hand turns it off", async () => (await fit.innerText()) === "Fit off");

	await toNode(page, "Songs");
	const row = (name: string) => page.locator(".songs-list li", { hasText: name }), lined = () => page.locator(".songs-lined .songs-name").allInnerTexts();
	await until("the songs are listed", async () => (await page.locator(".songs-list .songs-name").count()) > 1);
	const first = hash().slice(1), other = (await page.locator(".songs-list .songs-name").allInnerTexts()).find((name) => name !== first)!;
	await row(first).getByRole("button", { name: `Queue ${first}` }).click();
	await row(other).getByRole("button", { name: `Queue ${other}` }).click();
	await until("both are lined up", async () => (await lined()).join() === [first, other].join());
	assert.equal(await text("#loop"), "Loop queue", "a queue is not held up by a looping song");
	if (shots) await page.screenshot({ path: `${shots}/queue.png` });
	await page.locator("#skip").click();
	await until("Next opens the next song", async () => hash() === `#${other}`);
	assert(!(await playing()), "without starting a paused one");
	await page.locator("#skip").click();
	await until("and goes round", async () => hash() === `#${first}`);
	await soundReady(page);
	await page.locator("#scrub").press("End");
	await page.locator("#play").focus();
	await page.evaluate(() => (document.activeElement as HTMLElement).blur());
	await page.mouse.click(along(0.93), middle);
	await page.keyboard.press("Space");
	await until("the next song plays when this one ends", async () => hash() === `#${other}` && (await playing()));
	await until("and is heard", async () => (await text("#now")) !== "0:00" || !(await place(page)).startsWith("bar 1.1"));
	await page.keyboard.press("Space");
	await page.reload();
	await until("the queue is remembered", async () => (await lined()).join() === [first, other].join());
	await toNode(page, "Songs");
	await page.getByRole("button", { name: "Shuffle" }).click();
	await until("the open song comes first in a shuffle", async () => (await lined()).join() === [hash().slice(1), hash() === `#${first}` ? other : first].join());
	await page.getByRole("button", { name: "Clear the queue" }).click();
	await until("the queue is empty", async () => !(await lined()).length);

	const plays = page.getByRole("button", { name: "Play on import" }), file = (name: string) => ({ name, mimeType: "", buffer: readFileSync(join(root, "demo-kick.kdl")) });
	await page.locator(".songs-file").setInputFiles(file("quiet.kdl"));
	await until("an import opens", async () => hash() === "#quiet");
	await soundReady(page);
	assert(!(await playing()), "and waits");
	await plays.click();
	await page.locator(".songs-file").setInputFiles(file("loud.kdl"));
	await until("or plays at once when asked to", async () => hash() === "#loud" && (await playing()));
}

/** Draws in "pluck", which plays 32 notes of 240 ticks from bar 1 to 2, all from key 65 up. */
async function drawNotes(page: Page) {
	const text = readFileSync(file, "utf8"), now = () => readFileSync(file, "utf8");
	// The page shows a saved undo only once its answer is back.
	const saved = (what: string, wanted: string) => until(what, async () => now() === wanted && (await page.locator("#strip").getAttribute("aria-busy")) === "false");
	const note = (start: number, length: number, pitch: number, rest = " velocity=0.9 attackMs=1 releaseMs=90") => `note start=${start} length=${length} pitch=${pitch}${rest}`;
	const box = (await page.locator("#notes canvas").boundingBox())!, wide = 4 * 3840;
	const x = (tick: number) => box.x + 44 + ((box.width - 44) * tick) / wide;
	const title = () => page.locator("#title").innerText();
	const cursor = () => page.locator("#notes canvas").evaluate((canvas) => (canvas as HTMLElement).style.cursor);
	// The first note starts at tick 0 on A4: look down its column.
	let row = 0;
	for (let at = box.y + 32; at < box.y + box.height && !row; at += 4) {
		await page.mouse.move(x(120), at);
		if ((await cursor()) === "pointer") row = at + 6;
	}
	assert(row, "the first note is in view");
	const first = note(0, 240, 69), KEY = 16;

	await dragBy(page, x(120), row, 0, 2 * KEY);
	await saved("a drag down moves a note", text.replace(first, note(0, 240, 67)));
	await page.keyboard.press("Control+z");
	await saved("undo a move", text);
	await dragBy(page, x(200), row, x(480) - x(0), 0);
	await saved("a sideways drag makes it longer, past other notes", text.replace(first, note(0, 720, 69)));
	await page.keyboard.press("Control+z");
	await saved("undo a longer note", text);
	await page.mouse.click(x(120), row);
	await saved("one click removes it", text.replace(`    ${first}\n`, ""));
	await page.keyboard.press("Control+z");
	await saved("undo a removal", text);
	// Any length may start under notes that already play.
	await dragBy(page, x(20), row + 6 * KEY, x(3700) - x(20), 0);
	const long = `    ${first}\n    ${note(0, 3840, 63)}\n`;
	await saved("a drag draws a long note below them", text.replace(`    ${first}\n`, long));
	for (let i = 0; i < 4; i++) await page.mouse.click(x(20), row - (1 + i) * KEY);
	if (shots) await page.screenshot({ path: `${shots}/chord.png` });
	await until("four more join the chord", async () => [70, 71, 72, 73].every((pitch) => now().includes(note(0, 3840, pitch))));
	for (let i = 0; i < 5; i++) await page.keyboard.press("Control+z");
	await saved("undo the chord", text);
	await page.keyboard.press("p");
	await page.mouse.click(x(120), row);
	await page.waitForTimeout(300);
	assert.equal(now(), text, "P stops drawing");
	await until("a click then only names the note", async () => (await title()).startsWith("A4 at bar 1.1"));
	await page.keyboard.press("p");
}

/** Every change can be dragged, typed and made with keys, and the file shows each one. */
async function bendNotes(page: Page) {
	const text = readFileSync(file, "utf8"), now = () => readFileSync(file, "utf8");
	const idle = async () => (await page.locator("#strip").getAttribute("aria-busy")) === "false";
	const first = "note start=0 length=240 pitch=69 velocity=0.9 attackMs=1 releaseMs=90", KEY = 16;
	assert(text.includes(`    ${first}\n`));
	const withBends = (bends: string[], note = first) => text.replace(`    ${first}\n`, bends.length ? `    ${note} {\n${bends.map((b) => `        bend ${b}\n`).join("")}    }\n` : `    ${note}\n`);
	const saved = async (what: string, wanted: string) => {
		try {
			await until(what, async () => now() === wanted && (await idle()));
		} catch (error) {
			console.error(now().split("\n").slice(0, 40).join("\n"));
			throw error;
		}
	};
	const undo = async () => {
		await page.keyboard.press("Control+z");
		await saved("undo", text);
	};
	const box = (await page.locator("#notes canvas").boundingBox())!;
	// Close up, so the ends of a short note are far from its middle.
	const wide = 3840, x = (tick: number) => box.x + 44 + ((box.width - 44) * tick) / wide;
	while ((await panel(page)) !== "notes") await page.keyboard.press("e");
	await page.keyboard.press("=");
	await page.keyboard.press("=");
	const cursor = () => page.locator("#notes canvas").evaluate((canvas) => (canvas as HTMLElement).style.cursor);
	let row = 0;
	for (let at = box.y + 32; at < box.y + box.height && !row; at += 4) {
		await page.mouse.move(x(120), at);
		if ((await cursor()) === "pointer") row = at + 6;
	}
	assert(row, "the first note is in view");
	const pickNote = async () => {
		await page.keyboard.down("Control");
		await page.mouse.click(x(120), row);
		await page.keyboard.up("Control");
	};
	const field = (name: string) => page.locator(".note-fields").getByLabel(name, { exact: true });

	await pickNote();
	assert.equal(now(), text, "a click with Ctrl only picks");
	await until("its numbers show", async () => (await field("Key").inputValue()) === "A4" && (await field("Length").inputValue()) === "0.25");
	await dragBy(page, x(120), row, 0, -2 * KEY);
	await saved("a drag up bends it", withBends(["at=120 to=2", "at=240 to=0"]));
	await until("the point is picked", async () => (await field("by").inputValue()) === "2");
	if (shots) await page.screenshot({ path: `${shots}/bend.png` });
	await field("by").fill("-1,5");
	await field("by").press("Enter");
	await saved("a typed number moves the point", withBends(["at=120 to=-1.5", "at=240 to=0"]));
	await field("Bend at").fill("0.0625");
	await field("Bend at").press("Enter");
	await saved("and its time", withBends(["at=60 to=-1.5", "at=240 to=0"]));
	await field("Bend at").press("Escape");
	await page.keyboard.press("ArrowUp");
	await page.keyboard.press("ArrowRight");
	await saved("arrows move it, both presses as one save", withBends(["at=100 to=-0.5", "at=240 to=0"]));
	await page.keyboard.press("Control+z");
	await saved("one undo for both", withBends(["at=60 to=-1.5", "at=240 to=0"]));
	for (let i = 0; i < 2; i++) {
		await page.keyboard.press("Control+z");
		await page.waitForTimeout(150);
	}
	await saved("back to the drag", withBends(["at=120 to=2", "at=240 to=0"]));
	await dragBy(page, x(120), row - 2 * KEY, 0, -KEY);
	await saved("a drag moves a point", withBends(["at=120 to=3", "at=240 to=0"]));
	await page.keyboard.press("Delete");
	await saved("Delete takes the point, and a flat line is no bend", text);

	await dragBy(page, x(120), row, x(240) - x(0), 0);
	await saved("a sideways drag moves a picked note", withBends([], first.replace("start=0", "start=240")));
	await undo();
	await pickNote();
	await dragBy(page, x(238), row, x(240) - x(0), 0);
	await saved("its end still resizes", withBends([], first.replace("length=240", "length=480")));
	await undo();
	await pickNote();
	await page.keyboard.down("Alt");
	await dragBy(page, x(120), row, 0, 2 * KEY);
	await page.keyboard.up("Alt");
	await saved("Alt moves it to another key", withBends([], first.replace("pitch=69", "pitch=67")));
	await undo();
	await pickNote();
	await field("Key").fill("C5");
	await field("Key").press("Enter");
	await saved("a typed key", withBends([], first.replace("pitch=69", "pitch=72")));
	await undo();
	// Without a mouse at all.
	await until("undo lets go of the note", async () => !(await field("Key").isVisible()));
	await panelIs(page, "notes");
	await page.keyboard.press("Enter");
	await until("Enter picks the note at the place", async () => await field("Key").isVisible());
	await page.keyboard.press("b");
	await page.keyboard.press("ArrowUp");
	await until("B and up bend it", async () => now().includes("bend at=120 to=1") && (await idle()));
	await undo();
}

/** What looks different on PMD parts once the viewer's own CSS is off, whether it came from a rule, a parent or the bundler. */
const changed = (page: Page, pmd: string) => page.evaluate((pmd) => {
	const looks = ["padding", "border-radius", "background-color", "outline-width", "outline-color", "row-gap", "column-gap", "opacity", "text-align", "justify-content", "align-items"], words = ["font-family", "font-size", "font-weight", "line-height", "color", "letter-spacing"];
	const names = new Set([...pmd.matchAll(/\.([a-z][\w-]*)/gi)].map((m) => m[1]!));
	names.delete("on-surface");
	const named = (n: Element | null) => !!n && [...n.classList].some((c) => names.has(c));
	// PMD also puts text in spans and inputs without a name of their own.
	const parts = [...document.body.querySelectorAll("*")].filter((n) => named(n) || n.matches(".input-shell input") || (n.matches("span:not([class]), span[class='']") && named(n.parentElement)));
	const read = () => parts.map((n) => {
		const style = getComputedStyle(n), says = n.matches("input, svg") || [...n.childNodes].some((c) => c.nodeType === 3 && c.textContent!.trim());
		return [...looks, ...(says ? words : [])].map((name) => `${name}: ${style.getPropertyValue(name)}`);
	});
	// The page's own type and colour are for the host to set.
	const { font, color } = getComputedStyle(document.body), here = read();
	document.body.style.font = font;
	document.body.style.color = color;
	const pure = [...document.styleSheets].filter((s) => s.href?.includes("/pmd/")), own = [...document.styleSheets].filter((s) => !s.href?.includes("/pmd/"));
	for (const sheet of own) sheet.disabled = true;
	const alone = read();
	for (const sheet of own) sheet.disabled = false;
	document.body.removeAttribute("style");
	const out = parts.flatMap((n, i) => here[i]!.flatMap((look, k) => (look === alone[i]![k] ? [] : [`${n.tagName} ${n.getAttribute("class")} in ${n.parentElement!.className}: ${alone[i]![k]} became ${look}`])));
	return [...(pure.length ? [] : ["PMD's CSS went through the bundler"]), ...new Set(out)];
}, pmd);
/** Things that should share an edge and do not. */
const crooked = (page: Page) => page.evaluate(() => {
	const out: string[] = [], shown = (root: Element, what: string) => [...root.querySelectorAll(what)].filter((n) => n.checkVisibility() && n.getBoundingClientRect().width > 0);
	const same = (name: string, all: Element[], edge: (box: DOMRect) => number) => {
		const at = all.map((n) => edge(n.getBoundingClientRect()));
		if (at.length && Math.max(...at) - Math.min(...at) > 0.5) out.push(`${name}: ${at.map((v) => v.toFixed(1)).join(" ")}`);
	};
	for (const node of document.querySelectorAll("#strip section")) {
		same(`${node.id} fold titles`, shown(node, ".disclosure-title"), (b) => b.left);
		same(`${node.id} knob names`, shown(node, ".number-slider > .field-label"), (b) => b.left);
		same(`${node.id} knobs`, shown(node, ".number-slider-box"), (b) => b.left);
		same(`${node.id} entries`, shown(node, ".songs-name"), (b) => b.left);
		same(`${node.id} title bar`, shown(node, "header .button"), (b) => b.top + b.height / 2);
		const bar = node.querySelector("header")!.getBoundingClientRect(), shut = shown(node, ".node-shut button")[0]?.getBoundingClientRect();
		if (shut && Math.abs(shut.top - bar.top - (bar.right - shut.right - 2)) > 0.5) out.push(`${node.id} close button: ${shut.top - bar.top} above, ${bar.right - shut.right} beside`);
	}
	const [progress, tools, views] = ["#progress", ".node-tools", ".node-views"].map((what) => document.querySelector(what)!);
	same("dock left", [progress!, tools!], (b) => b.left);
	same("dock right", [progress!, views!], (b) => b.right);
	return out;
});

/** PMD parts are only placed here, never styled again, and nothing PMD has is made by hand. */
async function pure(page: Page) {
	const pmd = ["src/ts/playground/controls.css", "dist/atom-tokens.css"].map((f) => readFileSync(join(root, "node_modules/pmd-base16", f), "utf8")).join("\n");
	const own = readdirSync(import.meta.dir, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".css")).map((f) => readFileSync(join(import.meta.dir, f), "utf8").replace(/@import[^;]*;/g, "")).join("\n");
	const wrong = () => page.evaluate(([pmd, own]) => {
		const places = /^(position|inset.*|top|left|right|bottom|grid-(area|row|column).*|flex-(grow|shrink|basis)|order|align-self|justify-self|margin.*|z-index|(min-|max-)?width|display|visibility|box-sizing)$/;
		const parts = new Set([...pmd!.matchAll(/\.([a-z][\w-]*)/gi)].map((m) => m[1]!)), names = new Set([...pmd!.matchAll(/--[\w-]+/g)].map((m) => m[0]));
		// Says what a button lies on, and looks like nothing itself.
		parts.delete("on-surface");
		const isPart = (n: Element) => [...n.classList].some((c) => parts.has(c)), sheet = new CSSStyleSheet(), out: string[] = [];
		sheet.replaceSync(own!);
		const read = (rules: CSSRuleList) => {
			for (const rule of rules) {
				if (rule instanceof CSSStyleRule) {
					const styles = [...rule.style], hit = [...document.querySelectorAll(rule.selectorText.replace(/::[\w-]+/g, ""))].some(isPart);
					for (const style of styles) if (names.has(style) || (hit && !places.test(style))) out.push(`${rule.selectorText} sets ${style}`);
				} else if ("cssRules" in rule) read(rule.cssRules as CSSRuleList);
			}
		};
		read(sheet.cssRules);
		for (const n of document.querySelectorAll("[title], details, select, input[type=range], button:not(.button, .dropdown-option, .disclosure, .number-slider-step)")) out.push(`by hand: ${n.outerHTML.slice(0, 90)}`);
		return out;
	}, [pmd, own]);
	assert.deepEqual(await wrong(), []);
	for (const name of ["Songs", "Spectrum"]) await toNode(page, name);
	await toNode(page, "Notes");
	assert.deepEqual(await wrong(), [], "with every node open");
	assert.deepEqual(await changed(page, pmd), [], "parts look the same without the viewer's CSS");
	assert.deepEqual(await crooked(page), [], "edges line up");
	await page.locator("#loop").hover();
	await until("a tooltip shows at once", () => page.locator(".tooltip", { hasText: "Loop the song" }).isVisible());
	if (shots) await page.screenshot({ path: `${shots}/pure.png` });
	await page.locator("#notes header h2").hover();
	await until("a title bar says how to move it after a rest", () => page.locator(".tooltip", { hasText: "Drag to move" }).isVisible());
}

/** The knobs of a track, turned by drag, by number and by keys. */
async function turnKnobs(page: Page) {
	const text = readFileSync(file, "utf8"), now = () => readFileSync(file, "utf8");
	const saved = (what: string, wanted: string) => until(what, async () => now() === wanted && (await page.locator("#strip").getAttribute("aria-busy")) === "false");
	const knob = (group: string, name: string) => page.locator("#sound .card-panel-card", { hasText: group }).locator(".number-slider", { hasText: name });
	const sound = () => page.evaluate(() => performance.getEntriesByType("resource").filter((e) => /\/seconds\//.test(e.name)).length);
	const voice = /^.*voice "fm-ratio".*$/m.exec(text)![0], at = Number(/modIndex=([\d.]+)/.exec(voice)?.[1] ?? 2);
	const turned = (to: number) => text.replace(voice, /modIndex=/.test(voice) ? voice.replace(/modIndex=[\d.]+/, `modIndex=${to}`) : voice.replace(/("fm-ratio"(?: \w+=[\d.]+)*)/, `$1 modIndex=${to}`));
	const index = knob("fm-ratio", "Mod Index").getByRole("spinbutton"), before = await sound();
	assert.equal(Number(await index.inputValue()), at);
	await index.fill("7.5");
	await index.press("Enter");
	await saved("a typed number turns a knob", turned(7.5));
	await until("its sound is asked for", async () => (await sound()) > before);
	if (shots) await page.screenshot({ path: `${shots}/sound.png` });
	await page.locator("#sound header h2").click();
	await page.keyboard.press("Control+z");
	await saved("undo", text);
	await until("the knob goes back too", async () => Number(await index.inputValue()) === at);
	const rail = (await knob("fm-ratio", "Mod Index").locator(".number-slider-track").boundingBox())!, middle = rail.y + rail.height / 2;
	await page.mouse.move(rail.x + 4, middle);
	await page.mouse.down();
	await page.mouse.move(rail.x + rail.width / 2, middle, { steps: 6 });
	await until("a drag that rests is saved meanwhile", async () => now() !== text);
	await page.mouse.move(rail.x + rail.width + 9, middle, { steps: 6 });
	await page.mouse.up();
	await saved("a drag turns it all the way", turned(20));
	await page.keyboard.press("Control+z");
	await saved("one undo for the whole drag", text);
	// By keys: volume is the first knob.
	await page.locator("#sound header h2").click();
	await page.keyboard.press("ArrowDown");
	await page.keyboard.press("ArrowLeft");
	await until("an arrow turns the volume down", async () => /^track "Pluck fm-ratio".* gain=/m.test(now()) && now() !== text && (await page.locator("#strip").getAttribute("aria-busy")) === "false");
	await page.keyboard.press("Control+z");
	await saved("undo the volume", text);
	// The list belongs to the current track.
	await page.locator("#song canvas").click({ position: { x: 40, y: 28 + 28 + 14 } });
	await until("it shows the other track", async () => (await page.locator("#sound header p").innerText()) === "Bass fm-ratio");
}

async function follow(page: Page) {
	const head = () => page.evaluate(() => {
		const { x } = document.querySelector("#notes .playhead")!.getBoundingClientRect(), area = document.querySelector("#notes canvas")!.getBoundingClientRect();
		return (x - area.x - 44) / (area.width - 44);
	});
	const thumb = () => page.locator("#notes .scroll-across i").evaluate((node) => Number.parseFloat((node as HTMLElement).style.left));
	const song = await page.locator("#notes canvas").boundingBox();
	// Zoomed in, so the song is much longer than the view.
	await page.keyboard.press("e");
	for (let i = 0; i < 2; i++) await page.keyboard.press("=");
	await page.locator("#play").click();
	await until("the place stays in the middle", async () => Math.abs((await head()) - 0.5) < 0.02);
	const before = await thumb();
	await page.waitForTimeout(500);
	assert(Math.abs((await head()) - 0.5) < 0.02 && (await thumb()) > before, "and the song moves past it");
	await page.mouse.move(song!.x + 300, song!.y + 200);
	await page.mouse.wheel(-150, 0);
	await page.mouse.wheel(0, 120);
	await page.waitForTimeout(100);
	assert(Math.abs((await head()) - 0.5) < 0.02, "a scroll does not let go of the place");
	await page.locator("#play").click();
	await page.waitForTimeout(900);
	const bar = (await page.locator("#notes .scroll-across").boundingBox())!;
	await page.mouse.move(bar.x + bar.width / 2, bar.y + 8);
	await page.mouse.down();
	await until("a press on the bar jumps there", async () => Math.abs((await thumb()) - 37.5) < 1);
	await page.mouse.move(bar.x, bar.y + 8);
	await page.mouse.up();
	assert.equal(await thumb(), 0, "a drag scrolls to the start");
}

/** The whole sound never comes here, so what is heard is made second by second. */
async function firstPlay(page: Page) {
	await page.locator("#play").click();
	await until("it plays before the whole song is made", async () => !(await page.locator("#place").innerText()).startsWith("bar 1.1"));
	await page.locator("#play").click();
	const waits = await place(page);
	await page.waitForTimeout(300);
	assert.equal(await place(page), waits, "and pauses");
	const dock = (await page.locator(".node-dock").boundingBox())!;
	for (const id of ["#play", "#loop", "#follow"]) {
		const box = (await page.locator(id).boundingBox())!;
		assert(box.x >= dock.x && box.y >= dock.y && box.x + box.width <= dock.x + dock.width && box.y + box.height <= dock.y + dock.height, `${id} is in the dock`);
	}
	await page.keyboard.press("e");
	await panelIs(page, "notes");
	assert.equal(await page.locator("#strip section > .node-bar").count(), 0, "a node has one bar, not two");
	for (const own of [".notes-ghosts", ".notes-glow", "#zooms"]) assert(await page.locator(`#notes header ${own}`).isVisible(), `${own} is in the title bar of the node it changes`);
	await page.keyboard.press("?");
	assert(await page.locator("#keys").isVisible(), "? lists the keys");
	if (shots) await page.screenshot({ path: `${shots}/keys.png` });
	await page.keyboard.press(" ");
	await page.keyboard.press("Escape");
	assert(!(await page.locator("#keys").isVisible()), "Esc closes the list");
}

/** Keys sound on a click while paused, and stay quiet while the song plays. */
async function hearKeys(page: Page) {
	const heard = () => page.evaluate(() => (window as unknown as { starts: number }).starts);
	const notes = (await page.locator("#notes canvas").boundingBox())!;
	await page.mouse.click(notes.x + 10, notes.y + 120);
	await until("a piano key is heard", async () => (await heard()) === 1);
	await page.mouse.click(notes.x + 10, notes.y + 150);
	await until("and the next one", async () => (await heard()) === 2);
	await page.locator("#play").click();
	await until("it plays", async () => !(await page.locator("#place").innerText()).startsWith("bar 1.1"));
	const before = await page.evaluate(() => performance.getEntriesByType("resource").filter((e) => e.name.includes("/notes/")).length);
	await page.mouse.click(notes.x + 10, notes.y + 180);
	await page.waitForTimeout(300);
	assert.equal(await page.evaluate(() => performance.getEntriesByType("resource").filter((e) => e.name.includes("/notes/")).length), before, "keys are quiet while it plays");
}

async function swapFont(page: Page) {
	const font = Buffer.from(createTestSf2()), midi = Buffer.from([...Buffer.from("MThd"), 0, 0, 0, 6, 0, 0, 0, 1, 0, 96, ...Buffer.from("MTrk"), 0, 0, 0, 12, 0, 0x90, 60, 100, 96, 0x80, 60, 0, 0, 0xff, 0x2f, 0]);
	const pick = (...files: [string, Buffer][]) => page.locator(".songs-file").setInputFiles(files.map(([name, buffer]) => ({ name, mimeType: "", buffer })));
	const kdl = () => readFileSync(join(dir, "in/tune.kdl"), "utf8");
	await pick(["new.sf2", font]);
	await until("a read-only song says so", async () => (await page.locator("#problem p").innerText()).includes("read only"));
	await pick(["old.sf2", font], ["tune.mid", midi]);
	await until("the song is open", async () => new URL(page.url()).hash === "#tune" && kdl().includes('path="old.sf2"'));
	await pick(["new.sf2", font]);
	await until("the bank is swapped", async () => kdl().includes('path="new.sf2"'));
	await until("no problem is left", () => page.locator("#problem").isHidden());
	await page.keyboard.press("Control+z");
	await until("undo brings the old one back", async () => kdl().includes('path="old.sf2"'));
	await toNode(page, "Songs");
	const fonts = page.locator(".songs-fonts"), entry = (name: string) => fonts.getByRole("button", { name: new RegExp(`^${name} `) });
	await until("the one this song plays is marked", async () => (await entry("old").innerText()).includes("this song") && (await entry("new").innerText()).includes("new imports"));
	if (shots) await page.screenshot({ path: `${shots}/fonts.png` });
	await entry("old").click();
	await until("one press picks it for new imports", async () => (await entry("old").innerText()).includes("new imports"));
	await page.reload();
	await until("the page is back", async () => (await entry("old").innerText()).includes("new imports"));
	await pick(["later.mid", midi]);
	await until("a later import keeps the chosen SoundFont", async () => new URL(page.url()).hash === "#later" && readFileSync(join(dir, "in/later.kdl"), "utf8").includes('path="old.sf2"'));
}

/** Ticks things in every list, removes them together and brings them back. */
async function cleanUp(page: Page) {
	const font = Buffer.from(createTestSf2()), midi = Buffer.from([...Buffer.from("MThd"), 0, 0, 0, 6, 0, 0, 0, 1, 0, 96, ...Buffer.from("MTrk"), 0, 0, 0, 12, 0, 0x90, 60, 100, 96, 0x80, 60, 0, 0, 0xff, 0x2f, 0]);
	const pick = (...files: [string, Buffer][]) => page.locator(".songs-file").setInputFiles(files.map(([name, buffer]) => ({ name, mimeType: "", buffer })));
	const files = () => readdirSync(join(dir, "in")).filter((f) => f !== "removed").sort().join(), hash = () => new URL(page.url()).hash;
	await pick(["used.sf2", font], ["a.mid", midi]);
	await until("a song is open", async () => hash() === "#a");
	await pick(["spare.sf2", font], ["b.mid", midi]);
	await until("and another", async () => hash() === "#b" && readFileSync(join(dir, "in/b.kdl"), "utf8").includes("spare.sf2"));
	await toNode(page, "Songs");
	const press = (name: string) => page.locator("#songs").getByRole("button", { name, exact: true }).click(), songRow = (name: string) => page.locator(".songs-list").getByRole("button", { name, exact: true });
	const fontRow = (name: string) => page.locator(".songs-fontlist").getByRole("button", { name: new RegExp(`^${name} `) }), lined = () => page.locator(".songs-lined .songs-name").allInnerTexts();
	await press("Queue all");
	await until("all are lined up", async () => (await lined()).length === 4);
	const before = files(), order = (await lined()).join();
	await press("Clean up");
	await until("each SoundFont says who needs it", async () => (await fontRow("used").innerText()).includes("in 1 song"));
	assert(await songRow("b").isDisabled(), "the open song stays");
	assert(await fontRow("used").isDisabled(), "and a SoundFont that is needed");
	await songRow("a").click();
	await until("unless its songs go too", async () => await fontRow("used").isEnabled());
	await press("Tick unused SoundFonts");
	await page.locator(".songs-lined").getByRole("button", { name: "Tick demo-kick", exact: true }).click();
	if (shots) await page.screenshot({ path: `${shots}/clean.png` });
	await press("Remove 3");
	await until("the files are gone", async () => files() === "b.kdl,spare.sf2");
	await until("from the lists too", async () => (await songRow("a").count()) === 0 && (await lined()).join() === "demo-fm4,b");
	assert.equal(hash(), "#b");
	await press("Undo 1 song, 1 SoundFont");
	await until("undo brings them back", async () => files() === before && (await songRow("a").count()) === 1 && (await lined()).join() === order);
	await songRow("demo-kick").click();
	await press("Remove 1");
	await until("a bundled song can go too", async () => (await songRow("demo-kick").count()) === 0 && (await lined()).length === 3);
	assert(readdirSync(dir).includes("demo-kick.kdl"), "but its file stays");
	await press("Undo 1 song");
	await until("and comes back", async () => (await songRow("demo-kick").count()) === 1 && (await lined()).join() === order);
	await press("Tick all in the queue");
	await press("Remove 4");
	await until("the queue is empty", async () => (await lined()).length === 0);
	assert.equal(files(), before, "its songs stay");
	await press("Undo 4 queued songs");
	await until("and the queue comes back", async () => (await lined()).join() === order);
	await press("Done");
	await songRow("a").click();
	await until("a song that came back opens", async () => hash() === "#a");
	await soundReady(page);
	await until("without a problem", () => page.locator("#problem").isHidden());
}

/** How loud the page is right now, as heard after every fade. */
const tapSound = () => {
	const connect = AudioNode.prototype.connect as (this: AudioNode, to: AudioNode) => AudioNode;
	const meters: AnalyserNode[] = [];
	AudioNode.prototype.connect = function (this: AudioNode, to: AudioNode) {
		if (to instanceof AudioDestinationNode) {
			const meter = new AnalyserNode(this.context, { fftSize: 512 });
			connect.call(this, meter);
			meters.push(meter);
		}
		return connect.call(this, to);
	} as typeof AudioNode.prototype.connect;
	const data = new Float32Array(512);
	const level = (m: AnalyserNode) => (m.getFloatTimeDomainData(data), Math.hypot(...data) / Math.sqrt(512));
	// The reverb is connected first.
	Object.assign(window, { reverb: () => level(meters[0]!), loud: () => Math.max(0, ...meters.map((m) => (m.getFloatTimeDomainData(data), Math.hypot(...data) / Math.sqrt(512)))) });
};

async function pausing(page: Page) {
	const loud = () => page.evaluate(() => (window as unknown as { loud(): number }).loud());
	const label = () => page.locator("#play").getAttribute("aria-label");
	await page.locator("#play").click();
	await until("it is heard", async () => (await loud()) > 0.01);
	await page.waitForTimeout(500);
	assert.equal(await page.evaluate(() => (window as unknown as { reverb(): number }).reverb()), 0, "no reverb while it plays");
	const levels = await page.evaluate(async () => {
		const { loud } = window as unknown as { loud(): number }, out: [number, number][] = [];
		const from = performance.now();
		let before = 0;
		for (let i = 0; i < 20; i++) {
			before = Math.max(before, loud());
			await new Promise((done) => setTimeout(done, 10));
		}
		document.querySelector<HTMLElement>("#play")!.click();
		const pressed = performance.now();
		while (performance.now() < pressed + 3000) {
			out.push([Math.round(performance.now() - pressed), loud() / before]);
			await new Promise((done) => setTimeout(done, 5));
		}
		return { out, took: pressed - from };
	});
	const most = (from: number, to: number) => Math.max(...levels.out.filter(([at]) => at >= from && at < to).map(([, level]) => level));
	if (shots) console.log([0, 50, 100, 150, 200, 300, 500, 1000, 1500, 2000, 2700].map((at) => `${at} ms: ${most(at, at + 50).toFixed(3)}`).join(", "));
	assert(most(0, 30) > 0.1, "a pause does not stop dead");
	assert(most(200, 400) > 0.02, "a reverb rings on");
	assert(most(600, 900) < most(200, 400) / 2, "and dies away");
	assert(most(1500, 3000) < 0.005, "until it is silent");
	assert.equal(await label(), "Play");
	const waits = await place(page);
	await page.waitForTimeout(200);
	assert.equal(await place(page), waits, "the place stays where it was paused");
	await page.locator("#play").click();
	await until("it goes on", async () => (await loud()) > 0.01 && (await label()) === "Pause");
	for (let i = 0; i < 3; i++) await page.locator("#play").click();
	await page.waitForTimeout(2800);
	assert.equal(await label(), "Play");
	assert((await loud()) < 0.001, "quick presses end where the last one says");
}

/** One beat with an echo, because the ring has to be longer than a busy machine is late. */
const ECHOES = `gritforge-project version=1 tempo=120
track { voice "fm4"; effect "echo" beats=0.25; pattern length=1920 { note start=0 length=1920 pitch=69; }; }
`;

async function ringing(page: Page) {
	await page.goto(`${new URL(page.url()).origin}/#echoes`);
	// The address is only read when the page opens.
	await page.reload();
	await until("the echoes are open", () => page.evaluate(() => performance.getEntriesByType("resource").some((e) => e.name.includes("/echoes/ending/"))));
	await soundReady(page);
	const loops = () => page.locator("#loop").getAttribute("aria-pressed");
	const loud = () => page.evaluate(() => (window as unknown as { loud(): number }).loud());
	if ((await loops()) === "true") await page.keyboard.press("l");
	assert.equal(await loops(), "false");
	await page.locator("#play").click();
	await until("it is heard", async () => (await loud()) > 0.01);
	const levels = await page.evaluate(async () => {
		const { loud } = window as unknown as { loud(): number }, play = document.querySelector("#play")!, out: [number, number][] = [];
		let ended = 0;
		const from = performance.now();
		while (performance.now() - from < 60_000 && (!ended || performance.now() < ended + 9000)) {
			if (!ended && play.ariaLabel === "Play") ended = performance.now();
			out.push([performance.now(), loud()]);
			await new Promise((done) => setTimeout(done, 5));
		}
		return ended ? out.map(([at, level]): [number, number] => [at - ended, level]) : [];
	});
	assert(levels.length, "the song ends");
	const most = (from: number, to: number) => Math.max(...levels.filter(([at]) => at >= from && at < to).map(([, level]) => level));
	if (shots) console.log([-300, -200, -100, -50, 0, 50, 100, 200, 400, 800, 1600, 3200, 8500].map((at) => `${at} ms: ${most(at, at + 50).toFixed(4)}`).join(", "));
	assert(most(100, 400) > most(-300, -50) * 0.1, "it rings on over the end");
	assert(most(8500, 9000) < 0.001, "and becomes silent");
}

async function touchCanvas(page: Page) {
	assert.equal(await page.locator("#strip").getAttribute("data-canvas"), null, "touch starts with panels");
	await page.locator("#layout").tap();
	const [x, y, width] = (await boxOf(page, "song")) as [number, number, number];
	const session = await page.context().newCDPSession(page);
	const touch = (type: string, points: number[][]) => session.send("Input.dispatchTouchEvent", { type: type as "touchStart", touchPoints: points.map(([x, y], id) => ({ x: x!, y: y!, id })) });
	const bar = y - 14, middle = x + width / 2;
	await touch("touchStart", [[middle, bar]]);
	for (let i = 1; i <= 5; i++) await touch("touchMove", [[middle + i * 8, bar + i * 8]]);
	await touch("touchEnd", []);
	near((await boxOf(page, "song")).slice(0, 2), [x + 40, y + 40], "a finger moves a node by its bar");
	const empty = 30;
	await touch("touchStart", [[middle + 40, bar + 40]]);
	await touch("touchStart", [[middle + 40, bar + 40], [middle + 140, bar + 40]]);
	for (let i = 1; i <= 5; i++) await touch("touchMove", [[middle + 40, bar + 40], [middle + 140 + i * empty, bar + 40]]);
	await touch("touchEnd", []);
	assert((await boxOf(page, "song"))[2]! > width * 1.5, "two fingers zoom the canvas");
}

type Size = { width: number; height: number };
type Setup = [string, Size, (page: Page) => Promise<void>, Size?];
const SETUPS: Setup[] = [
	["keyboard and saving", { width: 1280, height: 720 }, async (page: Page) => { await keyboard(page); await ending(page); await saving(page); }],
	["gamepad", { width: 1280, height: 720 }, gamepad],
	["canvas", { width: 1280, height: 720 }, canvas],
	["canvas drops", { width: 1280, height: 720 }, drops],
	["canvas listening and drops", { width: 1280, height: 720 }, listening],
	["canvas edit notes", { width: 1280, height: 940 }, drawNotes],
	["canvas follow", { width: 1280, height: 720 }, follow],
	["canvas first play", { width: 1280, height: 720 }, firstPlay],
	["canvas edit bends", { width: 1280, height: 720 }, bendNotes],
	["canvas edit pure parts", { width: 1600, height: 900 }, pure],
	["canvas edit knobs", { width: 1280, height: 720 }, turnKnobs],
	["canvas hear keys", { width: 1280, height: 720 }, hearKeys],
	["canvas drops of sound banks", { width: 1280, height: 720 }, swapFont],
	["canvas drops cleaned up", { width: 1280, height: 720 }, cleanUp],
	["pausing", { width: 1280, height: 720 }, pausing],
	["ringing out", { width: 1280, height: 720 }, ringing],
	["touch canvas", { width: 1280, height: 800 }, touchCanvas],
	["touch 360", { width: 360, height: 740 }, touch],
	["touch 320", { width: 320, height: 640 }, touch],
	["touch S23U", { width: 673, height: 1200 }, touch, { width: 673, height: 1443 }],
	["touch S23U sideways", { width: 1385, height: 520 }, touch, { width: 1443, height: 673 }],
	["touch sideways", { width: 740, height: 360 }, touch],
	["edit by keyboard", { width: 1280, height: 720 }, editKeys],
	["touch edit 360", { width: 360, height: 740 }, editing],
	["touch edit S23U sideways", { width: 1385, height: 520 }, editing, { width: 1443, height: 673 }],
];

async function runOne([name, viewport, check, screen]: Setup) {
	if (name === "ringing out") writeFileSync(join(dir, "echoes.kdl"), ECHOES);
	const server = serve([dir], "127.0.0.1", 0, name.includes("edit"), name.includes("drops") ? join(dir, "in") : undefined);
	const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH ?? Bun.which("chromium") ?? undefined });
	try {
		const hasTouch = name.startsWith("touch");
		const page = await browser.newPage({ viewport, screen, hasTouch, isMobile: hasTouch });
		page.setDefaultTimeout(5000);
		const errors: string[] = [];
		page.on("pageerror", (error) => errors.push(error.message));
		if (name === "pausing" || name === "ringing out") await page.addInitScript(tapSound);
		if (name.includes("hear keys")) await page.addInitScript(() => {
			const counted = window as unknown as { starts: number }, start = AudioBufferSourceNode.prototype.start;
			counted.starts = 0;
			AudioBufferSourceNode.prototype.start = function (...when) {
				counted.starts++;
				return start.apply(this, when);
			};
		});
		if (name.includes("first play")) await page.route("**/audio", () => {});
		// The other setups check the panels themselves.
		if (!name.includes("canvas")) await page.addInitScript(() => localStorage.setItem("layout", "panels"));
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
		if (screen) assert(Math.abs((await page.evaluate(() => Math.min(innerWidth, (innerHeight * 673) / 520))) - 480) <= 2, "small text is made bigger");
		await check(page);
		assert.deepEqual(errors, []);
		if (shots) await page.screenshot({ path: `${shots}/${name.replaceAll(" ", "-")}.png` });
		await page.close();
	} finally {
		await browser.close();
		await server.stop();
		rmSync(dir, { recursive: true });
	}
}

/** Each setup gets a process, so no two share a song file, server or browser. */
async function runApart(setups: Setup[]) {
	// The long ones first, so none is left running alone at the end.
	const long = (name: string) => Number(/^touch|bends|ringing|pausing|saving/.test(name));
	const waiting = setups.toSorted(([a], [b]) => long(b) - long(a)), failed: string[] = [];
	const worker = async () => {
		for (let next = waiting.shift(); next; next = waiting.shift()) {
			const [name] = next, start = performance.now();
			const child = Bun.spawn([process.execPath, import.meta.path, name], { stdout: "pipe", stderr: "pipe" });
			const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
			console.log(`${name}: ${code ? "FAILED" : "passed"} in ${((performance.now() - start) / 1000).toFixed(0)} s`);
			if (code) {
				failed.push(name);
				console.error(out + err);
			}
		}
	};
	await Promise.all(Array.from({ length: Number(process.env.JOBS ?? 6) }, worker));
	if (failed.length) console.error(`failed: ${failed.join(", ")}`);
	return failed.length ? 1 : 0;
}

const wanted = process.argv.slice(2).join(" ");
const exact = SETUPS.find(([name]) => name === wanted);
if (exact) {
	await runOne(exact);
	console.log(`${wanted}: passed`);
	process.exit(0);
}
rmSync(dir, { recursive: true });
const some = SETUPS.filter(([name]) => name.includes(wanted));
if (!some.length) console.error(`no setup named "${wanted}", there are: ${SETUPS.map(([name]) => name).join(", ")}`);
process.exit(some.length ? await runApart(some) : 1);
