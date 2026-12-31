// Purpose: read the notes, controls, tempos and names of a Standard MIDI File. LLM-built.

export type MidiEvent = { at: number; track: number } & (
	| { type: "on"; channel: number; key: number; velocity: number }
	| { type: "off"; channel: number; key: number }
	| { type: "control"; channel: number; id: number; value: number }
	| { type: "program"; channel: number; value: number }
	| { type: "bend"; channel: number; value: number }
	| { type: "tempo"; microseconds: number }
	| { type: "meter"; beats: number; unit: number }
);
/** `at` counts `division` steps per quarter note. */
export type MidiSong = { division: number; names: string[]; events: MidiEvent[]; end: number };

/** Events come in playing order. Controls go before the notes that start at the same moment. */
export function readMidi(bytes: Uint8Array): MidiSong {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const tag = (o: number) => String.fromCharCode(...bytes.subarray(o, o + 4));
	if (bytes.length < 14 || tag(0) !== "MThd") throw new Error("not a MIDI file");
	const division = view.getUint16(12);
	if (view.getUint16(8) > 1) throw new Error("MIDI files holding several separate songs are not supported");
	if (division === 0 || division & 0x8000) throw new Error("MIDI files timed in film frames are not supported");
	const events: MidiEvent[] = [], names: string[] = [];
	let end = 0;
	for (let o = 8 + view.getUint32(4); o + 8 <= bytes.length; ) {
		const stop = Math.min(bytes.length, o + 8 + view.getUint32(o + 4));
		if (tag(o) === "MTrk") end = Math.max(end, readTrack(bytes.subarray(o + 8, stop), names.length, names, events));
		o = stop;
	}
	const isNote = (e: MidiEvent) => Number(e.type === "on" || e.type === "off");
	events.sort((a, b) => a.at - b.at || isNote(a) - isNote(b));
	return { division, names, events, end };
}

function readTrack(bytes: Uint8Array, track: number, names: string[], events: MidiEvent[]): number {
	let p = 0, status = 0, at = 0;
	names.push("");
	const byte = () => {
		if (p >= bytes.length) throw new Error(`MIDI track ${track + 1} is cut off`);
		return bytes[p++]!;
	};
	const number = () => {
		for (let v = 0; ; ) {
			const b = byte();
			v = v * 128 + (b & 127);
			if (b < 128) return v;
		}
	};
	while (p < bytes.length) {
		at += number();
		if (bytes[p]! & 0x80) {
			const next = byte();
			if (next === 0xff || next === 0xf0 || next === 0xf7) {
				const kind = next === 0xff ? byte() : -1, size = number(), data = bytes.subarray(p, p + size);
				p += size;
				if (kind === 0x2f) break;
				if (kind === 0x03 && !names[track]) names[track] = new TextDecoder().decode(data).replace(/\p{Cc}/gu, "").trim();
				if (kind === 0x51 && size === 3) events.push({ at, track, type: "tempo", microseconds: (data[0]! << 16) | (data[1]! << 8) | data[2]! });
				if (kind === 0x58 && size >= 2) events.push({ at, track, type: "meter", beats: data[0]!, unit: 2 ** data[1]! });
				continue;
			}
			status = next;
		}
		const channel = status & 15, kind = status >> 4;
		if (kind < 8 || kind === 15) throw new Error(`MIDI track ${track + 1} has an unreadable event`);
		const a = byte() & 127, b = kind === 12 || kind === 13 ? 0 : byte() & 127;
		if (kind === 9 && b > 0) events.push({ at, track, type: "on", channel, key: a, velocity: b });
		else if (kind === 8 || kind === 9) events.push({ at, track, type: "off", channel, key: a });
		else if (kind === 11) events.push({ at, track, type: "control", channel, id: a, value: b });
		else if (kind === 12) events.push({ at, track, type: "program", channel, value: a });
		else if (kind === 14) events.push({ at, track, type: "bend", channel, value: (a | (b << 7)) - 8192 });
	}
	return at;
}
