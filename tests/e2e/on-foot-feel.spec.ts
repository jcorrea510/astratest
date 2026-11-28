import { test, expect } from '@playwright/test';
import { watch, boot, quietStreets, clean } from './helpers';

/**
 * Batch 2 (on-foot feel) in the real game, on the Cannery Channel bridge deck (open, flat, heading +x):
 * momentum on starts and stops, the plant-and-lean sprint stop, the running pivot, quick small turns, planted feet that
 * hold, crouch / stealth, the dodge roll on its own key, mantling, and relaxed idle arms on several body types.
 */
test('on foot: momentum, sprint stop, pivot, foot plant, crouch, roll, mantle and idle arms', async ({ page }) => {
  const problems = watch(page);
  await boot(page);
  await quietStreets(page);

  const r = await page.evaluate(() => {
    const g = (window as any).__game, p = g.player, pc = g.playerCtl, DT = 1 / 60;
    const F = (n: number) => { for (let i = 0; i < n; i++) g.frame(DT, false); };
    const speed = () => Math.hypot(p.vel.x, p.vel.z);
    const KEYS = ['KeyW', 'KeyS', 'KeyA', 'KeyD', 'ShiftLeft', 'KeyC', 'KeyX', 'Space', 'Mouse2'];
    const V = p.human.root.position.constructor;
    const reset = (x = 330) => {
      for (const k of KEYS) g.input.release(k);
      F(45); // let a roll or a stop from the previous step finish before placing
      p.setCrouching(false, true); p.place(x, 7.6, -476, Math.PI / 2); p.vel.set(0, 0, 0);
      g.cam.yaw = -Math.PI / 2; g.cam.pitch = 0.1; // W runs along +x
      F(40);
    };
    const until = (cond: () => boolean, max = 4) => { let t = 0; while (!cond() && t < max) { F(1); t += DT; } return t; };
    const out: Record<string, unknown> = {};

    // F1: starts (jog 0.4-0.6 s, sprint ~1 s from standing)
    reset(); g.input.press('KeyW'); out.jogStart = until(() => speed() >= 4.6);
    reset(); g.input.press('KeyW'); g.input.press('ShiftLeft'); out.sprintStart = until(() => speed() >= 7.2);
    // F1: sprint stop with the braced plant (0.7-1.0 s, 2.5-3.5 m)
    F(30); out.stopFrom = speed(); const s0 = p.pos.clone();
    g.input.release('KeyW'); g.input.release('ShiftLeft'); F(1); out.stopping = pc.stopping;
    out.stopTime = until(() => speed() < 0.05) + DT; out.stopDist = p.pos.distanceTo(s0);
    // F1: a 180 while running plants and pivots
    reset(); g.input.press('KeyW'); F(90); g.input.release('KeyW'); g.input.press('KeyS');
    let pivot = false; for (let i = 0; i < 60; i++) { F(1); pivot ||= pc.pivoting; } out.pivot = pivot;
    // F1: a 45-degree turn stays quick and does not pivot
    reset(); g.input.press('KeyW'); F(60); const y0 = p.yaw; g.input.press('KeyD');
    let pivot45 = false; for (let i = 0; i < 18; i++) { F(1); pivot45 ||= pc.pivoting; }
    out.pivot45 = pivot45; out.turned45 = Math.abs(Math.atan2(Math.sin(p.yaw - y0), Math.cos(p.yaw - y0)));
    // F1: planted feet hold while jogging and stay locked standing still
    reset(); g.input.press('KeyW'); F(60);
    const plantSpeeds: number[] = []; const last: Record<string, any> = {}; const was: Record<string, boolean> = {};
    for (let i = 0; i < 150; i++) {
      F(1);
      for (const s of ['L', 'R']) {
        const w = new V(); p.human.bones.get('foot' + s).getWorldPosition(w); const locked = p.human.isFootPlanted(s);
        if (locked && was[s] && last[s]) plantSpeeds.push(w.distanceTo(last[s]) / DT);
        was[s] = locked; last[s] = w;
      }
    }
    plantSpeeds.sort((a, b) => a - b);
    out.plantFrames = plantSpeeds.length; out.plantMedian = plantSpeeds[plantSpeeds.length >> 1] ?? 9; out.plantMax = plantSpeeds[plantSpeeds.length - 1] ?? 9;
    g.input.release('KeyW'); F(90);
    let idleLocked = 0; for (let i = 0; i < 30; i++) { F(1); if (p.human.isFootPlanted('L') && p.human.isFootPlanted('R')) idleLocked++; }
    out.idleLocked = idleLocked;

    // F2: crouch toggles on C (lower capsule, lower camera, ~1.4 m/s); sprint stands up; C does not roll, X does
    reset(); const camH = g.renderer.camera.position.y;
    g.input.tap('KeyC'); F(40);
    out.crouched = p.crouching; out.capHalf = p.capHalf; out.camDrop = camH - g.renderer.camera.position.y; out.rollOnC = pc.rollT > 0;
    g.input.press('KeyW'); F(120); out.crouchSpeed = speed();
    g.input.press('ShiftLeft'); F(20); out.sprintStandsUp = !p.crouching;
    reset(); g.input.tap('KeyX'); F(2); out.rollOnX = pc.rollT > 0;
    // F2: a civilian 6 m away glances at a standing player but not at one crouched and still
    reset(); const civ = g.pop.spawn('civilian', 336, -476, 7.6); civ.brain = 'idle'; F(30); // on the deck, 6 m ahead
    civ.lookAtT = 0; F(20); out.glanceStanding = civ.lookAtT > 0;
    g.input.tap('KeyC'); F(30); civ.lookAtT = 0; F(20); out.glanceCrouched = civ.lookAtT > 0;
    g.pop.remove(civ);

    // F1: mantling onto a car still works
    reset(322.5); const car = g.vehicles.spawn('sedan', 326, -476, Math.PI / 2, -1, 7.6); car.persistent = true; F(30);
    g.input.press('KeyW'); F(20); g.input.tap('Space');
    let climbed = false; for (let i = 0; i < 90; i++) { F(1); climbed ||= pc.climbing; } out.mantle = climbed;
    g.input.release('KeyW'); g.vehicles.remove(car);

    // F3: relaxed idle arms (8-12 deg out from the torso, hanging close to vertical) on several bodies
    reset(); const bodies = [p];
    for (let i = 0; i < 4; i++) { const n = g.pop.spawn('civilian', 333 + i * 1.6, -473); n.brain = 'scripted'; bodies.push(n.char); }
    F(150);
    const arms: number[][] = [];
    for (const c of bodies) {
      const h = c.human; const yaw = h.root.rotation.y; const rx = Math.cos(yaw), rz = -Math.sin(yaw), fx = Math.sin(yaw), fz = Math.cos(yaw);
      for (const [a, f] of [['armL', 'foreL'], ['armR', 'foreR']]) {
        const pa = new V(), pf = new V(); h.bones.get(a).getWorldPosition(pa); h.bones.get(f).getWorldPosition(pf); const v = pf.sub(pa).normalize();
        arms.push([Math.atan2(Math.abs(v.x * rx + v.z * rz), -v.y) * 57.3, Math.atan2(v.x * fx + v.z * fz, -v.y) * 57.3]);
      }
    }
    out.arms = arms;
    return out;
  });
  console.log('ON_FOOT', JSON.stringify(r));

  expect(r.jogStart).toBeGreaterThanOrEqual(0.4); expect(r.jogStart).toBeLessThanOrEqual(0.62);
  expect(r.sprintStart).toBeGreaterThanOrEqual(0.85); expect(r.sprintStart).toBeLessThanOrEqual(1.2);
  expect(r.stopFrom).toBeGreaterThan(7);
  expect(r.stopping).toBe(true);
  expect(r.stopTime).toBeGreaterThanOrEqual(0.7); expect(r.stopTime).toBeLessThanOrEqual(1.0);
  expect(r.stopDist).toBeGreaterThanOrEqual(2.5); expect(r.stopDist).toBeLessThanOrEqual(3.5);
  expect(r.pivot).toBe(true);
  expect(r.pivot45).toBe(false); expect(r.turned45).toBeGreaterThan(0.6);
  expect(r.plantFrames).toBeGreaterThan(20);
  expect(r.plantMedian).toBeLessThan(0.1); // planted feet don't skate (sub-centimetre IK jitter only)
  expect(r.plantMax).toBeLessThan(0.6); // and never pop (a lifted foot used to jump ~8 cm in one frame)
  expect(r.idleLocked).toBeGreaterThanOrEqual(27); // standing still, both feet stay planted (they flickered every other frame: ~15 of 30)
  expect(r.crouched).toBe(true); expect(r.capHalf).toBeLessThan(0.4); expect(r.camDrop).toBeGreaterThan(0.25);
  expect(r.rollOnC).toBe(false);
  expect(r.crouchSpeed).toBeGreaterThan(1.2); expect(r.crouchSpeed).toBeLessThan(1.6);
  expect(r.sprintStandsUp).toBe(true);
  expect(r.rollOnX).toBe(true);
  expect(r.glanceStanding).toBe(true); expect(r.glanceCrouched).toBe(false);
  expect(r.mantle).toBe(true);
  for (const [lat, fwd] of r.arms as number[][]) { expect(lat).toBeGreaterThanOrEqual(6.5); expect(lat).toBeLessThanOrEqual(12.5); expect(Math.abs(fwd)).toBeLessThan(9); }
  clean(problems);
});
