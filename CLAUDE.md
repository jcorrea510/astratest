# Meridian Afterglow — project map (read this first; don't re-explore the tree)

Browser open-world crime sandbox (original IP, Teen). Vite 7 + TypeScript strict + Three.js r182 + Rapier 0.19.
Live: https://jcorrea510.github.io/astratest/ (GitHub Actions deploys `main` after tests). One branch: `main` (work on a short-lived
branch, merge through a PR once CI is green, delete it after). `gh-pages` is the deploy output: never edit it by hand.
Target: GTA V-level feel, hyper-realistic, not cartoony; M1 Air / M4 iPad must stay at 60 fps on Medium.
Status: docs/PROGRESS.md. Open work: docs/prompts/gemini-gta-level.md (measured gaps, Batches 4-6 not done yet).

## Standing rules from the owner (always apply)
- Owner (21 Nov): bugs the owner reports are fixed by the lead personally (no subagents for those); measure with a headless probe first.
- Usage: delegate other coding to Sonnet subagents (`model: sonnet`); use Opus only for architecture or a bug Sonnet failed twice on.
  Lead (main session) stays thin: plan, dispatch, review reports, commit. Agents start from this file, not by exploring.
- Keep MDs tight (this file < 80 lines; PROGRESS short, newest first; old detail gets deleted, git has history).
- Never open big/generated files (list below). Split giant scripts into modules so agents read only what they need.
- No questions to the owner; finish end to end; publish when done (gh-pages via CI, or manual dist push if CI is slow).
- Known problems/gaps you find (agent reports included) get fixed in the same round, not reported to the owner as leftovers.
- Usage-limit resilience: each agent commits WIP often and keeps a <=8-line handoff in docs/handoff/<pkg>.md; after a limit/restart, restart the agent fresh from that handoff (cheap) instead of resuming a long context. Delete the handoff when its work merges.
- Agents: only edit the files your task owns (a one-line hook elsewhere is fine if reported); verify with tsc, eslint, vitest and
  the e2e specs for your area; look at screenshots of visual work; any new asset must be CC0 and go in CREDITS.md.

## Commands
`npx tsc --noEmit` · `npx eslint <files>` · `npx vitest run` · e2e: start `npx vite --port 5199 --strictPort &`, then
`PW_PORT=5199 npx playwright test <spec> --trace off` (full run builds dist on 4173: `npm run test:e2e`). Soak: `npm run test:soak`.
Debug hooks in the page: `window.__game` (Game), `window.__meridian` (activities, sandbox, ui, save...). `g.frame(dt,false)` steps headless.

## DO NOT open (huge / generated)
public/assets/** (gltf/bin/png), dist/, node_modules/, test-results/, playwright-report/, docs/screenshots/*.jpg (only when judging visuals),
package-lock.json. Read only the part of a big file you need (grep first, then Read with offset/limit).

## Layout (src/)
- core/: input (rebindable actions), physics (Rapier wrapper + collision groups, overlapsCapsule), rng, settings.
- world/: citymap (pure layout: road grid, lanes, routeField, districts, ped graph), citybuild (meshes + colliders),
  buildings/builders/facadeShader/props (procedural architecture), expansion (hills/highway/etc), terrain, interiors (walk-in stores), assets (loads the UAL/UBC people and engine audio).
- render/: renderer (post: one tone-map+grade pass, shadows), lightPool (all local point lights share 2/4/8 real ones: use
  addPooledLight, never scene.add a PointLight), gpuOnly (static vertex arrays freed after upload), sky, materials, particles.
- actors/: human (UBC realistic bodies, retargeted UAL anims), humanAssets/humanMaterial/look (appearance), actions
  (`human.playAction(name,{layer,fade,rate,loop,hold,onEvent,onDone})`: punch_*, open_door, enter_car, exit_car, pull_out, pulled_out,
  thrown_out, smash_window, hotwire, handcuffed, cuffing, kneel, hands_up, cower, knockdown, get_up...), character (capsule, health,
  melee strike), npc (civilian/gang/police brains).
- vehicles/: specs (20 kinds incl. police, fbi, swat, army, tank), shapes + models/* (procedural skinned cars), vehicle
  (doors/seats/glass API: setDoor, doorIndex, doorWorldPos, seatWorldPos, seatLocal, glassAt, breakGlass, setTurret), vehiclePhysics
  (ray-cast tyres), helicopter* (flight model, model, manager).
- combat/: weapons (18 guns + melee + throwables), weaponModels, combat (trace, hitPerson zone damage, projectiles, explosions),
  hitzones (bone capsules), hitReaction (stagger/wound plans), aim (camera-ray aim point), aimAssist (lock-on), wheelSlots, dismember (limb severing rules; render/blood draws it).
- game/: game (orchestrator + main loop), player, cover (player cover geometry), camera, playerCombat, carEntry (walk-to-door/carjack/hotwire state machine),
  vehicles (manager), traffic, population, police (heat 0-5), robbery (store hold-ups), activities (shops, garage, postcards, jumps),
  places (named spots, HELIPADS), modes (Regular: earn money, goals; Free Roam: sandbox tools panel), sandbox, save, missions (story — disabled, kept for later),
  storeExtras (register, cases, bank job: guard/drill/deposit boxes/bag), garageBay + bays (drive-in garage halls, paused menu ui/garageMenu).
- ui/: ui.ts (screens/menus), attract (menu flyover), hud, minimap/mapdraw/fullmap, wheel, shop, settingsPanel, sandbox panel, contracts.
- audio/: core/sfx/gunSamples (recorded CC0 gunshots, public/assets/audio/guns; gunsynth = fallback)/loops/music/ambience.
- world/streetscape: street dressing baked into trim chunks. Shaders: Game.warmShaders compiles everything at load (keep it so).
- ios/: Xcode iPad app (WKWebView, app://game/, `npm run ios:web`), ios.yml builds an unsigned .ipa; docs/IOS.md.
- desktop/: Electron Mac app wrapper (app:// origin); built + released by .github/workflows/desktop.yml (release desktop-latest).
- core/units.ts = US units, core/fullscreen.ts. (Highway mode was removed in Round 8.)
- tests: unit next to sources (*.test.ts); e2e in tests/e2e/*.spec.ts (helpers.ts: boot, step, quietStreets, watch/clean).
- scripts/: shots.mjs + perf.mjs (CI shots.yml renders docs/shots/request.json / perf.json into docs/shots/out), labshot.mjs
  (dev lab page src/lab), make-icons.py (app icons), bake-gun-samples.sh (docs/ASSETS.md), ios-web.mjs, local.mjs.

## Conventions
Tone: original names/art only (no real brands/GTA assets); gore (owner request, Round 7) only behind the Blood & gore setting. Keep draw calls low (merge by material, instancing, LOD).
Every bug fix gets a regression test. Commit trailers: see git log.
