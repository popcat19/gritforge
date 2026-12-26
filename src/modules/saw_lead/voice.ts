// Purpose: play detuned, stacked and distorted saws.

import { distort, saw, stack } from "../../voice.ts";

const spreadCents = (layers: number, spread: number) =>
	layers === 1 ? [0] : Array.from({ length: layers }, (_, k) => spread * ((2 * k) / (layers - 1) - 1));

export const create = (v: Record<string, number>) => distort(stack(saw, spreadCents(v.layers!, v.spreadCents!)), v.drive!);
