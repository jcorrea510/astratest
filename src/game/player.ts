/**
 * Translates input into the player's on-foot movement and facing. Vehicle/weapon logic lives in their systems.
 *
 * Ground movement keeps velocity tied to facing (no ice-skating): the heading turns at a speed-dependent rate,
 * speed ramps up/down on separate curves (quick start, slower sprint build, short slide to a stop), hard turns
 * bleed speed and sharp reversals plant and pivot. Jumps have coyote time, buffering, variable height, an apex hang
 * and a faster fall; air control is limited; landings dip the camera and hard ones roll or stagger.
 */
import * as THREE from 'three';
import type { Character } from '../actors/character';
import type { Input } from '../core/input';
import type { CameraRig } from './camera';
import { clamp, wrapAngle } from '../core/rng';
import { RAPIER, groups, G_STATIC, G_VEHICLE } from '../core/physics';
import {
  type CoverKind, type CoverMode, type CoverRayFn, type CoverRayHit, type CoverSurface, type CoverEdges,
  COVER_SEARCH_DIST, COVER_APPROACH_SPEED, COVER_SLIDE_SPEED, COVER_PEEK_OFFSET,
  COVER_DETACH_AWAY, COVER_DETACH_TIME, COVER_LOW_TURN,
  findCoverSurface, probeCoverEdges, probeCoverSlide, findCoverToCover, coverOpenSide, coverMoveProjection,
} from './cover';

const COVER_MASK = groups(0xffff, G_STATIC | G_VEHICLE);
const makeSurface = (): CoverSurface => ({ kind: 'low', nx: 0, nz: 1, ax: 0, az: 0, dist: 0, collider: null, vehicle: null });

export type PlayerSound = 'jump' | 'land' | 'whoosh' | 'footstep' | 'splash';

/** Health lost on touching down at `impact` m/s (vertical). Safe up to a ~3 m drop, painful at ~5 m, lethal from rooftop heights. */
/** Old tuning fell at 25*1.38 m/s2; damage thresholds are expressed in that scale, so impacts are normalised to it. */
export const fallImpactScale = () => Math.sqrt((25 * 1.38) / (MOVE.gravity * MOVE.fallScale));
export function fallDamage(impact: number, rolled = false): number {
  const d = Math.max(0, (impact - 15) * 7.5);
  return Math.round(rolled ? d * 0.6 : d);
}

/** On-foot tuning in SI units (m, s, rad). */
export const MOVE = {
  crouch: 1.4, walk: 1.8, jog: 4.7, sprint: 7.3, aim: 2.9, swim: 3.5,
  /** acceleration below / above jog speed (jog reaches 4.7 in ~0.50 s, sprint reaches 7.3 in ~1.01 s) */
  accelStart: 9.8, accelSprint: 5.0,
  /** deceleration: jog stop, two-phase braced sprint stop (~0.80 s / ~3.07 m), sprint release, moving slow */
  decelStop: 13.5, decelSprintStop: 9.6, decelSprintStop1: 7.0, decelSprintStop2: 9.6, sprintStopPhase1: 0.16, sprintStopMin: 5.4,
  decelSprintRelease: 6.5, decelMoving: 12,
  /** heading turn: exponential rate, capped by an angular speed that falls with ground speed (<90 deg stays quick) */
  turnK: 16, turnRateSlow: 16, turnRateJog: 12, turnRateSprint: 7.8, turnSpeedLoss: 0.20,
  /** sharp reversals: planted 180-degree pivot brake + smooth turn + push-off */
  pivotAngle: 2.25, pivotMinSpeed: 2.8, pivotDecel: 18, pivotDur: 0.38, pivotTurnRate: 24,
  /** jump arc: take-off speed, base gravity, apex hang band/scale, fall and early-release multipliers */
  jumpSpeed: 4.3, gravity: 16, hangBand: 1.5, hangScale: 0.55, fallScale: 1.3, cutScale: 2.6, minHold: 0.07, maxFall: 32,
  coyote: 0.12, buffer: 0.12,
  /** air control: acceleration, minimum steerable speed, drag with no input */
  airAccel: 7.5, airMinSpeed: 2.3, airDrag: 0.4,
  /** landing: speed kept after a jump landing, downward speed for a hard landing (~2.5 m drop) */
  landKeep: 0.9, hardLanding: 12.5,
  staminaDrain: 0.072, staminaRegen: 0.28, staminaJump: 0.035, regenDelay: 0.35, exhaustedUntil: 0.22,
};

const smooth = (a: number, b: number, x: number) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Two-phase deceleration (m/s^2) during a plant-and-lean stop from a sprint. Pure (tests). */
export function sprintStopDecel(t: number): number {
  return t < MOVE.sprintStopPhase1 ? MOVE.decelSprintStop1 : MOVE.decelSprintStop2;
}

/** Advances ground forward speed (m/s) under on-foot acceleration / deceleration / sprint-stop curves. Pure (tests). */
export function stepGroundSpeed(
  speed: number,
  target: number,
  dt: number,
  opts: { moving: boolean; landLag?: boolean; stopping?: boolean; stopT?: number },
): number {
  if (opts.stopping) {
    return Math.max(0, speed - sprintStopDecel(opts.stopT ?? 0) * dt);
  }
  if (target > speed) {
    let a = lerp(MOVE.accelStart, MOVE.accelSprint, smooth(MOVE.jog * 0.85, MOVE.jog * 1.05, speed));
    if (opts.landLag) a *= 0.4;
    return Math.min(target, speed + a * dt);
  }
  const a = speed > MOVE.jog + 0.2
    ? (opts.moving ? MOVE.decelSprintRelease : MOVE.decelSprintStop2)
    : (opts.moving ? MOVE.decelMoving : MOVE.decelStop);
  return Math.max(target, speed - a * dt);
}

/** True when a running direction reversal is sharp enough to plant and pivot rather than spin on the spot. Pure (tests). */
export function shouldTriggerPivot(speed: number, angleDiff: number, crouching = false): boolean {
  return !crouching && speed >= MOVE.pivotMinSpeed && Math.abs(angleDiff) >= MOVE.pivotAngle;
}

export class PlayerController {
  onSound: ((s: PlayerSound, volume: number) => void) | null = null;
  /** health lost to a hard landing (the game applies it and handles death) */
  onFallDamage: ((damage: number) => void) | null = null;
  /** Emitted when starting a tactical combat roll (e.g. for ground dust burst). */
  onRoll: ((pos: THREE.Vector3) => void) | null = null;
  private wasSwimming = false;
  aiming = false;
  /** Set by PlayerCombat while a ranged gun is raised without the aim button (firing from the hip): body keeps facing the camera line. */
  hipRaised = false;
  get strafing() { return this.aiming || this.hipRaised; }
  /** True during the active evasion window of a tactical combat roll (reduces incoming gunfire damage). */
  get evading() { return this.rollT > 0.16; }
  sprinting = false;
  rollT = 0;
  private rollDur = 0.56;
  private rollDirX = 0; private rollDirZ = 1;
  stamina = 1;
  /** Public read-outs for HUD/tests. */
  jumping = false;
  airTime = 0;
  pivoting = false;
  stopping = false;
  get crouching() { return this.char.crouching; }
  private exhausted = false;
  private regenWait = 0;
  private coyoteT = 0;
  private jumpBuffer = 0;
  private rollBuffer = 0;
  private crouchBuffer = 0;
  private jumpLatch = false;
  private rollLatch = false;
  private crouchLatch = false;
  private jumpLock = 0;
  private sinceJump = 9;
  private landLag = 0;
  private recoverT = 0;
  private pivotT = 0;
  private pivotStartYaw = 0;
  private pivotTargetYaw = 0;
  private pivotDir: 1 | -1 = 1;
  private stopT = 0;
  private fastTurn = false;
  private takeoffSpeed = 0;
  private lastSpeed = 0;
  private lastPhase = 0;
  private lastX = 0; private lastZ = 0;
  private blocked = false;
  private desired = new THREE.Vector3();
  private takeoffY = 0;
  /** Scripted climb onto a ledge (car, bench, low wall) reached during a jump. */
  private mantle: { t: number; dur: number; x0: number; y0: number; z0: number; x1: number; y1: number; z1: number; exit: number; yaw: number } | null = null;
  get climbing() { return !!this.mantle; }

  // S1: Cover system state (all scratch objects preallocated for zero per-frame GC)
  private coverMode: CoverMode = 'none';
  private coverKind: CoverKind = 'low';
  private coverSide: 1 | -1 = 1;
  private coverManualSide = false;
  private coverPeeking = false;
  private coverBlindFire = false;
  private coverNx = 0;
  private coverNz = 1;
  private coverAx = 0;
  private coverAz = 0;
  private coverCol: RAPIER.Collider | null = null;
  private coverVeh: { speed: number; destroyed?: boolean } | null = null;
  private coverBuffer = 0;
  private coverLatch = false;
  private coverAwayT = 0;
  private coverSwitchHoldT = 0;
  private coverApproachT = 0;
  private coverPeekBlend = 0;
  private coverAnim: string | null = null;
  private coverRay = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 });
  private coverRayHit: CoverRayHit = { toi: 0, nx: 0, ny: 0, nz: 0, collider: null, vehSpeed: 0, vehicle: null };
  private coverSurf: CoverSurface = makeSurface();
  private coverTmp: CoverSurface = makeSurface();
  private coverEdges: CoverEdges = { atLeftEdge: false, atRightEdge: false };
  private coverProj = { slide: 0, away: 0 };
  private coverRayFn: CoverRayFn;

  /** True while attached behind cover. */
  get inCover() { return this.coverMode === 'in'; }
  /** True while approaching or attached to cover. */
  get coverActive() { return this.coverMode !== 'none'; }
  /** True while tucked behind cover (not peeking out to aim). */
  get coverTucked() { return this.coverMode === 'in' && !this.coverPeeking; }
  /** Current cover height classification ('low' | 'high'). */
  get coverType(): CoverKind { return this.coverKind; }
  /** Active cover collider blocking enemy gunfire when the player is tucked behind it. */
  get coverCollider(): RAPIER.Collider | null { return this.coverMode === 'in' && !this.coverPeeking ? this.coverCol : null; }
  /** Camera/peek open side (+1 right, -1 left along cover face). */
  get coverOpenSide(): 1 | -1 {
    if (this.coverManualSide) return this.coverSide;
    return coverOpenSide(this.coverEdges.atLeftEdge, this.coverEdges.atRightEdge, this.coverSide);
  }
  get coverNormalX() { return this.coverNx; }
  get coverNormalZ() { return this.coverNz; }

  /** Swaps cover facing/peek side (called by shoulder-swap input while in cover). */
  toggleCoverSide() {
    if (this.coverMode === 'none') return;
    this.coverSide = this.coverSide === 1 ? -1 : 1;
    this.coverManualSide = true;
  }
  /** Sets whether the player is currently blind-firing from cover (driven by PlayerCombat). */
  setCoverBlindFire(on: boolean) { this.coverBlindFire = on && this.coverMode === 'in' && !this.coverPeeking; }
  /** Cleanly detaches from cover and restores stance/animations. */
  exitCover(forceStand = false) {
    if (this.coverMode === 'none') return;
    const wasLow = this.coverKind === 'low';
    this.coverMode = 'none';
    this.coverPeeking = false;
    this.coverBlindFire = false;
    this.coverCol = null;
    this.coverVeh = null;
    this.coverAwayT = 0;
    this.coverSwitchHoldT = 0;
    this.coverApproachT = 0;
    this.coverPeekBlend = 0;
    this.coverManualSide = false;
    if (this.coverAnim) { this.char.human.stopAction(this.coverAnim); this.coverAnim = null; }
    if (wasLow && this.char.crouching) this.char.setCrouching(false, forceStand);
  }

  constructor(public char: Character, private input: Input, private cam: CameraRig) {
    char.human.footLock = true;
    this.coverRayFn = (ox, oy, oz, dx, dy, dz, maxToi, excludeCollider) => {
      const p = this.char.physics;
      this.coverRay.origin.x = ox; this.coverRay.origin.y = oy; this.coverRay.origin.z = oz;
      this.coverRay.dir.x = dx; this.coverRay.dir.y = dy; this.coverRay.dir.z = dz;
      const hit = p.world.castRayAndGetNormal(
        this.coverRay, maxToi, true, undefined, COVER_MASK,
        (excludeCollider as RAPIER.Collider | undefined) ?? undefined,
      );
      if (!hit) return null;
      const tag = p.tagOf(hit.collider);
      let vehSpeed = 0;
      let vehicle: unknown = null;
      if (tag?.kind === 'vehicle' && tag.ref) {
        const v = tag.ref as { speed?: number; destroyed?: boolean };
        if (v.destroyed) return null;
        vehSpeed = Math.abs(v.speed ?? 0);
        vehicle = v;
      }
      const out = this.coverRayHit;
      out.toi = hit.timeOfImpact;
      out.nx = hit.normal.x; out.ny = hit.normal.y; out.nz = hit.normal.z;
      out.collider = hit.collider;
      out.vehSpeed = vehSpeed;
      out.vehicle = vehicle;
      return out;
    };
  }

  /** Fixed-step movement. canAim indicates a ranged weapon is equipped. */
  fixedUpdate(dt: number, opts: { canAim: boolean; blocked: boolean }) {
    const c = this.char, h = c.human;
    this.blocked = opts.blocked;
    if (!c.alive || c.inVehicle || c.ragdoll) {
      this.exitCover(true);
      if (c.crouching) c.setCrouching(false, true);
      c.leanRoll = 0; c.leanPitch = 0; this.jumping = false; this.airTime = 0; this.pivoting = false; this.stopping = false;
      this.jumpBuffer = 0; this.rollBuffer = 0; this.crouchBuffer = 0; this.coverBuffer = 0; this.rollT = 0; this.mantle = null; this.lastX = c.pos.x; this.lastZ = c.pos.z; return;
    }
    // Teleports (respawn, scripted placement) reset the air, cover, and momentum states.
    if (Math.hypot(c.pos.x - this.lastX, c.pos.z - this.lastZ) > 3) {
      this.exitCover(true);
      this.jumping = false; this.airTime = 0; this.pivoting = false; this.stopping = false; this.rollT = 0; this.mantle = null;
    }
    // Latch presses so none are lost when a render frame runs zero or several fixed steps.
    const jp = !opts.blocked && this.input.justPressed('jump');
    if (jp && !this.jumpLatch) this.jumpBuffer = MOVE.buffer;
    this.jumpLatch = jp;
    const rp = !opts.blocked && this.input.justPressed('roll');
    if (rp && !this.rollLatch) this.rollBuffer = 0.12;
    this.rollLatch = rp;
    const cp = !opts.blocked && this.input.justPressed('crouch');
    if (cp && !this.crouchLatch) this.crouchBuffer = 0.12;
    this.crouchLatch = cp;
    const cvp = !opts.blocked && this.input.justPressed('cover');
    if (cvp && !this.coverLatch) this.coverBuffer = 0.15;
    this.coverLatch = cvp;

    const mv = opts.blocked ? { x: 0, y: 0 } : this.input.moveAxes();
    const camYaw = this.cam.yaw + Math.PI; // direction the camera looks
    const fx = Math.sin(camYaw), fz = Math.cos(camYaw);
    const rx = -fz, rz = fx; // right of forward (x east, z south)
    let wishX = fx * mv.y + rx * mv.x, wishZ = fz * mv.y + rz * mv.x;
    const mag = Math.min(1, Math.hypot(mv.x, mv.y));
    if (mag > 1e-3) { const l = Math.hypot(wishX, wishZ) || 1; wishX /= l; wishZ /= l; }
    const moving = mag > 0.1;
    const wishYaw = Math.atan2(wishX, wishZ);
    this.aiming = !opts.blocked && opts.canAim && this.input.held('aim');

    // Stamina with exhaustion hysteresis (no sprint flicker at empty) and a short regen delay.
    const wantSprint = this.input.held('sprint') && !this.strafing && mag > 0.3 && !opts.blocked;
    if (this.stamina <= 0.001) this.exhausted = true;
    else if (this.stamina > MOVE.exhaustedUntil) this.exhausted = false;
    // Toggle crouch / stealth on ground; pressing sprint stands back up when overhead space is clear.
    if (this.crouchBuffer > 0 && c.grounded && !c.swimming && this.rollT <= 0 && !this.mantle && c.downT <= 0 && !opts.blocked) {
      this.crouchBuffer = 0;
      c.setCrouching(!c.crouching);
      if (c.crouching) { this.stopping = false; this.pivoting = false; }
    }
    if (wantSprint && !this.exhausted && c.crouching && c.grounded) c.setCrouching(false);
    this.sprinting = wantSprint && !this.exhausted && !c.swimming && !c.crouching;
    if (this.sprinting && c.speed > 2) { this.stamina -= dt * MOVE.staminaDrain; this.regenWait = MOVE.regenDelay; }
    else if (this.regenWait > 0) this.regenWait -= dt;
    else this.stamina += dt * MOVE.staminaRegen * (c.speed < 0.5 ? 1.35 : 1);
    this.stamina = clamp(this.stamina, 0, 1);

    this.jumpBuffer -= dt; this.rollBuffer -= dt; this.crouchBuffer -= dt; this.coverBuffer -= dt; this.jumpLock -= dt; this.sinceJump += dt;
    this.landLag -= dt; this.recoverT -= dt;

    if (this.mantle) { this.exitCover(true); this.stepMantle(dt); return; }
    // Knocked down: no control until back on the feet.
    if (c.downT > 0) {
      this.exitCover(true);
      c.vel.x *= Math.exp(-dt * 4); c.vel.z *= Math.exp(-dt * 4);
      c.vel.y = c.grounded ? -2 : Math.max(-MOVE.maxFall, c.vel.y - MOVE.gravity * dt);
      c.integrate(dt); c.leanRoll = 0; c.leanPitch = 0; c.twist = 0; this.jumping = false; this.stopping = false; this.pivoting = false;
      this.afterMove();
      return;
    }
    // Tactical combat roll (also used for hard landings while moving)
    if (this.rollT > 0) {
      this.exitCover(false);
      this.rollT -= dt;
      const frac = clamp(this.rollT / Math.max(0.2, this.rollDur), 0, 1);
      // Fast burst into the roll, crisp deceleration into a ready combat stance
      const sp = 7.4 * (0.28 + 0.72 * Math.sin(frac * Math.PI * 0.65));
      c.vel.y = Math.min(c.vel.y, 0);
      c.move(this.desired.set(this.rollDirX * sp, 0, this.rollDirZ * sp), dt, false);
      if (this.strafing && this.rollT < 0.14) c.faceTowards(camYaw, 18, dt);
      this.afterMove();
      c.leanRoll = 0; c.leanPitch = 0;
      return;
    }
    // Dodge roll: dedicated rebindable `roll` action (KeyX) OR Jump while aiming (iconic combat roll)
    const wantCombatRoll = this.rollBuffer > 0 || (this.aiming && this.jumpBuffer > 0);
    if (wantCombatRoll && c.grounded && !c.swimming && !h.busy && this.recoverT <= 0 && !opts.blocked && this.stamina > 0.06 && (!c.crouching || c.canStandUp())) {
      this.exitCover(false);
      this.rollBuffer = 0;
      if (this.aiming) this.jumpBuffer = 0;
      if (c.crouching) c.setCrouching(false);
      const yaw = moving ? wishYaw : this.aiming ? camYaw : c.yaw;
      const dur = this.aiming ? 0.56 : 0.64;
      this.startRoll(yaw, dur);
      this.stamina = Math.max(0, this.stamina - 0.08);
      this.cam.landDip(0.14);
      h.playOnce('Roll', 'full', 0.06, { rate: this.aiming ? 1.25 : 1.1 });
      this.onSound?.('whoosh', 0.65);
      this.onRoll?.(c.pos);
      return;
    }

    // Swimming keeps the character's own water model.
    if (c.inDeepWater) {
      this.exitCover(true);
      if (c.crouching) c.setCrouching(false, true);
      const sp = MOVE.swim * mag;
      c.move(this.desired.set(wishX * sp, 0, wishZ * sp), dt, false);
      this.jumping = false; this.airTime = 0; this.pivoting = false; this.stopping = false; this.jumpBuffer = 0;
      if (moving) c.faceTowards(wishYaw, 4, dt);
      c.twist = 0; c.leanRoll = 0; c.leanPitch = 0;
      this.afterMove();
      return;
    }

    // S1: Cover toggle / entry / active cover step
    if (this.coverBuffer > 0 && c.grounded && !c.swimming && this.recoverT <= 0 && !opts.blocked) {
      this.coverBuffer = 0;
      if (this.coverMode !== 'none') {
        this.exitCover(false);
      } else {
        const sx = moving ? wishX : fx;
        const sz = moving ? wishZ : fz;
        if (findCoverSurface(this.coverRayFn, c.pos.x, c.pos.y, c.pos.z, sx, sz, COVER_SEARCH_DIST, this.coverSurf)) {
          this.enterCover(this.coverSurf);
        }
      }
    }
    if (this.coverMode !== 'none') {
      if (this.jumpBuffer > 0 && !this.aiming) {
        this.exitCover(false);
      } else if (this.stepCover(dt, wishX, wishZ, mag, camYaw, opts.blocked)) {
        return;
      }
    }

    const grounded = c.grounded;
    const canJump = !opts.blocked && !this.strafing && this.jumpLock <= 0 && this.recoverT <= 0 && (grounded || this.coyoteT > 0) && (!c.crouching || c.canStandUp());
    const jumpNow = this.jumpBuffer > 0 && canJump;
    if (jumpNow && c.crouching) c.setCrouching(false);
    const tier = c.crouching
      ? (this.input.pad.connected && mag < 0.95 ? Math.min(MOVE.crouch, this.analogSpeed(mag)) : MOVE.crouch)
      : this.strafing ? MOVE.aim : this.sprinting ? MOVE.sprint : this.analogSpeed(mag);
    let yawStep = 0, speedNow = 0;

    if (grounded && !jumpNow) {
      if (this.strafing) {
        // Strafing: velocity follows the stick directly; the body faces the aim.
        const tx = moving ? wishX * tier * mag : 0, tz = moving ? wishZ * tier * mag : 0;
        let dx = tx - c.vel.x, dz = tz - c.vel.z;
        const dl = Math.hypot(dx, dz), maxD = (Math.hypot(tx, tz) > c.speed ? 12 : 16) * dt;
        if (dl > maxD) { dx *= maxD / dl; dz *= maxD / dl; }
        c.vel.x += dx; c.vel.z += dz;
        this.pivoting = false; this.stopping = false; this.fastTurn = false;
        speedNow = c.speed;
      } else {
        let yaw = c.yaw;
        const hx = Math.sin(yaw), hz = Math.cos(yaw);
        const along = c.vel.x * hx + c.vel.z * hz;
        let latX = c.vel.x - hx * along, latZ = c.vel.z - hz * along;
        let speed = Math.max(0, along), target = 0;
        if (moving) {
          this.stopping = false;
          let diff = wrapAngle(wishYaw - yaw);
          if (!this.pivoting && shouldTriggerPivot(speed, diff, c.crouching)) {
            this.pivoting = true;
            this.pivotT = 0;
            this.pivotStartYaw = yaw;
            this.pivotTargetYaw = wishYaw;
            this.pivotDir = diff >= 0 ? 1 : -1;
            h.playAction(this.pivotDir >= 0 ? 'pivot_turn_l' : 'pivot_turn_r', { soft: true, weight: 1 });
            this.onSound?.('footstep', 0.85);
          }
          if (!this.pivoting) {
            const s1 = smooth(1.5, MOVE.jog, speed), s2 = smooth(MOVE.jog, MOVE.sprint, speed);
            const cap = this.fastTurn ? MOVE.pivotTurnRate : lerp(lerp(MOVE.turnRateSlow, MOVE.turnRateJog, s1), MOVE.turnRateSprint, s2);
            yawStep = clamp(diff * (1 - Math.exp(-MOVE.turnK * dt)), -cap * dt, cap * dt);
            yaw += yawStep; diff -= yawStep;
            if (Math.abs(diff) < 0.25) this.fastTurn = false;
            const ad = Math.abs(diff);
            target = tier * (1 - MOVE.turnSpeedLoss * clamp((ad - 0.35) / 1.4, 0, 1));
            if (speed < 1.5 && ad > 1.2) target = Math.min(target, 0.6); // turn first, then go
          }
        } else {
          this.fastTurn = false;
          if (!this.pivoting && !this.stopping && !c.crouching && speed >= MOVE.sprintStopMin) {
            this.stopping = true;
            this.stopT = 0;
            h.playAction('sprint_stop', { soft: true, weight: 0.92 });
            this.onSound?.('footstep', 0.85);
          }
        }
        if (this.pivoting) {
          this.pivotT += dt;
          const u = clamp(this.pivotT / MOVE.pivotDur, 0, 1);
          if (moving && Math.abs(wrapAngle(wishYaw - this.pivotStartYaw)) > 1.7) this.pivotTargetYaw = wishYaw;
          const totalDiff = wrapAngle(this.pivotTargetYaw - this.pivotStartYaw);
          const nextYaw = this.pivotStartYaw + totalDiff * smooth(0.12, 0.92, u);
          yawStep = wrapAngle(nextYaw - yaw);
          yaw = nextYaw;
          if (u < 0.52) {
            // Phase 1: plant the outside foot, brake along the original heading while body rotates
            const oldHx = Math.sin(this.pivotStartYaw), oldHz = Math.cos(this.pivotStartYaw);
            const oldSp = Math.max(0, c.vel.x * oldHx + c.vel.z * oldHz);
            speed = Math.max(0.2, oldSp - MOVE.pivotDecel * dt);
            c.vel.x = oldHx * speed; c.vel.z = oldHz * speed;
          } else {
            // Phase 2: drive out along the new heading
            const curSp = Math.max(0, c.vel.x * Math.sin(yaw) + c.vel.z * Math.cos(yaw));
            const pushTarget = moving ? Math.min(tier, MOVE.jog) : 0;
            speed = stepGroundSpeed(curSp, pushTarget, dt, { moving });
            c.vel.x = Math.sin(yaw) * speed; c.vel.z = Math.cos(yaw) * speed;
          }
          c.yaw = wrapAngle(yaw);
          speedNow = speed;
          if (u >= 1 || (!moving && speed < 0.3)) { this.pivoting = false; this.fastTurn = moving; }
        } else {
          if (this.stopping) {
            speed = stepGroundSpeed(speed, 0, dt, { moving: false, stopping: true, stopT: this.stopT });
            this.stopT += dt;
            if (speed <= 0.01) { speed = 0; this.stopping = false; }
          } else {
            speed = stepGroundSpeed(speed, target, dt, { moving, landLag: this.landLag > 0 });
          }
          if (this.recoverT > 0) speed = Math.min(speed, 1.2);
          if (c.meleeActive) speed = Math.min(speed, 1.4); // plant the feet to throw a punch
          const lk = Math.exp(-14 * dt); latX *= lk; latZ *= lk;
          c.vel.x = Math.sin(yaw) * speed + latX; c.vel.z = Math.cos(yaw) * speed + latZ;
          c.yaw = wrapAngle(yaw);
          speedNow = speed;
        }
      }
    } else {
      // Airborne (or taking off): limited steering, no speed gain beyond the take-off speed.
      this.pivoting = false; this.stopping = false; this.fastTurn = false;
      const vx = c.vel.x, vz = c.vel.z, sp = Math.hypot(vx, vz);
      if (!jumpNow) {
        if (moving) {
          const cap = Math.min(Math.max(tier, MOVE.airMinSpeed), Math.max(this.takeoffSpeed, MOVE.airMinSpeed));
          let dx = wishX * cap * mag - vx, dz = wishZ * cap * mag - vz;
          const dl = Math.hypot(dx, dz), maxD = MOVE.airAccel * dt;
          if (dl > maxD) { dx *= maxD / dl; dz *= maxD / dl; }
          // never let steering add speed above the take-off speed
          const nx = vx + dx, nz = vz + dz, ns = Math.hypot(nx, nz), lim = Math.max(sp, Math.min(cap, ns));
          const k = ns > lim ? lim / ns : 1;
          c.vel.x = nx * k; c.vel.z = nz * k;
        } else if (sp > 0) {
          const k = Math.max(0, sp - MOVE.airDrag * dt) / sp; c.vel.x *= k; c.vel.z *= k;
        }
      }
      speedNow = Math.hypot(c.vel.x, c.vel.z);
      // Reaching a ledge mid-jump (car roof, bench, low wall): climb onto it.
      if (!jumpNow && this.jumping && moving && !this.strafing && this.sinceJump > 0.02 && !opts.blocked) {
        const maxRise = Math.min(1.35, this.takeoffY + 1.9 - c.pos.y);
        const ledge = maxRise > 0.05 ? c.findLedge(wishX, wishZ, maxRise) : null;
        if (ledge) {
          this.mantle = { t: 0, dur: 0.2 + ledge.rise * 0.16, x0: c.pos.x, y0: c.pos.y, z0: c.pos.z, x1: ledge.x, y1: ledge.y, z1: ledge.z, exit: clamp(this.takeoffSpeed * 0.6, 1.5, 4), yaw: wishYaw };
          c.vel.set(0, 0, 0); c.grounded = false;
          h.playOnce('Jump_Start', 'full', 0.08, { from: 0.12, to: 0.62, rate: 1.3 });
          this.onSound?.('whoosh', 0.35);
          this.stepMantle(dt);
          return;
        }
      }
    }

    // Vertical
    if (jumpNow) {
      c.vel.y = MOVE.jumpSpeed;
      this.jumping = true; this.sinceJump = 0; this.coyoteT = 0; this.jumpLock = 0.2; this.jumpBuffer = 0;
      this.takeoffSpeed = Math.hypot(c.vel.x, c.vel.z); this.takeoffY = c.pos.y;
      this.stamina = Math.max(0, this.stamina - MOVE.staminaJump);
      // Standing jumps crouch and spring; running jumps leap straight out of the stride (no wind-up).
      if (this.takeoffSpeed < 2.5) h.playOnce('Jump_Start', 'full', 0.06, { from: 0.08, to: 0.55, rate: 1.3 });
      else if (h.oneShotName && !h.busy) h.stopOnce();
      this.onSound?.('jump', 0.7);
    } else if (grounded) {
      // a gentle take-off can stay 'grounded' for a frame or two on a rising slope: keep the lift instead of pinning to the floor
      if (!(this.jumping && this.sinceJump < 0.12 && c.vel.y > 0)) c.vel.y = -2;
    } else {
      let g = MOVE.gravity;
      const vy = c.vel.y;
      if (vy > 0) {
        if (this.jumping && !this.input.held('jump') && this.sinceJump > MOVE.minHold) g *= MOVE.cutScale; // released early: short hop
        else if (this.jumping && vy < MOVE.hangBand) g *= MOVE.hangScale;
      } else if (this.jumping && vy > -MOVE.hangBand) g *= MOVE.hangScale;
      else g *= MOVE.fallScale;
      c.vel.y = Math.max(-MOVE.maxFall, vy - g * dt);
    }

    c.integrate(dt);

    // Landing / leaving the ground
    if (c.grounded) {
      if (this.airTime > 0.05 && !jumpNow) this.land();
      this.airTime = 0; this.coyoteT = MOVE.coyote;
      if (this.sinceJump > 0.12) this.jumping = false;
      this.takeoffSpeed = c.speed; this.takeoffY = c.pos.y;
    } else {
      this.airTime += dt; this.coyoteT -= dt;
    }

    // Facing
    if (this.strafing) {
      let legYaw = camYaw;
      if (moving) {
        const rel = wrapAngle(Math.atan2(c.vel.x, c.vel.z) - camYaw);
        legYaw = c.speed < 0.3 ? camYaw : Math.abs(rel) < 1.9 ? camYaw + rel * 0.75 : camYaw + wrapAngle(rel + Math.PI) * 0.5;
      }
      c.faceTowards(legYaw, 16, dt);
      c.twist = wrapAngle(camYaw - c.yaw);
    } else {
      c.twist = 0;
      if (!c.grounded || jumpNow) {
        const sp = Math.hypot(c.vel.x, c.vel.z);
        if (sp > 1) c.faceTowards(Math.atan2(c.vel.x, c.vel.z), 5, dt);
        else if (moving) c.faceTowards(wishYaw, 5, dt);
      }
    }

    // Lean into turns (lateral acceleration) and with acceleration / braking / sprint-stop plant.
    const latAcc = (yawStep / dt) * speedNow;
    const longAcc = (speedNow - this.lastSpeed) / dt;
    if (c.grounded && !this.strafing) {
      if (this.stopping) {
        c.leanRoll = 0.04;
        c.leanPitch = -0.22 * clamp(speedNow / 5, 0.25, 1);
      } else if (this.pivoting) {
        c.leanRoll = clamp(-this.pivotDir * 0.16, -0.18, 0.18);
        c.leanPitch = -0.10;
      } else {
        c.leanRoll = clamp(-latAcc * 0.0055, -0.17, 0.17);
        c.leanPitch = clamp(longAcc * 0.011, -0.16, 0.11) + 0.05 * smooth(MOVE.jog, MOVE.sprint, speedNow);
      }
    } else { c.leanRoll = 0; c.leanPitch = this.strafing ? 0 : clamp(c.vel.y * -0.008, -0.03, 0.06); }
    this.lastSpeed = speedNow;
    this.afterMove();
  }

  private stepMantle(dt: number) {
    const c = this.char, m = this.mantle!;
    m.t += dt;
    const k = clamp(m.t / m.dur, 0, 1);
    const ky = 1 - (1 - Math.min(1, k / 0.6)) ** 2, kh = smooth(0.25, 1, k);
    c.setPosition(lerp(m.x0, m.x1, kh), lerp(m.y0, m.y1 + 0.03, ky), lerp(m.z0, m.z1, kh));
    c.faceTowards(m.yaw, 14, dt);
    c.grounded = false; c.leanRoll = 0; c.leanPitch = 0.12; c.twist = 0;
    this.airTime += dt; this.jumping = true;
    if (k >= 1) {
      this.mantle = null;
      c.vel.set(Math.sin(c.yaw) * m.exit, -2, Math.cos(c.yaw) * m.exit);
      c.grounded = true;
      c.integrate(dt);
      this.jumping = false; this.airTime = 0; this.coyoteT = MOVE.coyote; this.landLag = 0.1;
      this.takeoffSpeed = c.speed; this.takeoffY = c.pos.y;
      this.cam.landDip(0.06);
      this.onSound?.('land', 0.5);
      if (c.human.oneShotName === 'Jump_Start') c.human.stopOnce('Jump_Start');
    }
    this.afterMove();
  }

  /** Target ground speed for the stick magnitude (keyboard is always a full jog). */
  private analogSpeed(mag: number) {
    if (!this.input.pad.connected || mag > 0.95) return MOVE.jog;
    return mag < 0.55 ? lerp(0.9, MOVE.walk, smooth(0.1, 0.55, mag)) : lerp(MOVE.walk, MOVE.jog, (mag - 0.55) / 0.4);
  }

  private startRoll(yaw: number, t: number) {
    this.rollT = t;
    this.rollDur = t;
    this.rollDirX = Math.sin(yaw); this.rollDirZ = Math.cos(yaw); this.char.yaw = yaw;
    this.pivoting = false; this.stopping = false; this.fastTurn = false;
  }

  /** Touchdown: camera dip by impact, landing animation, speed loss (no bunny-hop gains), hard landings roll or stagger. */
  private land() {
    const c = this.char, h = c.human;
    const impact = c.landingSpeed, sp = c.speed;
    const fromWater = this.wasSwimming;
    this.cam.landDip(clamp((impact - 3) * 0.03, 0, 0.4));
    if (this.jumping) { const k = MOVE.landKeep; c.vel.x *= k; c.vel.z *= k; }
    if (fromWater) return;
    { const fd = fallDamage(impact * fallImpactScale(), sp > 3 && !this.strafing); if (fd > 0) this.onFallDamage?.(fd); }
    if (impact > MOVE.hardLanding) {
      this.cam.addShake(clamp((impact - 10) * 0.03, 0.08, 0.35));
      if (sp > 3 && !this.strafing) {
        // Momentum carries into a forward roll.
        this.startRoll(Math.atan2(c.vel.x, c.vel.z), 0.6);
        h.playOnce('Roll', 'full', 0.06, { from: 0.4, rate: 1.2 });
        this.onSound?.('land', 1); this.onSound?.('whoosh', 0.5);
      } else {
        this.recoverT = 0.45; this.landLag = 0.6;
        c.vel.x *= 0.3; c.vel.z *= 0.3;
        h.playOnce('Jump_Land', 'full', 0.06, { to: 1.0, rate: 1.2 });
        this.onSound?.('land', 1);
      }
      return;
    }
    this.landLag = this.airTime > 0.3 && sp < 2 ? 0.12 : 0;
    if (h.oneShotName === 'Jump_Start') h.stopOnce('Jump_Start');
    if (this.airTime > 0.3) {
      if (sp < 2) h.playOnce('Jump_Land', 'full', 0.06, { to: 0.75, rate: 1.35, weight: clamp(0.35 + impact * 0.04, 0.4, 0.75), soft: true });
      else h.playOnce('Jump_Land', 'upper', 0.05, { to: 0.4, rate: 1.6, weight: 0.3, soft: true }); // absorb with the arms, legs keep running
    }
    if (impact > 3.5) this.onSound?.('land', clamp(0.35 + impact * 0.05, 0.4, 0.9));
  }

  private afterMove() {
    const c = this.char;
    if (c.swimming !== this.wasSwimming) { if (c.swimming) this.onSound?.('splash', 1); this.wasSwimming = c.swimming; }
    if (c.swimming) { this.airTime = 0; this.coyoteT = 0; }
    this.lastX = c.pos.x; this.lastZ = c.pos.z;
  }

  private enterCover(s: CoverSurface) {
    const c = this.char;
    this.coverKind = s.kind;
    this.coverNx = s.nx;
    this.coverNz = s.nz;
    this.coverAx = s.ax;
    this.coverAz = s.az;
    this.coverCol = (s.collider as RAPIER.Collider | null) ?? null;
    this.coverVeh = (s.vehicle as { speed: number; destroyed?: boolean } | null) ?? null;
    this.coverAwayT = 0;
    this.coverSwitchHoldT = 0;
    this.coverApproachT = 0;
    this.coverPeekBlend = 0;
    this.coverPeeking = false;
    this.coverBlindFire = false;
    this.coverManualSide = false;
    this.pivoting = false;
    this.stopping = false;
    this.sprinting = false;
    probeCoverEdges(this.coverRayFn, s.ax, c.pos.y, s.az, s.nx, s.nz, s.kind, this.coverEdges);
    this.coverSide = coverOpenSide(this.coverEdges.atLeftEdge, this.coverEdges.atRightEdge, this.cam.aimSide);
    const d = Math.hypot(s.ax - c.pos.x, s.az - c.pos.z);
    if (d <= 0.35) {
      this.coverMode = 'in';
      if (s.kind === 'low') c.setCrouching(true);
      else if (c.crouching) c.setCrouching(false);
    } else {
      this.coverMode = 'approach';
      if (c.crouching) c.setCrouching(false);
    }
    this.onSound?.('footstep', 0.65);
  }

  /** Steps approaching or attached cover movement. Returns true if cover handled the frame. */
  private stepCover(dt: number, wishX: number, wishZ: number, mag: number, camYaw: number, blocked: boolean): boolean {
    const c = this.char;
    // Validate covered vehicle and collider are still present and stationary
    if (this.coverVeh && (this.coverVeh.destroyed || Math.abs(this.coverVeh.speed) > 2.0)) {
      this.exitCover(false);
      return false;
    }
    if (this.coverCol && c.physics.world.getCollider(this.coverCol.handle) !== this.coverCol) {
      this.exitCover(false);
      return false;
    }
    if (!c.grounded && this.airTime > 0.25) {
      this.exitCover(false);
      return false;
    }

    if (this.coverMode === 'approach') {
      this.coverApproachT += dt;
      const dx = this.coverAx - c.pos.x;
      const dz = this.coverAz - c.pos.z;
      const dist = Math.hypot(dx, dz);
      if (dist <= 0.22 || this.coverApproachT >= 0.38) {
        // Snap onto anchor if close enough, otherwise abort if hopelessly blocked
        if (dist <= 0.85) {
          this.coverMode = 'in';
          this.coverAx = c.pos.x;
          this.coverAz = c.pos.z;
          // Re-anchor cleanly against the face
          const rehit = this.coverRayFn(c.pos.x, c.pos.y + 0.68, c.pos.z, -this.coverNx, 0, -this.coverNz, 1.4);
          if (rehit && Math.abs(rehit.ny) <= 0.45) {
            const nl = Math.hypot(rehit.nx, rehit.nz) || 1;
            this.coverNx = rehit.nx / nl; this.coverNz = rehit.nz / nl;
            this.coverAx = c.pos.x - this.coverNx * rehit.toi + this.coverNx * 0.44;
            this.coverAz = c.pos.z - this.coverNz * rehit.toi + this.coverNz * 0.44;
            this.coverCol = (rehit.collider as RAPIER.Collider | null) ?? this.coverCol;
          }
          if (this.coverKind === 'low') c.setCrouching(true);
          c.vel.x = 0; c.vel.z = 0;
          this.cam.landDip(0.06);
          this.onSound?.('footstep', 0.75);
        } else {
          this.exitCover(false);
          return false;
        }
      } else {
        const sp = Math.min(COVER_APPROACH_SPEED, dist / Math.max(dt, 1 / 120));
        c.vel.x = (dx / dist) * sp;
        c.vel.z = (dz / dist) * sp;
        c.vel.y = c.grounded ? -2 : Math.max(-MOVE.maxFall, c.vel.y - MOVE.gravity * dt);
        c.integrate(dt);
        c.faceTowards(Math.atan2(dx, dz), 18, dt);
        c.twist = 0; c.leanRoll = 0; c.leanPitch = 0.08;
        this.afterMove();
        return true;
      }
    }

    // Attached to cover ('in')
    const proj = coverMoveProjection(wishX * mag, wishZ * mag, this.coverNx, this.coverNz, this.coverProj);

    // Cover-to-cover sprint jump: hold cover key + direction toward another piece of cover
    if (!blocked && this.input.held('cover') && mag > 0.45) {
      this.coverSwitchHoldT += dt;
      if (this.coverSwitchHoldT >= 0.22) {
        if (findCoverToCover(this.coverRayFn, c.pos.x, c.pos.y, c.pos.z, wishX, wishZ, this.coverCol, this.coverTmp)) {
          this.enterCover(this.coverTmp);
          return true;
        }
        this.coverSwitchHoldT = 0.1;
      }
    } else {
      this.coverSwitchHoldT = 0;
    }

    // Push away from cover to detach cleanly
    if (!this.aiming && proj.away > COVER_DETACH_AWAY) {
      this.coverAwayT += dt;
      if (this.coverAwayT >= COVER_DETACH_TIME) {
        this.exitCover(false);
        return false;
      }
    } else {
      this.coverAwayT = 0;
    }

    probeCoverEdges(this.coverRayFn, this.coverAx, c.pos.y, this.coverAz, this.coverNx, this.coverNz, this.coverKind, this.coverEdges);

    // Peeking while aiming: low cover pops up to stand; high cover leans out toward open corner/side
    this.coverPeeking = !blocked && this.aiming;
    if (this.coverPeeking) this.coverBlindFire = false;
    this.coverPeekBlend += ((this.coverPeeking ? 1 : 0) - this.coverPeekBlend) * (1 - Math.exp(-dt * 14));

    if (this.coverKind === 'low') {
      if (this.coverPeeking) { if (c.crouching) c.setCrouching(false); }
      else if (!c.crouching) c.setCrouching(true);
    } else if (c.crouching) {
      c.setCrouching(false);
    }

    // Slide along cover when tucked and pushing laterally
    const rx = this.coverNz, rz = -this.coverNx;
    if (!this.coverPeeking && Math.abs(proj.slide) > 0.18) {
      const dirSide: 1 | -1 = proj.slide >= 0 ? 1 : -1;
      if (dirSide !== this.coverSide) {
        this.coverSide = dirSide;
        this.coverManualSide = false;
      }
      const step = COVER_SLIDE_SPEED * Math.min(1, Math.abs(proj.slide)) * dt;
      const probeStep = Math.max(step, 0.14);
      if (probeCoverSlide(this.coverRayFn, this.coverAx, c.pos.y, this.coverAz, this.coverNx, this.coverNz, dirSide, probeStep, this.coverTmp)) {
        const frac = Math.min(1, step / probeStep);
        this.coverAx = lerp(this.coverAx, this.coverTmp.ax, frac);
        this.coverAz = lerp(this.coverAz, this.coverTmp.az, frac);
        this.coverNx = this.coverTmp.nx;
        this.coverNz = this.coverTmp.nz;
        this.coverKind = this.coverTmp.kind;
        this.coverCol = (this.coverTmp.collider as RAPIER.Collider | null) ?? this.coverCol;
        this.coverVeh = (this.coverTmp.vehicle as { speed: number; destroyed?: boolean } | null) ?? null;
      }
    }

    // Compute world target: anchor + lateral corner peek offset on high cover
    const openSide = this.coverOpenSide;
    const canSidePeek = this.coverKind === 'high' && (
      (openSide > 0 && this.coverEdges.atRightEdge) ||
      (openSide < 0 && this.coverEdges.atLeftEdge) ||
      this.coverManualSide
    );
    const peekDist = canSidePeek ? COVER_PEEK_OFFSET * this.coverPeekBlend * openSide : (this.coverKind === 'high' ? 0.32 * this.coverPeekBlend * openSide : 0);
    const targetX = this.coverAx + rx * peekDist;
    const targetZ = this.coverAz + rz * peekDist;

    const ex = targetX - c.pos.x;
    const ez = targetZ - c.pos.z;
    const maxV = this.coverPeeking || this.coverPeekBlend > 0.05 ? 6.0 : COVER_SLIDE_SPEED * 2.2;
    c.vel.x = clamp(ex / Math.max(dt, 1 / 120), -maxV, maxV);
    c.vel.z = clamp(ez / Math.max(dt, 1 / 120), -maxV, maxV);
    c.vel.y = c.grounded ? -2 : Math.max(-MOVE.maxFall, c.vel.y - MOVE.gravity * dt);
    c.integrate(dt);

    // Keep anchor synced if an obstacle prevented lateral sliding while tucked
    if (!this.coverPeeking && this.coverPeekBlend < 0.05) {
      const drift = Math.hypot(this.coverAx - c.pos.x, this.coverAz - c.pos.z);
      if (drift > 0.35) { this.coverAx = c.pos.x; this.coverAz = c.pos.z; }
    }

    // Facing: aim toward camera when peeking, otherwise back pressed to the cover face
    if (this.coverPeeking) {
      c.faceTowards(camYaw, 18, dt);
      c.twist = wrapAngle(camYaw - c.yaw);
    } else {
      // Back to the cover, turned toward the open side: crouched behind low cover the body turns about 60 degrees so it
      // reads side-on (facing the camera, a crouch showed only the top of the head).
      const backYaw = Math.atan2(this.coverNx, this.coverNz) + openSide * (this.coverKind === 'low' ? COVER_LOW_TURN : 0.25);
      c.faceTowards(backYaw, 14, dt);
      c.twist = 0;
    }
    c.leanRoll = 0; c.leanPitch = 0;
    this.lastSpeed = c.speed;
    this.afterMove();
    return true;
  }

  /** Per-frame animation state. */
  updateAnimation() {
    const c = this.char, h = c.human;
    // Presses in a frame that ran no fixed step are buffered here.
    if (!this.blocked && this.input.justPressed('jump') && !this.jumpLatch) this.jumpBuffer = MOVE.buffer;
    if (!this.blocked && this.input.justPressed('roll') && !this.rollLatch) this.rollBuffer = 0.12;
    if (!this.blocked && this.input.justPressed('crouch') && !this.crouchLatch) this.crouchBuffer = 0.12;
    if (!this.blocked && this.input.justPressed('cover') && !this.coverLatch) this.coverBuffer = 0.15;
    this.jumpLatch = false; this.rollLatch = false; this.crouchLatch = false; this.coverLatch = false;
    if (!c.alive) return;
    if (c.inVehicle) return;
    if (!this.blocked) {
      if (c.swimming) h.setState('swim');
      else if (c.crouching) h.setState('crouch');
      else if (!c.grounded && !this.mantle && (this.jumping || this.airTime > 0.25) && this.rollT <= 0) h.setState('jump');
      else h.setState('loco');
    }
    // S1: Cover posture / blind-fire pose overlay while tucked behind cover
    if (this.coverMode === 'in' && !this.coverPeeking) {
      const openSide = this.coverOpenSide;
      const wantAnim = this.coverBlindFire
        ? (this.coverKind === 'low' ? 'cover_blind_low' : openSide > 0 ? 'cover_blind_high_r' : 'cover_blind_high_l')
        : (this.coverKind === 'low' ? 'cover_low' : openSide > 0 ? 'cover_high_r' : 'cover_high_l');
      if (this.coverAnim !== wantAnim || h.actionName !== wantAnim) {
        h.playAction(wantAnim, { soft: true });
        this.coverAnim = wantAnim;
      }
    } else if (this.coverAnim) {
      h.stopAction(this.coverAnim);
      this.coverAnim = null;
    }
    // Never stay in a jump pose on the ground: a leftover take-off/landing one-shot is cut as soon as we run.
    if (c.grounded && h.currentState === 'loco' && c.speed > 2 && (h.oneShotName === 'Jump_Start' || h.oneShotName === 'Jump_Land') && this.rollT <= 0) h.stopOnce();
    h.airMove = clamp((Math.hypot(c.vel.x, c.vel.z) - 1.5) / 3.5, 0, 1);
    h.footPlantHint = this.pivoting ? (this.pivotDir >= 0 ? 'L' : 'R') : this.stopping && c.speed < 3.2 ? 'L' : 'auto';
    h.setSpeed(c.speed);
    h.aimPitch = -this.cam.pitch;
    // Footsteps on the animation's foot plants (crouched footsteps are much quieter).
    const ph = h.locoPhase;
    const stepMin = c.crouching ? 0.45 : 0.6;
    if (c.grounded && !c.swimming && c.speed > stepMin && this.rollT <= 0) {
      const crossed = (a: number) => (this.lastPhase < a && ph >= a) || (this.lastPhase > ph && (ph >= a || this.lastPhase < a));
      if (crossed(0.08) || crossed(0.58)) {
        const vol = Math.min(1, 0.35 + c.speed * 0.1) * (c.crouching ? 0.32 : 1);
        this.onSound?.('footstep', vol);
      }
    }
    this.lastPhase = ph;
    const f = this.cam.foot;
    f.sprint = this.sprinting && c.grounded ? smooth(MOVE.jog + 0.3, MOVE.sprint, c.speed) : f.airborne ? f.sprint : 0;
    f.crouch = c.crouching ? 1 : 0;
    f.speed = c.swimming ? 0 : c.speed;
    f.stepPhase = ph - 0.08 + 0.25;
    f.airborne = !c.grounded && !c.swimming && (this.jumping || this.airTime > 0.15);
    f.falling = f.airborne && c.vel.y < -9;
    f.coverActive = this.coverMode === 'in';
    f.coverSide = this.coverOpenSide;
    f.coverPeek = this.coverPeekBlend;
  }
}
