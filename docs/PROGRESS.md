# Progress (newest first; keep short: git has the history)

Resume: read CLAUDE.md and this file, then continue the open items. Owner rules are in CLAUDE.md.

## Batch 3 combat (29 Nov): Gemini commit 05fa5a4 + fixes
- Gemini: player cover (Q / pad RB: snap, slide, peek and aim, blind fire, cover to cover, corner side swap, tucked
  cover blocks enemy rounds), aim assist modes Free / Assisted partial / full (snap to chest, stick-flick target switch,
  threats only, off on mouse), number keys pick weapons by type, hit reactions (directional stagger, clutch, limp,
  wounded crawl, arm hits disarm). Pad: orders moved from RB to D-pad down. S4's stray HUD line no longer reproduces.
- Fixes: crouched in low cover the player folded double facing the camera, head at the ground (forward bend on a
  leaning crouch clip); now upright and side-on toward the open side, same for blind fire (game/coverPose.test). Its
  e2e spec was flaky: S5 left a gang NPC standing where S1 takes cover; tests now clean up what they spawn.

## Batch 2 on foot (28 Nov): Gemini commit 75063e8 + fixes
- Gemini: momentum curves (jog 0.48 s, sprint 1.0 s, braced stop 0.82 s / 3.0 m), pivot, crouch/stealth (C/L3, capsule
  0.28, camera -0.44 m, notice ranges x0.45-0.7), roll on X, foot-plant IK, idle arm adduction, relaxed fingers.
- Fixes: feet flickered in and out of the lock every frame while standing (96.5 % reach limit vs a straight leg:
  human.plantHoldable); a lifted foot snapped the plant up ~8 cm (FOOT_LIFT_RELEASE); its skin shader change made hands
  paler than arms (reverted, the fingertip fix lives in humanAssets); right arm hung 11 deg back (gain 0.65 -> 0.85);
  its e2e spec never ran (wrong APIs, placed the player 10 m underground) and was rewritten. The idle arm correction
  kept stacking on ragdolls (combat3 deaths fell through the ground); now living bodies only. Tests: actors/footPlant.

## Where it stands (28 Nov)
- One branch: `main` (deployed by CI to gh-pages). Two modes: Regular and Free Roam. 1,015 unit tests, ~80 e2e specs.
- Recent: Batch 1 of docs/prompts/gemini-gta-level.md (driving feel) landed via Gemini plus fixes: wall scrapes slow the
  car with sparks and a grind loop, no climbing barriers, damage by impact angle and velocity change, progressive keyboard
  steering, class body roll and dive, supercar tune, severe head-on crash effects (glass, camera, stuck horn, gore-gated
  ejection). Regressions fixed before merge: touch-less wall contacts, inflated car-to-car severity, 3.5-4 m/s nudges
  stopping traffic, head-on median climb. Traffic: left turners creeping into the box stop on red; buses keep a bus gap.
- Cleanup: removed stale round plans and handoffs, the unused KayKit pack (21 models loaded at every start), dev/ scripts,
  root probes and dead code.

## Open (measured; details and acceptance checks in docs/prompts/gemini-gta-level.md)
- AI drivers (Batch 4): 40-62 % of cars stopped at any moment near spawn (mean 5-11 mph); no driver personalities; no
  road rage when rammed.
- Pedestrians (Batch 5): head-on pairs can walk in place for 20 s; no groups, joggers or conversations; no voice barks.
- HUD (Batch 6): first-run tip box covers the centre; "Heat 1" toast duplicates the stars; prompts inconsistent.
- Visuals: 128k-triangle terrain mesh not split; night shop interiors read too white. CI shot car-close-day.jpg frames
  the wrong spot.
- Tests: the audio6a click specs time out on slow machines (240 s); they pass in CI.
