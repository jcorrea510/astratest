/**
 * Low cover posture (Batch 3 review): the first version bent the spine and head ~58 degrees forward on top of an already
 * leaning crouch clip and faced the body straight out of cover, so from the chase camera the player was folded double with
 * only the top of the head showing. Crouched behind cover the body stays upright and turns side-on toward the open side.
 */
import { describe, it, expect } from 'vitest';
import { ACTIONS } from '../actors/actions';
import { COVER_LOW_TURN } from './cover';

const FORWARD_BONES = ['spine', 'chest', 'neck', 'head'] as const;

describe('low cover pose', () => {
  for (const name of ['cover_low', 'cover_blind_low']) {
    it(`${name} adds no forward bend to the crouch (head stays up)`, () => {
      for (const [, pose] of ACTIONS[name].poses ?? []) {
        for (const b of FORWARD_BONES) expect(pose[b]?.[0] ?? 0, `${name} ${b}`).toBeLessThanOrEqual(0);
      }
    });
  }
  it('turns the body roughly side-on toward the open side (not facing the camera, not facing along the wall)', () => {
    expect(COVER_LOW_TURN).toBeGreaterThan(0.8);
    expect(COVER_LOW_TURN).toBeLessThan(1.3);
  });
});
