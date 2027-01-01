// Purpose: check that every knob can show its usual value exactly. LLM-built.

import { expect, test } from "bun:test";
import "../../../../src/modules/load-voices.ts";
import { effectModules, voiceModules } from "../../../../src/modules/registry.ts";
import { stepOf } from "./knob-step.ts";

test("every usual value is a whole number of steps from the lowest one", () => {
	for (const { id, params } of [...voiceModules, ...effectModules]) for (const param of params) {
		const steps = (param.default - param.min) / stepOf(param);
		expect({ id, param: param.id, off: Math.abs(steps - Math.round(steps)) < 1e-6 }).toEqual({ id, param: param.id, off: true });
	}
});
