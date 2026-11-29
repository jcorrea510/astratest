import { describe, it, expect } from 'vitest';
import { classifyStaggerDir, makeHitReactionOut, planHitReaction, type HitReactionInput } from './hitReaction';

const base = (over: Partial<HitReactionInput> = {}): HitReactionInput => ({
  zone: 'torso',
  damage: 35,
  healthAfter: 65,
  maxHealth: 100,
  knockback: 0.8,
  shotDirX: 0,
  shotDirZ: -1, // bullet travelling -Z into a victim facing +Z (front hit -> stagger back)
  victimYaw: 0,
  armed: true,
  alreadyDown: false,
  isPlayer: false,
  roll: 0.8,
  disarmRoll: 0.8,
  ...over,
});

describe('hitReaction (S5)', () => {
  it('classifies directional stagger relative to victim facing', () => {
    expect(classifyStaggerDir(0, -1, 0)).toBe('back');
    expect(classifyStaggerDir(0, 1, 0)).toBe('fwd');
    expect(classifyStaggerDir(1, 0, 0)).toBe('left');
    expect(classifyStaggerDir(-1, 0, 0)).toBe('right');
    // Victim turned +90 deg (facing +X): bullet travelling -X hits front -> back
    expect(classifyStaggerDir(-1, 0, Math.PI / 2)).toBe('back');
    expect(classifyStaggerDir(1, 0, Math.PI / 2)).toBe('fwd');
  });

  it('produces directional stagger impulse in the shot direction on torso hits', () => {
    const out = makeHitReactionOut();
    planHitReaction(base({ shotDirX: 0, shotDirZ: -1, roll: 0.9 }), out);
    expect(out.action).toBe('stagger_back');
    expect(out.impulseZ).toBeCloseTo(-1, 4);
    expect(out.staggerPower).toBeGreaterThan(0.35);
    expect(out.woundedDown).toBe(false);

    planHitReaction(base({ shotDirX: 1, shotDirZ: 0, roll: 0.9 }), out);
    expect(out.action).toBe('stagger_left');
    expect(out.impulseX).toBeCloseTo(1, 4);
  });

  it('triggers torso clutching on non-lethal chest hits', () => {
    const out = makeHitReactionOut();
    planHitReaction(base({ zone: 'torso', healthAfter: 60, roll: 0.2 }), out);
    expect(out.action).toBe('clutch_torso');
    expect(out.woundedDown).toBe(false);
    expect(out.staggerPower).toBeGreaterThan(0.3);
  });

  it('drops critically wounded torso/leg hits into wounded crawl/writhe state', () => {
    const out = makeHitReactionOut();
    planHitReaction(base({ zone: 'torso', healthAfter: 25, roll: 0.2 }), out);
    expect(out.woundedDown).toBe(true);
    expect(out.action).toBe('wounded_writhe');
    expect(out.woundedDur).toBeGreaterThanOrEqual(5);

    planHitReaction(base({ zone: 'leg', healthAfter: 35, roll: 0.3 }), out);
    expect(out.woundedDown).toBe(true);
    expect(out.limpDur).toBeGreaterThan(0);
    expect(out.action).toBe('wounded_writhe');
  });

  it('triggers leg clutching and limping when a leg hit does not knock them down', () => {
    const out = makeHitReactionOut();
    planHitReaction(base({ zone: 'leg', damage: 24, knockback: 0.6, healthAfter: 76, roll: 0.4 }), out);
    expect(out.woundedDown).toBe(false);
    expect(out.action).toBe('clutch_leg');
    expect(out.limpDur).toBeGreaterThan(0);
  });

  it('arm hits clutch the arm and disarm armed NPCs some of the time', () => {
    const out = makeHitReactionOut();
    planHitReaction(base({ zone: 'arm', armed: true, disarmRoll: 0.1 }), out);
    expect(out.action).toBe('clutch_arm');
    expect(out.disarm).toBe(true);

    planHitReaction(base({ zone: 'arm', armed: true, disarmRoll: 0.95 }), out);
    expect(out.action).toBe('clutch_arm');
    expect(out.disarm).toBe(false);

    // Unarmed NPC cannot be disarmed
    planHitReaction(base({ zone: 'arm', armed: false, disarmRoll: 0.01 }), out);
    expect(out.disarm).toBe(false);
  });

  it('keeps already-downed NPCs on the ground and never downs the player', () => {
    const out = makeHitReactionOut();
    planHitReaction(base({ alreadyDown: true, roll: 0.01 }), out);
    expect(out.action).toBeNull();
    expect(out.woundedDown).toBe(false);
    expect(out.woundedDur).toBeGreaterThan(0);

    planHitReaction(base({ isPlayer: true, healthAfter: 10, roll: 0.01 }), out);
    expect(out.woundedDown).toBe(false);
    expect(out.disarm).toBe(false);
  });
});
