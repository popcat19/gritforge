// Purpose: get the recordings of a song ready on a second thread before the engine asks for them.

import type { SampleMap } from "./dsp-wasm.ts";
import { findVoiceModule } from "./modules/registry.ts";
import { resolve } from "./modules/voice-module.ts";
import type { Project } from "./project.ts";
import { isPrepared, keepPrepared, type RingKnobs, type Stereo } from "./ring-split.ts";
import type { RingAnswer, RingJob } from "./ring-worker.ts";

let worker: Worker | undefined;
let jobs = 0;
const waiting = new Map<number, (answer: RingAnswer) => void>();
let sent = new WeakMap<Stereo, number>();

function ask(recording: Stereo, knobs: RingKnobs, rate: number): Promise<Stereo> {
	if (!worker) {
		worker = new Worker(new URL("./ring-worker.ts", import.meta.url));
		// Browser types hide this Bun method. It lets the program end while the worker is idle.
		(worker as unknown as { unref(): void }).unref();
		worker.onmessage = ({ data }: MessageEvent<RingAnswer>) => {
			waiting.get(data.job)?.(data);
			waiting.delete(data.job);
		};
		worker.onerror = ({ message }) => {
			for (const [job, done] of waiting) done({ job, error: message });
			waiting.clear();
			worker = undefined;
			sent = new WeakMap();
		};
	}
	const job = ++jobs, sound = sent.get(recording) ?? job;
	const message: RingJob = { job, sound, knobs, rate, ...(!sent.has(recording) && { recording }) };
	sent.set(recording, sound);
	return new Promise((done, fail) => {
		waiting.set(job, ({ result, error }) => (result ? done(result) : fail(new Error(error))));
		worker!.postMessage(message);
	});
}

export async function prepareRecordings(p: Project, samples: SampleMap, rate: number): Promise<void> {
	const module = findVoiceModule("slices");
	for (const { voice, sample } of p.tracks) {
		const recording = sample === undefined ? undefined : samples[sample];
		if (!module || voice.moduleId !== module.id || !recording) continue;
		const knobs = resolve(module, voice.params) as RingKnobs;
		if (!isPrepared(recording, knobs, rate)) keepPrepared(recording, knobs, rate, await ask(recording, knobs, rate));
	}
}
