# Changelog

## 2026-11-29: Combat

- Take cover (Q, or RB on a pad) behind walls, low walls and parked cars. Slide along it, aim to pop up or lean out,
  fire without aiming to blind fire, hold cover and a direction to run to the next cover, and swap sides with T.
  Rounds that would pass through your cover are stopped.
- Aim assist for controller and touch (Settings > Input): Free, Assisted (partial) or Assisted (full). Aiming near a
  threat snaps to their chest and a flick of the right stick moves to the next one. It never locks onto bystanders.
- Number keys pick weapons by type (1 fists and melee, 2 pistols, 3 SMGs, 4 shotguns, 5 rifles, 6 scoped rifles,
  7 heavy, 8 throwables); press again to cycle.
- People you shoot stagger away from the hit, clutch the wound, limp after a leg hit, sometimes go down wounded and crawl,
  and can drop their gun after an arm hit.
- On a pad, Give orders moved from RB to D-pad down.

## 2026-11-28: On foot

- Movement has weight: a jog takes half a second to build, a sprint about a second, and stopping from a sprint plants a
  foot and leans back over about three metres. Reversing while running plays a pivot; small turns stay quick.
- Feet stay planted on the ground instead of sliding, standing still and while running.
- Crouch (C, or L3 on a pad) to sneak: slower and lower, and people and police notice you from roughly half as far.
  The dodge roll moved to X (or jump while aiming).
- People stand with relaxed arms and loose hands, with natural fingertips.

## 2026-11-28: Driving feel and crashes

- Scraping a wall or barrier now slows the car, throws sparks and makes a grinding sound, and the car no longer climbs
  the barrier. A glancing scrape does little damage; a head-on hit still does a lot.
- Keyboard steering builds up gradually (a tap is a small correction); gamepad steering stays direct.
- Car bodies dive under braking and lean in corners, more for SUVs and vans, less for sports cars.
- Supercars accelerate and brake more believably.
- Head-on crashes at 45 mph or more shatter the windscreen and kick the camera; NPC drivers can die with the horn stuck
  on, and with Blood & gore on, drivers can go through the windscreen above 70 mph.
- Fixed: cars crawling on some diagonal streets, small taps at speed counting as huge crashes, and driving head-on into
  the bridge median launching the car over it.
- Traffic: left-turning cars caught creeping into the junction now stop for the red, and buses keep a proper gap to
  the bus ahead instead of nudging it through the light.

## 2026-11-27: Firefights, landmarks and the full-screen map

- Foot movement, shooting and large firefights overhauled: tighter sprinting and turning, a tactical combat roll with evasion
  (crouch while moving), shoulder camera swapping while aiming (T, or B while aiming), subtle ADS aim assist, color-coded tracers, near-miss
  suppression effects, chain-reacting fuel drums and gas pumps, and coordinated police squad roles (flankers, suppressors,
  breachers) with anti-camping grenades.
- New landmarks: Meridian Harbor Lighthouse, Juniper Grand Fountain, the illuminated Pier 9 gateway arch and overhead
  highway gantries. 10 upgraded stunt ramps across the map.
- Interactive full-screen map: clickable category filters, POI hover snapping and tooltips, quick Center / Zoom / Clear GPS
  controls and richer coastal cartography.
- Smoother heavy firefights and chases: no per-frame allocations in particles, ballistics, police/NPC loops, helicopter
  ray scans and minimap drawing.
- Fixes: car wheels no longer log a console warning on every build (it failed the automated browser checks on every
  recent commit). Bike racks and benches no longer block shop doors. The stunt ramps draw as a handful of
  meshes, guns carried by people far away no longer draw, and distant people and cars skip small details, so busy
  corners stay inside the draw-call budget. People walking past you while you stand still now step aside instead of turning back, and a car waiting to turn left no longer pulls out on a red.
