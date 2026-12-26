// Purpose: loop a song and swap in an edited version without stopping or clicking. LLM-built.

export type LiveSong = {
	totalSamples: number;
	tempo: number;
	/** Samples `start..start + frames`. The arrays may be reused by the next call. */
	render: (start: number, frames: number) => { left: Float32Array; right: Float32Array };
};

type Playing = { song: LiveSong; at: number };

const SWAP_SECONDS = 0.02;
// The loop cuts note tails, so the last moment fades out.
const SEAM_SECONDS = 0.005;

/** The same musical moment in another version of the song, whose tempo or length may differ. */
export function sameMoment(at: number, from: LiveSong, to: LiveSong): number {
	return to.totalSamples > 0 ? Math.round((at * from.tempo) / to.tempo) % to.totalSamples : 0;
}

export function createLivePlayer(sampleRate: number) {
	const swapFrames = Math.round(SWAP_SECONDS * sampleRate);
	const seamFrames = Math.round(SEAM_SECONDS * sampleRate);
	let now: Playing | undefined;
	let old: Playing | undefined;
	let swapped = swapFrames;

	function mix(out: Float32Array, playing: Playing, gain: (frame: number) => number) {
		const { totalSamples, render } = playing.song;
		const frames = out.length / 2;
		let done = 0;
		while (totalSamples > 0 && done < frames) {
			const count = Math.min(frames - done, totalSamples - playing.at);
			const { left, right } = render(playing.at, count);
			for (let i = 0; i < count; i++) {
				const g = gain(done + i) * Math.min(1, (totalSamples - playing.at - i) / seamFrames);
				out[2 * (done + i)]! += left[i]! * g;
				out[2 * (done + i) + 1]! += right[i]! * g;
			}
			done += count;
			playing.at = (playing.at + count) % totalSamples;
		}
	}

	return {
		/** Seconds into the loop. */
		get seconds() {
			return (now?.at ?? 0) / sampleRate;
		},
		/** Where `next` would start if it were swapped in now. */
		startOf(next: LiveSong) {
			return now ? sameMoment(now.at, now.song, next) : 0;
		},
		swap(next: LiveSong) {
			const at = this.startOf(next);
			old = now;
			swapped = 0;
			now = { song: next, at };
		},
		/** Fills interleaved stereo frames. Silent until the first `swap`. */
		fill(out: Float32Array) {
			out.fill(0);
			if (!now) return;
			const fade = (frame: number) => Math.min(1, (swapped + frame + 1) / swapFrames);
			if (old) mix(out, old, (frame) => 1 - fade(frame));
			mix(out, now, old ? fade : () => 1);
			swapped += out.length / 2;
			if (swapped >= swapFrames) old = undefined;
		},
	};
}
