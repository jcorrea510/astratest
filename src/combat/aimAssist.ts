/**
 * Aim assist & target lock (S2).
 *
 * Modes:
 *  - 'free'    : no snap or lock (default for mouse)
 *  - 'partial' : snap-to-chest on aim press, reticle friction, right-stick target switch; player aims freely after snap
 *  - 'full'    : snap-to-chest on aim press, continuous soft chest tracking (with vertical stick nudge for headshots),
 *                reticle friction, and right-stick target switch
 *
 * Pure math, allocation-free in per-frame hot loops.
 */
export const ASSIST_CONE = 3 * Math.PI / 180;
export const ASSIST_RANGE = 60;
export const ASSIST_MIN_RANGE = 1.5;
/** look-delta multiplier at the centre of the cone (1 at its edge) */
export const ASSIST_FRICTION = 0.65;
/** pad pull speed in rad/s at the centre of the cone */
export const ASSIST_PULL_RATE = 0.35;

export type AimAssistMode = 'free' | 'partial' | 'full';
export type AimInputDevice = 'mouse' | 'pad' | 'touch';
export const AIM_ASSIST_MODES: AimAssistMode[] = ['free', 'partial', 'full'];

/** Snap acquisition cone (radians) on aim press. */
export const LOCK_CONE_PARTIAL = 14 * Math.PI / 180;
export const LOCK_CONE_FULL = 20 * Math.PI / 180;
/** Max horizontal angular cone (radians) when flicking right stick to switch targets. */
export const LOCK_SWITCH_CONE = 42 * Math.PI / 180;
export const LOCK_RANGE = 55;
export const LOCK_MIN_RANGE = 1.5;
/** Fast snap rate (rad/s) right after aim press or target switch. */
export const LOCK_SNAP_RATE = 18;
/** Continuous tracking rate (rad/s) in Assisted (full) mode while holding aim. */
export const LOCK_TRACK_RATE = 4.2;
/** Duration (s) of the initial snap-to-chest window in partial/full mode. */
export const LOCK_SNAP_WINDOW = 0.24;
/** Right-stick horizontal deflection threshold for flick-switching targets. */
export const LOCK_FLICK_THRESH = 0.65;
/** Chest height offset (m) above NPC feet (scaled by character height) so players can nudge up for headshots. */
export const CHEST_HEIGHT = 1.24;

export interface AssistOut { friction: number; dYaw: number; dPitch: number }
export const makeAssistOut = (): AssistOut => ({ friction: 1, dYaw: 0, dPitch: 0 });

export interface ThreatInfo {
  alive: boolean;
  role: 'civilian' | 'gang' | 'police';
  /** True when the NPC holds a weapon other than fists. */
  armed: boolean;
  /** True when the NPC is actively hostile, fighting, chasing, or shooting. */
  attacking: boolean;
  /** Player's current wanted level (0..5). */
  heat: number;
}

export interface LockCandidate<T = unknown> {
  ref: T;
  x: number;
  y: number;
  z: number;
  threat: ThreatInfo;
}

export interface LockPick<T = unknown> {
  ref: T;
  eYaw: number;
  ePitch: number;
  err: number;
  dist: number;
}

export interface LockSelectOpts {
  cone?: number;
  maxRange?: number;
  minRange?: number;
}

const wrap = (a: number) => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };

/** Default aim assist mode per input device: assisted on pad & touch, free on mouse. */
export function defaultAimAssistFor(device: AimInputDevice): AimAssistMode {
  return device === 'mouse' ? 'free' : 'partial';
}

/**
 * Effective aim assist mode for the current input device given the user's setting.
 * Mouse stays free-aim; pad and touch follow the configured mode ('free' | 'partial' | 'full').
 */
export function effectiveAimAssistMode(setting: AimAssistMode, device: AimInputDevice): AimAssistMode {
  if (device === 'mouse') return 'free';
  return setting;
}

/**
 * Target-lock threat filter:
 *  - Visible threats only: attacking/hostile NPCs, armed non-police NPCs, or police while wanted (heat > 0).
 *  - Never locks onto unarmed, non-attacking civilians or patrolling police at heat 0.
 */
export function isAimThreat(t: ThreatInfo): boolean {
  if (!t.alive) return false;
  if (t.attacking) return true;
  if (t.role === 'police') return t.heat > 0;
  return t.armed;
}

/**
 * Computes angular error `(eYaw, ePitch, err)` and distance from camera `(ox, oy, oz)` looking along `(yaw, pitch)`
 * to world target `(tx, ty, tz)`. Returns false if out of range.
 */
export function aimAngleError(
  yaw: number, pitch: number,
  ox: number, oy: number, oz: number,
  tx: number, ty: number, tz: number,
  minRange: number, maxRange: number,
  out: { eYaw: number; ePitch: number; err: number; dist: number },
): boolean {
  const dx = tx - ox, dy = ty - oy, dz = tz - oz;
  const dist = Math.hypot(dx, dy, dz);
  if (dist < minRange || dist > maxRange) return false;
  const eYaw = wrap(Math.atan2(-dx, -dz) - yaw);
  const ePitch = Math.asin(Math.max(-1, Math.min(1, dy / dist))) - pitch;
  const err = Math.hypot(eYaw * Math.cos(pitch), ePitch);
  out.eYaw = eYaw; out.ePitch = ePitch; out.err = err; out.dist = dist;
  return true;
}

const _err = { eYaw: 0, ePitch: 0, err: 0, dist: 0 };

/**
 * Selects the best lock-on target from `candidates`:
 *  1. Must pass `isAimThreat`
 *  2. Must lie within `[minRange, maxRange]` and angular `cone`
 *  3. Must pass `hasLos` (tested lazily after cheap geometric filters)
 *  4. Prioritises closest angular distance to the reticle (with tiny range tie-breaker).
 */
export function selectLockTarget<T>(
  yaw: number, pitch: number,
  ox: number, oy: number, oz: number,
  candidates: readonly LockCandidate<T>[],
  hasLos: (ref: T, tx: number, ty: number, tz: number) => boolean,
  opts: LockSelectOpts = {},
): LockPick<T> | null {
  const cone = opts.cone ?? LOCK_CONE_PARTIAL;
  const maxRange = opts.maxRange ?? LOCK_RANGE;
  const minRange = opts.minRange ?? LOCK_MIN_RANGE;
  let bestScore = 1e9;
  let best: LockPick<T> | null = null;
  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i];
    if (!isAimThreat(c.threat)) continue;
    if (!aimAngleError(yaw, pitch, ox, oy, oz, c.x, c.y, c.z, minRange, maxRange, _err)) continue;
    if (_err.err > cone) continue;
    const score = _err.err + _err.dist * 0.0005;
    if (score >= bestScore) continue;
    if (!hasLos(c.ref, c.x, c.y, c.z)) continue;
    bestScore = score;
    if (!best) best = { ref: c.ref, eYaw: _err.eYaw, ePitch: _err.ePitch, err: _err.err, dist: _err.dist };
    else { best.ref = c.ref; best.eYaw = _err.eYaw; best.ePitch = _err.ePitch; best.err = _err.err; best.dist = _err.dist; }
  }
  return best;
}

/**
 * Picks the next visible threat in `flickDir` (`+1` = right stick flick right -> negative eYaw; `-1` = flick left -> positive eYaw)
 * excluding `currentRef`.
 */
export function selectSwitchTarget<T>(
  yaw: number, pitch: number,
  ox: number, oy: number, oz: number,
  candidates: readonly LockCandidate<T>[],
  currentRef: T | null,
  flickDir: 1 | -1,
  hasLos: (ref: T, tx: number, ty: number, tz: number) => boolean,
  opts: LockSelectOpts = {},
): LockPick<T> | null {
  const cone = opts.cone ?? LOCK_SWITCH_CONE;
  const maxRange = opts.maxRange ?? LOCK_RANGE;
  const minRange = opts.minRange ?? LOCK_MIN_RANGE;
  let bestScore = 1e9;
  let best: LockPick<T> | null = null;
  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i];
    if (c.ref === currentRef) continue;
    if (!isAimThreat(c.threat)) continue;
    if (!aimAngleError(yaw, pitch, ox, oy, oz, c.x, c.y, c.z, minRange, maxRange, _err)) continue;
    // Game yaw: turning right decreases yaw (eYaw < 0), turning left increases yaw (eYaw > 0)
    const dirYaw = flickDir > 0 ? -_err.eYaw : _err.eYaw;
    if (dirYaw <= 0.02 || dirYaw > cone || Math.abs(_err.ePitch) > 0.35) continue;
    const score = dirYaw + Math.abs(_err.ePitch) * 0.5 + _err.dist * 0.001;
    if (score >= bestScore) continue;
    if (!hasLos(c.ref, c.x, c.y, c.z)) continue;
    bestScore = score;
    if (!best) best = { ref: c.ref, eYaw: _err.eYaw, ePitch: _err.ePitch, err: _err.err, dist: _err.dist };
    else { best.ref = c.ref; best.eYaw = _err.eYaw; best.ePitch = _err.ePitch; best.err = _err.err; best.dist = _err.dist; }
  }
  return best;
}

/**
 * Computes per-frame yaw/pitch pull toward a locked target's chest point.
 *  - During the snap window (`snapping = true`), pulls rapidly onto chest.
 *  - In 'full' mode after snap, tracks target horizontally and gently vertically unless the player is nudging pitch
 *    (so pushing the stick up cleanly moves from chest to head).
 *  - In 'partial' mode after snap, applies zero automatic pull (reticle friction only).
 */
export function lockPullStep(
  yaw: number, pitch: number,
  ox: number, oy: number, oz: number,
  tx: number, ty: number, tz: number,
  mode: AimAssistMode,
  snapping: boolean,
  pitchNudged: boolean,
  dt: number,
  out: AssistOut,
): AssistOut {
  out.friction = 1; out.dYaw = 0; out.dPitch = 0;
  if (mode === 'free' || dt <= 0) return out;
  if (!aimAngleError(yaw, pitch, ox, oy, oz, tx, ty, tz, LOCK_MIN_RANGE, LOCK_RANGE * 1.15, _err)) return out;
  if (_err.err < ASSIST_CONE * 1.6) out.friction = ASSIST_FRICTION;
  const rate = snapping ? LOCK_SNAP_RATE : mode === 'full' ? LOCK_TRACK_RATE : 0;
  if (rate <= 0) return out;
  const step = rate * dt;
  out.dYaw = Math.max(-Math.abs(_err.eYaw), Math.min(Math.abs(_err.eYaw), Math.sign(_err.eYaw) * step));
  if (snapping || !pitchNudged) {
    out.dPitch = Math.max(-Math.abs(_err.ePitch), Math.min(Math.abs(_err.ePitch), Math.sign(_err.ePitch) * step));
  }
  return out;
}

/**
 * Camera `yaw` / `pitch` (game convention: forward = (-sin yaw cos p, sin p, -cos yaw cos p)) aiming from (ox,oy,oz) at a target chest point.
 * Writes the look-friction multiplier and (pad only) the yaw / pitch nudge for this frame. Outside the cone, range, or with no target: friction 1, no pull.
 */
export function adsAssist(yaw: number, pitch: number, ox: number, oy: number, oz: number, tx: number, ty: number, tz: number, usePad: boolean, dt: number, out: AssistOut): AssistOut {
  out.friction = 1; out.dYaw = 0; out.dPitch = 0;
  const dx = tx - ox, dy = ty - oy, dz = tz - oz;
  const dist = Math.hypot(dx, dy, dz);
  if (dist < ASSIST_MIN_RANGE || dist > ASSIST_RANGE) return out;
  const eYaw = wrap(Math.atan2(-dx, -dz) - yaw);
  const ePitch = Math.asin(Math.max(-1, Math.min(1, dy / dist))) - pitch;
  const err = Math.hypot(eYaw * Math.cos(pitch), ePitch); // approx angular error, radians
  if (err >= ASSIST_CONE) return out;
  const w = 1 - err / ASSIST_CONE; // 0 at the edge, 1 dead centre: smooth, never a snap
  const s = w * w * (3 - 2 * w);
  out.friction = 1 - (1 - ASSIST_FRICTION) * s;
  if (usePad && dt > 0) {
    const step = ASSIST_PULL_RATE * s * dt;
    out.dYaw = Math.max(-Math.abs(eYaw), Math.min(Math.abs(eYaw), Math.sign(eYaw) * step));
    out.dPitch = Math.max(-Math.abs(ePitch), Math.min(Math.abs(ePitch), Math.sign(ePitch) * step));
  }
  return out;
}
