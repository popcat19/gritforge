// Purpose: the Songs node, which lists the songs and opens one. LLM-built.

import { button } from "../../node_kit/button.ts";
import type { NodeModule } from "../../node_kit/node.ts";
import "./songs.css";

export const songs: NodeModule = {
	id: "songs",
	title: "Songs",
	slot: "side",
	extra: true,
	least: { width: 160, height: 120 },
	enter: "open",
	mount(host) {
		const stage = document.createElement("div"), list = document.createElement("ul"), notice = document.createElement("p");
		const input = Object.assign(document.createElement("input"), { className: "songs-file", type: "file", multiple: true, hidden: true });
		const add = button("Open a file", () => input.click());
		stage.className = "songs-stage";
		add.classList.add("songs-add");
		list.className = "songs-list";
		notice.className = "songs-notice";
		stage.append(add, input, list, notice);
		input.addEventListener("change", () => {
			host.openFiles([...input.files!]);
			input.value = "";
		});
		/** The song that keys would open, which starts as the open one. */
		let picked = 0, opened = "", shown = "";
		const pick = (next: number) => {
			picked = Math.max(0, Math.min(host.songs.length - 1, next));
			host.redraw();
		};
		function fill() {
			const items = host.songs.slice(list.childElementCount).map(({ id, name }) => {
				const item = document.createElement("li");
				item.append(button(name, () => host.openSong(id)));
				return item;
			});
			list.append(...items);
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
			},
			draw() {
				const { id } = host.song;
				if (id !== opened) [opened, picked] = [id, Math.max(0, host.songs.findIndex((s) => s.id === id))];
				const shows = [id, picked, host.songs.length, host.touch, host.takesFiles, host.notice].join("\n");
				if (shows === shown) return;
				shown = shows;
				add.hidden = !host.takesFiles;
				notice.hidden = !host.notice;
				notice.textContent = host.notice;
				fill();
				[...list.querySelectorAll("button")].forEach((made, i) => {
					made.toggleAttribute("data-gamepad-focus", i === picked && !host.touch);
					made.ariaPressed = String(host.songs[i]!.id === id);
					if (i !== picked) return;
					// scrollIntoView would drag the page along too.
					const top = made.offsetTop, bottom = top + made.offsetHeight;
					stage.scrollTop = Math.max(bottom - stage.clientHeight, Math.min(stage.scrollTop, top));
				});
			},
		};
	},
};
