export type Note = {
	start: number;
	length: number;
	pitch: number;
	offset?: number;
	rate?: number;
	reverse?: boolean;
	velocity?: number;
	attackMs?: number;
	releaseMs?: number;
};
export type Pattern = { length: number; notes: Note[] };

export function addNote(p: Pattern, n: Note): Pattern {
	if (!Number.isSafeInteger(n.start) || !Number.isSafeInteger(n.length)) {
		throw new RangeError("note start and length must be integer ticks");
	}
	if (n.start < 0 || n.length <= 0 || !(n.start + n.length <= p.length)) {
		throw new RangeError("note outside pattern");
	}
	if (!Number.isFinite(n.pitch)) throw new RangeError("pitch must be finite");
	if (n.offset !== undefined && !(n.offset >= 0 && n.offset < 1)) throw new RangeError("offset outside 0..1");
	if (n.rate !== undefined && (!Number.isFinite(n.rate) || n.rate <= 0)) {
		throw new RangeError("rate must be finite and positive");
	}
	for (const time of [n.attackMs, n.releaseMs]) {
		if (time !== undefined && (!Number.isFinite(time) || time < 0)) {
			throw new RangeError("envelope time must be finite and non-negative");
		}
	}
	if (n.velocity !== undefined && !(n.velocity >= 0 && n.velocity <= 1)) throw new RangeError("velocity outside 0..1");
	return { ...p, notes: [...p.notes, n].sort((a, b) => a.start - b.start || a.pitch - b.pitch) };
}

export function removeNote(p: Pattern, i: number): Pattern {
	return { ...p, notes: p.notes.filter((_, j) => j !== i) };
}
