/**
 * Stance foot lock (Human.updateFootPlant) regressions from the Batch 2 commit:
 * - a standing leg is almost straight, so a fixed 96.5 % reach limit let go of the plant and re-took it every other frame;
 * - a lifted foot snapped the plant point up to it, jumping the foot ~8 cm in one frame.
 */
import { describe, it, expect } from 'vitest';
import { plantHoldable, FOOT_LIFT_RELEASE, idleArmAllowed } from './human';

describe('stance foot lock', () => {
  const leg = 0.9;
  it('a near-straight standing leg keeps its plant (the old 96.5 % limit released it every other frame)', () => {
    const standing = leg * 0.985; // hip-to-ankle while standing
    expect(standing).toBeGreaterThan(leg * 0.965);
    expect(plantHoldable(standing, standing, leg)).toBe(true);
  });
  it('a near-straight stance may stretch 2 cm further, a bent one keeps the old 96.5 % limit', () => {
    const straight = leg * 0.97;
    expect(plantHoldable(straight + 0.015, straight, leg)).toBe(true);
    expect(plantHoldable(straight + 0.025, straight, leg)).toBe(false);
    const bent = leg * 0.8;
    expect(plantHoldable(leg * 0.96, bent, leg)).toBe(true);
    expect(plantHoldable(leg * 0.97, bent, leg)).toBe(false);
  });
  it('never holds past 99.5 % of the leg (the solver cannot reach it)', () => {
    expect(plantHoldable(leg * 0.997, leg * 0.99, leg)).toBe(false);
  });
  it('a foot lifting more than a few centimetres is a lift-off, not a new plant height', () => {
    expect(FOOT_LIFT_RELEASE).toBeGreaterThan(0.03);
    expect(FOOT_LIFT_RELEASE).toBeLessThanOrEqual(0.08);
  });
});

describe('idle arm correction', () => {
  it('only sits on a living animated body: never on the dead or a ragdoll (it stacked up and tipped falls through the ground)', () => {
    expect(idleArmAllowed('loco', 'loco')).toBe(true);
    expect(idleArmAllowed('loco', 'pistol')).toBe(true); // fades out over actions
    expect(idleArmAllowed('dead', 'loco')).toBe(false);
    expect(idleArmAllowed('loco', 'none')).toBe(false); // a ragdoll hands the upper body to physics
  });
});
