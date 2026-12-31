// Purpose: play a song's sound, and on pause stop it and let a reverb of its last moments ring on. LLM-built.

/** Seconds for the sound to fall to a third. A swap or a pause only hides the seam. */
const LEAVE = 0.09, SWAP = 0.012, START = 0.004;
/** After this many of those it is 60 dB down. */
const GONE = 7;
/** Seconds until the reverb is 60 dB down, and its level. */
const RING = 2.2, WET = 0.8;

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

type Deck = { element: HTMLAudioElement; url: string; gain?: GainNode; fading?: number; /** Where a paused song waits, in seconds. */ held?: number };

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

	/** Only once something plays, because browsers keep sound off until the page was used. */
	function connect(d: Deck): GainNode {
		context ??= new AudioContext({ latencyHint: "interactive" });
		if (!room) {
			room = new GainNode(context, { gain: 0 });
			listener = new ConvolverNode(context, { buffer: makeRoom(context) });
			listener.connect(room).connect(context.destination);
		}
		if (!d.gain) {
			d.gain = context.createGain();
			d.gain.gain.value = 0;
			context.createMediaElementSource(d.element).connect(d.gain).connect(context.destination);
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
			URL.revokeObjectURL(d.url);
		};
		if (d.element.paused) gone();
		else fadeOut(d, time, gone);
	}

	function settle(d: Deck, time: number) {
		fadeOut(d, time, () => {
			d.element.pause();
			d.element.currentTime = d.held ?? d.element.currentTime;
			d.held = undefined;
		});
	}
	return {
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
			leave(SWAP);
			if (deck && !this.paused) leaving = deck;
			else if (deck) drop(deck, SWAP);
			const url = URL.createObjectURL(sound), element = new Audio(url), next: Deck = { element, url };
			element.loop = loop;
			element.currentTime = at;
			for (const event of ["play", "pause", "seeked"]) element.addEventListener(event, changed);
			element.addEventListener("ended", () => deck === next && next.held === undefined && ended());
			deck = next;
		},
		unload() {
			leave(LEAVE);
			if (deck) drop(deck, LEAVE);
			deck = undefined;
		},
		seek(at: number) {
			if (!deck) return;
			if (deck.held !== undefined) deck.held = at;
			else deck.element.currentTime = at;
		},
		async play() {
			const d = deck;
			if (!d) return;
			connect(d);
			glide(room, 0, LEAVE);
			context!.resume().catch(() => {});
			if (d.held !== undefined && !d.element.paused) {
				// Jumping back before it is silent would click.
				glide(d.gain, 0, START);
				await new Promise((done) => setTimeout(done, START * GONE * 1000));
			}
			clearTimeout(d.fading);
			if (d.held !== undefined) d.element.currentTime = d.held;
			else if (leaving) d.element.currentTime = leaving.element.currentTime;
			d.held = undefined;
			try {
				await d.element.play();
			} finally {
				if (d === deck) leave(SWAP);
			}
			if (d === deck && d.held === undefined) glide(d.gain, 1, START);
		},
		pause() {
			const d = deck;
			leave(SWAP);
			if (!d || d.held !== undefined || d.element.paused) return;
			d.held = d.element.currentTime;
			glide(room, WET, SWAP);
			settle(d, SWAP);
			changed();
		},
	};
}
