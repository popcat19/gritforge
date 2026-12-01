// Purpose: build minimal valid SoundFont 2 (.sf2) byte buffers in pure TypeScript for deterministic testing without binary blobs.

function u16le(n: number): number[] {
	return [n & 0xff, (n >> 8) & 0xff];
}

function u32le(n: number): number[] {
	return [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, (n >>> 24) & 0xff];
}

function ascii(s: string): number[] {
	return Array.from(s, (c) => c.charCodeAt(0) & 0x7f);
}

function padName(s: string): number[] {
	const out = new Array<number>(20).fill(0);
	for (let i = 0; i < Math.min(19, s.length); i++) out[i] = s.charCodeAt(i) & 0x7f;
	return out;
}

function chunk(id: string, payload: number[]): number[] {
	const out = [...ascii(id), ...u32le(payload.length), ...payload];
	if (payload.length % 2 === 1) out.push(0);
	return out;
}

function list(kind: string, children: number[][]): number[] {
	const payload = [...ascii(kind)];
	for (const c of children) payload.push(...c);
	return chunk("LIST", payload);
}

export function createTestSf2(opts: { sampleRate?: number; cycleSamples?: number } = {}): Uint8Array {
	const sr = opts.sampleRate ?? 44100;
	const cycle = opts.cycleSamples ?? 100;
	const total = cycle + 46;
	const smpl: number[] = [];
	for (let i = 0; i < total; i++) {
		const v = Math.round(Math.sin((2 * Math.PI * (i % cycle)) / cycle) * 20000);
		const u = v < 0 ? 65536 + v : v;
		smpl.push(u & 0xff, (u >> 8) & 0xff);
	}

	const info = list("INFO", [
		chunk("ifil", [...u16le(2), ...u16le(1)]),
		chunk("isng", [...ascii("EMU8000"), 0]),
		chunk("INAM", [...ascii("GritforgeTest"), 0]),
	]);
	const sdta = list("sdta", [chunk("smpl", smpl)]);

	const phdr = [
		...padName("TestSine"), ...u16le(0), ...u16le(0), ...u16le(0), ...u32le(0), ...u32le(0), ...u32le(0),
		...padName("EOP"), ...u16le(255), ...u16le(255), ...u16le(1), ...u32le(0), ...u32le(0), ...u32le(0),
	];
	const pbag = [...u16le(0), ...u16le(0), ...u16le(1), ...u16le(0)];
	const pmod = new Array<number>(10).fill(0);
	const pgen = [...u16le(41), ...u16le(0), ...u16le(0), ...u16le(0)];
	const inst = [...padName("SineInst"), ...u16le(0), ...padName("EOI"), ...u16le(1)];
	const ibag = [...u16le(0), ...u16le(0), ...u16le(2), ...u16le(0)];
	const imod = new Array<number>(10).fill(0);
	const igen = [...u16le(54), ...u16le(1), ...u16le(53), ...u16le(0), ...u16le(0), ...u16le(0)];
	const shdr = [
		...padName("Sine441"),
		...u32le(0), ...u32le(cycle), ...u32le(0), ...u32le(cycle),
		...u32le(sr), 69, 0, ...u16le(0), ...u16le(1),
		...padName("EOS"), ...new Array<number>(26).fill(0),
	];

	const pdta = list("pdta", [
		chunk("phdr", phdr),
		chunk("pbag", pbag),
		chunk("pmod", pmod),
		chunk("pgen", pgen),
		chunk("inst", inst),
		chunk("ibag", ibag),
		chunk("imod", imod),
		chunk("igen", igen),
		chunk("shdr", shdr),
	]);
	return new Uint8Array(chunk("RIFF", [...ascii("sfbk"), ...info, ...sdta, ...pdta]));
}
