# gritforge

Standalone LLM-built audio tool based on the Gridforge idea. Findings document decisions for an optional hand-written Gridforge port.

Rules: grow one kernel-backed slice per round. No layout until the user picks it. PMD applies to any UI.

- `status.md`: Purpose: live state, intent, next step, and resume steps for any new session or device.
- `roadmap.md`: Purpose: living milestone tracker with 1 Core + 1 Studio WIP cap, proof-of-done gates, and Icebox unlock triggers.
- `findings.md`: Purpose: decisions from gritforge in the order to rewrite them by hand in gridforge.
- `conventions.md`: Purpose: Gritforge design principles, including headless first.
- `src/kernel.ts`: Purpose: define 960 PPQ and convert ticks and seconds for scheduling. LLM-built.
- `src/pattern.ts`: Purpose: immutable Pattern and Note operations in ticks.
- `src/pattern.test.ts`: Purpose: immutable Pattern and Note operation tests.
- `src/schedule.ts`: Purpose: pattern to sample-position events via kernel time.
- `src/voice.ts`: Purpose: Voice slot type, sine and polyBLEP saw voices, stack (detune layers) and distort (tanh) combinators.
- `src/voice.test.ts`: Purpose: tests for saw, stack beating, and distort range.
- `src/fm-voice.ts`: Purpose: two-operator FM synthesis voice.
- `src/fm-voice.test.ts`: Purpose: FM voice output, modulation, and purity tests.
- `src/modules/voice-module.ts`: Purpose: VoiceModule manifest, parameter normalization, and voice instantiation.
- `src/modules/builtin-voices.ts`: Purpose: registry and lookup for built-in voice modules.
- `src/modules/beepbox-chip.ts`: Purpose: chip voice with pulse, triangle, and saw for Studio tests. LLM-built.
- `src/modules/voice-module.test.ts`: Purpose: manifest contract tests.
- `src/wav-read.ts`: Purpose: decode 16-bit PCM WAV to mono float with its sample rate.
- `src/wav-read.test.ts`: Purpose: WAV decoder tests.
- `src/sample-voice.ts`: Purpose: Voice that plays a WAV buffer from a fractional offset, with rate and reverse.
- `src/sample-voice.test.ts`: Purpose: sample voice offset, rate, and reverse tests.
- `src/chop-cli.ts`: Purpose: demo that chops samples/cw_amen02_165.wav (gitignored) to out-amen.wav.
- `src/mix.ts`: Purpose: mix-level ops on rendered buffers, starting with peak normalize.
- `src/mix.test.ts`: Purpose: normalize tests.
- `src/mix-distort.ts`: Purpose: mix-level tanh distortion on a rendered buffer, new buffer out.
- `src/mix-distort.test.ts`: Purpose: distortMix tests for change, harmonics, purity, and silence.
- `src/render.ts`: Purpose: prepared events, allocation-free renderInto for one block, one-shot render, and 16-bit WAV encoder.
- `src/render.test.ts`: Purpose: renderer envelope, gain, and WAV output tests.
- `src/project.ts`: Purpose: serializable project schema v1 and immutable edits. LLM-built.
- `src/project.test.ts`: Purpose: tests for project round trips, edit validation, and immutable snapshots.
- `src/project-kdl.ts`: Purpose: format and parse project schema v1 as KDL, the canonical project file.
- `src/project-kdl.test.ts`: Purpose: KDL layout, one-line diff, round trip, and strict parse error tests.
- `demo-project.kdl`: Purpose: two-track demo project for `bun run render:project`.
- `first-beat.kdl`: Purpose: eight-bar beat with reusable clips, hash-pinned GM instruments, and an FM lead. LLM-built.
- `src/render-project.ts`: Purpose: block renderer for a Project (setup allocates, process writes preallocated buffers) and one-shot renderProject.
- `src/dsp-wasm.ts`: Purpose: load the Rust DSP wasm and expose it as a mono/stereo BlockRenderer with generic param-slice ABI and SoundFont (.sf2) voices.
- `src/dsp-wasm.test.ts`: Purpose: tests for Rust/WASM generic param-slice ABI, stereo pan mix, wav16Stereo, and rustysynth SF2 playback.
- `src/test-sf2.ts`: Purpose: generate minimal valid SoundFont 2 (.sf2) byte buffers in pure TypeScript for deterministic testing.
- `src/dsp-bench-cli.ts`: Purpose: time TS vs wasm blocks on a stress project, check parity, dump the workload for the native bench.
- `dsp/Cargo.toml`: Purpose: Rust DSP crate, cdylib for wasm32 plus rlib for native.
- `dsp/.cargo/config.toml`: Purpose: use wasm-ld as the wasm32 linker.
- `dsp/src/lib.rs`: Purpose: Rust block engine mirroring the TS voices, plain C ABI for wasm hosts.
- `dsp/src/bin/bench.rs`: Purpose: native timing of the dumped stress workload.
- `src/render-project.test.ts`: Purpose: project renderer tests, including edited v1 JSON.
- `src/invariants.test.ts`: Purpose: seeded fast-check invariants for KDL round-trip and TS block rendering across the full voice registry, plus WASM parity for voices implemented in both backends.
- `src/render-project-cli.ts`: Purpose: CLI that renders a project KDL file to WAV.
- `src/render-cli.ts`: Purpose: render a demo chord to out.wav.
- `demo-beepbox-chip.kdl`: Purpose: render a chip lead and bass from a v1 project. LLM-built.
- `studio/emit-modules.ts`: Purpose: emit studio/modules.json from the voice module registry for the Penpot plugin.
- `studio/modules-spec.md`: Purpose: Penpot-compatible component contract mapping ParamSpec to controls.
- `studio/modules.json`: Purpose: generated voice module manifest consumed by the Penpot plugin.
- `studio/workflow-intents.md`: Purpose: session-agnostic brainstorm of what Studio is for, before any module drafting. LLM-built.
- `studio/mobile-ux-gates.md`: Purpose: ten design gates every Studio module passes to stay usable on handheld and touch. LLM-built.
- `site/index.html`: Purpose: Pages root, placeholder.
- `.github/workflows/pages.yml`: Purpose: manual-only (`workflow_dispatch`) workflow to deploy site/ to GitHub Pages; push trigger disabled.
