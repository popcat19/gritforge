import type { Voice } from "../voice.ts";

export type ParamSpec = { id: string; label: string; min: number; max: number; default: number; integer?: boolean };

export type VoiceModule = {
	id: string;
	kind: "voice";
	params: ParamSpec[];
	create: (values: Record<string, number>) => Voice;
};

export function defaults(m: VoiceModule): Record<string, number> {
	return Object.fromEntries(m.params.map((p) => [p.id, p.default]));
}

export function normalizeParamValue(param: ParamSpec, value: number): number {
	const clamped = Math.min(param.max, Math.max(param.min, value));
	return param.integer ? Math.round(clamped) : clamped;
}

export function resolve(m: VoiceModule, overrides: Record<string, number> = {}): Record<string, number> {
	const known = new Set(m.params.map((p) => p.id));
	for (const id of Object.keys(overrides)) if (!known.has(id)) throw new RangeError(`unknown param ${id} for ${m.id}`);
	return Object.fromEntries(
		m.params.map((p) => [p.id, normalizeParamValue(p, overrides[p.id] ?? p.default)]),
	);
}

export function instantiate(m: VoiceModule, overrides: Record<string, number> = {}): Voice {
	return m.create(resolve(m, overrides));
}
