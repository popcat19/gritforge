// Purpose: play a song's sound, and on pause let its notes go and ring out. LLM-built.

/** Seconds for the sound to fall to a third. A swap only hides the seam. A pause fades only when its tail comes too late. */
const PAUSE = 0.09, SWAP = 0.012, START = 0.004;
/** After this many of those it is 60 dB down. */
const GONE = 7;
/** From the song to its tail. Also keeps sounds without a release from stopping dead. */
const BLEND = 0.03;
/** Milliseconds a pause waits for the song's tail. The song plays on meanwhile, too shortly to notice. */
const LATEST = 250;

type Deck = { element: HTMLAudioElement; url: string; gain?: GainNode; fading?: number; /** Where a paused song waits, in seconds. */ held?: number; /** The pause still waiting for its tail. */ press?: object };

/** `tail` gets how the song rings out when every note is let go at that second. */
export function createPlayer(changed: () => void, ended: () => void, tail: (at: number) => Promise<ArrayBuffer>) {
	let context: AudioContext | undefined, deck: Deck | undefined, loop = true;
	/** Still heard until the sound that replaces it starts. */
	let leaving: Deck | undefined;
	/** The tail being heard. */
	let ringing: { source: AudioBufferSourceNode; gain: GainNode } | undefined;
	const hush = () => {
		if (!ringing || !context) return;
		ringing.gain.gain.setTargetAtTime(0, context.currentTime, SWAP);
		ringing.source.stop(context.currentTime + SWAP * GONE);
		ringing = undefined;
	};
	const leave = (time: number) => {
		if (leaving) drop(leaving, time);
		leaving = undefined;
	};

	/** Only once something plays, because browsers keep sound off until the page was used. */
	function connect(d: Deck): GainNode {
		context ??= new AudioContext({ latencyHint: "interactive" });
		if (!d.gain) {
			d.gain = context.createGain();
			d.gain.gain.value = 0;
			context.createMediaElementSource(d.element).connect(d.gain).connect(context.destination);
		}
		return d.gain;
	}
	function glide(d: Deck, to: number, time: number) {
		if (!d.gain || !context) return;
		const { gain } = d.gain, now = context.currentTime, from = gain.value;
		gain.cancelScheduledValues(now);
		gain.setValueAtTime(from, now);
		gain.setTargetAtTime(to, now, time);
	}
	function fadeOut(d: Deck, time: number, done: () => void) {
		glide(d, 0, time);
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
		// A pause that is already ringing out may finish.
		else fadeOut(d, d.held === undefined ? time : PAUSE, gone);
	}

	function settle(d: Deck, time: number) {
		fadeOut(d, time, () => {
			d.element.pause();
			d.element.currentTime = d.held ?? d.element.currentTime;
			d.held = undefined;
		});
	}
	async function ringOut(d: Deck, at: number) {
		const pressed = performance.now(), press = {};
		d.press = press;
		const late = new Promise<undefined>((done) => setTimeout(done, LATEST));
		const sound = await Promise.race([tail(at).then((bytes) => context!.decodeAudioData(bytes)).catch(() => undefined), late]);
		if (d !== deck || d.press !== press || d.held === undefined) return;
		if (!sound || !context) return settle(d, PAUSE);
		const source = new AudioBufferSourceNode(context, { buffer: sound }), gain = new GainNode(context, { gain: 0 });
		source.connect(gain).connect(context.destination);
		gain.gain.setTargetAtTime(1, context.currentTime, BLEND);
		const since = (performance.now() - pressed) / 1000;
		if (since < sound.duration) source.start(0, since);
		ringing = { source, gain };
		if (since >= sound.duration) ringing = undefined;
		settle(d, BLEND);
	}

	return {
		get ready() {
			return !!deck;
		},
		/** True from the moment of the pause, while the sound still rings out. */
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
			leave(PAUSE);
			if (deck) drop(deck, PAUSE);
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
			d.press = undefined;
			hush();
			context!.resume().catch(() => {});
			if (d.held !== undefined && !d.element.paused) {
				// Jumping back while it still rings out would click.
				glide(d, 0, START);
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
			if (d === deck && d.held === undefined) glide(d, 1, START);
		},
		pause() {
			const d = deck;
			leave(PAUSE);
			if (!d || d.held !== undefined || d.element.paused) return;
			d.held = d.element.currentTime;
			ringOut(d, d.held);
			changed();
		},
	};
}
