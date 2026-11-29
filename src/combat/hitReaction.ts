/**
 * Pure hit-reaction planner for non-lethal weapon impacts (S5).
 * Produces directional stagger impulses, body-zone clutch animations, wounded-downed
 * crawl/writhe states, and arm-hit weapon disarms. Completely independent of the
 * Blood & gore setting (which only governs blood particles/decals).
 *
 * Allocation-free in the hot path via `planHitReaction(..., out)`.
 */
import type { Zone } from './hitzones';

export type HitStaggerDir = 'fwd' | 'back' | 'left' | 'right';

export interface HitReactionInput {
  zone: Zone;
  damage: number;
  healthAfter: number;
  maxHealth: number;
  knockback: number;
  /** Unit (or unnormalised) travel direction of the projectile from shooter to victim. */
  shotDirX: number;
  shotDirZ: number;
  /** Victim facing yaw (forward = (sin yaw, cos yaw)). */
  victimYaw: number;
  /** True if the victim currently holds a non-fists weapon. */
  armed: boolean;
  /** True if the victim is already knocked down or in a wounded-down state. */
  alreadyDown: boolean;
  isPlayer: boolean;
  /** Deterministic [0, 1) roll for wounded/clutch branch selection. */
  roll: number;
  /** Deterministic [0, 1) roll for arm-hit weapon drop. */
  disarmRoll: number;
}

export interface HitReactionOut {
  /** Action name in src/actors/actions.ts, or null when already down / no anim needed. */
  action: string | null;
  /** Directional stagger label relative to victim facing. */
  staggerDir: HitStaggerDir;
  /** Unit world-space stagger push direction (matches shot travel). */
  impulseX: number;
  impulseZ: number;
  /** Stagger impulse strength for Character.hitReact (0 = none, ~0.35-0.95 = directional stagger). */
  staggerPower: number;
  /** True if a non-lethal torso/leg hit drops the NPC into a wounded crawl/writhe state. */
  woundedDown: boolean;
  /** Seconds to remain downed crawling/writhing before attempting to get back up. */
  woundedDur: number;
  /** True if an arm hit knocks the held weapon out of the NPC's hands. */
  disarm: boolean;
  /** Seconds of leg-wound limping/slowdown after a non-lethal leg hit. */
  limpDur: number;
}

export function makeHitReactionOut(): HitReactionOut {
  return {
    action: null,
    staggerDir: 'back',
    impulseX: 0,
    impulseZ: 0,
    staggerPower: 0,
    woundedDown: false,
    woundedDur: 0,
    disarm: false,
    limpDur: 0,
  };
}

/** Classifies a horizontal shot travel vector into victim-local stagger direction. */
export function classifyStaggerDir(shotDirX: number, shotDirZ: number, victimYaw: number): HitStaggerDir {
  const len = Math.hypot(shotDirX, shotDirZ);
  if (len < 1e-5) return 'back';
  const sx = shotDirX / len;
  const sz = shotDirZ / len;
  const fx = Math.sin(victimYaw);
  const fz = Math.cos(victimYaw);
  // Three.js Y-up right-handed: left = up x fwd = (cos yaw, 0, -sin yaw)
  const lx = fz;
  const lz = -fx;
  const dotFwd = sx * fx + sz * fz;
  const dotLeft = sx * lx + sz * lz;
  if (Math.abs(dotFwd) >= Math.abs(dotLeft)) {
    return dotFwd >= 0 ? 'fwd' : 'back';
  }
  return dotLeft >= 0 ? 'left' : 'right';
}

/**
 * Computes the physical and animated hit reaction for a single non-lethal weapon impact.
 * Writes directly into `out` (zero heap allocations).
 */
export function planHitReaction(inp: HitReactionInput, out: HitReactionOut): HitReactionOut {
  out.action = null;
  out.staggerDir = 'back';
  out.impulseX = 0;
  out.impulseZ = 0;
  out.staggerPower = 0;
  out.woundedDown = false;
  out.woundedDur = 0;
  out.disarm = false;
  out.limpDur = 0;

  if (inp.healthAfter <= 0 || inp.damage <= 0) return out;

  const len = Math.hypot(inp.shotDirX, inp.shotDirZ);
  const ix = len > 1e-5 ? inp.shotDirX / len : -Math.sin(inp.victimYaw);
  const iz = len > 1e-5 ? inp.shotDirZ / len : -Math.cos(inp.victimYaw);
  out.impulseX = ix;
  out.impulseZ = iz;
  out.staggerDir = classifyStaggerDir(ix, iz, inp.victimYaw);

  // Player keeps full movement control: subtle directional flinch only
  if (inp.isPlayer) {
    out.action = inp.zone === 'head' || inp.zone === 'neck' ? 'hit_head' : 'hit_light';
    out.staggerPower = Math.min(0.45, 0.18 + inp.knockback * 0.08);
    return out;
  }

  // Already knocked down / wounded on the ground: keep them down (extend writhe) without standing up
  if (inp.alreadyDown) {
    out.woundedDur = 1.6;
    out.staggerPower = 0.25;
    return out;
  }

  const maxH = Math.max(1, inp.maxHealth);
  const ratio = Math.max(0, Math.min(1, inp.healthAfter / maxH));
  const heavy = inp.damage >= 35 || inp.knockback >= 1.5;

  // Base directional stagger impulse scaled by impact weight (capped below full ragdoll-knockdown threshold 1.1)
  out.staggerPower = Math.min(0.95, Math.max(0.32, 0.35 + inp.damage * 0.006 + inp.knockback * 0.12));

  if (inp.zone === 'head' || inp.zone === 'neck') {
    out.action = 'hit_head';
    out.staggerPower = Math.min(1.0, out.staggerPower + 0.15);
    return out;
  }

  if (inp.zone === 'arm') {
    out.action = 'clutch_arm';
    if (inp.armed && inp.damage >= 10) {
      const dropChance = heavy ? 0.65 : 0.42;
      if (inp.disarmRoll < dropChance) out.disarm = true;
    }
    return out;
  }

  if (inp.zone === 'leg') {
    out.limpDur = 5.0;
    const downChance = ratio <= 0.42 ? 0.72 : heavy ? 0.45 : 0.25;
    if (inp.roll < downChance) {
      out.woundedDown = true;
      out.woundedDur = 5.0 + (inp.roll / Math.max(0.01, downChance)) * 2.5;
      out.action = 'wounded_writhe';
      return out;
    }
    // Stand-up leg reaction: clutch leg on heavier/second hits, directional stagger otherwise
    out.action = inp.roll < downChance + 0.38 ? 'clutch_leg' : `stagger_${out.staggerDir}`;
    return out;
  }

  // Torso hit
  const downChance = ratio <= 0.34 ? 0.65 : ratio <= 0.5 && heavy ? 0.35 : 0;
  if (downChance > 0 && inp.roll < downChance) {
    out.woundedDown = true;
    out.woundedDur = 5.5 + (inp.roll / Math.max(0.01, downChance)) * 2.5;
    out.action = 'wounded_writhe';
    return out;
  }
  // Alternate between clutching the torso wound and directional stagger
  const clutchChance = ratio <= 0.68 ? 0.55 : 0.38;
  const subRoll = downChance > 0 ? (inp.roll - downChance) / (1 - downChance) : inp.roll;
  out.action = subRoll < clutchChance ? 'clutch_torso' : `stagger_${out.staggerDir}`;
  return out;
}
