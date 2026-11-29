# Meridian Afterglow

An original open-world crime sandbox that runs in the browser. Explore **Port Meridian**, a coastal city of twelve
districts: steal and drive cars, fight, rob stores and banks, buy guns and cars, and shake off the police.

**Play:** https://jcorrea510.github.io/astratest/ (desktop Chrome, Safari, Edge or Firefox; keyboard and mouse, a
gamepad, or touch on an iPad). Also available as a Mac app and an iPad app (see below).

Everything is original: the city, districts, streets, brands, characters, user interface and music. People and
animations use CC0 models, see [CREDITS.md](CREDITS.md). Blood and gore can be turned off in Settings.

## Screenshots

| | |
| --- | --- |
| ![Title screen](docs/screenshots/title.jpg) | ![On foot in Brickline](docs/screenshots/street.jpg) |
| ![Driving over the Cannery Channel bridge](docs/screenshots/driving.jpg) | ![Aiming a carbine](docs/screenshots/aiming.jpg) |
| ![Weapon wheel](docs/screenshots/weapon-wheel.jpg) | ![City map](docs/screenshots/map.jpg) |

Captured from the current build in software rendering; a real GPU looks the same and runs much faster.

## What's in the game

- **Two ways to play:** *Regular* starts you with fists and $400: hold up stores for cash, buy guns at Tidewater Arms
  and cars at Redline Motors, and work through goals. *Free Roam* (sandbox) gives you $2,500 and a tools panel: wanted
  level, police ignore you, time of day, traffic and pedestrian density, spawn any vehicle, repair, teleport.
- **On foot:** walk, jog and sprint with weight (braced stops, running pivots, planted feet), crouch to sneak past
  people and police, jumps, climbing onto cars and low walls, dodge rolls, swimming,
  over-the-shoulder aiming with shoulder swap, fist fights and ordering people around (kneel, hands up, follow, get in).
- **Driving:** 20+ vehicles from city cars to supercars, buses, police, SWAT, army trucks and a tank, plus helicopters.
  Load-sensitive tyres, handbrake drifts, a gearbox, body roll and dive, deformable damage, breakable glass, wall
  scrapes with sparks, fire and explosions. Walk to the door, carjack, smash a window and hotwire.
- **Combat:** 23 weapons (melee, pistols, SMGs, shotguns, rifles, a sniper, heavy weapons, grenades and molotovs) with
  recoil, spread, hit zones, recorded gunshots, ragdolls and a weapon wheel that slows time. Take cover behind walls and
  cars, slide along it, peek and aim, blind fire, and run cover to cover. Aim assist (Free / Assisted partial / full) locks
  onto threats on a controller or touch. Hit people stagger, clutch wounds, limp, drop their gun or go down wounded.
- **Heat (0-5 stars):** police escalate from patrols to SWAT, FBI, a helicopter and finally the army with a tank. Cops
  flank, take cover and can arrest you.
- **City life:** traffic that follows lanes and signals, changes lanes and pulls over for sirens; pedestrians who wait
  at crossings, sit, smoke, take calls, hail cabs, queue at shops and react to danger; buses on loop routes.
- **Places:** 69 walk-in stores, banks with vaults, a gun store, a car dealer, drive-in garages (repair, respray, sell),
  barbers and clothes shops, stunt jumps, an airfield, a lighthouse, a pier with a Ferris wheel and a day-night cycle.

## Controls

Keyboard and mouse bindings can be changed in **Settings > Key Bindings**, gamepad buttons under **Settings > Input**.

| Action | Keyboard / mouse | Gamepad |
| --- | --- | --- |
| Move / steer | W A S D | Left stick |
| Look | Mouse | Right stick |
| Accelerate / brake (in a vehicle) | W / S | RT / LT |
| Fire / punch | Left mouse | RT |
| Aim | Right mouse | LT |
| Sprint | Left Shift | A |
| Jump / handbrake | Space | X / RB |
| Crouch / sneak (toggle) | C | L3 |
| Take cover / leave cover (hold + direction: move to the next cover) | Q | RB |
| Dodge roll | X (or jump while aiming) | LT + X |
| Enter / exit vehicle | F | Y |
| Interact / shop | E | Y |
| Reload | R | B |
| Weapon wheel (hold) | Tab or Z | LB |
| Give orders (hold) | G | D-pad down |
| Previous / next weapon | Mouse wheel | D-pad left / right |
| Weapon by type (press again to cycle) | 1 fists/melee, 2 pistols, 3 SMGs, 4 shotguns, 5 rifles, 6 scoped rifles, 7 heavy, 8 throwables | |
| Swap aiming shoulder / cover side | T | |
| Horn / headlights / radio (in a vehicle) | H / N / . | L3 / D-pad left / D-pad right |
| Camera distance | B | B (in a vehicle) |
| Look behind | V | R3 |
| City map | M | View or D-pad up |
| Pause | Esc or P | Menu |
| Police siren tones / light bar | J K L / U | |

## Run, test, build

Requires Node 22+.

```bash
npm install
npm run dev -- --host 0.0.0.0   # http://localhost:5173/astratest/
npm run typecheck
npm run lint
npm test                         # unit tests (Vitest)
npm run build                    # production build into dist/
npm run test:e2e                 # browser tests against the production build
npm run test:soak                # long scripted chaos run with memory checks
npm run local                    # build for the root path and open it at http://127.0.0.1:4180/
```

`?autostart=1` skips the title screen; `?quality=low|medium|high` overrides the graphics preset.

## Deploy

`.github/workflows/deploy.yml` runs on every push to `main`: typecheck, lint, unit tests, build and the browser tests
in 8 shards, then publishes `dist/` to the `gh-pages` branch that GitHub Pages serves. Nothing is published if a check
fails. `desktop.yml` builds the Mac app (release `desktop-latest`), `ios.yml` an unsigned iPad build (see
[docs/IOS.md](docs/IOS.md)).

## Mac app

Download **Meridian Afterglow for Mac** (`.dmg`) from the repository's Releases page (`desktop-latest`), drag it into
Applications, and on first launch right-click it and choose **Open** (it isn't signed by Apple yet).

## Code map

- `src/world`: city layout (pure data, tested), building and street geometry, interiors, asset loading
- `src/render`: renderer, post-processing, sky, materials, particles, pooled lights
- `src/actors`: people (bodies, faces, hair, clothes, animation), character controller, NPC brains
- `src/vehicles`: vehicle physics, specs, procedural models, helicopters
- `src/combat`: weapons, gun models, hit detection, ballistics, explosions
- `src/game`: game loop, player, camera, traffic, police, population, stores, garages, saves
- `src/ui`: menus, HUD, minimap, map, weapon wheel, shops; `src/audio`: engines, guns, ambience, radio

Project notes for contributors (and AI agents) are in [CLAUDE.md](CLAUDE.md); recent changes in
[CHANGELOG.md](CHANGELOG.md).
