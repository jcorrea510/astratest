# Progress (newest first; keep short: git has the history)

Resume: read CLAUDE.md and this file, then continue the open items. Owner rules are in CLAUDE.md.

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
- On foot (Batch 2): no momentum (jog in 0.25 s, sprint stop in 0.38 s), no crouch/stealth, stiff idle arms, dark fingertips.
- Combat (Batch 3): no player cover system, no lock-on aim assist, number keys don't pick weapons, stray HUD line while
  aiming at the left edge, weak hit reactions.
- AI drivers (Batch 4): 40-62 % of cars stopped at any moment near spawn (mean 5-11 mph); no driver personalities; no
  road rage when rammed.
- Pedestrians (Batch 5): head-on pairs can walk in place for 20 s; no groups, joggers or conversations; no voice barks.
- HUD (Batch 6): first-run tip box covers the centre; "Heat 1" toast duplicates the stars; prompts inconsistent.
- Visuals: 128k-triangle terrain mesh not split; night shop interiors read too white. CI shot car-close-day.jpg frames
  the wrong spot.
- Tests: the audio6a click specs time out on slow machines (240 s); they pass in CI.
