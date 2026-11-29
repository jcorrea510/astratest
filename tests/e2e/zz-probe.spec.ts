import { test } from '@playwright/test';
import { boot, quietStreets } from './helpers';
const OUT = '/tmp/claude-0/shots/';
test('visual probe batch 3', async ({ page }) => {
  test.setTimeout(600_000);
  await page.setViewportSize({ width: 1280, height: 720 });
  await boot(page); await quietStreets(page);
  const R = async (name: string, n = 1) => { await page.evaluate((n) => { const g = (window as any).__game; for (let i = 0; i < n; i++) g.frame(1 / 60, i === n - 1); }, n); await page.screenshot({ path: OUT + name + '.png' }); };
  await page.evaluate(() => { const g = (window as any).__game; for (let i = 0; i < 60; i++) g.frame(1 / 60, false); g.pcombat.give('pistol', 90); g.pcombat.inv.select('pistol'); for (let i = 0; i < 20; i++) g.frame(1 / 60, false); });
  await R('0-idle', 2);
  await page.evaluate(() => { const g = (window as any).__game; g.input.press('Mouse2'); for (let i = 0; i < 20; i++) g.frame(1 / 60, false); });
  await R('1-aim', 2);
  await page.evaluate(() => { const g = (window as any).__game; g.input.tap('Mouse0'); });
  await R('2-fire', 2);
  await page.evaluate(() => { const g = (window as any).__game; g.input.release('Mouse2'); for (let i = 0; i < 30; i++) g.frame(1 / 60, false); });
  // hit reactions: NPC facing player 6 m ahead, shoot torso then leg; render a few frames into each
  for (const [zone, y] of [['torso', 1.25], ['leg', 0.55], ['arm', 1.2]] as const) {
    const info = await page.evaluate(({ y, zone }) => {
      const g = (window as any).__game, p = g.player, T = g.renderer.camera.position.constructor;
      const yaw = p.yaw, tx = p.pos.x + Math.sin(yaw) * 6, tz = p.pos.z + Math.cos(yaw) * 6;
      for (const n of (window as any).__n ?? []) g.pop.remove(n);
      const n = g.pop.spawn('gang', tx, tz, p.pos.y + 0.2); n.persistent = true; n.brain = 'scripted'; n.arm('pistol', g.renderer.scene); n.char.yaw = yaw + Math.PI;
      (window as any).__n = [n];
      g.cam.yaw = yaw + Math.PI + 0.5; g.cam.pitch = 0.05;
      for (let i = 0; i < 20; i++) g.frame(1 / 60, false);
      const o = new T(p.pos.x, p.pos.y + 1.35, p.pos.z);
      const side = zone === 'arm' ? 0.28 : 0.0;
      const tgt = new T(n.char.pos.x + Math.cos(yaw) * side, n.char.pos.y + y, n.char.pos.z - Math.sin(yaw) * side);
      const hits = g.combat.shoot(p, g.pcombat.inv.def, o, tgt.sub(o).normalize(), 0);
      for (let i = 0; i < 12; i++) g.frame(1 / 60, false);
      return { kind: hits[0]?.kind, zone: hits[0]?.zone, react: n.char.lastReaction, hp: n.char.health, wounded: n.char.woundedT, weapon: n.weapon };
    }, { y, zone });
    console.log('HIT', zone, JSON.stringify(info));
    await R('9-hit-' + zone, 2);
    await R('9-hit-' + zone + '-later', 50);
  }
  await page.evaluate(() => { const g = (window as any).__game; for (const n of (window as any).__n ?? []) g.pop.remove(n); });
  // cover behind car
  await page.evaluate(() => {
    const g = (window as any).__game, p = g.player;
    const yaw = p.yaw, fx = Math.sin(yaw), fz = Math.cos(yaw), px = p.pos.x, py = p.pos.y, pz = p.pos.z;
    const v = g.vehicles.spawn('sedan', px + fx * 8, pz + fz * 8, yaw + Math.PI / 2); v.persistent = true; v.input.handbrake = true;
    for (let i = 0; i < 30; i++) g.frame(1 / 60, false);
    p.setPosition(v.position.x - fx * 2.4, py + 0.1, v.position.z - fz * 2.4); p.vel.set(0, 0, 0); p.yaw = yaw; g.cam.yaw = yaw + Math.PI; g.cam.pitch = 0.05;
    for (let i = 0; i < 10; i++) g.frame(1 / 60, false);
    g.input.tap('KeyQ'); for (let i = 0; i < 40; i++) g.frame(1 / 60, false);
    (window as any).__car = v;
  });
  await R('3-cover-low', 2);
  await page.evaluate(() => { const g = (window as any).__game; g.input.press('KeyD'); for (let i = 0; i < 30; i++) g.frame(1 / 60, false); g.input.release('KeyD'); for (let i = 0; i < 20; i++) g.frame(1 / 60, false); });
  await R('4-cover-low-slid', 2);
  await page.evaluate(() => { const g = (window as any).__game; g.input.press('Mouse2'); for (let i = 0; i < 20; i++) g.frame(1 / 60, false); });
  await R('5-cover-low-peek', 2);
  await page.evaluate(() => { const g = (window as any).__game; g.input.release('Mouse2'); for (let i = 0; i < 20; i++) g.frame(1 / 60, false); g.input.tap('Mouse0'); for (let i = 0; i < 8; i++) g.frame(1 / 60, false); });
  await R('6-cover-low-blind', 2);
  // high cover: find a wall
  const wall = await page.evaluate(() => {
    const g = (window as any).__game, p = g.player; g.input.tap('KeyQ'); for (let i = 0; i < 10; i++) g.frame(1 / 60, false);
    const px = p.pos.x, py = p.pos.y, pz = p.pos.z;
    for (let k = 0; k < 36; k++) {
      const a = (k / 36) * Math.PI * 2, dx = Math.sin(a), dz = Math.cos(a);
      const low = g.physics.ray(px, py + 0.7, pz, dx, 0, dz, 35, undefined, p.collider);
      if (!low || Math.abs(low.normal.y) > 0.25) continue;
      if (g.physics.tagOf(low.collider)?.kind === 'vehicle') continue;
      const high = g.physics.ray(px, py + 1.6, pz, dx, 0, dz, low.toi + 0.5, undefined, p.collider);
      if (!high || Math.abs(high.toi - low.toi) > 0.35) continue;
      const wx = px + dx * low.toi + low.normal.x * 1.6, wz = pz + dz * low.toi + low.normal.z * 1.6;
      p.setPosition(wx, py + 0.1, wz); p.vel.set(0, 0, 0);
      const faceYaw = Math.atan2(-low.normal.x, -low.normal.z); p.yaw = faceYaw; g.cam.yaw = faceYaw + Math.PI + 0.6; g.cam.pitch = 0.05;
      for (let i = 0; i < 8; i++) g.frame(1 / 60, false);
      g.input.tap('KeyQ'); for (let i = 0; i < 40; i++) g.frame(1 / 60, false);
      return { ok: true, inCover: g.playerCtl.inCover, type: g.playerCtl.coverType };
    }
    return { ok: false };
  });
  console.log('WALL', JSON.stringify(wall));
  await R('7-cover-high', 2);
  await page.evaluate(() => { const g = (window as any).__game; g.input.press('Mouse2'); for (let i = 0; i < 20; i++) g.frame(1 / 60, false); });
  await R('8-cover-high-peek', 2);
  await page.evaluate(() => { const g = (window as any).__game; g.input.release('Mouse2'); g.input.tap('KeyQ'); for (let i = 0; i < 30; i++) g.frame(1 / 60, false); });

});
