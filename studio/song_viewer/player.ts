// Purpose: play a song's sound, let it ring out over its end, and on pause stop it and let a reverb of its last moments ring on. LLM-built.

import { readSecond, type SongStream, START_RATE } from "./song-stream.ts";

/** Seconds for the sound to fall to a third. A swap or a pause only hides the seam. */
const LEAVE = 0.09, SWAP = 0.012, START = 0.004;
/** After this many of those it is 60 dB down. */
const GONE = 7;
/** Seconds until the reverb is 60 dB down, and its level. Short and quiet: a small space, not a hall. */
const RING = 1.2, WET = 0.65;

/** A room as decaying noise, different in each ear. Highs die first, as they do in air. */
function makeRoom(context: BaseAudioContext): AudioBuffer {
	const rate = context.sampleRate, sound = new AudioBuffer({ numberOfChannels: 2, length: Math.ceil(RING * rate), sampleRate: rate });
	for (let ear = 0; ear < 2; ear++) {
		const data = sound.getChannelData(ear);
		let low = 0;
		for (let i = 0; i < data.length; i++) {
			const t = i / data.length;
			low += (0.6 * (1 - t) ** 2 + 0.05) * (Math.random() * 2 - 1 - low);
			data[i] = low * 10 ** (-3 * t);
		}
	}
	return sound;
}

/** Seconds before the end at which its ring is lined up, and milliseconds between looks at how far that is. */
const LEAD = 0.5, LOOK_MS = 150;

type Deck = { element: HTMLAudioElement | SongStream; url?: string; /** The finished sound, for when a stream next stops or jumps. A swap while it is heard could stutter. */ whole?: Blob; /** It starts where it is, not where the one before it was. */ jumped?: true; gain?: GainNode; fading?: number; /** Where a paused song waits, in seconds. */ held?: number };

/** When the deck next reaches its end, on the clock of `context`. `length` is the song's, because a compressed file claims a little more. */
function endOf({ element }: Deck, context: AudioContext, length: number): number | undefined {
	if (!(element instanceof HTMLMediaElement)) return element.endsAt;
	const left = Math.min(element.duration, length) - element.currentTime;
	return left > 0 ? context.currentTime + left : undefined;
}

export function createPlayer(changed: () => void, ended: () => void) {
	let context: AudioContext | undefined, deck: Deck | undefined, loop = true;
	/** Still heard until the sound that replaces it starts. */
	let leaving: Deck | undefined;
	/** How much of the room is heard. It always listens, so on a pause it already rings with the last moments. */
	let room: GainNode | undefined, listener: ConvolverNode | undefined;
	const leave = (time: number) => {
		if (leaving) drop(leaving, time);
		leaving = undefined;
	};

	type Single = { source: AudioBufferSourceNode; gain: GainNode };
	function quiet(sound: Single | undefined, time: number) {
		if (!sound || !context) return;
		glide(sound.gain, 0, time);
		sound.source.stop(context.currentTime + time * GONE);
	}
	/** One note heard on its own. */
	let single: Single | undefined;
	function hush() {
		quiet(single, SWAP);
		single = undefined;
	}

	/** What rings after the song's end, and the song's length. */
	let ending: AudioBuffer | undefined, length = Infinity;
	/** The ring that was lined up last, perhaps still to start, and the end it belongs to. */
	let ring: (Single & { at: number }) | undefined, looking: number | undefined;
	function unring(time: number) {
		clearInterval(looking);
		quiet(ring, time);
		ring = undefined;
	}
	function forget() {
		unring(SWAP);
		ending = undefined;
	}
	/** Lines up the ring when the end is near. It lies over the next round, or over silence when the song stops. */
	function look() {
		if (!deck || !context || player.paused) return clearInterval(looking);
		const at = ending && endOf(deck, context, length);
		// The end that was already taken care of is a little off when it is asked for again.
		if (!at || at - context.currentTime > LEAD || (ring && at - ring.at < Math.min(length, LEAD) / 2)) return;
		const source = new AudioBufferSourceNode(context, { buffer: ending }), exact = !(deck.element instanceof HTMLMediaElement);
		const gain = new GainNode(context, { gain: exact ? 1 : 0 });
		// Nobody knows a file's end to the sample, and a ring that starts beside it would click.
		if (!exact) gain.gain.setValueAtTime(0, at).linearRampToValueAtTime(1, at + START);
		source.connect(gain).connect(context.destination);
		gain.connect(listener!);
		source.start(at);
		ring = { source, gain, at };
	}
	function startLooking() {
		clearInterval(looking);
		looking = window.setInterval(look, LOOK_MS);
		look();
	}

	/** Starting the speakers takes a moment, and browsers only allow it once the page was used. */
	function wake() {
		context ??= new AudioContext({ latencyHint: "interactive", sampleRate: START_RATE });
		context.resume().catch(() => {});
		if (!room) {
			room = new GainNode(context, { gain: 0 });
			listener = new ConvolverNode(context, { buffer: makeRoom(context) });
			listener.connect(room).connect(context.destination);
		}
		return context;
	}
	function connect(d: Deck): GainNode {
		const context = wake();
		if (!d.gain) {
			d.gain = context.createGain();
			d.gain.gain.value = 0;
			const from = d.element instanceof HTMLMediaElement ? context.createMediaElementSource(d.element) : d.element.connect(context);
			from.connect(d.gain).connect(context.destination);
			d.gain.connect(listener!);
		}
		return d.gain;
	}
	function glide(node: GainNode | undefined, to: number, time: number) {
		if (!node || !context) return;
		const { gain } = node, now = context.currentTime, from = gain.value;
		gain.cancelScheduledValues(now);
		gain.setValueAtTime(from, now);
		gain.setTargetAtTime(to, now, time);
	}
	function fadeOut(d: Deck, time: number, done: () => void) {
		glide(d.gain, 0, time);
		clearTimeout(d.fading);
		d.fading = window.setTimeout(done, time * GONE * 1000);
	}
	function drop(d: Deck, time: number) {
		const gone = () => {
			d.element.pause();
			d.gain?.disconnect();
			if (d.url) URL.revokeObjectURL(d.url);
		};
		if (d.element.paused) gone();
		else fadeOut(d, time, gone);
	}

	function settle(d: Deck, time: number) {
		fadeOut(d, time, () => {
			d.element.pause();
			d.element.currentTime = d.held ?? d.element.currentTime;
			d.held = undefined;
			finish(d);
		});
	}
	function put(next: Deck, at: number) {
		leave(SWAP);
		if (deck && !player.paused) leaving = deck;
		else if (deck) drop(deck, SWAP);
		next.element.loop = loop;
		next.element.currentTime = at;
		deck = next;
	}
	function file(sound: Blob): Deck {
		const url = URL.createObjectURL(sound), element = new Audio(url), next: Deck = { element, url };
		for (const event of ["play", "pause", "seeked"]) element.addEventListener(event, changed);
		element.addEventListener("ended", () => deck === next && next.held === undefined && ended());
		return next;
	}
	/** A stream that stopped makes way for the finished sound. */
	function finish(d: Deck) {
		if (d === deck && d.whole && d.element.paused) put(file(d.whole), d.element.currentTime);
	}
	const player = {
		wake,
		get ready() {
			return !!deck;
		},
		/** True from the moment of the pause, before the sound has faded. */
		get paused() {
			return !deck || deck.held !== undefined || deck.element.paused;
		},
		get time() {
			return deck?.held ?? deck?.element.currentTime ?? 0;
		},
		get loop() {
			return loop;
		},
		set loop(next: boolean) {
			loop = next;
			if (deck) deck.element.loop = next;
		},
		/** Replaces the sound. The old one plays on until the new one starts. */
		load(sound: Blob, at: number) {
			forget();
			length = Infinity;
			put(file(sound), at);
		},
		/** Like `load`, for a sound that is still being made. */
		stream(element: SongStream, at: number) {
			forget();
			length = element.length;
			put({ element }, at);
		},
		/** The finished sound of the stream that was loaded last. */
		complete(sound: Blob) {
			if (!deck) return;
			deck.whole = sound;
			if (deck.held === undefined) finish(deck);
		},
		/** What rings after the end of the song that was loaded last, as bytes like those of a second. */
		ending(bytes: ArrayBuffer) {
			ending = bytes.byteLength ? readSecond(bytes) : undefined;
		},
		/** Plays one note over the paused song, in place of the one before. */
		note(bytes: ArrayBuffer) {
			const context = wake();
			hush();
			const source = new AudioBufferSourceNode(context, { buffer: readSecond(bytes) }), gain = new GainNode(context);
			source.connect(gain).connect(context.destination);
			source.start();
			single = { source, gain };
		},
		/** `ringOut` leaves what rings after the end of a song that is over. */
		unload(ringOut = false) {
			if (ringOut) {
				clearInterval(looking);
				ring = undefined;
			}
			forget();
			leave(LEAVE);
			if (deck) drop(deck, LEAVE);
			deck = undefined;
		},
		seek(at: number) {
			if (!deck) return;
			// A song that ended goes back to its start by itself, and rings on.
			if (!this.paused || at > 0) unring(SWAP);
			if (deck.whole && !this.paused) {
				put({ ...file(deck.whole), jumped: true }, at);
				this.play();
				return;
			}
			if (deck.held !== undefined) deck.held = at;
			else deck.element.currentTime = at;
			if (!this.paused) startLooking();
		},
		async play() {
			const d = deck;
			if (!d) return;
			connect(d);
			hush();
			unring(LEAVE);
			glide(room, 0, LEAVE);
			if (d.held !== undefined && !d.element.paused) {
				// Jumping back before it is silent would click.
				glide(d.gain, 0, START);
				await new Promise((done) => setTimeout(done, START * GONE * 1000));
			}
			clearTimeout(d.fading);
			if (d.held !== undefined) d.element.currentTime = d.held;
			const from = d.jumped || d.held !== undefined ? undefined : leaving;
			if (from) d.element.currentTime = from.element.currentTime;
			d.jumped = undefined;
			d.held = undefined;
			try {
				await d.element.play(from && (() => from.element.currentTime));
			} finally {
				if (d === deck) leave(SWAP);
			}
			if (d === deck && d.held === undefined) glide(d.gain, 1, START);
			if (d === deck) startLooking();
		},
		pause() {
			const d = deck;
			leave(SWAP);
			unring(SWAP);
			if (!d || d.held !== undefined || d.element.paused) return;
			d.held = d.element.currentTime;
			glide(room, WET, SWAP);
			settle(d, SWAP);
			changed();
		},
	};
	return player;
}
