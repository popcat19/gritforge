// Purpose: the Songs node, which opens a song and lines up the ones to play after it. LLM-built.

import { disclosure } from "pmd-base16/controls";
import { button, icon, iconButton, option, relabel, tip } from "../../node_kit/button.ts";
import type { NodeModule, Picks } from "../../node_kit/node.ts";
import "./songs.css";

export const songs: NodeModule = {
	id: "songs",
	title: "Songs",
	slot: "side",
	extra: true,
	least: { width: 200, height: 120 },
	enter: "open",
	keys: { title: "Songs", rows: [{ keys: "A", does: "Add the picked song to the queue, or take it out", on: { a: "queue" } }] },
	mount(host) {
		const { queue, soundFonts, cleaner } = host, autoplay = host.setting("play-imports", false);
		const make = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string) => Object.assign(document.createElement(tag), { className });
		const stage = make("div", "songs-stage"), files = make("div", "songs-row"), head = make("div", "songs-row");
		const lined = make("ol", "songs-lined"), list = make("ul", "songs-list"), notice = make("p", "songs-notice");
		/** Every group folds the same way, so their titles line up. */
		const group = (title: string, about: string, setting: string, ...contents: HTMLElement[]) => {
			const root = make("div", "songs-group"), body = make("div", ""), inside = make("div", "songs-inside"), open = host.setting(setting, true);
			const { header, setPreview } = disclosure(title, body, { open: open.value, onToggle: (next) => (open.value = next) });
			inside.append(...contents);
			body.append(inside);
			tip(header, about);
			root.append(header, body);
			return { root, setPreview };
		};
		/** PMD rounds the first and last option of a list, and each is alone here. */
		const alone = (made: HTMLElement) => {
			const cell = make("div", "songs-cell");
			made.classList.add("songs-name");
			cell.append(made);
			return cell;
		};
		const input = Object.assign(make("input", "songs-file"), { type: "file", multiple: true, hidden: true });
		const open = button("Open a file", () => input.click());
		const plays = button("Play on import", () => {
			autoplay.value = !autoplay.value;
			host.redraw();
		}, undefined, "Play a song as soon as its file was opened or dropped");
		const shuffle = button("Shuffle", () => queue.shuffle(), undefined, "Play the queue in a mixed order, a new one each round");
		const all = button("Queue all", () => queue.fill()), clear = button("Clear", () => queue.clear(), "Clear the queue");
		// Cleaning up: pressing an entry ticks it, and one button takes all ticked ones away.
		const tools = make("div", "songs-tools songs-row"), about = make("p", "songs-notice"), pool = make("div", "songs-row");
		let cleaning = false;
		const ticked = { queue: new Set<string>(), songs: new Set<string>(), fonts: new Set<string>() };
		/** What can go now. A SoundFont can once every song that needs it is ticked too. */
		function removable(): Picks {
			const { files } = cleaner, songs = (files?.songs ?? []).filter((id) => id !== host.song.id);
			return { queue: [...queue.order], songs, fonts: Object.entries(files?.fonts ?? {}).filter(([, users]) => users.every((id) => ticked.songs.has(id) && songs.includes(id))).map(([name]) => name) };
		}
		function picks(): Picks {
			const can = removable(), of = (kind: keyof Picks) => can[kind].filter((id) => ticked[kind].has(id));
			return { queue: of("queue"), songs: of("songs"), fonts: of("fonts") };
		}
		const tick = (kind: keyof Picks, id: string) => {
			if (!ticked[kind].delete(id)) ticked[kind].add(id);
			host.redraw();
		};
		const tickAll = (kind: keyof Picks) => {
			const can = removable()[kind], all = can.every((id) => ticked[kind].has(id));
			for (const id of can) all ? ticked[kind].delete(id) : ticked[kind].add(id);
			host.redraw();
		};
		const setCleaning = (next: boolean) => {
			cleaning = next;
			for (const set of Object.values(ticked)) set.clear();
			if (next) cleaner.look();
			host.redraw();
		};
		const tidy = button("Clean up", () => setCleaning(!cleaning), undefined, "Tick songs, SoundFonts and queue entries, and remove them together");
		const removal = button("Remove", () => {
			cleaner.remove(picks());
			for (const set of Object.values(ticked)) set.clear();
			host.redraw();
		});
		removal.classList.add("danger");
		const undo = button("Undo", () => cleaner.undo(), undefined, "Bring back what was removed last");
		const allQueued = button("Tick all", () => tickAll("queue"), "Tick all in the queue"), allSongs = button("Tick all", () => tickAll("songs"), "Tick all songs"), allFonts = button("Tick unused", () => tickAll("fonts"), "Tick unused SoundFonts");
		const fontList = make("ul", "songs-fontlist"), fontTools = make("div", "songs-row");
		fontTools.append(allFonts);
		const fonts = group("SoundFont", "Plays the open song and every new MIDI file", "show-soundfonts", fontTools, fontList);
		const waiting = group("Queue", "Plays after this song", "show-queue", head, lined), library = group("Songs", "Every song here", "show-songs", pool, list);
		fonts.root.classList.add("songs-fonts");
		let fontsShown = "";
		function fillFonts() {
			const { all, active, next } = soundFonts, can = cleaning ? removable().fonts : [], users = cleaner.files?.fonts, key = JSON.stringify([all, active, next, cleaning, can, [...ticked.fonts], users]);
			if (key === fontsShown) return;
			fontsShown = key;
			fonts.root.hidden = !all.length;
			fonts.setPreview((active ?? next ?? "").replace(/\.sf2$/, ""));
			fontList.replaceChildren(...all.map(({ name, size }) => {
				const item = document.createElement("li"), needed = users?.[name]?.length, usage = needed === undefined ? "built in" : needed ? `in ${needed} song${needed > 1 ? "s" : ""}` : "unused";
				const marks = cleaning ? usage : [name === active && "this song", name === next && "new imports"].filter(Boolean).join(", ");
				const use = option([name.replace(/\.sf2$/, ""), `${Math.max(1, Math.round(size / 1e6))} MB`, marks].filter(Boolean).join(" · "), () => (cleaning ? tick("fonts", name) : soundFonts.use(name)));
				use.ariaPressed = String(cleaning ? can.includes(name) && ticked.fonts.has(name) : name === (active ?? next));
				use.disabled = cleaning && !can.includes(name);
				item.append(alone(use));
				return item;
			}));
		}
		files.append(open, plays);
		tools.append(tidy, removal, undo);
		pool.append(allSongs);
		head.append(shuffle, all, clear, allQueued);
		stage.append(files, input, tools, about, fonts.root, waiting.root, library.root, notice);
		input.addEventListener("change", () => {
			host.openFiles([...input.files!]);
			input.value = "";
		});
		/** The song that keys would open, which starts as the open one. */
		const untips: (() => void)[] = [];
		let picked = 0, opened = "", shown = "", queued = "", scrolled = "";
		const rows: { id: string; item: HTMLElement; name: HTMLButtonElement; add: HTMLButtonElement; untip(): void }[] = [];
		const pick = (next: number) => {
			picked = Math.max(0, Math.min(host.songs.length - 1, next));
			host.redraw();
		};
		function fill() {
			// From the first song that is another one now.
			const same = rows.findIndex(({ id }, i) => id !== host.songs[i]?.id);
			if (same >= 0) for (const { item, untip } of rows.splice(same)) {
				untip();
				item.remove();
			}
			for (const { id, name } of host.songs.slice(rows.length)) {
				const item = document.createElement("li"), add = iconButton(icon("plus"), () => queue.toggle(id), `Queue ${name}`);
				const row = { id, item, name: option(name, () => (cleaning ? tick("songs", id) : host.openSong(id))), add, untip: tip(add, "Add to the queue, or take it out") };
				item.append(alone(row.name), row.add);
				rows.push(row);
				list.append(item);
			}
		}
		function fillQueue() {
			const key = JSON.stringify([queue.order, host.songs.length, cleaning]);
			if (key === queued) return;
			queued = key;
			for (const untip of untips.splice(0)) untip();
			const names = new Map(host.songs.map(({ id, name }) => [id, name]));
			lined.replaceChildren(...queue.order.map((id) => {
				const item = document.createElement("li"), name = names.get(id) ?? id, play = option(name, () => (cleaning ? tick("queue", id) : queue.play(id)), `${cleaning ? "Tick" : "Play"} ${name}`), out = iconButton(icon("close"), () => queue.toggle(id), `Take ${name} out of the queue`);
				untips.push(tip(out, "Take out of the queue"));
				play.dataset.song = id;
				out.hidden = cleaning;
				item.append(alone(play), out);
				return item;
			}));
		}
		return {
			stage,
			commands: {
				up: () => pick(picked - 1),
				down: () => pick(picked + 1),
				open: () => {
					const song = host.songs[picked];
					if (song) cleaning ? !rows[picked]?.name.disabled && tick("songs", song.id) : host.openSong(song.id);
				},
				queue: () => {
					const song = host.songs[picked];
					if (song) queue.toggle(song.id);
				},
			},
			draw() {
				const { id } = host.song;
				fillFonts();
				if (id !== opened) [opened, picked] = [id, Math.max(0, host.songs.findIndex((s) => s.id === id))];
				const shows = JSON.stringify([id, picked, host.songs.map((s) => s.id), cleaning, cleaner.files, cleaner.last, Object.values(ticked).map((set) => [...set]), host.touch, host.takesFiles, host.notice, autoplay.value, queue.order, queue.shuffled]);
				if (shows === shown) return;
				shown = shows;
				const can = removable(), going = picks(), count = going.queue.length + going.songs.length + going.fonts.length;
				tidy.ariaPressed = String(cleaning);
				relabel(tidy, cleaning ? "Done" : "Clean up");
				removal.hidden = allQueued.hidden = allSongs.hidden = fontTools.hidden = about.hidden = pool.hidden = !cleaning;
				removal.disabled = !count;
				relabel(removal, count ? `Remove ${count}` : "Remove");
				undo.hidden = !cleaner.last;
				relabel(undo, `Undo ${cleaner.last}`);
				about.textContent = host.takesFiles ? "Dropped files move to the folder named removed. Bundled songs only leave this list. The open song and SoundFonts in use stay." : "Only the queue can be cleaned here.";
				allQueued.disabled = !can.queue.length;
				allSongs.disabled = !can.songs.length;
				allFonts.disabled = !can.fonts.length;
				files.hidden = !host.takesFiles || cleaning;
				plays.ariaPressed = String(autoplay.value);
				notice.hidden = !host.notice;
				notice.textContent = host.notice;
				fill();
				fillQueue();
				const many = (n: number) => `${n} song${n === 1 ? "" : "s"}`;
				waiting.setPreview(queue.order.length ? many(queue.order.length) : "Empty");
				library.setPreview(many(host.songs.length));
				shuffle.ariaPressed = String(queue.shuffled);
				shuffle.hidden = cleaning;
				clear.hidden = cleaning || !queue.order.length;
				all.hidden = cleaning || queue.order.length >= host.songs.length;
				for (const play of lined.querySelectorAll<HTMLElement>(".songs-name")) play.ariaPressed = String(cleaning ? ticked.queue.has(play.dataset.song!) : play.dataset.song === id);
				rows.forEach(({ name, add }, i) => {
					const song = host.songs[i]!;
					name.toggleAttribute("data-gamepad-focus", i === picked && !host.touch);
					name.ariaPressed = String(cleaning ? going.songs.includes(song.id) : song.id === id);
					name.disabled = cleaning && !can.songs.includes(song.id);
					add.hidden = cleaning;
					const isIn = String(queue.order.includes(song.id));
					if (add.ariaPressed !== isIn) add.replaceChildren(icon(isIn === "true" ? "check" : "plus"));
					add.ariaPressed = isIn;
					const now = `${id}/${picked}`;
					if (i !== picked || scrolled === now) return;
					scrolled = now;
					// scrollIntoView would drag the page along too.
					const top = name.offsetTop, bottom = top + name.offsetHeight;
					stage.scrollTop = Math.max(bottom - stage.clientHeight, Math.min(stage.scrollTop, top));
				});
			},
			hints: () => ["A queue"],
		};
	},
};
