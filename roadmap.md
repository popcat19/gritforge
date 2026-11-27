# Roadmap

Purpose: living milestone tracker for gritforge. Minimal prose, hard WIP cap, lockstep updates with `status.md`.

## Rules

- **WIP cap:** max 1 active Studio item + 1 active Core item.
- **No jump-ahead:** new ideas go to Icebox with an unlock trigger. Moving an item up requires displacing the active item and adding a row to Revisions.
- **Proof of done:** every milestone ends on a runnable, visible, or audible artifact, never a doc alone.
- **Anti-bloat:** no new abstraction until a second concrete use (`ch1-trim.md`).
- **Lockstep:** update `roadmap.md` and `status.md` in the same commit as every completed slice.

## Active now

| lane | milestone | active item | next proof |
|------|-----------|-------------|------------|
| Studio | M1 | Penpot plugin reads `studio/modules.json` for the v1 Inspector | Penpot instantiates param rows for `sine` and `saw-lead` |
| Core | M2 | Stateless `noise` + closed-form `modal` / ratio-harmonic voice in `src/voice.ts` and `dsp/src/lib.rs` | Tests pass, TS/wasm parity in `bench:dsp`, rendered WAV heard |

## Milestones

### M1: Studio wireframe and module flow

Lead milestone. Lock desktop-first, handheld-safe UX flow with zero implicit menus before building UI.

- [x] Settle open questions in `studio/workflow-intents.md` (v1-relevant: bar cells chosen. Rest deferred to Icebox)
- [x] Finish Studio UX wireframes and flowcharts: JukeBox-first fixed 3-pane v1 (`~/.agent/diagrams/gritforge-studio-v1-ux.html`), passes v1 gate subset in `studio/mobile-ux-gates.md`
- [ ] Penpot plugin reads `studio/modules.json` and builds component instances

**Done when:** picked wireframe + flowchart exist and Penpot instantiates modules from `studio/modules.json`.

### M2: First real textured beat

Goal: replace BeepBox textures with a real multi-track beat rendered from a plain KDL project file.

- [ ] Add stateless `noise` and closed-form `modal` / ratio-harmonic voices (`src/voice.ts`, `src/modules/builtin-voices.ts`)
- [ ] Add NaN/inf check after render slots (`src/render.ts`)
- [x] Block render seam (`createBlockRenderer`) + Rust/WASM engine (`dsp/`) with TS parity and timing bench (`bun run bench:dsp`)
- [x] KDL as canonical project file (`src/project-kdl.ts`, `demo-project.kdl`), byte-identical render to the old JSON
- [ ] Author and render one multi-track KDL beat (drums/noise + bass + modal/harmonic voice) via `bun run render:project`

**Done when:** checked-in KDL beat renders via CLI to a clean WAV and is listened to.

### M3: Extensible kernel seams

Goal: prove Gridforge's differentiator (pi-style seams without forking).

- [ ] Stateful voices (filtered noise, delay/feedback)
- [ ] Preset schema (data-only params, sparse ADSR/breakpoint envelopes, `(pitch, velocity)` curves)
- [ ] Second ruleset (step grid or pattern text) + one modifier (groove or transpose)

**Done when:** one song uses two rulesets, one modifier, and data presets over unchanged `schedule.ts`.

### M4: First playable Studio shell

Goal: live loop-tweak workflow in browser over the same headless kernel.

- [x] Immutable project edits for adding and removing notes and changing voice params. Edited v1 JSON renders.
- [ ] Studio command layer + undo over project edits
- [ ] Minimal shell wired to M1 wireframe (`Transport` + `Editor` + auto-generated `Inspector` fallback)
- [ ] Real-time playback parity check against CLI WAV export

**Done when:** edit notes and tweak params live without restart, export matches CLI render.

## Icebox

Ideas parked until their unlock trigger fires. Do not pull early.

| idea | unlock trigger |
|------|----------------|
| Hybrid ~20 ms transient WAV + modal sustain | M2 modal attacks sound too soft on a real beat |
| Hash-pinned MIT SoundFont node (`MS Basic.sf2` via `rustysynth`/FluidSynth) | A real song needs GM/orchestral texture |
| Offline DDSP sample-to-patch fitter (`PyTorch` + MR-STFT/JTFS) | M3 preset schema is stable |
| Sidechain mix stage | A real beat needs kick-ducked bus |
| Studio sharing, packs, `studio.lock`, layered declarative config | 2+ real Studio mods exist |
| Niri strip shell: Seed/Grow/Sound workspaces, focused pane + peeks, docks/floats, role swap | v1 3-pane shell edits one full song end to end |
| 3x3 proximity jump, gamepad bindings, command palette, onboarding window | v1 3-pane shell edits one full song end to end |
| 960 vs 1360 PPQ test, render CLI Nix flake, spaced repetition deck | Dedicated side-quest round |

## Revisions

| date | change | why |
|------|--------|-----|
| 2026-11-25 | Created roadmap with M1 Studio wireframe lead + 1 Core / 1 Studio WIP cap | Ground progression in Gridforge seams and stop feature bloat |
| 2026-11-27 | Pulled Rust/WASM DSP from Icebox as a measured Core slice, ahead of M2 voices | Owner wants resource-optimal and wasm-compatible core. TS hit 3.22 ms on a 2.667 ms block, wasm max 0.94 ms (`findings.md` Decision 12) |
| 2026-11-27 | Pulled KDL from Icebox: canonical project file now, ahead of M2 voices (done as the Core slice) | Text-friendly composition is an intent. Switching with one demo file costs less than after real songs exist |
| 2026-11-27 | Locked Studio v1 to JukeBox-first fixed 3 panes (Grid, Bar-Cell Arranger, Inspector) + Transport. Niri workspaces and extra input layers to Icebox | Slots draft + 10 gates caused choice paralysis. jukebox-exp layout is familiar, its regressions sit in coupled state, not layout |
| 2026-12-05 | Implemented the 960 PPQ timing kernel in Gritforge | Gritforge tests and renders run from a standalone checkout |
| 2026-12-05 | Paused M2 for one M4 slice, then restored M2 to Active | Studio can edit project snapshots through core and render the resulting v1 JSON |
| 2026-12-05 | Added the BeepBox-inspired chip voice test module | Pulse lead and triangle bass render from v1 JSON through `VoiceModule` |
