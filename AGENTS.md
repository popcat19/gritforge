# AGENTS

Purpose: extensible, LLM-built music engine in place of the BeepBox monolith. This is the main project.

## Entry points

| file | what it has |
|------|-------------|
| `status.md` | live state, next step, resume steps. Read first, `Start here` is the short version |
| `roadmap.md` | living milestone tracker, WIP cap, Icebox triggers |
| `context.md` | rules and one-line purpose per source file |
| `findings.md` | decisions, evidence and open questions |
| `conventions.md` | key principles: headless first, core and Studio apart |
| `src/kernel.ts` | time conversions, PPQ 960 |
| `~/gridforge/ideas/vision.md` | the owner's original idea (read only) |
| `~/syncthing-shared/gridforge-studio-slots.md` | Studio slot and mod contract |
| `~/syncthing-shared/Designing Gridforge’s Modular Audio Framework ch1-trim.md` | Gridforge architectural seam mapping and anti-v0-bloat rules |

## Build

```bash
bun install
bun test ./src ./studio
bun run test:view             # song viewer in chromium, all setups
bun run test:view touch 360   # only setups with this in their name
bun run check:commit          # types and main tests
bun run check:push            # everything, once
bunx --package typescript@5.9.3 tsc -p .
bun run render
bun run build:dsp   # cargo + nix shell nixpkgs#lld
bun run bench:dsp
```

## Source layout

```
src/kernel.ts                  # time conversions, PPQ 960
src/pattern.ts                 # immutable Pattern and Note ops, ticks
src/schedule.ts                # pattern to sample events via kernel
src/voice.ts                   # Voice type, sine, saw, stack, distort
src/fm-voice.ts                # two-operator FM synthesis voice
src/sample-voice.ts            # WAV buffer playback voice
src/render.ts                  # events and voice to block buffer, 16-bit WAV
src/dsp-wasm.ts                # Rust wasm engine behind the BlockRenderer seam
src/dsp-bench-cli.ts           # TS vs wasm timing and parity
src/mix.ts                     # buffer ops, peak normalize
src/mix-distort.ts             # mix-level tanh distortion
src/wav-read.ts                # 16-bit PCM WAV decode
src/project.ts                 # serializable project schema v1
src/project-kdl.ts             # project schema v1 to and from KDL text
src/render-project.ts          # multi-track project renderer
src/modules/                   # one folder per sound: voice.json, optional voice.ts
src/effects/                   # one folder per effect: effect.json and effect.ts
src/render-cli.ts              # demo chord to out.wav
src/chop-cli.ts                # amen chop demo to out-amen.wav
src/render-project-cli.ts      # render project KDL to WAV
dsp/                           # Rust block DSP engine, wasm32 + native bench
studio/                        # module spec, emitter, workflow intents, mobile UX gates
```

## Conventions

- `~/gridforge` is the owner's separate hand-written hobby. Read only. Never edit, stage, or commit there.
- Time is integer ticks at 960 PPQ. Convert only in `schedule.ts` via kernel.
- Ops are pure. Return new values. No mutation.
- One kernel-backed slice per round. Tests first.
- No layout until the user picks one. UI follows PMD at `~/project-minimalist-design`.
- Findings go to `findings.md` as decisions.
- Check the slice gate in `status.md` and WIP cap in `roadmap.md` before each slice.
- Update `status.md` and `roadmap.md` in lockstep in every slice commit.
- Before a commit: `check:commit`, plus the one `test:view` setup the change touches. Before a push: `check:push` once.
- Repeat only a setup that failed, not the whole run.
- Dev rules: dev-mini. Commits: `type(scope): verb summary`, lowercase, no period.

## Sync

New device: clone this repo, then `bun install`.

## Deploy

GitHub `popcat19/gritforge` serves the committed `site/` directory.
Run `.github/workflows/pages.yml` manually with `workflow_dispatch`.
