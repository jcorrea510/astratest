import { describe, it, expect } from 'vitest';
import {
  blindFireCone,
  classifyCoverKind,
  coverMoveProjection,
  coverOpenSide,
  findCoverSurface,
  findCoverToCover,
  probeCoverEdges,
  probeCoverSlide,
  scoreCoverCandidate,
  COVER_SEARCH_DIST,
  COVER_STANDOFF,
  type CoverRayFn,
  type CoverSurface,
} from './cover';

const emptySurface = (): CoverSurface => ({ kind: 'low', nx: 0, nz: 1, ax: 0, az: 0, dist: 0, collider: null, vehicle: null });

/** Simple axis-aligned box raycaster for pure unit tests (no physics WASM needed). */
interface Box { id: string; x0: number; x1: number; y0: number; y1: number; z0: number; z1: number; vehSpeed?: number }
function boxRaycaster(boxes: Box[]): CoverRayFn {
  return (ox, oy, oz, dx, dy, dz, maxToi, exclude) => {
    let bestT = maxToi + 1;
    let best: { toi: number; nx: number; ny: number; nz: number; collider: unknown; vehSpeed?: number } | null = null;
    for (const b of boxes) {
      if (b.id === exclude) continue;
      let tmin = 0, tmax = maxToi;
      let nx = 0, ny = 0, nz = 0;
      const axes: [number, number, number, number, number, number, number][] = [
        [ox, dx, b.x0, b.x1, 1, 0, 0],
        [oy, dy, b.y0, b.y1, 0, 1, 0],
        [oz, dz, b.z0, b.z1, 0, 0, 1],
      ];
      let hit = true;
      for (const [o, d, lo, hi, ax, ay, az] of axes) {
        if (Math.abs(d) < 1e-8) {
          if (o < lo || o > hi) { hit = false; break; }
        } else {
          let t1 = (lo - o) / d, t2 = (hi - o) / d;
          let s = -1;
          if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; s = 1; }
          if (t1 > tmin) { tmin = t1; nx = ax * s; ny = ay * s; nz = az * s; }
          if (t2 < tmax) tmax = t2;
          if (tmin > tmax) { hit = false; break; }
        }
      }
      if (hit && tmin >= 0 && tmin < bestT) {
        bestT = tmin;
        best = { toi: tmin, nx, ny, nz, collider: b.id, vehSpeed: b.vehSpeed };
      }
    }
    return best;
  };
}

describe('player cover system (S1)', () => {
  it('classifies low vs high cover from waist and head probes', () => {
    expect(classifyCoverKind(false, false)).toBeNull();
    expect(classifyCoverKind(true, false)).toBe('low');
    expect(classifyCoverKind(true, true)).toBe('high');
  });

  it('finds low cover (parked car) and high cover (wall) with outward normal and standoff anchor', () => {
    const car: Box = { id: 'car', x0: -2, x1: 2, y0: 0, y1: 1.25, z0: -2, z1: -1 };
    const wall: Box = { id: 'wall', x0: 4, x1: 5, y0: 0, y1: 3.5, z0: -4, z1: 4 };
    const ray = boxRaycaster([car, wall]);
    const out = emptySurface();

    // Facing -Z toward parked car
    expect(findCoverSurface(ray, 0, 0, 0.8, 0, -1, COVER_SEARCH_DIST, out)).toBe(true);
    expect(out.kind).toBe('low');
    expect(out.collider).toBe('car');
    expect(out.nx).toBeCloseTo(0, 4);
    expect(out.nz).toBeCloseTo(1, 4);
    expect(out.az).toBeCloseTo(-1 + COVER_STANDOFF, 3);

    // Facing +X toward tall building wall
    expect(findCoverSurface(ray, 2.0, 0, 0, 1, 0, COVER_SEARCH_DIST, out)).toBe(true);
    expect(out.kind).toBe('high');
    expect(out.collider).toBe('wall');
    expect(out.nx).toBeCloseTo(-1, 4);
    expect(out.ax).toBeCloseTo(4 - COVER_STANDOFF, 3);
  });

  it('ignores moving vehicles', () => {
    const movingCar: Box = { id: 'moving', x0: -2, x1: 2, y0: 0, y1: 1.3, z0: -2, z1: -1, vehSpeed: 8 };
    const out = emptySurface();
    expect(findCoverSurface(boxRaycaster([movingCar]), 0, 0, 0.5, 0, -1, COVER_SEARCH_DIST, out)).toBe(false);
  });

  it('detects open corners and shifts camera to the open side', () => {
    // Wall spans x in [-2, 1], face at z = -1 (normal +Z)
    const wall: Box = { id: 'wall', x0: -2, x1: 1, y0: 0, y1: 3, z0: -2, z1: -1 };
    const ray = boxRaycaster([wall]);
    const edges = { atLeftEdge: false, atRightEdge: false };

    // Mid-wall: neither corner is open
    probeCoverEdges(ray, -0.5, 0, -1 + COVER_STANDOFF, 0, 1, 'high', edges);
    expect(edges.atLeftEdge).toBe(false);
    expect(edges.atRightEdge).toBe(false);
    expect(coverOpenSide(edges.atLeftEdge, edges.atRightEdge, -1)).toBe(-1);

    // Near right end (x = 0.85): right edge is open -> camera shifts right (+1)
    probeCoverEdges(ray, 0.85, 0, -1 + COVER_STANDOFF, 0, 1, 'high', edges);
    expect(edges.atRightEdge).toBe(true);
    expect(edges.atLeftEdge).toBe(false);
    expect(coverOpenSide(edges.atLeftEdge, edges.atRightEdge, -1)).toBe(1);
  });

  it('allows sliding along cover and stops cleanly at the corner edge', () => {
    const wall: Box = { id: 'wall', x0: -2, x1: 2, y0: 0, y1: 1.2, z0: -2, z1: -1 };
    const ray = boxRaycaster([wall]);
    const out = emptySurface();
    expect(probeCoverSlide(ray, 0, 0, -1 + COVER_STANDOFF, 0, 1, 1, 0.5, out)).toBe(true);
    expect(probeCoverSlide(ray, 1.8, 0, -1 + COVER_STANDOFF, 0, 1, 1, 0.5, out)).toBe(false);
  });

  it('supports cover-to-cover jump to a distinct nearby cover piece', () => {
    const w1: Box = { id: 'w1', x0: -2, x1: 2, y0: 0, y1: 1.2, z0: -2, z1: -1 };
    const w2: Box = { id: 'w2', x0: 4.2, x1: 6, y0: 0, y1: 3.0, z0: -2, z1: 2 };
    const ray = boxRaycaster([w1, w2]);
    const out = emptySurface();
    expect(findCoverToCover(ray, 1.6, 0, -1 + COVER_STANDOFF, 1, 0, 'w1', out)).toBe(true);
    expect(out.collider).toBe('w2');
    expect(out.kind).toBe('high');
  });

  it('projects movement along cover and widens spread significantly for blind fire', () => {
    const proj = { slide: 0, away: 0 };
    coverMoveProjection(1, 0, 0, 1, proj);
    expect(proj.slide).toBeCloseTo(1, 5);
    expect(proj.away).toBeCloseTo(0, 5);

    const aimed = 0.01;
    expect(blindFireCone(aimed)).toBeGreaterThan(aimed * 5);
    expect(scoreCoverCandidate(1.5, 1)).toBeLessThan(scoreCoverCandidate(1.5, 0));
  });
});
