// Purpose: convert musical ticks and seconds for scheduling. LLM-built.

export const PPQ = 960;

export function ticksToSeconds(ticks: number, ppq: number, bpm: number): number {
	return (ticks / ppq) * (60 / bpm);
}

export function secondsToSample(seconds: number, sampleRate: number): number {
	return seconds * sampleRate;
}
