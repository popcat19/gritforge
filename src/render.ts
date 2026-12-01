import type { Event } from "./schedule.ts";
import { sine, type NoteCtx, type Voice } from "./voice.ts";

const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

// Per-note values computed once, so the per-block loop allocates nothing.
export type PreparedEvent = {
	start: number;
	end: number;
	freq: number;
	ctx: NoteCtx;
	vel: number;
	atk: number;
	rel: number;
};

export function prepareEvents(events: Event[], sampleRate: number): PreparedEvent[] {
	const ramp = (ms: number) => Math.round((sampleRate * ms) / 1000);
	return events.map((e) => ({
		start: e.startSample,
		end: e.endSample,
		freq: hz(e.pitch),
		ctx: { offset: e.offset ?? 0, rate: e.rate ?? 1, reverse: e.reverse ?? false },
		vel: e.velocity ?? 1,
		atk: ramp(e.attackMs ?? 5),
		rel: ramp(e.releaseMs ?? 5),
	}));
}

export function assertFiniteSamples(buf: Float32Array, frames = buf.length): void {
	for (let i = 0; i < frames; i++) {
		if (!Number.isFinite(buf[i]!)) {
			throw new RangeError(`non-finite sample at index ${i}`);
		}
	}
}

// Adds samples [blockStart, blockStart + frames) into out[0..frames). Same math as a one-shot render.
export function renderInto(
	out: Float32Array,
	blockStart: number,
	events: PreparedEvent[],
	totalSamples: number,
	sampleRate: number,
	voice: Voice = sine,
	opts: { gain?: number; frames?: number } = {},
): void {
	const gain = opts.gain ?? 0.2;
	const frames = opts.frames ?? out.length;
	const blockEnd = Math.min(blockStart + frames, totalSamples);
	for (let k = 0; k < events.length; k++) {
		const e = events[k]!;
		const len = e.end - e.start;
		const from = Math.max(0, blockStart - e.start);
		const to = Math.min(len, blockEnd - e.start);
		for (let i = from; i < to; i++) {
			const env = Math.min(1, e.atk > 0 ? i / e.atk : 1, e.rel > 0 ? (len - i) / e.rel : 1);
			out[e.start + i - blockStart] += gain * env * e.vel * voice(e.freq, i, sampleRate, e.ctx);
		}
	}
	assertFiniteSamples(out, frames);
}

export function render(events: Event[], totalSamples: number, sampleRate: number, voice: Voice = sine, opts: { gain?: number } = {}): Float32Array {
	const out = new Float32Array(totalSamples);
	renderInto(out, 0, prepareEvents(events, sampleRate), totalSamples, sampleRate, voice, opts);
	return out;
}

export function wav16(pcm: Float32Array, sampleRate: number): Uint8Array {
	const b = new DataView(new ArrayBuffer(44 + pcm.length * 2));
	const s = (o: number, t: string) => [...t].forEach((c, i) => b.setUint8(o + i, c.charCodeAt(0)));
	s(0, "RIFF"); b.setUint32(4, 36 + pcm.length * 2, true); s(8, "WAVEfmt ");
	b.setUint32(16, 16, true); b.setUint16(20, 1, true); b.setUint16(22, 1, true);
	b.setUint32(24, sampleRate, true); b.setUint32(28, sampleRate * 2, true);
	b.setUint16(32, 2, true); b.setUint16(34, 16, true); s(36, "data"); b.setUint32(40, pcm.length * 2, true);
	pcm.forEach((v, i) => b.setInt16(44 + i * 2, Math.max(-1, Math.min(1, v)) * 32767, true));
	return new Uint8Array(b.buffer);
}

export function wav16Stereo(left: Float32Array, right: Float32Array, sampleRate: number): Uint8Array {
	if (left.length !== right.length) throw new RangeError("stereo channels must have equal length");
	const frames = left.length;
	const dataBytes = frames * 4;
	const b = new DataView(new ArrayBuffer(44 + dataBytes));
	const s = (o: number, t: string) => [...t].forEach((c, i) => b.setUint8(o + i, c.charCodeAt(0)));
	s(0, "RIFF"); b.setUint32(4, 36 + dataBytes, true); s(8, "WAVEfmt ");
	b.setUint32(16, 16, true); b.setUint16(20, 1, true); b.setUint16(22, 2, true);
	b.setUint32(24, sampleRate, true); b.setUint32(28, sampleRate * 4, true);
	b.setUint16(32, 4, true); b.setUint16(34, 16, true); s(36, "data"); b.setUint32(40, dataBytes, true);
	for (let i = 0; i < frames; i++) {
		b.setInt16(44 + i * 4, Math.max(-1, Math.min(1, left[i]!)) * 32767, true);
		b.setInt16(46 + i * 4, Math.max(-1, Math.min(1, right[i]!)) * 32767, true);
	}
	return new Uint8Array(b.buffer);
}
