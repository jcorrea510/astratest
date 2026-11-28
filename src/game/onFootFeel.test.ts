import { describe, it, expect } from 'vitest';
import { MOVE, sprintStopDecel, stepGroundSpeed, shouldTriggerPivot } from './player';
import { CAP_HALF, CAP_HALF_CROUCH, CAP_CENTER, CAP_CENTER_CROUCH } from '../actors/character';
import { DEFAULT_BINDINGS, ACTION_LABELS } from '../core/settings';
import { stealthNoticeScale, playerProximityReaction } from '../actors/npc';
import { policeSightRanges } from './police';
import { isHandOrFingerBone } from '../actors/humanAssets';
import { idleArmAdduction, naturalFingerCurl } from '../actors/human';

const DT = 1 / 60;

describe('Batch 2 — F1: On-foot momentum curves', () => {
  it('reaches full jog speed (4.7 m/s) in 0.4–0.6 s', () => {
    let v = 0, t = 0;
    while (v < MOVE.jog - 0.01 && t < 3) {
      v = stepGroundSpeed(v, MOVE.jog, DT, { moving: true });
      t += DT;
    }
    expect(t).toBeGreaterThanOrEqual(0.4);
    expect(t).toBeLessThanOrEqual(0.6);
  });

  it('reaches full sprint speed (7.3 m/s) in about 1 s', () => {
    let v = 0, t = 0;
    while (v < MOVE.sprint - 0.01 && t < 3) {
      v = stepGroundSpeed(v, MOVE.sprint, DT, { moving: true });
      t += DT;
    }
    expect(t).toBeGreaterThanOrEqual(0.85);
    expect(t).toBeLessThanOrEqual(1.15);
  });

  it('stops from a sprint (7.3 -> 0 m/s) in 0.7–1.0 s and 2.5–3.5 m', () => {
    let v = MOVE.sprint, t = 0, dist = 0;
    while (v > 0.01 && t < 3) {
      v = stepGroundSpeed(v, 0, DT, { moving: false, stopping: true, stopT: t });
      dist += v * DT;
      t += DT;
    }
    expect(sprintStopDecel(0)).toBeLessThan(sprintStopDecel(0.5));
    expect(t).toBeGreaterThanOrEqual(0.7);
    expect(t).toBeLessThanOrEqual(1.0);
    expect(dist).toBeGreaterThanOrEqual(2.5);
    expect(dist).toBeLessThanOrEqual(3.5);
  });

  it('triggers a pivot on sharp 180-degree running reversals, but not on <90-degree turns or while crouched', () => {
    expect(shouldTriggerPivot(MOVE.jog, Math.PI, false)).toBe(true);
    expect(shouldTriggerPivot(MOVE.sprint, -Math.PI * 0.85, false)).toBe(true);
    expect(shouldTriggerPivot(MOVE.jog, Math.PI * 0.45, false)).toBe(false);
    expect(shouldTriggerPivot(MOVE.sprint, Math.PI * 0.5, false)).toBe(false);
    expect(shouldTriggerPivot(MOVE.walk, Math.PI, false)).toBe(false);
    expect(shouldTriggerPivot(MOVE.jog, Math.PI, true)).toBe(false);
  });
});

describe('Batch 2 — F2: Crouch / stealth and separate dodge roll binding', () => {
  it('defines crouch walk speed near 1.4 m/s and a shorter crouched capsule', () => {
    expect(MOVE.crouch).toBeCloseTo(1.4, 2);
    expect(CAP_HALF_CROUCH).toBeLessThan(CAP_HALF);
    expect(CAP_CENTER_CROUCH).toBeLessThan(CAP_CENTER);
  });

  it('separates crouch and dodge roll into distinct rebindable actions', () => {
    expect(DEFAULT_BINDINGS.crouch).toEqual(['KeyC']);
    expect(DEFAULT_BINDINGS.roll).toEqual(['KeyX']);
    expect(ACTION_LABELS.crouch.toLowerCase()).toContain('crouch');
    expect(ACTION_LABELS.roll.toLowerCase()).toContain('roll');
  });

  it('reduces civilian and police detection distances when crouched', () => {
    expect(stealthNoticeScale(false, 0)).toBe(1);
    expect(stealthNoticeScale(true, 0)).toBeLessThan(0.55);
    expect(stealthNoticeScale(true, MOVE.crouch)).toBeLessThan(0.65);

    // At 6.5 m: standing player draws a glance; crouched player stays unnoticed.
    expect(playerProximityReaction(6.5, MOVE.crouch, 0.8, false, false, false)).toBe('glance');
    expect(playerProximityReaction(6.5, MOVE.crouch, 0.8, false, false, true)).toBe('none');

    // Police sight ranges shrink significantly while crouched on foot, but stay unchanged inside a vehicle.
    const standCop = policeSightRanges(false, MOVE.crouch, false);
    const crouchCop = policeSightRanges(true, MOVE.crouch, false);
    const carCop = policeSightRanges(true, 10, true);
    expect(crouchCop.foot).toBeLessThan(standCop.foot * 0.65);
    expect(crouchCop.witnessCop).toBeLessThan(standCop.witnessCop * 0.65);
    expect(crouchCop.witnessCiv).toBeLessThan(standCop.witnessCiv * 0.65);
    expect(crouchCop.engage).toBeLessThan(standCop.engage * 0.65);
    expect(carCop.foot).toBe(standCop.foot);
  });
});

describe('Batch 2 — F3: Standing arm adduction, natural hand curl, skin fingertips', () => {
  it('classifies hand, finger and thumb bones so fingertips stay skin-coloured', () => {
    expect(isHandOrFingerBone('DEF-handL')).toBe(true);
    expect(isHandOrFingerBone('DEF-handR')).toBe(true);
    expect(isHandOrFingerBone('DEF-f_index03R')).toBe(true);
    expect(isHandOrFingerBone('DEF-f_pinky03L_end')).toBe(true);
    expect(isHandOrFingerBone('DEF-thumb03L')).toBe(true);
    expect(isHandOrFingerBone('DEF-forearmL')).toBe(false);
    expect(isHandOrFingerBone('DEF-spine003')).toBe(false);
  });

  it('activates idle arm adduction at rest and blends cleanly off while moving', () => {
    expect(idleArmAdduction(0, true)).toBe(1);
    expect(idleArmAdduction(0.1, true)).toBe(1);
    expect(idleArmAdduction(0.5, true)).toBeGreaterThan(0);
    expect(idleArmAdduction(0.5, true)).toBeLessThan(1);
    expect(idleArmAdduction(1.2, true)).toBe(0);
    expect(idleArmAdduction(0, false)).toBe(0);
  });

  it('produces an anatomical relaxed finger curl cascade with opposite signs for L and R hands', () => {
    const idxR = naturalFingerCurl('DEF-f_index02R');
    const midR = naturalFingerCurl('DEF-f_middle02R');
    const rngR = naturalFingerCurl('DEF-f_ring02R');
    const pnkR = naturalFingerCurl('DEF-f_pinky02R');
    expect(idxR).toBeGreaterThan(0.15);
    expect(idxR).toBeLessThan(midR);
    expect(midR).toBeLessThan(rngR);
    expect(rngR).toBeLessThan(pnkR);
    expect(pnkR).toBeLessThan(0.55); // loose relaxed hand, not a clenched fist
    expect(naturalFingerCurl('DEF-f_index02L')).toBeCloseTo(-idxR, 5);
    expect(naturalFingerCurl('DEF-thumb02R')).toBeGreaterThan(0.1);
    expect(naturalFingerCurl('DEF-thumb02L')).toBeCloseTo(-naturalFingerCurl('DEF-thumb02R'), 5);
    expect(naturalFingerCurl('DEF-handR')).toBe(0);
    expect(naturalFingerCurl('DEF-forearmR')).toBe(0);
  });
});
