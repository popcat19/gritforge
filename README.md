# Gritforge

Make music by editing text files. Change a number, hear the difference.

```
 JukeBox song ──┐
                ├─→ song.kdl ─→ check ─→ WAV
 your own notes ┘       ↑
                   edit in Helix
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
bun run render:project my-song.kdl out.wav
pw-play out.wav
```

Now open `my-song.kdl`, change `tempo`, save, and run the last two lines again.

## Commands

| I want to | Run |
|---|---|
| Find mistakes in a song | `bun run check song.kdl` |
| Make a WAV | `bun run render:project song.kdl out.wav` |
| Bring in a JukeBox or Slarmoo's Box song | `bun run import:jukebox song.json song.kdl` |

Open Helix from this folder and it completes sound names and knobs as you type.

## Not there yet

- No window with a piano roll. Songs are text for now.
- JukeBox songs keep only their 4-operator FM channels. The import lists what it left out.
- No effects, note bends or automation.

What happens next: [roadmap.md](roadmap.md). How the code is laid out: [context.md](context.md).
