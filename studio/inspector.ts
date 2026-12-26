// Purpose: Pair manifest-driven numeric fields and rails in the Studio preview. LLM-built.

import { normalizeParamValue, type ParamSpec } from "../src/modules/voice-module.ts";
import modules from "./modules.json";

const main = document.querySelector("main");
if (!main) throw new Error("Missing Inspector container");

function paramRow(voice: string, param: ParamSpec) {
	const row = document.createElement("div");
	row.className = "row";
	const label = document.createElement("label");
	const bounds = document.createElement("small");
	const field = document.createElement("input");
	field.type = "number";
	const rail = document.createElement("input");
	rail.type = "range";
	const track = document.createElement("div");
	track.className = "track";
	track.append(document.createElement("span"));
	const slider = document.createElement("div");
	slider.className = "rail";
	slider.append(track, rail);
	const number = document.createElement("div");
	number.className = "number";
	number.append(field);
	row.append(label, number, slider);

	const { id, min, max } = param;
	label.htmlFor = field.id = `${voice}-${id}`;
	bounds.textContent = `${min} to ${max}`;
	label.append(param.label, bounds);

	// Steps belong to the preview. The voice contract only specifies integer snapping.
	const step = param.integer || id === "spreadCents" ? 1 : /^ratio\d$/.test(id) ? 0.125 : max <= 1 ? 0.001 : 0.1;
	for (const input of [field, rail]) {
		input.setAttribute("aria-label", param.label);
		input.min = String(min);
		input.max = String(max);
		input.step = String(step);
	}
	field.inputMode = param.integer ? "numeric" : "decimal";

	function sync() {
		field.value = rail.value;
		const fraction = (rail.valueAsNumber - min) / (max - min);
		track.style.gridTemplateColumns = `minmax(0, ${fraction}fr) 4px minmax(0, ${1 - fraction}fr)`;
	}
	function commit() {
		if (Number.isFinite(field.valueAsNumber)) {
			rail.valueAsNumber = normalizeParamValue(param, field.valueAsNumber);
		}
		sync();
	}
	rail.valueAsNumber = param.default;
	sync();
	rail.addEventListener("input", sync);
	field.addEventListener("blur", commit);
	field.addEventListener("keydown", (event) => {
		if (event.key === "Enter") commit();
		if (event.key === "Escape") sync();
		if (event.key === "ArrowUp" || event.key === "ArrowDown") {
			event.preventDefault();
			field.stepUp(event.key === "ArrowUp" ? 1 : -1);
			commit();
		}
	});
	return row;
}

for (const voice of modules) {
	const card = document.createElement("section");
	const title = document.createElement("h2");
	title.id = voice.id;
	title.textContent = voice.id;
	card.setAttribute("aria-labelledby", title.id);
	const badge = document.createElement("span");
	badge.textContent = voice.kind;
	const header = document.createElement("header");
	header.append(title, badge);
	card.append(header);
	if (!voice.params.length) card.append("No parameters");
	for (const param of voice.params) card.append(paramRow(voice.id, param));
	main.append(card);
}
