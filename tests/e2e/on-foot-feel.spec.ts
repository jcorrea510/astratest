import { test, expect } from '@playwright/test';
import { watch, boot, quietStreets, clean } from './helpers';

test('Batch 2 on-foot feel: momentum, foot lock, crouch/stealth, roll, mantle, and standing pose', async ({ page }) => {
  const problems = watch(page);
  await boot(page);
  await quietStreets(page);

  const res = await page.evaluate(() => {
    const g = (window as any).__game;
    const p = g.player;
    const ctrl = g.playerCtrl;
    const DT = 1 / 60;

    // Move to a clear open stretch of road facing +Z (cam yaw = 0).
    const resetClear = (x = 0, z = 0) => {
      p.setCrouching(false, true);
      p.place(x, z, 0.25);
      p.yaw = 0;
      p.vel.set(0, 0, 0);
      p.human.speed = 0;
      g.cam.yaw = 0;
      g.cam.pitch = 0.22;
      g.input.release('KeyW'); g.input.release('KeyS'); g.input.release('KeyA'); g.input.release('KeyD');
      g.input.release('ShiftLeft'); g.input.release('Space'); g.input.release('KeyC'); g.input.release('KeyX');
      g.input.release('Mouse2');
      for (let i = 0; i < 30; i++) g.frame(DT, false);
    };
    const hSpeed = () => Math.hypot(p.vel.x, p.vel.z);

    // ---- F1.1: Jog start (0 -> 4.7 m/s in 0.4-0.6 s) ----
    resetClear(0, -10);
    g.input.press('KeyW');
    let jogReachT = -1;
    for (let i = 1; i <= 120; i++) {
      g.frame(DT, false);
      if (jogReachT < 0 && hSpeed() >= 4.6) jogReachT = i * DT;
    }
    g.input.release('KeyW');

    // ---- F1.2: Sprint start (0 -> 7.3 m/s in ~1 s) ----
    resetClear(0, -10);
    g.input.press('KeyW');
    g.input.press('ShiftLeft');
    let sprintReachT = -1;
    for (let i = 1; i <= 120; i++) {
      g.frame(DT, false);
      if (sprintReachT < 0 && hSpeed() >= 7.15) sprintReachT = i * DT;
    }

    // ---- F1.3: Sprint stop (7.3 -> 0 m/s in 0.7-1.0 s and 2.5-3.5 m with plant-and-lean stop) ----
    const stopX0 = p.pos.x, stopZ0 = p.pos.z;
    const stopStartSpeed = hSpeed();
    g.input.release('KeyW');
    g.input.release('ShiftLeft');
    let stopT = -1;
    let sawStopping = false;
    let sawSprintStopAction = false;
    let minLeanPitch = 0;
    for (let i = 1; i <= 120; i++) {
      g.frame(DT, false);
      if (ctrl.stopping) sawStopping = true;
      if (p.human.actionName === 'sprint_stop') sawSprintStopAction = true;
      if (p.leanPitch < minLeanPitch) minLeanPitch = p.leanPitch;
      if (stopT < 0 && hSpeed() < 0.08) stopT = i * DT;
    }
    const stopDist = Math.hypot(p.pos.x - stopX0, p.pos.z - stopZ0);

    // ---- F1.4: 180-degree running reversal plays a pivot ----
    resetClear(0, -10);
    g.input.press('KeyW');
    for (let i = 0; i < 45; i++) g.frame(DT, false);
    g.input.release('KeyW');
    g.input.press('KeyS');
    let sawPivot = false;
    let sawPivotAction = false;
    for (let i = 0; i < 45; i++) {
      g.frame(DT, false);
      if (ctrl.pivoting) sawPivot = true;
      if (p.human.actionName === 'pivot_turn_l' || p.human.actionName === 'pivot_turn_r') sawPivotAction = true;
    }
    g.input.release('KeyS');

    // ---- F1.5: <90-degree turn stays quick and does not trigger pivot ----
    resetClear(0, -10);
    g.input.press('KeyW');
    for (let i = 0; i < 45; i++) g.frame(DT, false);
    const yawBeforeTurn = p.yaw;
    g.input.press('KeyD'); // 45-deg right turn while running
    let sharpTurnTriggeredPivot = false;
    for (let i = 0; i < 20; i++) {
      g.frame(DT, false);
      if (ctrl.pivoting) sharpTurnTriggeredPivot = true;
    }
    const yawDelta45 = Math.abs(Math.atan2(Math.sin(p.yaw - yawBeforeTurn), Math.cos(p.yaw - yawBeforeTurn)));
    g.input.release('KeyW');
    g.input.release('KeyD');

    // ---- F1.6: Planted foot world speed stays < 0.1 m/s ----
    resetClear(0, -10);
    g.input.press('KeyW');
    for (let i = 0; i < 30; i++) g.frame(DT, false);
    let footSamples = 0;
    let maxPlantedFootSpeed = 0;
    const prevPos: Record<'L' | 'R', [number, number, number] | null> = { L: null, R: null };
    const footL = p.human.root.getObjectByName('DEF-footL');
    const footR = p.human.root.getObjectByName('DEF-footR');
    for (let i = 0; i < 90; i++) {
      g.frame(DT, false);
      p.human.root.updateMatrixWorld(true);
      for (const side of ['L', 'R'] as const) {
        const bone = side === 'L' ? footL : footR;
        const planted = p.human.isFootPlanted(side);
        if (planted && bone) {
          const e = bone.matrixWorld.elements;
          const x = e[12], y = e[13], z = e[14];
          const prev = prevPos[side];
          if (prev) {
            const v = Math.hypot(x - prev[0], y - prev[1], z - prev[2]) / DT;
            if (v > maxPlantedFootSpeed) maxPlantedFootSpeed = v;
            footSamples++;
          }
          prevPos[side] = [x, y, z];
        } else {
          prevPos[side] = null;
        }
      }
    }
    g.input.release('KeyW');

    // ---- F1.7 + F2.2: Dodge roll via dedicated 'roll' binding (KeyX) AND jump-while-aiming ----
    resetClear(0, -10);
    g.input.press('KeyW');
    for (let i = 0; i < 15; i++) g.frame(DT, false);
    g.input.tap('KeyX');
    let rolledViaKeyX = false;
    for (let i = 0; i < 10; i++) {
      g.frame(DT, false);
      if (ctrl.rollT > 0) rolledViaKeyX = true;
    }
    g.input.release('KeyW');
    for (let i = 0; i < 45; i++) g.frame(DT, false);

    // Jump-while-aiming dodge roll
    g.combat.give('pistol', 24);
    g.combat.equip('pistol');
    g.input.press('Mouse2');
    g.input.press('KeyD');
    for (let i = 0; i < 10; i++) g.frame(DT, false);
    g.input.tap('Space');
    let rolledViaAimJump = false;
    for (let i = 0; i < 10; i++) {
      g.frame(DT, false);
      if (ctrl.rollT > 0) rolledViaAimJump = true;
    }
    g.input.release('Mouse2');
    g.input.release('KeyD');
    g.combat.equip('fists');
    for (let i = 0; i < 45; i++) g.frame(DT, false);

    // ---- F1.7: Mantle still works (jump onto a spawned sedan hood) ----
    resetClear(0, -10);
    const car = g.vehicles.spawn('sedan', 0, -6.4, 0);
    for (let i = 0; i < 15; i++) g.frame(DT, false);
    g.input.press('KeyW');
    for (let i = 0; i < 18; i++) g.frame(DT, false);
    g.input.tap('Space');
    let sawMantle = false;
    for (let i = 0; i < 45; i++) {
      g.frame(DT, false);
      if (ctrl.climbing) sawMantle = true;
    }
    g.input.release('KeyW');
    g.vehicles.remove(car);

    // ---- F2: Crouch toggle, capsule height, camera drop, walk speed (~1.4 m/s), stealth detection ----
    resetClear(0, -10);
    const standHalfH = p.collider.halfHeight();
    const standCamY = g.cam.cam.position.y;
    g.input.tap('KeyC');
    for (let i = 0; i < 35; i++) g.frame(DT, false);
    const crouchOn = p.crouching;
    const crouchHalfH = p.collider.halfHeight();
    const crouchCamY = g.cam.cam.position.y;
    const crouchState = p.human.currentState;

    // Walk while crouched
    g.input.press('KeyW');
    for (let i = 0; i < 60; i++) g.frame(DT, false);
    const crouchWalkSpeed = hSpeed();
    g.input.release('KeyW');
    for (let i = 0; i < 20; i++) g.frame(DT, false);

    // Civilian proximity stealth test: spawn a civilian 6.4 m in front of player (inside standing 8.5 m glance, outside crouched ~4.6 m)
    resetClear(0, -10);
    const civ = g.pop.spawn('civilian', 0, -3.6);
    civ.brain = 'idle';
    civ.char.yaw = Math.PI;
    // Crouched first
    g.input.tap('KeyC');
    for (let i = 0; i < 30; i++) g.frame(DT, false);
    const civLookWhileCrouched = civ.lookAtT;
    // Stand up -> civilian should notice and glance
    g.input.tap('KeyC');
    for (let i = 0; i < 30; i++) g.frame(DT, false);
    const civLookWhileStanding = civ.lookAtT;
    g.pop.remove(civ);

    // Police sight stealth test: wanted cop at 48 m (inside standing 65 m sight, outside crouched ~35.75 m)
    resetClear(0, -10);
    const cop = g.pop.spawn('police', 0, 38);
    cop.brain = 'idle';
    cop.char.yaw = Math.PI;
    g.police.heat.heat = 1;
    g.police.heat.unseenT = 10;
    g.input.tap('KeyC');
    for (let i = 0; i < 25; i++) g.frame(DT, false);
    const copSeenCrouched = g.police.heat.seen;
    g.input.tap('KeyC');
    for (let i = 0; i < 25; i++) g.frame(DT, false);
    const copSeenStanding = g.police.heat.seen;
    g.police.clear();
    g.pop.remove(cop);

    // ---- F3: Standing idle arm angle (8-12 deg) & natural relaxed fingers across 5 body types ----
    resetClear(0, -10);
    // Measure player idle pose + 4 additional NPC body types with the exact lab seeds (1..5)
    const armAnglesDeg: number[] = [];
    let fingerCurledCount = 0;
    const labNpcs: any[] = [];
    for (let s = 1; s <= 5; s++) {
      const n = g.pop.spawn('civilian', s * 4, -10);
      n.brain = 'idle';
      n.activity = '';
      n.char.human.setState('loco');
      n.char.human.setUpper('loco');
      n.char.human.speed = 0;
      labNpcs.push(n);
    }
    for (let i = 0; i < 45; i++) g.frame(DT, false);
    for (const n of labNpcs) {
      const h = n.char.human;
      h.root.updateMatrixWorld(true);
      for (const side of ['L', 'R'] as const) {
        const arm = h.root.getObjectByName(side === 'L' ? 'DEF-upper_armL' : 'DEF-upper_armR');
        const fore = h.root.getObjectByName(side === 'L' ? 'DEF-forearmL' : 'DEF-forearmR');
        if (arm && fore) {
          const ae = arm.matrixWorld.elements, fe = fore.matrixWorld.elements;
          const dx = fe[12] - ae[12], dy = fe[13] - ae[13], dz = fe[14] - ae[14];
          const len = Math.hypot(dx, dy, dz) || 1;
          const dotDown = Math.max(-1, Math.min(1, -dy / len));
          armAnglesDeg.push((Math.acos(dotDown) * 180) / Math.PI);
        }
      }
      const fIdx = h.root.getObjectByName('DEF-f_index02R');
      const fPnk = h.root.getObjectByName('DEF-f_pinky02R');
      if (fIdx && fPnk && Math.abs(fIdx.rotation.z) > 0.05 && Math.abs(fPnk.rotation.z) > Math.abs(fIdx.rotation.z) * 0.9) {
        fingerCurledCount++;
      }
      g.pop.remove(n);
    }

    return {
      jogReachT,
      sprintReachT,
      stopStartSpeed,
      stopT,
      stopDist,
      sawStopping,
      sawSprintStopAction,
      minLeanPitch,
      sawPivot,
      sawPivotAction,
      sharpTurnTriggeredPivot,
      yawDelta45,
      footSamples,
      maxPlantedFootSpeed,
      rolledViaKeyX,
      rolledViaAimJump,
      sawMantle,
      standHalfH,
      crouchHalfH,
      standCamY,
      crouchCamY,
      crouchOn,
      crouchState,
      crouchWalkSpeed,
      civLookWhileCrouched,
      civLookWhileStanding,
      copSeenCrouched,
      copSeenStanding,
      armAnglesDeg,
      fingerCurledCount,
    };
  });

  // F1 assertions
  expect(res.jogReachT).toBeGreaterThanOrEqual(0.4);
  expect(res.jogReachT).toBeLessThanOrEqual(0.6);
  expect(res.sprintReachT).toBeGreaterThanOrEqual(0.85);
  expect(res.sprintReachT).toBeLessThanOrEqual(1.15);
  expect(res.stopStartSpeed).toBeGreaterThan(7.0);
  expect(res.stopT).toBeGreaterThanOrEqual(0.7);
  expect(res.stopT).toBeLessThanOrEqual(1.0);
  expect(res.stopDist).toBeGreaterThanOrEqual(2.5);
  expect(res.stopDist).toBeLessThanOrEqual(3.5);
  expect(res.sawStopping).toBe(true);
  expect(res.sawSprintStopAction).toBe(true);
  expect(res.minLeanPitch).toBeLessThan(-0.08);
  expect(res.sawPivot).toBe(true);
  expect(res.sawPivotAction).toBe(true);
  expect(res.sharpTurnTriggeredPivot).toBe(false);
  expect(res.yawDelta45).toBeGreaterThan(0.5);
  expect(res.footSamples).toBeGreaterThan(15);
  expect(res.maxPlantedFootSpeed).toBeLessThan(0.1);
  expect(res.rolledViaKeyX).toBe(true);
  expect(res.rolledViaAimJump).toBe(true);
  expect(res.sawMantle).toBe(true);

  // F2 assertions
  expect(res.crouchOn).toBe(true);
  expect(res.crouchState).toBe('crouch');
  expect(res.crouchHalfH).toBeLessThan(res.standHalfH - 0.2);
  expect(res.standCamY - res.crouchCamY).toBeGreaterThan(0.32);
  expect(res.crouchWalkSpeed).toBeGreaterThanOrEqual(1.25);
  expect(res.crouchWalkSpeed).toBeLessThanOrEqual(1.55);
  expect(res.civLookWhileCrouched).toBe(0);
  expect(res.civLookWhileStanding).toBeGreaterThan(0);
  expect(res.copSeenCrouched).toBe(false);
  expect(res.copSeenStanding).toBe(true);

  // F3 assertions
  expect(res.armAnglesDeg.length).toBe(10);
  for (const ang of res.armAnglesDeg) {
    expect(ang).toBeGreaterThanOrEqual(7.5);
    expect(ang).toBeLessThanOrEqual(12.5);
  }
  expect(res.fingerCurledCount).toBe(5);

  clean(problems);
});
