# Gritforge

Make music by editing text files. Change a number, hear the difference.
Add your own sounds as folders, without changing the engine.

```
 JukeBox song ──┐
                ├─→ song.kdl ─→ hear it live ─→ WAV
 your own notes ┘       ↑             │
                        └─ edit, save ┘
```

## Set up once

Needs [Bun](https://bun.sh), Rust with the `wasm32-unknown-unknown` target, and Nix.

```bash
bun install
bun run build:dsp
```

## Hear something

```bash
cp demo-fm4.kdl my-song.kdl
bun run play my-song.kdl
```

It loops. In another terminal, run `hx my-song.kdl`, change `tempo` and save. You hear the edit right away.
If you save a mistake, the last good version keeps playing. Ctrl+C stops.

## Commands

| I want to | Run |
|---|---|
| Hear a song and my edits (Linux with PipeWire) | `bun run play song.kdl` |
| See songs and play them in a browser | `bun run view song.kdl` (or a folder), then open the address it prints |
| Find mistakes in a song | `bun run check song.kdl` |
| Make a WAV | `bun run render:project song.kdl out.wav` |
| Bring in a JukeBox, Slarmoo's Box or Furnace song | `bun run import song.json song.kdl` (or `song.fur`) |
| Save the sound of a track under a name | `bun run sound save song.kdl 5 "fm lead"` |
| Use a saved sound in another song | `bun run sound use "fm lead" other.kdl 1` |
| Chop a drum loop (16-bit WAV) | `bun run import loop.wav song.kdl` |
| Turn drum hits in a 16-bit WAV into synth settings (experiment, takes minutes) | `bun run fit drums.wav drums.json snare=0.37+180` (start in seconds + length in ms) |

Open Helix from this folder and it completes sound names and knobs as you type.

Notes can bend, swell and wobble. `at` counts ticks from the start of the note, 960 to a beat, and `to` for a bend is in semitones:

```kdl
note start=0 length=960 pitch=48 {
    bend at=240 to=-12
    volume at=960 to=0.2
    vibrato at=480 hz=6 depth=0.3
}
```

An imported drum loop is a list of slices. `pitch` picks the slice, 0 is the first, so reorder the numbers to chop it. `tune`, `ring` and `body` change only the ringing tones of each hit, the rest stays the real recording. Hear it in `demo-chop.kdl`, which needs your own copy of the amen break in `samples/`:

```kdl
sample "break" path="loop.wav" slices=16

track "break" sample="break" {
    voice "slices" tune=-4 ring=1.5 body=1.3
    pattern length=960 {
        note start=0 length=480 pitch=2
        note start=480 length=480 pitch=0 reverse=#true
    }
}
```

A track can have an EQ. Its filters run in order over everything the track plays:

```kdl
track "bass" {
    voice "saw-lead"
    eq {
        low-pass hz=2000
        peak hz=300 db=-6
    }
    pattern length=960 {
        note start=0 length=960 pitch=36
    }
}
```

A track can have effects, which run in order after the EQ. `beats` is the time between repeats, `level` how loud the first one is, `repeat` how much each next one keeps, and `highs` how much treble stays:

```kdl
track "lead" {
    voice "saw-lead"
    effect "echo" beats=0.5 level=0.4 repeat=0.4 highs=0.7
    pattern length=3840 {
        note start=0 length=480 pitch=60
    }
}
```

A saved sound holds a track's voice, EQ, effects and gain, and lives in `sounds/` as a short song you can play. `bun run sound tracks song.kdl` numbers the tracks, `bun run sound list` shows what you saved. `use` changes only that track's sound and keeps the previous version of the song as `other.kdl.bak`. Sounds are copied into songs, so changing one later leaves old songs alone. Git ignores `sounds/`. Set `GRITFORGE_SOUNDS` to keep them in another folder, for example a synced one.

To add a sound, copy a folder in `src/modules/`, for example `jukebox`, and give it a new `id` in `voice.json`. Restart `play` and Helix to pick it up.

To add an effect, copy `src/effects/echo` in the same way and change its `effect.json`.

If a song names a sound you do not have, that track stays silent and its settings are kept.

## Not there yet

- The browser view shows and plays songs. With `--edit` it can also move, copy, add and delete clips. Notes and sounds are still edited as text.
- Furnace songs play only two-operator OPL, OPL2 and OPL3 sounds. Other sounds keep their notes on silent tracks.
- JukeBox songs play their FM (4 operators), noise, chip, custom chip and pulse channels. Other channels, and chips that play a recording, keep their notes on silent tracks: change the name after `voice` to hear them. The import lists what it left out.
- SoundFont and sliced recording sounds cannot be saved for reuse yet, as they need their own files.
- Echo is the only effect besides EQ, and echoes stop where the song ends. No reverb or automation yet. SoundFont tracks ignore bends.

What happens next: [roadmap.md](roadmap.md). How the code is laid out: [context.md](context.md).
