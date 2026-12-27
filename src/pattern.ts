/** The value reached `at` ticks into the note, in a straight line from the one before. Two at one time make a jump. */
export type Point = { at: number; to: number };
/** From `at` ticks into the note on, the pitch swings `depth` semitones to either side, `hz` times a second. */
export type Vibrato = { at: number; hz: number; depth: number };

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
	/** Semitones away from `pitch`. Starts at 0. */
	bend?: Point[];
	/** Multiplies `velocity`. Starts at 1. */
	volume?: Point[];
	vibrato?: Vibrato[];
};
export type Pattern = { length: number; notes: Note[] };

/** Semitones a note may bend either way. */
export const MAX_BEND = 240;

/** What is wrong with the moves inside a note, and at which index. */
export function moveProblem(n: Note): { kind: "bend" | "volume" | "vibrato"; index: number; key: string; message: string } | undefined {
	for (const kind of ["bend", "volume", "vibrato"] as const) {
		let last = 0;
		for (const [index, move] of (n[kind] ?? []).entries()) {
			const wrong = (key: string, message: string) => ({ kind, index, key, message: `${kind} ${message}` });
			if (!Number.isSafeInteger(move.at) || move.at < 0) return wrong("at", "at must be whole ticks from the start of the note");
			if (move.at < last) return wrong("at", "lines must be in order of at");
			last = move.at;
			if ("to" in move) {
				if (kind === "bend" && !(Math.abs(move.to) <= MAX_BEND)) return wrong("to", `to must be ${-MAX_BEND}..${MAX_BEND} semitones`);
				if (kind === "volume" && !(move.to >= 0 && Number.isFinite(move.to))) return wrong("to", "to must be 0 or more");
			} else {
				if (!(move.hz >= 0 && Number.isFinite(move.hz))) return wrong("hz", "hz must be 0 or more");
				if (!(Math.abs(move.depth) <= MAX_BEND)) return wrong("depth", `depth must be ${-MAX_BEND}..${MAX_BEND} semitones`);
			}
		}
	}
	return undefined;
}

export const hasMoves = (n: Note) => !!(n.bend?.length || n.volume?.length || n.vibrato?.length);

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
	const problem = moveProblem(n);
	if (problem) throw new RangeError(problem.message);
	return { ...p, notes: [...p.notes, n].sort((a, b) => a.start - b.start || a.pitch - b.pitch) };
}

export function removeNote(p: Pattern, i: number): Pattern {
	return { ...p, notes: p.notes.filter((_, j) => j !== i) };
}
