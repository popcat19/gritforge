// Purpose: the Spectrum node, which shows how loud each pitch is through the song. LLM-built.

import { PPQ } from "../../../../src/kernel.ts";
import type { NodeModule } from "../../node_kit/node.ts";
import { noteArea } from "../../node_kit/paint.ts";
import { createTimeline } from "../../node_kit/timeline.ts";
import { drawSpectrum, SPLIT } from "./draw.ts";

export const spectrum: NodeModule = {
	id: "spectrum",
	title: "Spectrum",
	slot: "end",
	extra: true,
	least: { width: 240, height: 120 },
	mount(host) {
		const { song, near } = host;
		const timeline = createTimeline(host, {
			name: "spectrum",
			span: near,
			area: noteArea,
			keys: true,
			rows: (_, room) => ({ usual: room, most: 4 }),
			share: SPLIT,
			paint: (canvas, down) => drawSpectrum(canvas, near, song.sound, host.seconds, song.tick, down),
			ready: () => !!song.sound,
		});
		const { stage, draw, time, stick, step, fit } = timeline;
		return { stage, draw, time, stick, fit, commands: { ...timeline.commands, left: () => step(-1, PPQ), right: () => step(1, PPQ) }, about: () => "whole song, low to high" };
	},
};
