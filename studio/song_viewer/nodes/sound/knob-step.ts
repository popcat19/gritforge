// Purpose: choose how fine a knob turns. LLM-built.

import type { ParamSpec } from "../../../../src/modules/voice-module.ts";

/** A round number near a thousandth of the way, never coarser than 1, and fine enough to reach the usual value. */
export function stepOf({ min, max, default: usual, integer }: ParamSpec): number {
	if (integer) return 1;
	let digits = Math.max(0, -Math.floor(Math.log10((max - min) / 500)));
	const reached = () => {
		const steps = (usual - min) * 10 ** digits;
		return Math.abs(steps - Math.round(steps)) < 1e-6;
	};
	while (digits < 6 && !reached()) digits++;
	return Number((10 ** -digits).toFixed(digits));
}
