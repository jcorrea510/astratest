import { test, expect, type Page } from '@playwright/test';
import { inflateSync } from 'node:zlib';
import { watch, boot, step, tap, clean, quietStreets } from './helpers';

/** Minimal PNG decoder (supports RGB and RGBA, all 5 filter types) for exact pixel assertions. */
function decodePng(buf: Buffer): { width: number; height: number; bpp: number; data: Buffer } {
  let pos = 8;
  let width = 0;
  let height = 0;
  let colorType = 0;
  const idats: Buffer[] = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('ascii', pos + 4, pos + 8);
    const chunk = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      width = chunk.readUInt32BE(0);
      height = chunk.readUInt32BE(4);
      colorType = chunk[9];
    } else if (type === 'IDAT') {
      idats.push(chunk);
    }
    pos += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idats));
  const bpp = colorType === 2 ? 3 : 4;
  const stride = width * bpp;
  const out = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)];
    for (let x = 0; x < stride; x++) {
      const v = raw[y * (stride + 1) + 1 + x];
      const a = x >= bpp ? out[y * stride + x - bpp] : 0;
      const b = y > 0 ? out[(y - 1) * stride + x] : 0;
      const c = x >= bpp && y > 0 ? out[(y - 1) * stride + x - bpp] : 0;
      let r = v;
      if (f === 1) r = (v + a) & 255;
      else if (f === 2) r = (v + b) & 255;
      else if (f === 3) r = (v + ((a + b) >> 1)) & 255;
      else if (f === 4) {
        const pr = a + b - c;
        const pa = Math.abs(pr - a);
        const pb = Math.abs(pr - b);
        const pc = Math.abs(pr - c);
        r = (v + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 255;
      }
      out[y * stride + x] = r;
    }
  }
  return { width, height, bpp, data: out };
}

test.describe.serial('Batch 3 combat & shooting', () => {
  let page: Page;

  test.beforeAll(async ({ browser }) => {
    page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    await boot(page);
    await quietStreets(page);
    // Step past initial city card once
    await page.evaluate(() => {
      const g = (window as any).__game;
      for (let i = 0; i < 60; i++) g.frame(1 / 30, false);
    });
  });

  test.afterAll(async () => {
    await page?.close();
  });

  async function resetState() {
    await page.evaluate(() => {
      const g = (window as any).__game;
      for (const code of ['Mouse0', 'Mouse2', 'KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ']) g.input.release(code);
      g.playerCtl.exitCover(true);
      // each test removes what the last one spawned (a leftover gang NPC from S5 stood right where S1 takes cover)
      for (const n of (window as any).__b3npcs ?? []) g.pop.remove(n);
      for (const v of (window as any).__b3cars ?? []) g.vehicles.remove(v);
      (window as any).__b3npcs = []; (window as any).__b3cars = [];
      g.player.health = 100;
      g.settings.blood = true;
      g.police.clear?.();
      document.querySelectorAll('.ma-root, .ma-fx').forEach((el) => {
        (el as HTMLElement).style.visibility = 'visible';
      });
      const canvas = document.querySelector('canvas');
      if (canvas) canvas.style.visibility = 'visible';
    });
    await quietStreets(page);
  }

  test('S3: number keys select weapon categories and cycle within a category', async () => {
    const p = watch(page);
    await resetState();

    await page.evaluate(() => {
      const g = (window as any).__game;
      g.pcombat.give('pistol', 45);
      g.pcombat.give('revolver', 24);
      g.pcombat.give('carbine', 90);
      g.pcombat.inv.select('fists');
    });
    await step(page, 0.1, { dt: 1 / 60 });
    expect(await page.evaluate(() => (window as any).__game.pcombat.inv.current)).toBe('fists');

    // Press 2 -> selects pistol (slot 2)
    await tap(page, 'Digit2');
    await step(page, 0.1, { dt: 1 / 60 });
    expect(await page.evaluate(() => (window as any).__game.pcombat.inv.current)).toBe('pistol');

    // Press 2 again -> cycles to revolver within slot 2
    await tap(page, 'Digit2');
    await step(page, 0.1, { dt: 1 / 60 });
    expect(await page.evaluate(() => (window as any).__game.pcombat.inv.current)).toBe('revolver');

    // Press 5 -> selects carbine (slot 5)
    await tap(page, 'Digit5');
    await step(page, 0.1, { dt: 1 / 60 });
    expect(await page.evaluate(() => (window as any).__game.pcombat.inv.current)).toBe('carbine');

    // Press 1 -> returns to fists (slot 1)
    await tap(page, 'Digit1');
    await step(page, 0.1, { dt: 1 / 60 });
    expect(await page.evaluate(() => (window as any).__game.pcombat.inv.current)).toBe('fists');

    clean(p);
  });

  test('S4: aiming and firing HUD at 1280x720 has no stray horizontal line at left edge (x 0-75, y ~292)', async () => {
    const p = watch(page);
    await resetState();

    await page.evaluate(() => {
      const g = (window as any).__game;
      g.pcombat.give('pistol', 60);
      g.pcombat.give('carbine', 90);
      g.pcombat.inv.select('carbine');
      g.input.press('Mouse2');
      for (let i = 0; i < 16; i++) g.frame(1 / 60, false);
      g.input.tap('Mouse0');
      g.frame(1 / 60, true);
    });

    // 1) Compare aiming HUD screenshot against HUD-hidden screenshot in x=0..90, y=260..325
    const withHudPng = decodePng(await page.screenshot());
    await page.evaluate(() => {
      document.querySelectorAll('.ma-root, .ma-fx').forEach((el) => {
        (el as HTMLElement).style.visibility = 'hidden';
      });
    });
    const withoutHudPng = decodePng(await page.screenshot());

    let diffCount = 0;
    for (let y = 260; y <= 325; y++) {
      for (let x = 0; x <= 90; x++) {
        const i = (y * withHudPng.width + x) * withHudPng.bpp;
        const d = Math.max(
          Math.abs(withHudPng.data[i] - withoutHudPng.data[i]),
          Math.abs(withHudPng.data[i + 1] - withoutHudPng.data[i + 1]),
          Math.abs(withHudPng.data[i + 2] - withoutHudPng.data[i + 2]),
        );
        if (d > 2) diffCount++;
      }
    }
    expect(diffCount).toBe(0);

    // 2) Render HUD over pure black canvas and verify 0 non-black HUD pixels in x=0..90, y=260..325
    await page.evaluate(() => {
      document.querySelectorAll('.ma-root, .ma-fx').forEach((el) => {
        (el as HTMLElement).style.visibility = 'visible';
      });
      const canvas = document.querySelector('canvas');
      if (canvas) canvas.style.visibility = 'hidden';
      document.body.style.background = '#000000';
      const app = document.getElementById('app');
      if (app) app.style.background = '#000000';
    });
    const hudOverBlack = decodePng(await page.screenshot());
    let strayPixels = 0;
    for (let y = 260; y <= 325; y++) {
      for (let x = 0; x <= 90; x++) {
        const i = (y * hudOverBlack.width + x) * hudOverBlack.bpp;
        if (Math.max(hudOverBlack.data[i], hudOverBlack.data[i + 1], hudOverBlack.data[i + 2]) > 4) {
          strayPixels++;
        }
      }
    }
    expect(strayPixels).toBe(0);

    await resetState();
    clean(p);
  });

  test('S5: non-lethal torso and leg shots trigger stagger/clutch/limp reactions even with Blood & gore off', async () => {
    const p = watch(page);
    await resetState();

    const res = await page.evaluate(() => {
      const g = (window as any).__game;
      const T = g.renderer.camera.position.constructor;
      // Blood & gore off must NOT disable hit-reaction animations
      g.settings.blood = false;
      g.pcombat.give('compact', 60);
      g.pcombat.inv.select('compact');
      const compactDef = g.pcombat.inv.def;

      const yaw = g.player.yaw;
      const tx = g.player.pos.x + Math.sin(yaw) * 7;
      const tz = g.player.pos.z + Math.cos(yaw) * 7;
      const n = g.pop.spawn('gang', tx, tz, g.player.pos.y + 0.2);
      n.persistent = true; (window as any).__b3npcs.push(n);
      n.brain = 'scripted';
      n.arm('pistol', g.renderer.scene);
      n.char.yaw = yaw + Math.PI;
      n.char.vel.set(0, 0, 0);
      for (let i = 0; i < 10; i++) g.frame(1 / 60, false);

      // Non-lethal torso shot via Combat.shoot from player toward NPC spine
      const origin = new T(g.player.pos.x, g.player.pos.y + 1.35, g.player.pos.z);
      const spine = n.char.human.spine.getWorldPosition(new T());
      const dir = spine.clone().sub(origin).normalize();
      const hits = g.combat.shoot(g.player, compactDef, origin, dir, 0);
      g.frame(1 / 60, false);

      const torsoReaction = {
        kind: hits[0]?.kind,
        zone: hits[0]?.zone,
        alive: n.char.alive,
        health: n.char.health,
        lastReaction: n.char.lastReaction,
      };

      // Move first NPC aside and spawn a second NPC on the same clear LOS spot, then shoot the left thigh bone midpoint
      n.char.setPosition(tx + 40, g.player.pos.y + 0.2, tz + 40);
      const n2 = g.pop.spawn('gang', tx, tz, g.player.pos.y + 0.2);
      n2.persistent = true; (window as any).__b3npcs.push(n2);
      n2.brain = 'scripted';
      n2.char.yaw = yaw + Math.PI;
      n2.char.vel.set(0, 0, 0);
      for (let i = 0; i < 10; i++) g.frame(1 / 60, false);

      n2.char.human.model.updateMatrixWorld(true);
      const thigh = n2.char.human.model.getObjectByName('DEF-thighL')
        ?? n2.char.human.model.getObjectByName('LeftUpLeg')
        ?? n2.char.human.model.getObjectByName('thigh_l');
      const shin = n2.char.human.model.getObjectByName('DEF-shinL')
        ?? n2.char.human.model.getObjectByName('LeftLeg')
        ?? n2.char.human.model.getObjectByName('calf_l');
      const legTarget = thigh && shin
        ? thigh.getWorldPosition(new T()).add(shin.getWorldPosition(new T())).multiplyScalar(0.5)
        : new T(n2.char.pos.x + Math.cos(yaw + Math.PI) * 0.11, n2.char.pos.y + 0.65, n2.char.pos.z - Math.sin(yaw + Math.PI) * 0.11);
      const legDir = legTarget.clone().sub(origin).normalize();
      const legHits = g.combat.shoot(g.player, compactDef, origin, legDir, 0);
      g.frame(1 / 60, false);

      const legReaction = {
        kind: legHits[0]?.kind,
        zone: legHits[0]?.zone,
        alive: n2.char.alive,
        lastReaction: n2.char.lastReaction,
        limpT: n2.char.limpT,
        woundedT: n2.char.woundedT,
      };

      return { torsoReaction, legReaction };
    });

    expect(res.torsoReaction.kind).toBe('character');
    expect(res.torsoReaction.alive).toBe(true);
    expect(res.torsoReaction.health).toBeLessThan(100);
    expect(res.torsoReaction.lastReaction).not.toBe('');

    expect(res.legReaction.kind).toBe('character');
    expect(res.legReaction.alive).toBe(true);
    expect(res.legReaction.lastReaction).not.toBe('');
    expect(res.legReaction.limpT > 0 || res.legReaction.woundedT > 0).toBe(true);

    clean(p);
  });

  test('S1: player takes cover behind a parked car and a wall, slides, peeks, fires, and blocks enemy shots', async () => {
    const p = watch(page);
    await resetState();

    // Spawn a parked sedan on the open street ahead of the player (broadside facing player)
    const carSetup = await page.evaluate(() => {
      const g = (window as any).__game;
      g.pcombat.give('pistol', 90);
      g.pcombat.inv.select('pistol');
      const yaw = g.player.yaw;
      const fx = Math.sin(yaw), fz = Math.cos(yaw);
      const px = g.player.pos.x, py = g.player.pos.y, pz = g.player.pos.z;
      const v = g.vehicles.spawn('sedan', px + fx * 8, pz + fz * 8, yaw + Math.PI / 2);
      v.persistent = true; (window as any).__b3cars.push(v);
      v.input.handbrake = true;
      v.input.throttle = 0;
      for (let i = 0; i < 30; i++) g.frame(1 / 60, false);

      // Position player 2.4 m from the car's center on the near side, facing the car door
      g.player.setPosition(v.position.x - fx * 2.4, py + 0.1, v.position.z - fz * 2.4);
      g.player.vel.set(0, 0, 0);
      g.player.yaw = yaw;
      g.cam.yaw = yaw + Math.PI;
      g.cam.pitch = 0;
      for (let i = 0; i < 10; i++) g.frame(1 / 60, false);
      (window as any).__coverCar = v;
      (window as any).__coverAxis = { fx, fz, yaw };
      return { vx: v.position.x, vz: v.position.z };
    });
    expect(Number.isFinite(carSetup.vx)).toBe(true);

    // Press cover (KeyQ) and step 0.4 s -> must be attached in low cover
    await tap(page, 'KeyQ');
    await step(page, 0.4, { dt: 1 / 60 });
    const attachedCar = await page.evaluate(() => {
      const g = (window as any).__game;
      return {
        inCover: g.playerCtl.inCover,
        coverType: g.playerCtl.coverType,
        crouching: g.player.crouching,
        x: g.player.pos.x,
        z: g.player.pos.z,
      };
    });
    expect(attachedCar.inCover).toBe(true);
    expect(attachedCar.coverType).toBe('low');
    expect(attachedCar.crouching).toBe(true);

    // Slide laterally along the parked car
    await page.evaluate(() => { (window as any).__game.input.press('KeyD'); });
    await step(page, 0.35, { dt: 1 / 60 });
    await page.evaluate(() => { (window as any).__game.input.release('KeyD'); });
    const slid = await page.evaluate((start) => {
      const g = (window as any).__game;
      return {
        inCover: g.playerCtl.inCover,
        moved: Math.hypot(g.player.pos.x - start.x, g.player.pos.z - start.z),
      };
    }, attachedCar);
    expect(slid.inCover).toBe(true);
    expect(slid.moved).toBeGreaterThan(0.3);

    // Peek (Mouse2), fire (Mouse0), then release aim to tuck back behind cover
    const clipBefore = await page.evaluate(() => (window as any).__game.pcombat.inv.state.clip);
    await page.evaluate(() => { (window as any).__game.input.press('Mouse2'); });
    await step(page, 0.2, { dt: 1 / 60 });
    const peeking = await page.evaluate(() => {
      const g = (window as any).__game;
      return { inCover: g.playerCtl.inCover, crouching: g.player.crouching, aiming: g.pcombat.aiming };
    });
    expect(peeking.inCover).toBe(true);
    expect(peeking.crouching).toBe(false);
    expect(peeking.aiming).toBe(true);

    await tap(page, 'Mouse0');
    await step(page, 0.1, { dt: 1 / 60 });
    await page.evaluate(() => { (window as any).__game.input.release('Mouse2'); });
    await step(page, 0.25, { dt: 1 / 60 });
    const afterPeek = await page.evaluate(() => {
      const g = (window as any).__game;
      return {
        inCover: g.playerCtl.inCover,
        crouching: g.player.crouching,
        clip: g.pcombat.inv.state.clip,
      };
    });
    expect(afterPeek.inCover).toBe(true);
    expect(afterPeek.crouching).toBe(true);
    expect(afterPeek.clip).toBeLessThan(clipBefore);

    // Enemy NPC on the opposite side of the parked car shoots directly at the tucked player -> 0 damage
    const shieldResult = await page.evaluate(() => {
      const g = (window as any).__game;
      const v = (window as any).__coverCar;
      const { fx, fz, yaw } = (window as any).__coverAxis;
      const T = g.renderer.camera.position.constructor;
      g.player.health = 100;
      const n = g.pop.spawn('gang', v.position.x + fx * 5.5, v.position.z + fz * 5.5, g.player.pos.y + 0.2);
      n.persistent = true; (window as any).__b3npcs.push(n);
      n.brain = 'scripted';
      n.arm('pistol', g.renderer.scene);
      n.char.vel.set(0, 0, 0);
      n.char.yaw = yaw + Math.PI;
      for (let i = 0; i < 6; i++) g.frame(1 / 60, false);

      const pistolDef = g.pcombat.inv.def;
      const hpBefore = g.player.health;
      const hitKinds: string[] = [];
      for (let s = 0; s < 5; s++) {
        const origin = new T(n.char.pos.x, n.char.pos.y + 1.05, n.char.pos.z);
        const target = new T(g.player.pos.x, g.player.pos.y + 0.65, g.player.pos.z);
        const dir = target.clone().sub(origin).normalize();
        const hits = g.combat.shoot(n.char, pistolDef, origin, dir, 0);
        hitKinds.push(hits[0]?.kind ?? 'none');
        g.frame(1 / 60, false);
      }
      return { hpBefore, hpAfter: g.player.health, hitKinds, inCover: g.playerCtl.inCover };
    });
    expect(shieldResult.inCover).toBe(true);
    expect(shieldResult.hpAfter).toBe(shieldResult.hpBefore);
    expect(shieldResult.hitKinds.every((k: string) => k === 'vehicle' || k === 'static')).toBe(true);

    // Detach from car cover, then find a nearby building wall and verify high cover attachment
    await tap(page, 'KeyQ');
    await step(page, 0.1, { dt: 1 / 60 });
    const wallSetup = await page.evaluate(() => {
      const g = (window as any).__game;
      const px = g.player.pos.x, py = g.player.pos.y, pz = g.player.pos.z;
      for (let k = 0; k < 36; k++) {
        const a = (k / 36) * Math.PI * 2;
        const dx = Math.sin(a), dz = Math.cos(a);
        const low = g.physics.ray(px, py + 0.7, pz, dx, 0, dz, 35, undefined, g.player.collider);
        if (!low || Math.abs(low.normal.y) > 0.25) continue;
        const tag = g.physics.tagOf(low.collider);
        if (tag?.kind === 'vehicle') continue;
        const high = g.physics.ray(px, py + 1.6, pz, dx, 0, dz, low.toi + 0.5, undefined, g.player.collider);
        if (!high || Math.abs(high.toi - low.toi) > 0.35) continue;
        const wx = px + dx * low.toi + low.normal.x * 1.6;
        const wz = pz + dz * low.toi + low.normal.z * 1.6;
        g.player.setPosition(wx, py + 0.1, wz);
        g.player.vel.set(0, 0, 0);
        const faceYaw = Math.atan2(-low.normal.x, -low.normal.z);
        g.player.yaw = faceYaw;
        g.cam.yaw = faceYaw + Math.PI;
        g.cam.pitch = 0;
        for (let i = 0; i < 8; i++) g.frame(1 / 60, false);
        return true;
      }
      return false;
    });
    expect(wallSetup).toBe(true);

    await tap(page, 'KeyQ');
    await step(page, 0.4, { dt: 1 / 60 });
    const attachedWall = await page.evaluate(() => {
      const g = (window as any).__game;
      return {
        inCover: g.playerCtl.inCover,
        coverType: g.playerCtl.coverType,
        crouching: g.player.crouching,
      };
    });
    expect(attachedWall.inCover).toBe(true);
    expect(attachedWall.coverType).toBe('high');
    expect(attachedWall.crouching).toBe(false);

    clean(p);
  });
});
