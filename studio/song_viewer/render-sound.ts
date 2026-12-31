// Purpose: render an opened song the same way for the whole sound and for what rings out after a pause. LLM-built.

import { renderProjectWasmStereo } from "../../src/dsp-wasm.ts";
import type { Project } from "../../src/project.ts";
import { renderProject } from "../../src/render-project.ts";
import type { Song } from "../../src/song-file.ts";

export const RATE = 48000;

export async function renderSound({ stereo, soundfonts, samples }: Song, engine: () => Uint8Array, project: Project) {
	if (stereo) return renderProjectWasmStereo(engine(), project, RATE, soundfonts, 256, samples);
	const mono = renderProject(project, RATE);
	return { left: mono, right: mono };
}
