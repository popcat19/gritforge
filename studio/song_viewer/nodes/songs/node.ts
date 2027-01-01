// Purpose: the Songs node, which opens a song and lines up the ones to play after it. LLM-built.

import { disclosure } from "pmd-base16/controls";
import { button, icon, iconButton, option, tip } from "../../node_kit/button.ts";
import type { NodeModule } from "../../node_kit/node.ts";
import "./songs.css";

export const songs: NodeModule = {
	id: "songs",
	title: "Songs",
	slot: "side",
	extra: true,
	least: { width: 160, height: 120 },
	enter: "open",
	keys: { title: "Songs", rows: [{ keys: "A", does: "Add the picked song to the queue, or take it out", on: { a: "queue" } }] },
	mount(host) {
		const { queue, soundFonts } = host, autoplay = host.setting("play-imports", false);
		const make = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string) => Object.assign(document.createElement(tag), { className });
		const stage = make("div", "songs-stage"), files = make("div", "songs-row"), waiting = make("div", "songs-queue"), head = make("div", "songs-row");
		const lined = make("ol", "songs-lined"), list = make("ul", "songs-list"), notice = make("p", "songs-notice"), heading = make("h3", "");
		heading.dataset.textRole = "heading";
		const input = Object.assign(make("input", "songs-file"), { type: "file", multiple: true, hidden: true });
		const open = button("Open a file", () => input.click());
		const plays = button("Play on import", () => {
			autoplay.value = !autoplay.value;
			host.redraw();
		}, undefined, "Play a song as soon as its file was opened or dropped");
		const shuffle = button("Shuffle", () => queue.shuffle(), undefined, "Play the queue in a mixed order, a new one each round");
		const all = button("Queue all", () => queue.fill()), clear = button("Clear", () => queue.clear(), "Clear the queue");
		const fonts = make("div", "songs-fonts"), fontList = make("ul", "songs-fontlist"), unfolded = host.setting("show-soundfonts", true);
		const body = make("div", "");
		body.append(fontList);
		const fold = disclosure("SoundFont", body, { open: unfolded.value, onToggle: (next) => (unfolded.value = next) });
		tip(fold.header, "Plays the open song and every new MIDI file");
		fonts.append(fold.header, body);
		let fontsShown = "";
		function fillFonts() {
			const { all, active, next } = soundFonts, key = JSON.stringify([all, active, next]);
			if (key === fontsShown) return;
			fontsShown = key;
			fonts.hidden = !all.length;
			fold.setPreview((active ?? next ?? "").replace(/\.sf2$/, ""));
			fontList.replaceChildren(...all.map(({ name, size }) => {
				const item = document.createElement("li"), marks = [name === active && "this song", name === next && "new imports"].filter(Boolean).join(", ");
				const use = option([name.replace(/\.sf2$/, ""), `${Math.max(1, Math.round(size / 1e6))} MB`, marks].filter(Boolean).join(" · "), () => soundFonts.use(name));
				use.classList.add("songs-name");
				use.ariaPressed = String(name === (active ?? next));
				item.append(use);
				return item;
			}));
		}
		files.append(open, plays);
		head.append(heading, shuffle, all, clear);
		waiting.append(head, lined);
		stage.append(files, input, fonts, waiting, list, notice);
		input.addEventListener("change", () => {
			host.openFiles([...input.files!]);
			input.value = "";
		});
		/** The song that keys would open, which starts as the open one. */
		const untips: (() => void)[] = [];
		let picked = 0, opened = "", shown = "", queued = "";
		const rows: { name: HTMLButtonElement; add: HTMLButtonElement }[] = [];
		const pick = (next: number) => {
			picked = Math.max(0, Math.min(host.songs.length - 1, next));
			host.redraw();
		};
		function fill() {
			for (const { id, name } of host.songs.slice(rows.length)) {
				const item = document.createElement("li"), row = { name: option(name, () => host.openSong(id)), add: iconButton(icon("plus"), () => queue.toggle(id), `Queue ${name}`, "Add to the queue, or take it out") };
				row.name.classList.add("songs-name");
				item.append(row.name, row.add);
				rows.push(row);
				list.append(item);
			}
		}
		function fillQueue() {
			const key = JSON.stringify([queue.order, host.songs.length]);
			if (key === queued) return;
			queued = key;
			for (const untip of untips.splice(0)) untip();
			const names = new Map(host.songs.map(({ id, name }) => [id, name]));
			lined.replaceChildren(...queue.order.map((id) => {
				const item = document.createElement("li"), name = names.get(id) ?? id, play = option(name, () => queue.play(id), `Play ${name}`), out = iconButton(icon("close"), () => queue.toggle(id), `Take ${name} out of the queue`);
				untips.push(tip(out, "Take out of the queue"));
				play.classList.add("songs-name");
				play.dataset.song = id;
				item.append(play, out);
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
					if (song) host.openSong(song.id);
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
				const shows = JSON.stringify([id, picked, host.songs.length, host.touch, host.takesFiles, host.notice, autoplay.value, queue.order, queue.shuffled]);
				if (shows === shown) return;
				shown = shows;
				files.hidden = !host.takesFiles;
				plays.ariaPressed = String(autoplay.value);
				notice.hidden = !host.notice;
				notice.textContent = host.notice;
				fill();
				fillQueue();
				heading.textContent = queue.order.length ? `Queue · ${queue.order.length}` : "Queue";
				shuffle.ariaPressed = String(queue.shuffled);
				clear.hidden = !queue.order.length;
				all.hidden = queue.order.length >= host.songs.length;
				for (const play of lined.querySelectorAll<HTMLElement>(".songs-name")) play.ariaPressed = String(play.dataset.song === id);
				rows.forEach(({ name, add }, i) => {
					const song = host.songs[i]!;
					name.toggleAttribute("data-gamepad-focus", i === picked && !host.touch);
					name.ariaPressed = String(song.id === id);
					const isIn = String(queue.order.includes(song.id));
					if (add.ariaPressed !== isIn) add.replaceChildren(icon(isIn === "true" ? "check" : "plus"));
					add.ariaPressed = isIn;
					if (i !== picked) return;
					// scrollIntoView would drag the page along too.
					const top = name.offsetTop, bottom = top + name.offsetHeight;
					stage.scrollTop = Math.max(bottom - stage.clientHeight, Math.min(stage.scrollTop, top));
				});
			},
			hints: () => ["A queue"],
		};
	},
};
