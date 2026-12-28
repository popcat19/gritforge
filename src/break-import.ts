// Purpose: turn a drum loop into a song that plays its slices in order, ready to rearrange.

import { PPQ } from "./kernel.ts";
import type { Project } from "./project.ts";

/** Loops are taken to last 1, 2, 4 or more whole bars at 90 to 180 BPM. Each beat gets two slices. */
export function importBreak(path: string, seconds: number): Project {
	if (!(seconds >= 0.5)) throw new RangeError("the recording is too short for a loop");
	let beats = 4;
	while ((beats * 60) / seconds < 90) beats *= 2;
	// Rounded up, so notes land a hair early like the slice edges in dsp/src/sampler.rs.
	const tempo = Math.ceil(((beats * 60) / seconds) * 1e4 - 1e-6) / 1e4, slices = 2 * beats;
	if (tempo > 180) throw new RangeError("the recording is shorter than one bar at 180 BPM");
	if (slices > 256) throw new RangeError("the recording is too long for a loop, cut out a few bars first");
	const length = PPQ / 2;
	const notes = Array.from({ length: slices }, (_, i) => ({ start: i * length, length, pitch: i }));
	return {
		format: "gritforge-project",
		version: 1,
		tempo,
		samples: { break: { path, slices } },
		tracks: [{ name: "break", sample: "break", voice: { moduleId: "slices", params: { tune: 0, ring: 1, body: 1 } }, pattern: { length: slices * length, notes } }],
	};
}
