// Purpose: play a song second by second while the rest is still being made. Works like an audio element. LLM-built.

export const START_RATE = 48000;
/** Seconds kept ready ahead, seconds kept behind, and how long a missing one is waited for before asking again. */
const AHEAD = 4, KEPT = 8, AGAIN_MS = 1000;

type Played = { from: number; at: number; length: number; source: AudioBufferSourceNode; /** It ends with the song. */ last: boolean };

/** Interleaved 16-bit stereo. */
export function readSecond(bytes: ArrayBuffer): AudioBuffer {
	const pairs = new Int16Array(bytes), sound = new AudioBuffer({ numberOfChannels: 2, length: pairs.length / 2, sampleRate: START_RATE });
	for (let ear = 0; ear < 2; ear++) {
		const data = sound.getChannelData(ear);
		for (let i = 0; i < data.length; i++) data[i] = pairs[2 * i + ear]! / 32768;
	}
	return sound;
}

/** `fetchSecond` gives nothing when a second cannot be made now. */
export function createStream(length: number, fetchSecond: (second: number) => Promise<ArrayBuffer | undefined>, changed: () => void, ended: () => void) {
	// Rounded to whole samples first, or a length like 120.00000000000001 waits for a second that is never made.
	const count = Math.max(1, Math.ceil(Math.round(length * START_RATE) / START_RATE)), sounds = new Map<number, Promise<AudioBuffer | undefined>>();
	let context: AudioContext | undefined, output: GainNode | undefined;
	let paused = true, position = 0, turn = 0, played: Played[] = [], stopWaiting = () => {};

	const get = (second: number) => {
		let sound = sounds.get(second);
		if (!sound) {
			sound = fetchSecond(second).then((bytes) => bytes && readSecond(bytes), () => undefined);
			sounds.set(second, sound);
			sound.then((made) => made || sounds.delete(second));
		}
		return sound;
	};
	const trim = (second: number) => {
		for (const other of sounds.keys()) if (other > 1 && (other < second - KEPT || other > second + 2 * AHEAD)) sounds.delete(other);
	};
	const now = () => {
		if (paused || !context) return position;
		const heard = played.findLast(({ at }) => at <= context!.currentTime);
		return heard ? heard.from + Math.min(heard.length, context.currentTime - heard.at) : position;
	};
	function silence() {
		for (const { source } of played) source.stop();
		played = [];
	}
	/** `follow` is the place in the sound this one takes over from, which moves on while this one is made. */
	async function run(mine: number, started: () => void, follow?: () => number) {
		const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
		let next = 0, offset = 0, end = 0, first = true;
		for (;;) {
			if (first) {
				position = Math.max(0, Math.min(follow?.() ?? position, length));
				next = Math.min(count - 1, Math.floor(position));
				offset = position - next;
			}
			const sound = await get(next);
			if (mine !== turn) return;
			if (!sound) {
				await wait(AGAIN_MS);
				if (mine !== turn) return;
				continue;
			}
			if (first && follow && Math.floor(follow()) !== next) continue;
			if (first && follow) offset = Math.max(0, follow() - next);
			const at = Math.max(end, context!.currentTime + (first ? 0 : 0.005));
			const source = new AudioBufferSourceNode(context!, { buffer: sound }), rest = Math.max(0, sound.duration - offset);
			source.connect(output!);
			source.start(at, offset);
			played = [...played.filter((p) => p.at + p.length > context!.currentTime - 1), { from: next + offset, at, length: rest, source, last: next === count - 1 }];
			end = at + rest;
			offset = 0;
			if (first) {
				first = false;
				started();
			}
			trim(next);
			if (++next >= count) {
				if (stream.loop) next = 0;
				else {
					// Timers run a little early, and stopping then would cut the last moment.
					while (context!.currentTime < end) {
						await wait((end - context!.currentTime) * 1000 + 1);
						if (mine !== turn) return;
					}
					stream.pause();
					return ended();
				}
			}
			for (let i = 0; i < AHEAD; i++) if (next + i < count) get(next + i);
			while (end - context!.currentTime > AHEAD) {
				await wait(200);
				if (mine !== turn) return;
			}
		}
	}
	const stream = {
		/** Seconds. */
		length,
		loop: true,
		get paused() {
			return paused;
		},
		get currentTime() {
			return now();
		},
		/** When the song next ends, on the clock of its context. Known once its last second is lined up. */
		get endsAt(): number | undefined {
			const last = played.find((p) => p.last && p.at + p.length > (context?.currentTime ?? Infinity));
			return last && last.at + last.length;
		},
		set currentTime(at: number) {
			position = at;
			const second = Math.min(count - 1, Math.floor(at));
			get(second);
			if (second + 1 < count) get(second + 1);
			if (paused) return;
			silence();
			turn++;
			run(turn, () => stopWaiting());
		},
		connect(to: AudioContext): AudioNode {
			context = to;
			return (output ??= new GainNode(to));
		},
		/** Done once it is heard, or once it was paused before that. */
		play(follow?: () => number): Promise<void> {
			paused = false;
			silence();
			turn++;
			changed();
			return new Promise((done) => {
				stopWaiting = done;
				run(turn, done, follow);
			});
		},
		pause() {
			if (paused) return;
			position = now();
			paused = true;
			turn++;
			silence();
			stopWaiting();
			changed();
		},
	};
	return stream;
}
export type SongStream = ReturnType<typeof createStream>;
