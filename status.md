# Status

Purpose: live state and intent of gritforge. Read first in any new session or device. Update in the same commit as every slice.

## Start here

- **Works:** write or import a song as text, reuse a sound from one song in another, hear edits on save, look at it in a browser, make a WAV.
- **Next:** build reverb the same way as echo.
- **Hear it:** `bun run play demo-fm4.kdl` (once per device: `bun install`, `bun run build:dsp`)

## Intent

- Gritforge is the main project: an extensible base in place of the BeepBox monolith. LLM-built on purpose.
- One thing at a time. Each step ends with something to hear.
- Replace BeepBox workflows with better textures, without relearning a full DAW that hides controls in implicit menus.
- Extensible without forking (pi-agent style): small headless kernel with deliberate seams (`Raw clip → Ruleset → Modifiers → Schedule (960 PPQ) → Processors → Host`), plus swappable Studio mods over kernel commands.
- `~/gridforge` is the owner's separate hand-written hobby. Nothing here waits for it.
- JukeBox-Exp is the song editor for now. Songs go one way, from JukeBox to Gritforge.
- No new abstraction until a second concrete use (`ch1-trim.md`). Keep core small until real beats prove each seam.
- Studio UX wireframes and flowcharts run alongside core slices: desktop and keyboard first, without fundamentally breaking future gamepad and handheld/mobile touch.

## Non-goals

- A traditional menu-heavy DAW.
- A BeepBox fork (monolithic URL/JSON state, Web Audio lock-in, rigid routing).
- A premature package manager, registry, lockfile, or capability stack (v0 failure mode).
- Real-time or AOT neural instrument synthesis (fails latency/polyphony or breaks live loop-tweak editing).
- Being only a JukeBox player. JukeBox is one way to write songs, not the only one.

## Done when

- A beat is written as KDL text, rendered by CLI, and heard.

## Slice gate

- A slice must be an Active item in `roadmap.md` (max 1 Core + 1 Studio active), serve Intent, or close an Open item in `findings.md`. Otherwise it goes to Icebox in `roadmap.md`.

## What can be added without forking

| add your own | today |
|---|---|
| Sounds | yes: a folder in `src/modules/`, no engine edits if the existing patch parts are enough |
| Song importers | partly: JukeBox, Furnace and MIDI work, wired by hand in `src/import-song.ts` |
| Effects | yes: a folder in `src/effects/`, no engine edits if the existing patch parts are enough. Only `echo` so far |
| Ways to write a song | no: only KDL text and imports |
| Editor | no: a viewer that can edit clips and notes with `--edit` |

## Now

| area | state |
|------|-------|
| Time | local 960 PPQ kernel with tick and sample conversions |
| Voices | sine, polyBLEP saw, FM, detune stack, tanh distort, sample playback |
| Track EQ | `eq { low-pass hz=.. resonance=..; high-pass ..; peak hz=.. db=.. }` in a track, on any sound including SoundFonts. Rust engine only |
| Note fields | offset, rate, reverse, velocity, attackMs, releaseMs, plus `bend`, `volume` and `vibrato` lines inside the note. Songs with those lines render in the Rust engine. SoundFont tracks play them too, updated every 64 samples. On SoundFont drums the newest note steers the whole kit |
| Render | block seam (`createBlockRenderer`, no allocation in `process`), NaN/inf sample guard (`assertFiniteSamples`), gain, per-note envelope, peak normalize, mix-level distortion |
| DSP engine | Rust in `dsp/`, wasm32 C ABI (`gf_params_ptr`, `gf_add_track_params`, `gf_sf2_alloc`/`gf_sf2_commit`, `gf_out_l_ptr`/`gf_out_r_ptr`), stereo equal-power pan, `rustysynth` `.sf2` playback, non-finite guard, skips runs of 64 notes that miss the block, `proptest` + `fast-check` invariants, parity 1.43e-6. `bun run build:dsp`, `bun run bench:dsp` |
| Patches | Songs can play the built-in `kick` and `fm4` patches. A voice module can describe its sound as a patch in TS (`src/patch.ts`), sent to Rust as data. `jukebox-fm` works this way. Writing patches in KDL is not supported yet. `dsp/src/patch.rs` sorts wired `Osc`, `Fade`, `Envelope`, `Drive`, `Mix` and `Curve` parts at load and plays 64-sample chunks. `Osc` is a sine, saw or pulse that follows the note by ratio or takes Hz, with phase, feedback and level knobs. `Curve` outputs Hz from a `PitchCurve`. `Envelope` plays bendable stages in ms, holds, then releases. `release` and `retrigger` continue from the current level, and jumps after the note starts take 1 ms. `Drive` is tanh without oversampling. `Mix` sums any number of (input, level) pairs. `Twang` is a fast drop that lingers, `KeyLevel` makes high notes quieter. Any knob takes a fixed value, a part, or a part one sample ago. A loop without a one-sample wire is rejected. A patch with a loop runs sample by sample. The three-part pluck matches `fm-ratio` within 1e-8. Cost: `cd dsp && cargo run --release --example patch-cost` |
| Pitch curves | Rust `PitchCurve` evaluates elapsed ms without per-query allocation. At 55 ms the shaped-body test gives 100 Hz in linear semitones and 125 Hz in linear Hz. Native kick/pop hits share prepared pitch on retrigger. Overlapping voices keep independent phase and gain across block boundaries. |
| Modules | One folder per sound in `src/modules/`, found by its `voice.json`. A broken folder is left out with a reason, and two with one name are both refused. sine, saw-lead, fm, fm-ratio, kick, fm4, jukebox-fm, jukebox-noise, jukebox-chip, jukebox-custom-chip, jukebox-pwm, hat, snare, filter-bass, opl, beepbox-chip built in. `kick`, `fm4` and `jukebox-fm` are Rust only, so their songs render in stereo. Sounds with their own envelope ignore note `attackMs`, and note `releaseMs` limits how long they ring on. `kick` also ignores pitch and needs a 400 ms note to ring in full. In `fm`, `modRatio` is a fixed Hz value kept for existing songs. In `fm-ratio` it follows the note, and `modIndex` fades to `modSustain` with time constant `modDecayMs` |
| Project | schema v1, immutable inline note and voice param edits, KDL canonical file (`src/project-kdl.ts`), inline `pattern` or named `clip`/`place`, preserved opaque `unknownNodes`, golden render regression tests |
| Demos | `bun run render` chord. `bun run chop` amen chops. `demo-project.kdl` smoke render. `demo-beepbox-chip.kdl` chip voice demo. `demo-fm-pluck.kdl` FM plucks and bass, judged plain but working. `demo-kick.kdl` kick and FM bass, `demo-fm4.kdl` the same phrase on `fm-ratio` then `fm4` at matched loudness. Both were listened to: the tunes sounded machine-written, no verdict on the sounds. `first-beat.kdl` eight-bar stereo beat, verified by CLI. |
| Play | `bun run play song.kdl` loops a song through PipeWire. A save is heard after about 0.2 s, crossfaded over 20 ms at the same musical moment. A broken save keeps the last good version. SoundFont file changes are only picked up with the next song edit |
| JukeBox import | `bun run import song.json song.kdl` converts JukeBox and Slarmoo's Box JSON and prints everything it leaves out. 4-operator FM, noise, chip, custom chip and pulse channels play, with unison. Other instruments keep their notes on a silent track named after the instrument, for example `jukebox-harmonics`. Chips that play a recording become a silent `jukebox-sample`, as the song file does not hold the sound. Bends, volume moves, held notes, seamless notes, vibrato, pitch shift and detune are converted. Fixed filters and the song EQ become the `eq` of each track, and filters moved by an envelope become knobs of the sound. So do envelopes on FM levels, ratios and feedback. Drum rows become pitches 36 to 102. Echo is converted, except when it moves. Missing: sliding transitions, reverb and other effects, automation, other instruments, second instruments, non-sine operators |
| Effects | `effect "echo" beats= level= repeat= highs=` in a track, any number, run in order after the `eq`. Each is a folder in `src/effects/` with `effect.json` and `effect.ts`, described as a patch with the parts `sound` (what comes in) and `delay` (which may sit in a loop). Rust engine only. A missing effect is a warning and the track plays without it. Echoes stop where the song ends. Three echoes raise *Recursion1Loop* from 0.036 to 0.046 ms per 128-sample block |
| Saved sounds | `bun run sound save song.kdl <track> <name>` writes a two-bar song with the voice, EQ, effects and gain of a track to `sounds/` (ignored by git, `GRITFORGE_SOUNDS` picks another folder). `bun run sound use <name> song.kdl <track>` patches the song's text, so notes, pan, comments and spacing stay, and leaves the previous version in `.bak`. A song holds a copy of the sound, not a link. Tracks with `sf2`, `slices` or a missing sound are refused |
| Slices | `bun run import loop.wav song.kdl` cuts a 16-bit WAV loop into two slices per beat at a guessed tempo. `sample "id" path= slices= sha256=` plus `voice "slices"` plays them in stereo, note pitch picks the slice. Neutral knobs play the recording itself: the imported amen differs from its file by at most 2 of 32,768 steps. `tune`, `ring` and `body` change 12 ringing tones per hit found in TS (`src/ring-split.ts`), the rest is untouched audio. The first change of a knob is heard after about 3 s for a two-bar loop, on a second thread while the old version keeps playing. Slices are equal parts of the loop, not placed on hits |
| Drum fitting | `bun run fit drums.wav drums.json name=<start seconds>+<length ms>` finds the tones of a recorded hit, searches for the closest patch and writes its settings plus a WAV that plays each real hit then its synth. Fitted drums cannot be used in songs. The `slices` sound took over for source fidelity. Hits must be listed by hand |
| MIDI import | `bun run import song.mid song.kdl [sounds.sf2]` plays the file through a SoundFont (`samples/timgm6mb.sf2` unless given, or `GRITFORGE_SOUNDFONT`). Notes keep their time through tempo changes, with bends, volume moves, mod wheel and pedal. Left out: reverb, chorus, aftertouch, and pan moves inside a track with more than 4 positions. Very large files (over about 5 MB of song text) are slow to open |
| Furnace import | `bun run import song.fur song.kdl` reads file versions 157 to 239 and prints everything it leaves out. Notes keep their time, pitch, side and level, one track per instrument and side. Two-operator OPL, OPL2 and OPL3 instruments play through the `opl` sound with their own settings. Everything else stays silent, for example `furnace-snes`. Slides, glides, vibrato, arpeggios and volume moves become `bend`, `vibrato` and `volume` lines. Levels are only known for OPL chips |
| Docs | `roadmap.md`, `conventions.md`, `findings.md`, `studio/modules-spec.md`, `studio/workflow-intents.md`, `studio/mobile-ux-gates.md`, render pipeline page in `~/.agent/diagrams/` |
| Song viewer | Prototype. Read only unless started with `--edit`, which lets anyone who can open the page move, copy, add and delete clips by whole bars, with undo. Edits change only that clip's or note's text in the KDL. Gamepad editing is not built. `bun run view <songs or folders> [--host <address>] [--port 3960]` shows Songs, Song with Notes below it, and Spectrum as a strip. A one-surface trial was dropped. Large screens use the node canvas described below. It always stops on one panel at full width, with only a blank edge of the next one showing. Spectrum has 3 steps per semitone beside piano keys, in hot colours scaled to the song's loudest moment. A line between Song and Notes drags or taps to share the height. Notes shows the other tracks' notes slim and faded behind the current ones (`Ghost` or `G`, on by default), but never mixes drums, melodic tracks and slices of different recordings. On melodic tracks the loudness of the whole song glows behind the notes in one PMD hue (the wave button or `H`, on by default), and the notes turn see-through. Layout ideas come from FL Studio Mobile. On a phone held sideways Notes sits beside Song, and phones set to a small display size get everything scaled up. Songs loop until Loop is off, then the end returns to bar 1. A save redraws it, a broken save keeps the last good picture. Keys, touch and gamepad run the same commands. Drag scrolls both ways, pinch zooms width or height, a tap or a drag on the bar numbers moves the place. A tap on a block or note chooses it and leaves the place alone. Notes keep their size, so a bigger Notes panel shows more keys and bars. Checked in Chromium with a simulated gamepad (`bun run test:view`), a real one is not tried yet. Firefox hides gamepads on plain http. Sound is rendered on the server, so long songs take seconds after each save. Bars are always 4 beats. Uses PMD v0.18.0. `Follow` (`F`, on by default) keeps the place in the middle while playing and waits 3 s after a scroll or click, as in JukeBox. Song time is evened out per frame (`steady-clock.ts`), because the browser reports it in lumps. Sounding notes light up, ghost notes too. Only notes in view are searched, and Song repaints only when it changes. The spectrum is measured in 6.4 s parts only when they come into view (`spectrum-parts.ts`). The server keeps the last 3 rendered songs in memory for that. With a mouse each panel has scroll bars, with the place marked. When all rows are in view the wheel moves through the song |
| Viewer canvas | From 900 px wide and 561 px tall the panels are nodes on one canvas, ported from JukeBox-Exp: move, resize, zoom, Focus (`F4`), Tidy (`T`), remembered per browser. `C` or the Canvas button switches to the scrolling panels, which phones keep. Touch screens start with panels. Tidy puts Notes on top and Tracks below (owner chose this, as in BeepBox). Songs and Spectrum open from their buttons in the dock. A click on a gap in Tracks adds the clip last picked in that track, moved back when only that fits. The list in the title bar picks another. The Sound node on the right turns the volume, pan, sound and effect knobs of the current track, built from each module's `params`, one save and undo per turn. No cables (owner: must not be unintuitive like Audiotool). Not carried over: Follow and edge scroll The current node has a `base06` outline, as PMD asks for the active card, and keeps its fill so its text stays readable |
| Drawing notes | With `--edit`, Notes works like JukeBox-Exp's piano roll (pencil button or `P`, on with a mouse, off on touch): click adds or removes, a drag on empty space draws, sideways on a note moves its closest end, up or down carries it. Snaps to a quarter beat, `Ctrl` to a 24th. Any number of notes may overlap at any lengths, only notes on the same key stop each other. A clip changes everywhere it plays. Not carried over: selections, bends and volume by drag, scales, hearing a note while drawing. A long song takes seconds to sound new after each edit (`pool` about 10 s) |
| Pause | The song stops at once and a reverb of its last moments rings on for about 1 s (`player.ts`, a `ConvolverNode`). The reverb is silent while playing, so the song itself is unchanged. Edits while playing crossfade |
| Song end | What still sounds at the end rings on, up to 8 s, over silence or over the next round of a loop. Only in the viewer: rendered files still stop at the end |
| Edit speed | `src/song-text.ts` keeps the last two texts that were read, so the steps of one edit share them. Nobody may change what it returns. The server hands the song it read to the worker that makes the first sound (`loadSounds`). |
| Clean up | The Songs node ticks queue entries, songs and SoundFonts, and removes them in one batch with one undo. Files move to `removed/` in the drop folder, which is never emptied by itself. Songs from other folders only leave the list, kept in `removed/hidden.json`. SoundFonts a remaining song needs cannot go. |
| **Messages** | What went wrong shows in a PMD panel in the free space beside the dock, so no node moves. Without 240 px there it goes above the nodes. In panels, as on a phone, it lies over their lower end, so no panel moves. A file is named once, in the title. |
| **Narrow bar** | Below 640 px, Loop, Follow, All and Keys are pictures, so the bar takes three rows instead of four. |
| **Test speed** | Quick tests run in 4 processes and types are checked incrementally (`check:types`). Browser checks start with the long ones, 6 at once; `JOBS` changes that. |
| PMD parts | Buttons, tooltips, sliders, number fields, folds and lists in the viewer come from PMD v0.19.0. Viewer CSS only places them, and the `canvas edit pure parts` browser check fails when a rule restyles one. PMD's CSS is served untouched from `/pmd/`, because Bun's bundler turns `:is()` into `:-webkit-any()` and then other PMD rules win. The same check compares every part with the viewer's CSS off, and measures shared edges. |
| Listening | A song opens on its first melody that can be heard, not on drums. Its ring-out is made right after opening, so the end is not cut. The Songs node lists the SoundFonts, marks the one in use and keeps the chosen one for new MIDI files. Time and a scrub bar above the dock buttons. The Songs node holds a queue with Shuffle, Queue all and Clear, and `Play on import` (off at first). `L` goes through Loop on, off and queue, `N` skips. The first song queued turns Loop on into Loop queue. `K` goes through Fit off, used and all, kept per node. Zooming rows by hand turns Fit off. All of it is remembered in the browser. |
| First play | The server keeps the first 6 seconds of every song ready (`starts.ts`), made one song at a time after it starts. Play from the top begins at the first note, a loop still plays the silent intro. The finished file takes over at the next pause or jump |
| Hearing keys | While paused, a drawn note, a note dragged to another key and a clicked piano key are heard (`one-note.ts`). First step of the JukeBox feature base |
| Viewer nodes | Each node is a folder in `studio/song_viewer/nodes/` behind the contract in `node_kit/node.ts`, listed in `nodes/registry.ts`. Nodes never reach the page or each other, and the page and canvas know none by name (`registry.test.ts`) |
| Notes | Solid notes with the sound laid over them at 40 %, clear bar and beat lines, bends and vibrato drawn as the shape of the note. A click picks a note and the next one removes it. Dragging a picked note up or down bends it, sideways moves it, its ends resize and `Alt` changes its key. Each of these also has a typed number and keys (`note-fields.ts`), which is the rule for every later drag. `K` or Fit shows the keys in use, then all, then back. The wheel zooms on the piano keys and on the bar numbers. Rows of every C and G are tinted, as JukeBox tints its root and fifth |
| Node zoom | `Ctrl`+wheel over a node, or `{` `}`, draws its insides smaller or larger while the node keeps its place and size. Over a title bar or beside the nodes it zooms the canvas. Remembered, and Tidy undoes it |
| Spectrum | A-weighted, with a window per pitch that is shorter the higher the note (0.17 s at most), as FFmpeg's showcqt does. Not true constant Q in the bass, which would need over a second. `loudness.ts` |
| Controls | On the canvas the dock has what is for the whole song: playback, history, an on/off button per node, Show every node, Tidy and Keys, with no menus (owner). A button closes a node in view and brings back any other. `0` goes back to 100 %. What changes one node sits in its title bar, only while it is the current one. That is one row for all of it (owner: compact), and what does not fit scrolls sideways with the wheel. `?` or the Keys button lists every key |
| Sound banks | SF2 plays in the Rust engine. `src/sound-bank.ts` uses spessasynth_core 4.4.16 to turn SF3 and DLS, and SF2 files the engine refuses, into SF2: `bun run import sounds.sf3 sounds.sf2`. RMI songs play the bank inside them |
| Dropped files | `--drops <folder>` lets the page take `.kdl .json .fur .mid .midi .rmi .wav .sf2 .sf3 .dls` by drag and drop or the Open a file button, up to 1 GB. A sound bank plays the MIDI files dropped with it. Dropped alone, it replaces the SoundFont of the open song, also while playing, and undo brings the old one back. Dropped songs can be edited even without `--edit`. Each is converted and saved in that folder under a free name. Anyone who can open the page can add files |
| Studio v1 | Nodes on a canvas replace the fixed 3 panes (owner, 2026-12-31). Still planned: Pattern Grid, Bar-Cell Arranger, Inspector + Transport. Model A hybrid (PMD DOM controls + swappable GPU canvas + Rust/WASM playback) verified via `JukeBox-Exp` Probe A/B and `PMD` hardening. Wireframe at `~/.agent/diagrams/gritforge-studio-v1-ux.html`. Niri workspaces deferred |

Verify with `bun test ./src` and `bunx --package typescript@5.9.3 tsc -p .`. DSP: `bun run build:dsp && bun run bench:dsp`. Check unpushed work with `git log origin/main..HEAD`.

## Next

Tracked in `roadmap.md` (1 Studio + 1 Core WIP cap, M1 lead):

- **Studio (M1):** Arrange a real song on the viewer canvas on a big monitor, then record keep or drop. Penpot is in the Icebox.
- **Core (M3):** effects as folders. `echo` works and JukeBox songs bring theirs along, approved by the owner. Next: reverb, then a second way to write songs.

## Edit a song in Helix

From the repo root, run `bun install --frozen-lockfile` once with dev dependencies, then `hx --health kdl` and `hx demo-project.kdl`. The local `.helix/languages.toml` starts `bun src/project-lsp.ts --stdio`. Install `kdlfmt` separately for formatting. The server needs no audio device, samples, WASM build or network after install.

In insert mode use Ctrl-x inside a voice ID, parameter or clip reference. On the saw-lead line, change `drive=4` to `drv=4` and request completion after `dr`. Accept `drive` to repair just the key. A new parameter includes its default. The editor reports the first project structure error, then checks voice parameters and warns when playback rounds or clamps a value. Song rules use the `gritforge-project` header. The kit handles KDL syntax and cursor positions. The server never starts playback or writes the song.

## Check a song

`bun run check song.kdl` reports `file:line:column` problems without writing a WAV. Add `--stereo` to check the Rust renderer. Errors exit 1 and also stop `render:project`. Warnings do not. Tempo must be positive and numbers finite. SoundFont files are checked for presence and hash when the song renders in stereo. Helix shows the same results, except that only the CLI loads SoundFonts into the engine. A sound with only a TS `create` warns in mono and fails in stereo. All built-in sounds play in both.

## Render the kick and pop

```bash
cd dsp
cargo run --example kick-pop -- target/kick-pop.wav
cargo run --example kick-pop -- --ab target/kick-ab.wav
cargo run --example kick-pop -- --abc target/kick-abc.wav
cargo run --example kick-pop -- --saturation target/kick-saturation.wav
cargo test --example kick-pop
cargo test percussion:: -- --nocapture
```

The dry kick and pop are accepted as a technical baseline. `Hit::start` prepares pitch before rendering. Split a block at the event sample. `Renderer::release` fades from the gain at that sample over 1,200 kick frames or 576 pop frames unless the natural fade ends sooner. `Renderer::retrigger` restarts at phase and gain zero and returns the old voice for the caller to render and mix alongside it. Neither operation allocates.

Replace the output path to write elsewhere. The 48 kHz mono PCM16 WAV contains a 400 ms kick, 250 ms of silence and a 150 ms pop. The dry kick sine differs from the analytic Ricochet body by at most 0.002821 in the measured render (test limit 0.005 across 19,200 samples). The comparison excludes gain, saturation and click. The dry demo remains byte-identical.

`kick-ab.wav` uses the same format and gain with no normalization. A is dry at 0–400 ms. Silence runs from 400–650 ms. B is the same kick at 650–1,050 ms. `KICK.with_noise_attack(42)` adds noise through a seven-tap band-pass filter from 650–670 ms. The layer rises for 0.5 ms and decays quadratically. From frame 960 of B the sustain is bit-identical to A. Release stops the rise and applies the gate fade without extending the attack. Retrigger resets the seed and filter while the returned tail keeps its own state. No project voice or WASM ABI changes.

`kick-abc.wav` keeps A and B unchanged, then adds C at 1,300 ms. `KICK.with_tight_click(42)` uses the same noise seed, two stages of smoothing and a six-sample difference. The quieter click rises for 0.25 ms and ends at 5 ms. The remaining 395 ms match A bit for bit. In five alternating A/C pairs, the listener heard no difference. B sounded like a separate hi-hat.

`kick-saturation.wav` uses the dry kick with no noise for all three hits. Dry starts at 0 ms, mild at 650 ms and strong at 1,300 ms. The example applies `gain * tanh(drive * sample)` after the envelope with drives 2 and 6. Each drive gets one fixed gain matching dry RMS over 20 to 200 ms (frames 960 through 9,599). All three bodies measure −13.93 dBFS RMS in the WAV. Attack and tail levels can differ. The listener picked strong C for its character. Dry A remains the reference.

## Render the first beat

`first-beat.kdl` pins TimGM6mb from Debian’s `timgm6mb-soundfont` 1.3-5 package. The CLI checks the SoundFont SHA-256 before rendering.

```bash
(
  set -euo pipefail
  beat_tmp=$(mktemp -d)
  trap 'rm -rf "$beat_tmp"' EXIT
  curl -fsSL https://deb.debian.org/debian/pool/main/t/timgm6mb-soundfont/timgm6mb-soundfont_1.3-5_all.deb -o "$beat_tmp/font.deb"
  ar p "$beat_tmp/font.deb" data.tar.xz | tar -xJf - -C "$beat_tmp" ./usr/share/sounds/sf2/TimGM6mb.sf2
  install -Dm644 "$beat_tmp/usr/share/sounds/sf2/TimGM6mb.sf2" samples/timgm6mb.sf2
)
bun run build:dsp
bun run render:project first-beat.kdl /tmp/gritforge-first-beat.wav
```

## Parked

Full Icebox with unlock triggers lives in `roadmap.md`. Open design questions live in `findings.md`.

## Studio modules (Penpot)

- `studio/modules-spec.md`: component contract mapping ParamSpec to controls
- `studio/emit-modules.ts`: emits `studio/modules.json` from the registry
- `studio/modules.json`: current manifest, Penpot plugin input
- `bun run inspector`: local preview of the voices in `studio/modules.json`. Edits stay in the page, with no playback.
- `bun run test:inspector`: manifest drift and 24 disjoint label, field and rail regions (28 px minimum). Checks saw-lead keyboard input at 1280 px and emulated edge taps and drag at 360 and 320 px. Requires Chromium on PATH or `CHROMIUM_PATH`.
- Penpot instances are parked. See the Icebox in `roadmap.md`.

## Resume on a new device

```bash
git clone https://github.com/popcat19/gritforge.git
cd gritforge
bun install
bun test ./src
bun run render
```

For the optional sample chop demo:

```bash
mkdir -p samples && curl -L -o samples/cw_amen02_165.wav https://file.garden/aWKwwS8voz-ck1Fb/cw_amen02_165.wav
bun run chop
```

- `samples/` is gitignored. The amen loop is the owner's own upload.
- Studio slots draft lives at `~/syncthing-shared/gridforge-studio-slots.md` on this device.
- `~/gridforge` is read only for agents.

## Working agreements

- Explain with worked numbers. Tests are the check.
- One slice per round. Tests first. Commit each slice.
- Do not push without asking.
- Findings go to `findings.md` as decisions.
- Mark every LLM-built file or module as LLM-built.
- Sound-domain values (ms, buffer offset 0 to 1) are not ticks. Name them as such.
