# Findings

Purpose: decisions from gritforge, in the order to rewrite them by hand in gridforge. Read the code, close it, write your own. Tests in gritforge are the check.

## Port order

| # | piece | gritforge source | size | proves you understand |
|---|-------|------------------|------|-----------------------|
| 1 | Pattern and Note, immutable ops | `src/pattern.ts` | 26 lines, core ~10 | why ops return new values |
| 2 | Schedule: ticks to sample events | `src/schedule.ts` | 28 lines, core ~8 | ticks convert in one place only |
| 3 | Voice: `(freq, index, rate) => sample` | `src/voice.ts` | 1 line type | what a voice can and cannot see |
| 4 | Render: events + voice to buffer | `src/render.ts` | 20 lines, wav16 excluded | gain, envelope, mix are render's job |
| 5 | Module manifest: id, description, params | `src/modules/voice-module.ts` | 27 lines | how a UI builds controls from params |
| 6 | WAV encode and decode | `src/render.ts`, `src/wav-read.ts` | ~45 lines | host I/O stays out of core |

Stop after any row. Each row works alone.

## Decisions

1. **Headless first.** Core takes data, returns data or samples. Only CLIs touch the host. Evidence: every check so far ran as a script, no UI.
2. **Ticks convert once.** `schedule.ts` is the only place ticks become samples. Sound-domain values (ms, buffer offset 0 to 1) are not ticks and stay marked.
3. **A voice is a pure function.** Same inputs, same sample. Sine, saw, stack, distort, and sample playback all fit.
4. **A voice needs a note context.** Pitch alone cannot drive a sample chop. `NoteCtx` carries `offset`, `rate`, `reverse`. Voices that ignore it still work.
5. **Envelope and gain belong to render.** Voices return raw samples. Per-note `attackMs` and `releaseMs` default to 5. A 0 ms ramp makes slices match the source exactly. A fixed 5 ms fade cost 5 to 7 percent on slice edges.
6. **Modules declare params.** `min`, `max`, `default`, optional `integer`. Values clamp. Unknown ids throw. An Inspector fallback is buildable from this alone.
7. **Voice and note-producing modules differ.** Add a `kind` field so one registry can hold both.
8. **Studio mods call commands.** Gritforge has no command layer yet. This is the rule, not a result.
9. **Pipeline seams match Gridforge mapping.** `Raw clip → Ruleset → Modifiers → Schedule (960 PPQ) → Processors → Host`. Gritforge currently covers the right half (`Pattern → Schedule → Voice → Render → Mix → WAV`). Add no new abstraction until a second concrete use (`ch1-trim.md`).
10. **Three-tier acoustic texture ladder.** (1) Built-in DSP (harmonic bank with ratios/inharmonicity `B`, closed-form damped modal resonators, deterministic noise, stateful filtered noise) plus break slicing (`sample-voice`) cover synths, percussion, breaks, and mallets/plucks; (2) a hybrid ~20 ms transient WAV snippet plus modal/harmonic sustain handles sharp acoustic attacks without large libraries; (3) an optional hash-pinned MIT SoundFont processor (`MS Basic.sf2` via `rustysynth` or FluidSynth) gives GM/orchestral fallback without proprietary blobs. Real-time and AOT neural instrument synthesis are out of scope (latency/polyphony ceiling and loop-tweak stalls).
11. **Format-agnostic core, KDL on disk.** Core operates on typed plain objects (`src/project.ts`) and never sees text. The canonical project file is KDL (`src/project-kdl.ts`): one note per line, no trailing commas, comments and `/-` slashdash allowed, fixed key order on write. Evidence: appending a note changes exactly one line (test), and the demo renders to the same WAV bytes as from the old JSON. Text-first composition (pattern-text clips, hand edits) is planned, so the file must read like source. TOML was rejected: nested track, pattern, note lists turn into verbose `[[tracks.pattern.notes]]` tables. Supports inline `pattern` or named reusable `clip` + `place clip="..." at=<tick>` (compiled via `resolveTrackPattern`). Unknown note fields are rejected by name, while unknown top-level and track extension nodes are preserved verbatim as opaque KDL strings (`unknownNodes`) across round-trips so missing-module data survives untouched (`ch1-trim.md`). JSON remains fine for generated tool output such as `studio/modules.json`.
12. **TS reference DSP, Rust/WASM hot path, one block seam.** Render runs in blocks (`createBlockRenderer`, `process(blockStart, frames)`): all allocation happens at setup, `process` only writes preallocated buffers. The same seam has a TS and a Rust engine (`dsp/`, plain C ABI, no wasm-bindgen, 40 KB wasm). Measured with `bun run bench:dsp`, 48 kHz, 128-frame blocks (budget 2.667 ms), stress of 16 tracks x 4-note 16th chords, mostly 8-layer saw-lead, 3 runs on this machine under Bun:

    | engine | realtime x | mean ms | p99 ms | max ms |
    |--------|-----------|---------|--------|--------|
    | TS | 2.0 to 2.1 | 1.28 to 1.36 | 1.44 to 1.69 | 1.95 to 3.22 |
    | Rust wasm | 7.3 to 7.4 | 0.36 | 0.39 to 0.50 | 0.80 to 0.94 |
    | Rust native, baseline x86-64 | 5.4 to 5.5 | 0.49 | 0.52 to 0.71 | 0.75 to 0.76 |
    | Rust native, `target-cpu=native` | 8.2 to 9.1 | 0.29 to 0.33 | 0.31 to 0.39 | 0.36 to 0.47 |

    TS blew the block budget once (3.22 ms max) at about 50 percent mean load. Wasm stayed under 36 percent of budget at worst. TS and wasm output differ by at most 1.43e-6 (f64 math, f32 out), so parity is a tolerance, not bit equality. Decision: built-in voices move to the Rust engine for live playback. TS stays the readable reference and the parity oracle in tests. Wasm beat baseline native because the JS engine compiles wasm for the host CPU while plain `cargo build` targets generic x86-64; native builds should set a CPU level. Not yet measured: browser AudioWorklet (V8, not JSC), SIMD (`+simd128`), stateful voices.
13. **Model A distribution and hybrid Studio split.** Static browser/PWA Studio (vanilla TS, zero React/VDOM, zero Electron/Tauri) plus a native Rust CLI/audio engine. Semantic DOM + PMD owns controls (Transport, generated Inspector, prompts, keyboard/gamepad/IME/a11y, consuming PMD's hardened `action`/`group`/`range`/`choice`/`overlay` primitives and 28 px control sizes). One swappable GPU canvas behind a thin viewport contract (`render(snapshot, viewport)`, `renderPlayhead`, semantic command callbacks) owns high-density grids and playhead. Proven in the `JukeBox-Exp` Probe B eval (`editor_pixi/`, PixiJS v8 + `@pixi/layout`, Playwright + `@axe-core/playwright` at 1280x800 and 390x844: 0 axe violations, 0 overlap/overflow, 0 idle rAF on pause). Transferable traps to keep:
    - PixiJS v8 + `@pixi/layout` idle rAF traps: `autoStart: false` and `app.ticker.stop()` leave `Ticker.system` (`SchedulerSystem`) running at 60 fps, and `@pixi/layout` 3.2.1's `LayoutSystem` runs a 100 ms rAF debounce (`_throttle`). Explicitly stop `Ticker.system` (`autoStart = false; stop()`), stop `Ticker.shared`, and pass `layout: { throttle: 0 }` to `app.init()` so paused rAF callbacks drop to 0.
    - Single numeric PMD swatch (`{ rgb, packed, hex }`): compute palette swatches once in a DOM-free module (`project-minimalist-design` exports `./numeric-tokens`, `./base16`, `./color`, `./contour`, `./icons`) so CSS and WebGL/Pixi stay identical with zero `getComputedStyle()` polling.
    - Dirty-checked DOM readouts and authoritative playhead clock: compare formatted readout strings before writing `textContent` so 60 fps playhead loops never stall main-thread layout, and drive playhead/readouts from the transport clock's full `(bar, part)` rather than `% 1` on a single bar view.
    - Explicit vs effective mix state, coalesced drag undo, WCAG 2.5.3 labels, and teardown: store explicit `muted` separately from `soloed` (computing `effectiveMuted = muted || (anySolo && !soloed)` for DSP without flipping other channels' `M` buttons); coalesce slider drags into one undo entry via `record(change, replace)`; prefix `aria-label` with visible text on compact tool buttons (`"Oct + up one octave"`); expose `destroy()` on every widget holding `ResizeObserver`, `MutationObserver`, or window/document listeners.
    - Layout honesty: partial PMD approximations atop an unfamiliar layout feel worse than building cleanly against real PMD primitives and a familiar spatial layout; in `JukeBox-Exp`, Probe A (`SongDocLike` + numeric PMD channel colors) was kept while the throwaway `editor_pixi/` shell was dropped.
14. **Free timeline clips under bar-cell views, Edit-TS / Playback-Rust split, and early SoundFont payoff.** Named reusable `clip`s placed via `place clip="..." at=<tick>` in KDL support BeepBox bar-cell editing (as a snapped view over `place`) without blocking pickup fills or overlapping regions; note-triggered samples cover breaks/kits/SF2, while timeline audio clips remain a later clip type compiling to one sample event. Edit world (KDL parse/write, rulesets, commands/undo, UI metadata) stays in TS; Playback world (transport clock, active-event cursor, voice pool, stereo mix, `rustysynth` `.sf2`, WAV playback, and a flat topological DSP node graph in `dsp/src/lib.rs`) lives in Rust for identical WASM and native math. Proven in M2: `rustysynth` 1.3.8 compiles cleanly to `wasm32-unknown-unknown` (189 KiB release wasm, zero `wasm-bindgen`), voice params cross the C ABI via a host-filled `gf_params_ptr(len)` + `gf_add_track_params(kind, n_params, gain, pan, n_events)` slice with equal-power stereo pan (`out_l`/`out_r`), KDL declares external hash-checked SoundFonts (`soundfont "id" path="..." sha256="..."`), and tests use pure-code synthetic SF2 generators (`src/test-sf2.ts` and Rust unit tests) so no copyrighted `.sf2` blobs live in git.
15. **Stateful fuzzing and browser sweeps over per-bug test piling.** In `JukeBox-Exp`, `fast-check` (`fc.commands`) over a DOM-free headless document caught two real serialization/clamping bugs on its first runs where 1,160+ unit tests missed them. Use seeded stateful `fast-check` (TS model/KDL) + `proptest` (Rust `dsp/`) for command/round-trip/finite-PCM invariants, a single Playwright + `@axe-core/playwright` geometry/overlap/overflow/idle-rAF sweep for Studio UI, and clean subprocess checks (`typeof window === "undefined"`) for headless contracts so shared-process DOM shims (`happy-dom`) cannot mask leaks.

## Standalone and Studio decisions

- **Reserve touch space in Studio.** A rounded input missed a corner hit in Chromium. Keep the entire native input rectangular and paint the rounded 28 px field or 24 px rail inside it. Sizes follow PMD: 28 px on desktop and touch, not a separate 44 px rule. `bun run test:inspector` checks the four corners of each region and exercises touch and keyboard separately.

- **Use the dry kick as the reference.** The 20 ms noise attack sounded like a separate hi-hat. The listener heard no difference between the 5 ms click and the dry kick in five alternating pairs. Keep both noise variants available for comparison.
- **Gritforge owns its timing kernel.** The local kernel defines 960 PPQ and converts ticks to seconds and seconds to fractional sample positions. Scheduling rounds each note boundary to the nearest sample.
- **Studio edits a project snapshot through core.** `addTrackNote`, `removeTrackNote`, and `setTrackVoiceParam` return another v1 project. Voice param edits store only the edited override and use the same clamping and rounding as render.
- **One module can expose several chip waveforms.** `beepbox-chip` declares waveform and pulse width. The v1 project stores those numbers and Studio can edit them through the existing manifest.

## Open

- **Rulesets and modifiers.** Current `ProjectNote[]` is one static representation. Proving Gridforge's differentiator needs a second ruleset (step grid or pattern text) and one modifier (groove or transpose).
- **Stateful DSP node graph.** Generic param-slice ABI, equal-power stereo mix, and `rustysynth` (`.sf2`) are landed in `dsp/src/lib.rs`; remaining work for M3 is the flat topological DSP node graph and voice pool covering filters, ADSR, delay/feedback, `noise`, `modal`, and WAV playback.
- **Sidechain.** Kick envelope scales other voices. Needs a mix stage with cross-track input.
- **Command layer.** Project edits return new v1 snapshots. Command history and undo remain open. Track and note indices refer to the supplied snapshot. Note insertion can reorder the indices.
- **960 vs 1360 PPQ.** Not tested here. All timing assumes 960.
- **Where do modules ship.** Same repo as the renderer here. Whether kernel and Studio mods ship together is undecided. Defer lockfile/registry/pack-sharing machinery until real modules exist (avoid v0 bloat).
- **Crash recovery.** Synth and watchdog must be separate PIDs. A synth crash does not kill the watchdog. Browser constraints: Web Audio runs in the page process, no fork. Worklet or shared worker only, same PID.
- **Data safety.** Project state is immutable data, not process memory. Writes are atomic (temp + rename). Every save appends a revision, never overwrites. A fault loses at most the current edit.
- **Presets.** Data-only param combinations on existing modules, using sparse envelopes (ADSR or piecewise-linear breakpoints, not frame-by-frame arrays) plus optional `(pitch, velocity) → params` curves to avoid the pitch-shifted toy effect. External offline DDSP fitters (`PyTorch` + MR-STFT/JTFS) can emit these presets without touching core.
- **UI vs kernel cost.** A responsive piano roll costs more than the audio kernel; keep core headless so external trackers, text editors, or Studio mods act as replaceable input layers.

## Not worth porting

- `src/chop-cli.ts` and `src/render-cli.ts`: demo scripts.
- `distort` tanh shaper and polyBLEP `saw`: fine for sound, not a design decision.
- Random slice order: a pattern-writing problem, not a kernel one.
