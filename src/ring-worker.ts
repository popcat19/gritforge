// Purpose: apply the ring knobs of a recording on a second thread, so a playing song does not stop.

import { prepareRecording, type RingKnobs, type Stereo } from "./ring-split.ts";

export type RingJob = { job: number; sound: number; recording?: Stereo; knobs: RingKnobs; rate: number };
export type RingAnswer = { job: number; result?: Stereo; error?: string };

declare const self: Worker;
const recordings = new Map<number, Stereo>();

self.onmessage = ({ data }: MessageEvent<RingJob>) => {
	const { job, sound, recording, knobs, rate } = data;
	try {
		if (recording) recordings.set(sound, recording);
		self.postMessage({ job, result: prepareRecording(recordings.get(sound)!, knobs, rate) } satisfies RingAnswer);
	} catch (error) {
		self.postMessage({ job, error: (error as Error).message } satisfies RingAnswer);
	}
};
