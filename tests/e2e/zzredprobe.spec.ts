import { test, type Page } from '@playwright/test';
import { boot, step } from './helpers';

// TEMP probe (removed before merge): who pushes a car over a red line in the 60 s traffic sim
test.describe.configure({ mode: 'serial' });
let page: Page;
test.beforeAll(async ({ browser }) => { page = await browser.newPage(); await boot(page); await step(page, 20); });
test.afterAll(async () => { await page.close(); });

test('red probe', async () => {
  test.setTimeout(400_000);
  const r = await page.evaluate(() => {
    const g = (window as any).__game, M = (window as any).__meridian;
    const sig = (I: any, lane: any, time: number): string => I.signalized ? M.signal(I.id, lane.id, time) : 'green';
    const crashes: any[] = []; g.vehicles.crashListeners.push((e: any) => crashes.push({ t: +g.time.toFixed(2), id: e.vehicle.id, x: +e.point.x.toFixed(0), z: +e.point.z.toFixed(0), i: e.impact !== undefined ? +(+e.impact).toFixed(1) : undefined }));
    const prev = new Map<any, any>(), ring = new Map<any, any[]>(), reds: any[] = [];
    for (let i = 0; i < 60 * 30; i++) {
      g.frame(1 / 30, false);
      for (const c of g.traffic.cars) {
        if (c.persistent) continue;
        const v = c.v, p = prev.get(c);
        let rg = ring.get(c); if (!rg) { rg = []; ring.set(c, rg); }
        rg.push([c.lane.connector ? 'C' : sig(g.city.intersections[c.lane.intersection], c.lane, g.time)[0], c.clearGo !== undefined ? 'K' : '', +(c.lane.length - c.s - 5.4).toFixed(1), +v.speed.toFixed(2), c.mode[0], (c.ghostT ?? 0) > 0 ? 'G' : '', c.blockedBy?.id ?? '-', c.avoid ? 'A' : '', c.reverseT > 0 ? 'R' : '', +(v.input.throttle).toFixed(2), v.input.handbrake ? 'H' : '', v.phys.wallContact ? 'W' : '', +(c.jamT ?? 0).toFixed(1), c.legitWait ? 'L' : '', v.id, c.lane.id, +(c.crashT ?? 0).toFixed(1)]);
        if (rg.length > 120) rg.shift();
        if (p && p.lane !== c.lane && c.lane.connector && !p.lane.connector && Math.abs(v.speed) > 2) {
          const I = g.city.intersections[p.lane.intersection], t = g.time;
          if (sig(I, p.lane, t) === 'red' && sig(I, p.lane, t - 1) === 'red') {
            const pos = v.position, near = g.traffic.cars.filter((o: any) => o !== c && o.v.position.distanceTo(pos) < 14).map((o: any) => ({ id: o.v.id, kind: o.v.kind, d: +o.v.position.distanceTo(pos).toFixed(1), h: (ring.get(o) ?? []).filter((_: any, k: number, a: any[]) => (a.length - k) % 4 === 1).map((e: any) => e.join('/')).join(' ') }));
            reds.push({ t, crashes: crashes.filter((k: any) => t - k.t < 6), id: v.id, kind: v.kind, lane: p.lane.id, h: rg.filter((_: any, k: number, a: any[]) => (a.length - k) % 4 === 1).map((e: any) => e.join('/')).join(' '), near, pl: g.vehicles.list.filter((o: any) => o.position.distanceTo(pos) < 14).map((o: any) => o.id + ':' + o.kind + ':' + (o.driver ? 'd' : '-') + ':' + o.position.distanceTo(pos).toFixed(1)) });
          }
        }
        prev.set(c, { lane: c.lane });
      }
    }
    return reds;
  });
  console.log('REDPROBE', r.length); for (const x of r) console.log('RED', JSON.stringify(x));
});
