// Purpose: where a note sits in its clip, shared by the page that draws notes and the server that saves them. LLM-built.

/** `start` counts from the start of the clip, in ticks. */
export type Tone = { start: number; length: number; pitch: number };
export const TONE_KEYS = ["start", "length", "pitch"] as const;
export const sameTone = (a: Tone, b: Tone) => TONE_KEYS.every((key) => a[key] === b[key]);
