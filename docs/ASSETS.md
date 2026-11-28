# Assets

Everything not listed in CREDITS.md is generated in code. Third-party files (all CC0) live in `public/assets/`:
`ual/` (Quaternius animation library), `ubc/` (Quaternius base characters and hair), `vehicles/audio/` (Kenney engine,
impact and skid loops), `audio/guns/` (recorded gunshots). Any new asset must be CC0 and recorded in CREDITS.md.

## Rebuilding the gunshot samples
Real recordings replace the synthesised shots; `src/audio/gunsynth.ts` stays as the fallback when a sample fails to load.
- Sources (MIT repos that list every file as CC0 1.0 with its Freesound page and author, see CREDITS.md):
  - `webdevcody/survive-the-night-fps/main/client/audio/samples/gun_{pistol,shotgun,dbshotgun,ak47,m4a1,mp5,rifle,far}.ogg`
    (multi-take sprites; the slice table is in `scripts/bake-gun-samples.sh`)
  - `ryno4ever16/cp2020-augmented/main/sounds/{shot-pistol,shot-smg,shot-rifle,shot-shotgun-alt,shot-heavy,rocket-launch}.ogg`
- Download them to `<dir>/wd` and `<dir>/cp`, then run `scripts/bake-gun-samples.sh <dir>`: 42 mono mp3s (~80 kbps,
  44.1 kHz; distant `far_*` 32 kHz). The magnum set is the pistol pitched down; there are no suppressed recordings.
- Per-weapon mapping: `GUN_SETS` in `src/audio/gunSamples.ts`; playback in `src/audio/sfx.ts` (`gunshot`).
