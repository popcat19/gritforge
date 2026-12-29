# Studio Modules

Purpose: Penpot-compatible component contract mapping ParamSpec to controls. LLM-built.

## Inspector

Run `bun studio/emit-modules.ts` from the repo root after changing a voice. The preview and Penpot use `studio/modules.json`. Core imports neither UI.

- `module-card`: id, kind badge and rows in manifest order. Use 16 px insets and 12 px vertical gaps. Show “No parameters” for an empty list.
- `param-row`: visible label and bounds, numeric field, then rail. Reserve separate 28 px minimum targets with 8 px gaps, including for integer params. See `mobile-ux-gates.md` gates 1 and 5.
- `control-slider`: 12 px bars, 4 × 24 px handle. The entire rail takes taps and horizontal drags. The field and rail share bounds and default.

## Browser proof

Run `bun run inspector`. Tab between controls. Enter or blur commits a field, Escape restores the last committed value. Arrow keys step the value. Home and End take the rail to its bounds.

The preview uses steps of 1 for integer params and SpreadCents, 0.125 for the `jukebox-fm` ratios, 0.001 for continuous params with a maximum of 1 or less, and 0.1 otherwise. The rail snaps committed values to those steps. These increments are local to the preview. Core still clamps continuous values without quantizing them.

Run `bun run test:inspector` with Chromium on PATH or set `CHROMIUM_PATH`. The test compares the manifest to the voice registry, then checks all cards and exercises saw-lead. No project writes or playback.

## Penpot proof

The tracked draft has `module-card` variants for sine and saw-lead. The remaining plugin proof is to rebuild both from the manifest on a fresh page.
