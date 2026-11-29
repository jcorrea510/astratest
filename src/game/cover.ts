/**
 * Player cover system (S1): pure cover-detection, edge/corner classification, blind-fire spread,
 * cover-to-cover search, and zero-allocation runtime helpers.
 *
 * Uses Rapier raycasts via a lightweight `CoverRayFn` callback so all geometry logic is directly
 * unit-testable without a physics world, while runtime calls incur zero per-frame allocations.
 */

export type CoverKind = 'low' | 'high';
export type CoverMode = 'none' | 'approach' | 'in';

export const COVER_SEARCH_DIST = 4.2;
export const COVER_SWITCH_DIST = 6.5;
export const COVER_STANDOFF = 0.44;
export const COVER_APPROACH_SPEED = 12.0;
export const COVER_SLIDE_SPEED = 2.65;
export const COVER_LOW_PROBE_Y = 0.68;
export const COVER_HIGH_PROBE_Y = 1.52;
export const COVER_EDGE_STEP = 0.58;
export const COVER_PEEK_OFFSET = 0.56;
export const COVER_DETACH_AWAY = 0.78;
export const COVER_DETACH_TIME = 0.22;
/** How far (rad) the body turns from facing straight out of low cover toward the open side, so a crouch reads side-on. */
export const COVER_LOW_TURN = 1.05;
export const BLIND_FIRE_SPREAD_MUL = 3.2;
export const BLIND_FIRE_SPREAD_ADD = 0.085;

export interface CoverRayHit {
  toi: number;
  nx: number;
  ny: number;
  nz: number;
  /** Opaque collider reference (e.g. RAPIER.Collider) for identity / exclusion checks. */
  collider: unknown;
  /** Optional speed of a dynamic vehicle collider (reject moving vehicles > 2 m/s). */
  vehSpeed?: number;
  /** Optional vehicle object reference (to detach if the car drives away or explodes). */
  vehicle?: unknown;
}

export type CoverRayFn = (
  ox: number, oy: number, oz: number,
  dx: number, dy: number, dz: number,
  maxToi: number,
  excludeCollider?: unknown,
) => CoverRayHit | null;

export interface CoverSurface {
  kind: CoverKind;
  /** Outward unit normal in XZ (pointing from cover face toward the player). */
  nx: number;
  nz: number;
  /** Anchor position in world XZ (hit point + normal * COVER_STANDOFF). */
  ax: number;
  az: number;
  /** Distance from player to the cover face. */
  dist: number;
  collider: unknown;
  vehicle: unknown;
}

export interface CoverEdges {
  atLeftEdge: boolean;
  atRightEdge: boolean;
}

/**
 * Screen-right unit tangent along a cover face whose outward normal is `(nx, nz)`.
 * When facing the wall (looking along `-N`), right = `(-N) x up = (nz, 0, -nx)`.
 */
export function coverRightX(nx: number, nz: number): number { return nz; }
export function coverRightZ(nx: number, _nz: number): number { return -nx; }

/** Classifies cover height from waist-height and head-height ray hits. */
export function classifyCoverKind(lowHit: boolean, highHit: boolean): CoverKind | null {
  if (!lowHit) return null;
  return highHit ? 'high' : 'low';
}

/** Lower score is better: prefers closer cover aligned with the player's facing/movement direction. */
export function scoreCoverCandidate(dist: number, dotSearch: number, maxDist = COVER_SEARCH_DIST): number {
  if (dist < 0 || dist > maxDist) return 1e9;
  const align = Math.max(-1, Math.min(1, dotSearch));
  return dist * (2.2 - 1.4 * align);
}

/** Picks which shoulder/side the camera should shift to while in cover (open corner takes priority). */
export function coverOpenSide(atLeftEdge: boolean, atRightEdge: boolean, facingSide: 1 | -1): 1 | -1 {
  if (atRightEdge && !atLeftEdge) return 1;
  if (atLeftEdge && !atRightEdge) return -1;
  return facingSide;
}

/** Projects a horizontal movement wish vector onto the cover face (slide along coverRight, away along +N). */
export function coverMoveProjection(
  wishX: number, wishZ: number, nx: number, nz: number,
  out: { slide: number; away: number },
): { slide: number; away: number } {
  const rx = nz, rz = -nx;
  out.slide = wishX * rx + wishZ * rz;
  out.away = wishX * nx + wishZ * nz;
  return out;
}

/** Spread cone (radians) when blind-firing from cover without aiming: dramatically wider than aimed fire. */
export function blindFireCone(baseCone: number): number {
  return Math.max(baseCone, 0.015) * BLIND_FIRE_SPREAD_MUL + BLIND_FIRE_SPREAD_ADD;
}

// Probe angles (radians) relative to the search direction: tight forward fan + close-range side/back fallbacks
const SEARCH_ANGLES = [0, 0.22, -0.22, 0.48, -0.48, 0.82, -0.82, 1.25, -1.25, 1.85, -1.85, Math.PI];

/**
 * Searches for the best valid cover surface (static wall, low wall, or stopped vehicle) near `(px, py, pz)`
 * biased toward horizontal direction `(dirX, dirZ)`. Writes into `out` and returns true if found.
 */
export function findCoverSurface(
  ray: CoverRayFn,
  px: number, py: number, pz: number,
  dirX: number, dirZ: number,
  maxDist: number,
  out: CoverSurface,
  excludeCollider?: unknown,
): boolean {
  const dLen = Math.hypot(dirX, dirZ);
  const bx = dLen > 1e-4 ? dirX / dLen : 0;
  const bz = dLen > 1e-4 ? dirZ / dLen : 1;

  let bestScore = 1e9;
  let found = false;

  for (let i = 0; i < SEARCH_ANGLES.length; i++) {
    const ang = SEARCH_ANGLES[i];
    const ca = Math.cos(ang), sa = Math.sin(ang);
    const rx = bx * ca - bz * sa;
    const rz = bx * sa + bz * ca;
    // Wide side/back fallback rays only snap to very nearby cover (standing right next to a wall/car)
    const reach = Math.abs(ang) > 1.3 ? Math.min(maxDist, 2.2) : maxDist;
    const hit = ray(px, py + COVER_LOW_PROBE_Y, pz, rx, 0, rz, reach, excludeCollider);
    if (!hit) continue;
    if (Math.abs(hit.ny) > 0.35) continue; // ignore floors / shallow ramps
    if ((hit.vehSpeed ?? 0) > 2.0) continue; // ignore moving traffic

    const nLen = Math.hypot(hit.nx, hit.nz);
    if (nLen < 1e-4) continue;
    const nx = hit.nx / nLen;
    const nz = hit.nz / nLen;
    // Normal must generally face back toward the player (away from ray direction)
    if (rx * nx + rz * nz > -0.2) continue;

    // Confirm surface actually rises to usable cover height (>= 0.72 m, excluding low curbs)
    const hx = px + rx * hit.toi;
    const hz = pz + rz * hit.toi;
    const ax = hx + nx * COVER_STANDOFF;
    const az = hz + nz * COVER_STANDOFF;

    const headHit = ray(ax, py + COVER_HIGH_PROBE_Y, az, -nx, 0, -nz, COVER_STANDOFF + 0.55, excludeCollider);
    const highValid = !!headHit && Math.abs(headHit.ny) <= 0.45 && (headHit.vehSpeed ?? 0) <= 2.0;
    const kind = classifyCoverKind(true, highValid);
    if (!kind) continue;

    const dotSearch = rx * bx + rz * bz;
    const score = scoreCoverCandidate(hit.toi, dotSearch, maxDist);
    if (score < bestScore) {
      bestScore = score;
      out.kind = kind;
      out.nx = nx;
      out.nz = nz;
      out.ax = ax;
      out.az = az;
      out.dist = hit.toi;
      out.collider = hit.collider;
      out.vehicle = hit.vehicle ?? null;
      found = true;
    }
  }
  return found;
}

/**
 * Probes left and right along the current cover face to detect open corners where the player can peek out.
 * Writes results into `out` (zero allocations).
 */
export function probeCoverEdges(
  ray: CoverRayFn,
  px: number, py: number, pz: number,
  nx: number, nz: number,
  kind: CoverKind,
  out: CoverEdges,
): CoverEdges {
  const rx = nz, rz = -nx;
  const probeY = py + (kind === 'high' ? COVER_HIGH_PROBE_Y : COVER_LOW_PROBE_Y);
  const reach = COVER_STANDOFF + 0.65;

  const rHit = ray(px + rx * COVER_EDGE_STEP, probeY, pz + rz * COVER_EDGE_STEP, -nx, 0, -nz, reach);
  const lHit = ray(px - rx * COVER_EDGE_STEP, probeY, pz - rz * COVER_EDGE_STEP, -nx, 0, -nz, reach);
  out.atRightEdge = !rHit || Math.abs(rHit.ny) > 0.45;
  out.atLeftEdge = !lHit || Math.abs(lHit.ny) > 0.45;
  return out;
}

/**
 * Checks whether cover continues if the player slides by `step` metres along `coverRight` (`+1` right, `-1` left).
 * If it continues, writes the updated surface normal and anchor into `out` and returns true.
 */
export function probeCoverSlide(
  ray: CoverRayFn,
  px: number, py: number, pz: number,
  nx: number, nz: number,
  side: 1 | -1,
  stepDist: number,
  out: CoverSurface,
): boolean {
  const rx = nz * side, rz = -nx * side;
  const tx = px + rx * stepDist;
  const tz = pz + rz * stepDist;
  // First make sure nothing blocks sideways motion at waist height
  const sideBlock = ray(px, py + COVER_LOW_PROBE_Y, pz, rx, 0, rz, stepDist + 0.28);
  if (sideBlock && Math.abs(sideBlock.ny) < 0.45) return false;

  const hit = ray(tx, py + COVER_LOW_PROBE_Y, tz, -nx, 0, -nz, COVER_STANDOFF + 0.6);
  if (!hit || Math.abs(hit.ny) > 0.45 || (hit.vehSpeed ?? 0) > 2.0) return false;
  const nLen = Math.hypot(hit.nx, hit.nz);
  if (nLen < 1e-4) return false;
  const nnx = hit.nx / nLen, nnz = hit.nz / nLen;
  // Don't wrap sharply around a 90-degree corner accidentally during a normal slide
  if (nnx * nx + nnz * nz < 0.65) return false;

  const hx = tx - nx * hit.toi;
  const hz = tz - nz * hit.toi;
  const ax = hx + nnx * COVER_STANDOFF;
  const az = hz + nnz * COVER_STANDOFF;
  const headHit = ray(ax, py + COVER_HIGH_PROBE_Y, az, -nnx, 0, -nnz, COVER_STANDOFF + 0.55);
  const kind: CoverKind = headHit && Math.abs(headHit.ny) <= 0.45 && (headHit.vehSpeed ?? 0) <= 2.0 ? 'high' : 'low';
  out.kind = kind;
  out.nx = nnx;
  out.nz = nnz;
  out.ax = ax;
  out.az = az;
  out.dist = hit.toi;
  out.collider = hit.collider;
  out.vehicle = hit.vehicle ?? null;
  return true;
}

/**
 * Searches for a distinct piece of cover in direction `(dirX, dirZ)` for cover-to-cover movement.
 * Excludes `currentCollider` so the player transitions cleanly to a neighbouring wall or car.
 */
export function findCoverToCover(
  ray: CoverRayFn,
  px: number, py: number, pz: number,
  dirX: number, dirZ: number,
  currentCollider: unknown,
  out: CoverSurface,
): boolean {
  const len = Math.hypot(dirX, dirZ);
  if (len < 0.25) return false;
  const dx = dirX / len, dz = dirZ / len;
  // Narrow forward cone so cover-to-cover only jumps in the held direction
  let bestScore = 1e9;
  let found = false;
  for (let i = 0; i < 5; i++) {
    const ang = (i - 2) * 0.22;
    const ca = Math.cos(ang), sa = Math.sin(ang);
    const rx = dx * ca - dz * sa;
    const rz = dx * sa + dz * ca;
    const hit = ray(px, py + COVER_LOW_PROBE_Y, pz, rx, 0, rz, COVER_SWITCH_DIST, currentCollider);
    if (!hit || hit.toi < 0.8 || Math.abs(hit.ny) > 0.35 || (hit.vehSpeed ?? 0) > 2.0) continue;
    if (hit.collider === currentCollider) continue;
    const nLen = Math.hypot(hit.nx, hit.nz);
    if (nLen < 1e-4) continue;
    const nx = hit.nx / nLen, nz = hit.nz / nLen;
    if (rx * nx + rz * nz > -0.25) continue;
    const hx = px + rx * hit.toi, hz = pz + rz * hit.toi;
    const ax = hx + nx * COVER_STANDOFF, az = hz + nz * COVER_STANDOFF;
    const headHit = ray(ax, py + COVER_HIGH_PROBE_Y, az, -nx, 0, -nz, COVER_STANDOFF + 0.55, currentCollider);
    const kind: CoverKind = headHit && Math.abs(headHit.ny) <= 0.45 && (headHit.vehSpeed ?? 0) <= 2.0 ? 'high' : 'low';
    const score = scoreCoverCandidate(hit.toi, rx * dx + rz * dz, COVER_SWITCH_DIST);
    if (score < bestScore) {
      bestScore = score;
      out.kind = kind; out.nx = nx; out.nz = nz; out.ax = ax; out.az = az; out.dist = hit.toi;
      out.collider = hit.collider; out.vehicle = hit.vehicle ?? null;
      found = true;
    }
  }
  return found;
}
