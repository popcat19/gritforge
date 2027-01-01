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
| Studio | M1 | The JukeBox node canvas in the song viewer | The owner arranges a real song on a big monitor and keeps the canvas |
| Core | M3 | Effects as folders | Echo approved. The owner hears reverb on a JukeBox song |

## Milestones

### M1: Studio wireframe and module flow

Lead milestone. Lock desktop-first, handheld-safe UX flow with zero implicit menus before building UI.

- [x] Settle open questions in `studio/workflow-intents.md` (v1-relevant: bar cells chosen. Rest deferred to Icebox)
- [x] Finish Studio UX wireframes and flowcharts: JukeBox-first fixed 3-pane v1 (`~/.agent/diagrams/gritforge-studio-v1-ux.html`), passes v1 gate subset in `studio/mobile-ux-gates.md`
- [x] Studio Inspector preview reads `studio/modules.json`. `bun run test:inspector` checks keyboard editing, 28 px targets, edge taps and rail dragging in Chromium.
- [x] Read-only song viewer: scrolling panels, keys, touch and gamepad (`bun run view`, `bun run test:view`)
- [x] Viewer on a phone: scroll and pinch both ways, more room when held sideways
- [x] FL Studio Mobile ideas in the viewer: song above notes, named solid blocks, piano keys, one top bar, round Play
- [x] Ghost notes in the viewer: slim faded notes of the other tracks behind the current one, on by default like JukeBox's Show All Channels
- [x] Sound behind the notes: the spectrum of the whole song in one PMD hue, lined up with the piano keys. Waiting for the owner to look
- [x] Viewer panels fill the width on every screen and snap, so no neighbour is cut off
- [x] Sharper viewer spectrum: 3 steps per semitone, piano keys and hot colours on the PMD OKLCH ruler
- [x] Tried and dropped `/board`, the whole song on one surface. The node canvas is now tried in JukeBox-Exp, branch `node-canvas`, with its own editor and sound
- [x] Panels as nodes on one canvas on large screens, and song files opened by dropping them on the page
- [x] Draw, move, resize and remove notes in the viewer after JukeBox-Exp's piano roll, without its chord and length limits
- [x] Pause rings out, RMI songs and SF3 or DLS sound banks open
- [x] Notes above Tracks, other nodes on request, and controls split into whole song and one node
- [x] One click adds or removes a note, `Ctrl`+click picks one
- [x] A Sound node with the knobs of the current track
- [x] An edit reads the song file once and the sound worker gets the song already read: a knob turned in `pool` (683 KB) is heard after a median of 0.6 to 1.1 s on a busy machine, from 1.3 to 2.2 s
- [x] Time, scrub bar, song queue with shuffle and loop, play on import, and a Fit that is remembered
- [x] SoundFont tracks jump to the notes that can still be heard instead of playing all before them: 944 to 22 ms in the middle of `pool`
- [ ] Try the canvas and note drawing by hand on a big monitor
- [x] Scroll bars, a centred place while playing, a reverb on pause, and SoundFonts swapped by dropping them
- [x] Playback and edits heard before the whole song is made, controls in one dock, a list of keys, and notes heard while drawing
- [x] Nodes as portable folders, bends drawn on notes, following that survives scrolling, and a focus that is remembered
- [x] A song rings out at its end
- [x] Bends edited by drag, typed number or keys
- [ ] JukeBox feature base: bar loop, mute and solo, selection with copy, paste and transpose, rhythm snap, bends and volume by drag, then bars and channels
- [ ] Hear an edit sooner than a whole new render
- [ ] Try the viewer with a real gamepad
- [ ] Try the viewer by hand, then keep or drop the scrolling layout

**Done when:** the owner arranges a real song on the canvas, records keep or drop, and the Inspector preview passes `bun run test:inspector`.

### M2: First real textured beat

Goal: replace BeepBox textures with a real multi-track beat rendered from a plain KDL project file (rough composition first via SoundFonts, custom DSP textures second).

- [x] KDL named `clip` / `place` arrangement schema + preserved opaque unknown nodes + golden render tests (`src/project.ts`, `src/project-kdl.ts`, `src/render-project.test.ts`)
- [x] Add NaN/inf check after render slots (`src/render.ts`, `dsp/src/lib.rs`) + seeded `fast-check` / `proptest` invariants (`src/invariants.test.ts`, `dsp/src/lib.rs`)
- [x] Block render seam (`createBlockRenderer`) + Rust/WASM engine (`dsp/`) with TS parity and timing bench (`bun run bench:dsp`)
- [x] KDL as canonical project file (`src/project-kdl.ts`, `demo-project.kdl`), byte-identical render to the old JSON
- [x] Stereo mix + generic param-slice ABI + `rustysynth` (`.sf2`) voice in `dsp/src/lib.rs` and `src/dsp-wasm.ts` (hash-checked external `.sf2` asset + synthetic test SF2)
- [x] Author and render `first-beat.kdl` via `bun run render:project` (eight bars, 756,000 stereo frames at 44.1 kHz)
- [x] Listen to the rendered beat (owner confirmed)

**Done when:** checked-in KDL beat renders via CLI to a clean stereo WAV and is listened to.

### M3: Extensible kernel seams

Goal: add sounds, effects, importers and ways to write songs without forking (pi-style seams).

Order: saved sounds, then effects as folders, then a second way to write songs.

- [x] Evaluate elapsed-ms pitch breakpoints in Rust with explicit linear-Hz or linear-semitone interpolation (`cd dsp && cargo test pitch::`). No voice wiring in the evaluator.
- [x] Render kick and pop bodies through one phase-integrating sine with separate fades (`cd dsp && cargo run --example kick-pop -- target/kick-pop.wav`). Native proof only, no percussion layers or project voice.
- [x] Accept the dry kick/pop for technical use. Verify same-sound overlaps, sample-accurate retriggers, short gate releases and bit-identical block partitions (`cd dsp && cargo test percussion::`). Full-length demo WAV unchanged.
- [x] Render a native A/B (`cd dsp && cargo run --example kick-pop -- --ab target/kick-ab.wav`). Dry kick at 0–400 ms, silence to 650 ms, same kick at 650–1,050 ms with seeded band-pass noise for the first 20 ms. No normalization. Sustain matches bit for bit.
- [x] Compare A/B. B sounded like a separate hi-hat. Render a quieter, darker 5 ms click C alongside unchanged A/B (`cd dsp && cargo run --example kick-pop -- --abc target/kick-abc.wav`).
- [x] Keep dry A as the reference. The listener could not distinguish tight C from A in five alternating pairs.
- [x] Render dry, mild and strong kicks with matched 20 to 200 ms body RMS (`cd dsp && cargo run --example kick-pop -- --saturation target/kick-saturation.wav`).
- [x] Strong saturation C (drive 6) won for character. Dry A stays the comparison reference.
- [x] Use the voice registry and project validator for contextual KDL completions and diagnostics. Helix completed `drv=7` to `drive=7` and cleared the error offline.
- [x] Check a song before rendering (`bun run check song.kdl`). Helix, `check` and `render:project` share `src/project-check.ts` for voice support, tempo, finite numbers and SoundFont files.
- [x] Add `fm-ratio` in TS and Rust: modulator follows the note, FM amount fades in ms. `fm` songs unchanged.
- [x] Listen to `demo-fm-pluck.kdl`. Verdict: plain character, but works.
- [x] Skip runs of 64 notes that miss the current block. Output unchanged. A 32,768-note, 3 minute sine song drops from 0.147 to 0.038 ms mean per block.
- [x] Play a patch as a flat sorted list of parts (`cd dsp && cargo test patch`). Output is identical at any block size, notes never allocate, and loops need a one-sample wire. 64 notes cost 0.22 ms per 128-sample block against 0.26 ms for handwritten `fm-ratio`.
- [x] Oscillator part: sine, saw and pulse, note ratio or fixed Hz, pitch curves, phase input and self-feedback. The feedback knob costs 0.28 ms for 64 plucks against 0.35 ms for a wired loop.
- [x] Envelope part: bendable stages in ms, hold and release, within 1e-8 of exact curves over 10 s. 64 envelopes cost 0.053 ms per block against 0.088 ms with `exp` on every sample.
- [x] Drive and mix parts. For 64 notes, drive adds about 0.11 ms per block and a four-input mix 0.02 ms. Variable-length wiring raised a wired loop from 0.35 to 0.43 ms, so prefer the feedback knob.
- [x] Rebuild the strong kick (drive 6) from parts and play it in `demo-kick.kdl`. It is within 0.004 of the original for the first 16 samples and 1e-7 after. 64 kicks at once cost 0.47 ms per block.
- [x] Build `fm4`, a 4-operator FM voice with feedback, using only existing parts. 64 notes cost 0.57 ms per block against 0.25 ms for `fm-ratio`.
- [x] Listen to `demo-kick.kdl` and `demo-fm4.kdl`. The tunes sounded machine-written, so judge sounds on real songs. No verdict on the sounds themselves.
- [x] Import JukeBox and Slarmoo's Box songs with their 4-operator FM (`bun run import:jukebox`). On a real 48 s song the difference from Slarmoo's own synth is -48 dB before its EQ and limiter, allowing for a one-sample offset. Across 15 algorithms and 24 feedback types, 348 of 360 pairs are within -30 dB. The rest are strong feedback loops.
- [ ] Listen to an imported JukeBox FM song beside its export
- [x] Keep the notes of JukeBox channels whose instrument has no matching sound, on silent tracks.
- [x] Send patches from TS to Rust as data (`src/patch.ts`, `dsp/src/patch_data.rs`) and move `jukebox-fm` over. Every sample matches the old Rust version across 360 algorithm and feedback pairs and a real 48 s song.
- [x] Save a song and hear the edit (`bun run play song.kdl`). Recorded from a private PipeWire server: edits swap without gaps and a broken save keeps playing.
- [x] Find sound folders by their `voice.json`, readable without running code. Two folders with one name are both refused. Every demo and the imported song render byte-identical.
- [x] Open songs whose sound is missing: silent track, settings kept, sound named with the reason. A misspelled sound name is now a warning, not an error.
- [x] Patch parts for seeded noise, one random value per note, table waves and a low, band, high or gentle filter with a moving cutoff.
- [x] JukeBox noise (`jukebox-noise`). All 15 types match Slarmoo's own synth within about 1 dB in most frequency bands, more only in the lowest band of random types. Of 168 songs, 143 now make sound (99 before) and 50 play every track (23 before).
- [x] Bends, volume moves, held notes, seamless notes, vibrato, pitch shift and detune in JukeBox songs. All 168 songs convert and keep their length, and 107 of them change. In channels whose volume moves, loudness over time now matches Slarmoo's synth at 0.97 or better (0.14 to 0.82 before, leaving out one that already matched).
- [x] Track `eq`, and JukeBox EQ and note filters. Settings match Slarmoo's own functions for all 1,618 filters tried. Soloed channels with filters got closer to its synth in 15 of 16 cases, median 9.8 to 2.8 dB, and the last one is 0.1 dB further off. Key octaves beyond 2 follow JukeBox, which allows 8, not Slarmoo's Box.
- [x] JukeBox chip, custom chip and pulse sounds, with unison. Of 1,073 tracks in 168 songs, 786 now play (460 before) and 64 songs play every track (50 before). Seven whole songs were compared with the same channels in Slarmoo's synth and without effects Gritforge lacks. They differ by 0.4 to 4.3 dB, and all got closer.
- [ ] JukeBox Picked String, harmonics, drumset and spectrum sounds. 202 tracks.
- [x] Effects as folders, added the same way as sounds, with `echo` first. JukeBox echo is imported on 98 tracks in 52 test songs. Songs without effects render byte-identical
- [x] Listen to the echo (owner approved)
- [x] Open MIDI files (`bun run import song.mid`) and play bends and volume moves on SoundFont tracks. Four songs follow FluidSynth's loudness at 0.90 to 0.99 with the same SoundFont, 1 to 2.5 dB darker above 1.6 kHz
- [ ] Listen to an imported MIDI song
- [ ] WAV and FLAC as whole songs, then VGM
- [ ] Reverb as an effect folder, then chorus and bitcrusher, each also imported from JukeBox
- [x] JukeBox FM envelopes on operator level, ratio and feedback, and the small Hz offsets. They were why imported FM sounded too bright: above 5 kHz one song went from 3 to 6 dB too loud to within 1 dB.
- [ ] JukeBox operator waves other than sine
- [x] Fit synth drums to recorded hits (`bun run fit`). Four amen hits end up 1.4 to 1.7 dB from the recording per band on average, and six hits from the drum part of the *Mental Deterioration* rev 4 cover 1.3 to 2.9 dB, with no settings chosen per drum. That second drum part is itself synthetic. Only its lowest tone may fall in pitch, as falling mid and high tones sounded like a laser. Tones stop at 2 kHz and noise covers the rest, as steady high tones sounded bitcrushed. Noise bands stay wide and a low pass sets the very top, as narrow bands and extra hiss sounded like a radio. Fades are capped, as long ones pile up between hits into a steady whine, and the low end of the first 60 ms is scored by itself.
- [x] Play and chop a recording in songs (`bun run import loop.wav song.kdl`, `demo-chop.kdl`), with tune, ring and body knobs on the ringing tones of each hit. The listener found all-synth drums thin, whiny and unlike the source, so the rest of each hit stays real audio.
- [ ] Listen to `demo-chop.kdl` and the tuned breaks in it
- [ ] Drop or keep `bun run fit`: no song uses fitted drums
- [x] `hat`, `snare` and `filter-bass` as patches (`demo-drums.kdl`).
- [x] Attack, decay, sustain and release knobs on those three, from one shared `adsr()` in `src/patch.ts`. Defaults stay within 0.2 dB of the first version.
- [ ] Listen to `hat`, `snare`, `filter-bass` and `jukebox-noise` on a real song
- [x] Open Furnace songs as notes (`bun run import song.fur`). Every cell of 373 demo songs matches Furnace's own text export. In *RESTART*, all 5,655 notes that start without a glide match the chip log to the tick, including 4 that are cut before they sound.
- [x] Play slides, glides, vibrato and volume moves inside notes (`bend`, `volume`, `vibrato`), for every sound (SoundFonts followed with the MIDI import). In *RESTART*, all 6,232 converted notes start on a chip key-on (2 key-ons are left over), and pitch is within 0.12 semitones on 99.6% of ticks for sounds without arpeggio or pitch steps of their own. Next to Furnace's render, tone per moment differs by 2.6 dB instead of 4.1.
- [x] Add chip wave shapes and an OPL3 sound (`opl`). Next to Furnace's own render of *RESTART*, every band from 200 Hz to 16 kHz is within about 2 dB, overall loudness follows the original (correlation 0.93), and its instruments played alone differ by 1.9 dB in tone (median).
- [ ] Four-operator OPL3 sounds and longer step lists inside sounds, once a song needs them
- [ ] Flat topological DSP node graph in `dsp/src/lib.rs` with stateless + stateful primitives (`noise`, `modal`, `svf-filter`, `adsr`, `delay`, WAV sample playback)
- [x] Saved sounds: a track's voice, EQ and gain under a name, used in another song (`bun run sound`). An FM sound from one JukeBox song plays in another, and `play` picks it up while looping
- [x] Listen to a saved sound in another song (owner confirmed it is the same instrument)
- [ ] Save sounds that need a file: SoundFonts and slices
- [ ] Richer presets (data-only params, sparse ADSR/breakpoint envelopes, `(pitch, velocity)` curves)
- [ ] Second way to write songs, a "ruleset" (small tracker, step grid or pattern text) + one modifier (groove or transpose)

**Done when:** one song uses two rulesets, one modifier, and data presets/DSP graph over unchanged `schedule.ts`.

### M4: First playable Studio shell

Goal: live loop-tweak workflow in browser over the same headless kernel (Model A: vanilla TS + PMD DOM controls + swappable GPU canvas + Rust/WASM playback).

- [x] Immutable project edits for adding and removing notes and changing voice params.
- [x] Clip placement edits with undo in the song viewer, off unless started with `--edit` (`src/song-edit.ts`)
- [x] Note edits with undo in the song viewer (`src/note-edit.ts`)
- [ ] Command layer + undo for param edits + Rust transport clock & voice pool
- [ ] Minimal hybrid shell wired to M1 wireframe (PMD DOM `Transport` + auto-generated `Inspector`, swappable GPU canvas `Pattern Grid` + `Bar-Cell Arranger` over `place` rows, zero idle rAF on pause)
- [ ] Real-time playback parity check against CLI WAV export (tolerance-bounded) + Playwright axe/geometry/idle-rAF sweep

**Done when:** edit notes and tweak params live without restart, export matches CLI render within float tolerance.

## Icebox

Ideas parked until their unlock trigger fires. Do not pull early.

| idea | unlock trigger |
|------|----------------|
| Hybrid ~20 ms transient WAV + modal sustain | M3 modal attacks sound too soft on a real beat |
| Offline DDSP sample-to-patch fitter (`PyTorch` + MR-STFT/JTFS) | M3 preset schema is stable |
| Penpot plugin building components from `studio/modules.json` | A layout needs visual mockups that PMD's live preview cannot show |
| Sidechain mix stage | A real beat needs kick-ducked bus |
| Timeline audio-stem clips (long WAV regions) | A real song needs vocals or bounced stems on the timeline |
| Studio sharing, packs, `studio.lock`, layered declarative config | 2+ real Studio mods exist |
| Niri strip shell: Seed/Grow/Sound workspaces, focused pane + peeks, docks/floats, role swap | v1 3-pane shell edits one full song end to end |
| 3x3 proximity jump, gamepad bindings, command palette, onboarding window | v1 3-pane shell edits one full song end to end |
| Native Rust `wgpu` desktop GUI (replacing browser shell) | Model A browser/PWA shell hits real platform ceilings |
| 960 vs 1360 PPQ test, render CLI Nix flake, spaced repetition deck | Dedicated side-quest round |

## Revisions

| date | change | why |
|------|--------|-----|
| 2026-12-31 | Moved the Penpot plugin to Icebox and changed M1's finish line | PMD exports and live KDL editing cover component work without a second copy of the UI |
| 2026-12-31 | Replaced the fixed 3 panes with nodes on a canvas, taken from JukeBox-Exp, ahead of the gamepad trial | Owner finds a canvas easier to manage than one big pane on a big monitor |
| 2026-11-25 | Created roadmap with M1 Studio wireframe lead + 1 Core / 1 Studio WIP cap | Ground progression in Gridforge seams and stop feature bloat |
| 2026-11-27 | Pulled Rust/WASM DSP from Icebox as a measured Core slice, ahead of M2 voices | Owner wants resource-optimal and wasm-compatible core. TS hit 3.22 ms on a 2.667 ms block, wasm max 0.94 ms (`findings.md` Decision 12) |
| 2026-11-27 | Pulled KDL from Icebox: canonical project file now, ahead of M2 voices (done as the Core slice) | Text-friendly composition is an intent. Switching with one demo file costs less than after real songs exist |
| 2026-11-27 | Locked Studio v1 to JukeBox-first fixed 3 panes (Grid, Bar-Cell Arranger, Inspector) + Transport. Niri workspaces and extra input layers to Icebox | Slots draft + 10 gates caused choice paralysis. jukebox-exp layout is familiar, its regressions sit in coupled state, not layout |
| 2026-11-30 | Pulled `rustysynth` (`.sf2`), stereo mix, and KDL `clip`/`place` + unknown-node preservation into M2; moved `noise`/`modal` into M3 flat DSP graph; locked Model A hybrid Studio + fuzz/Playwright verification | Rough composition first, custom DSP textures second (`findings.md` Decisions 13-15); JukeBox-Exp Probe A/B + PMD hardening proved Model A hybrid GPU+DOM and `fast-check` invariant value |
| 2026-12-05 | Implemented the 960 PPQ timing kernel in Gritforge | Gritforge tests and renders run from a standalone checkout |
| 2026-12-05 | Paused M2 for one M4 slice, then restored M2 to Active | Studio can edit project snapshots through core and render the resulting v1 JSON |
| 2026-12-05 | Added the BeepBox-inspired chip voice test module | Pulse lead and triangle bass render from v1 JSON through `VoiceModule` |
| 2026-12-18 | Checked M1 Inspector inputs in an isolated DOM preview | Penpot geometry alone cannot verify keyboard editing or touch dispatch. Project commands and playback stay in M4. |
| 2026-12-22 | Followed the completed kick attack comparison with an M3 saturation test | Dry A and tight C sounded alike. Match body RMS to compare changes in punch and tail. |
| 2026-12-23 | Followed the completed saturation comparison with one headless KDL authoring slice | Use the same parameter bounds and project checks while editing and rendering. |
| 2026-12-26 | Added a shared song check before the next synthesis proof | Helix accepted songs that the renderer rejected. |
| 2026-12-26 | Added `fm-ratio` before the DSP graph | `fm` takes `modRatio` in Hz, so its tone changes with pitch and cannot make plucks. |
| 2026-12-26 | Skipped out-of-block notes before the DSP graph | Every block walked every note, so cost grew with song length. |
| 2026-12-26 | Made JukeBox and Slarmoo's Box the first module to use project data and patches together | Real songs replace generated demo tunes. Modules are folders in this repo. Split one out when another project needs it. |
| 2026-12-26 | Modules describe sounds as data, following Pi Roam's plugin design | A new sound needed edits in three shared files. Skipped its accounts, permissions, multiple processes and plugin installs. |
| 2026-12-28 | Put a read-only song viewer ahead of the Penpot Inspector item, trying the scrolling panels and gamepad early. The v1 three-pane lock and the Icebox rows stay | Owner finds text hard without a picture of the song, and asked for a scrolling, gamepad-ready layout. A view-only page tests the feel cheaply |
| 2026-12-28 | Pulled clip editing from M4 into the song viewer. The three-pane Studio and its PMD hold stay | Owner asked to arrange clips by touch after choosing them worked. Edits patch the song text because rewriting the file loses comments |
| 2026-12-29 | Made Gritforge the main project, no longer a source for a hand-written Gridforge port | Owner wants an extensible base in place of the BeepBox monolith, and results that do not depend on writing it by hand |
| 2026-12-29 | Put saved sounds ahead of the DSP graph as the active Core item. Effects as folders come next, then a second way to write songs | Sounds can already be added as folders. These are the next gaps, and each one can be heard |
