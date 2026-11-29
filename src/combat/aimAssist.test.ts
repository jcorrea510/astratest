import { describe, it, expect } from 'vitest';
import {
  adsAssist,
  defaultAimAssistFor,
  effectiveAimAssistMode,
  isAimThreat,
  lockPullStep,
  makeAssistOut,
  selectLockTarget,
  selectSwitchTarget,
  ASSIST_CONE,
  ASSIST_FRICTION,
  LOCK_CONE_PARTIAL,
  type LockCandidate,
} from './aimAssist';
import { DEFAULT_BINDINGS, DEFAULT_SETTINGS, loadSettings } from '../core/settings';
import { findConflicts } from '../ui/bindings';

describe('adsAssist', () => {
  const o = makeAssistOut();
  it('slows look at the reticle centre and never exceeds the friction floor', () => {
    adsAssist(0, 0, 0, 0, 0, 0, 0, -20, false, 1 / 60, o);
    expect(o.friction).toBeCloseTo(ASSIST_FRICTION, 5);
    expect(o.dYaw).toBe(0);
  });
  it('does nothing outside the cone, beyond range, or too close', () => {
    adsAssist(0, 0, 0, 0, 0, 5, 0, -20, false, 1 / 60, o); expect(o.friction).toBe(1);
    adsAssist(0, 0, 0, 0, 0, 0, 0, -80, true, 1 / 60, o); expect(o.friction).toBe(1); expect(o.dYaw).toBe(0);
    adsAssist(0, 0, 0, 0, 0, 0, 0, -0.5, true, 1 / 60, o); expect(o.friction).toBe(1);
  });
  it('friction eases in smoothly across the cone', () => {
    let prev = 1;
    for (let i = 0; i <= 10; i++) {
      const a = ASSIST_CONE * (1 - i / 10) * 0.999;
      adsAssist(0, 0, 0, 0, 0, -Math.sin(a) * 20, 0, -Math.cos(a) * 20, false, 1 / 60, o);
      expect(o.friction).toBeLessThanOrEqual(prev + 1e-9); prev = o.friction;
    }
  });
  it('pad pull is gentle, toward the target, and never overshoots', () => {
    const a = 0.02; // target slightly left (yaw increases to the left): inside cone
    adsAssist(0, 0, 0, 0, 0, -Math.sin(a) * 20, 0, -Math.cos(a) * 20, true, 1 / 60, o);
    expect(o.dYaw).toBeGreaterThan(0); expect(o.dYaw).toBeLessThan(0.01); expect(o.dYaw).toBeLessThanOrEqual(a);
    adsAssist(0, 0, 0, 0, 0, -Math.sin(a) * 20, 0, -Math.cos(a) * 20, false, 1 / 60, o);
    expect(o.dYaw).toBe(0); // mouse: friction only
    adsAssist(0, 0, 0, 0, 0, 0, 0, -20, true, 10, o);
    expect(Math.abs(o.dYaw)).toBe(0); expect(Math.abs(o.dPitch)).toBe(0); // already on target
  });
});

describe('S2 aim assist modes, device defaults and threat lock selection', () => {
  it('defaults to assisted for pad and touch, free for mouse, and respects Free setting', () => {
    expect(defaultAimAssistFor('mouse')).toBe('free');
    expect(defaultAimAssistFor('pad')).toBe('partial');
    expect(defaultAimAssistFor('touch')).toBe('partial');

    expect(effectiveAimAssistMode('partial', 'mouse')).toBe('free');
    expect(effectiveAimAssistMode('full', 'mouse')).toBe('free');
    expect(effectiveAimAssistMode('partial', 'pad')).toBe('partial');
    expect(effectiveAimAssistMode('full', 'touch')).toBe('full');
    expect(effectiveAimAssistMode('free', 'pad')).toBe('free');
    expect(effectiveAimAssistMode('free', 'touch')).toBe('free');

    // Settings default is assisted ('partial') for pad/touch while mouse resolves to free
    expect(DEFAULT_SETTINGS.aimAssist).toBe('partial');
    expect(loadSettings({ getItem: () => JSON.stringify({ aimAssist: 'full' }) }).aimAssist).toBe('full');
    expect(loadSettings({ getItem: () => JSON.stringify({ aimAssist: 'invalid' }) }).aimAssist).toBe('partial');
  });

  it('only locks onto visible threats, never non-threat civilians or unwanting patrol cops', () => {
    expect(isAimThreat({ alive: true, role: 'civilian', armed: false, attacking: false, heat: 0 })).toBe(false);
    expect(isAimThreat({ alive: true, role: 'civilian', armed: false, attacking: true, heat: 0 })).toBe(true);
    expect(isAimThreat({ alive: true, role: 'gang', armed: true, attacking: false, heat: 0 })).toBe(true);
    expect(isAimThreat({ alive: true, role: 'police', armed: true, attacking: false, heat: 0 })).toBe(false);
    expect(isAimThreat({ alive: true, role: 'police', armed: true, attacking: false, heat: 1 })).toBe(true);
    expect(isAimThreat({ alive: false, role: 'gang', armed: true, attacking: true, heat: 3 })).toBe(false);
  });

  it('enforces LOS, range, cone, and prioritises closest threat to reticle', () => {
    const mk = (id: string, x: number, z: number, armed = true, role: 'civilian' | 'gang' | 'police' = 'gang'): LockCandidate<string> => ({
      ref: id, x, y: 1.24, z, threat: { alive: true, role, armed, attacking: false, heat: 0 },
    });
    const list = [
      mk('civ', 0, -15, false, 'civilian'),        // dead centre, non-threat civilian -> ignored
      mk('blocked', 0.2, -18, true),               // closest to reticle, but occluded -> skipped
      mk('far', 0, -90, true),                     // out of range -> skipped
      mk('wide', 12, -15, true),                   // outside 14 deg cone -> skipped
      mk('outer', 2.2, -20, true),                 // ~6.3 deg right
      mk('inner', -0.9, -22, true),                // ~2.3 deg left -> winner!
    ];
    const los = (ref: string) => ref !== 'blocked';
    const pick = selectLockTarget(0, 0, 0, 1.24, 0, list, los, { cone: LOCK_CONE_PARTIAL });
    expect(pick?.ref).toBe('inner');
  });

  it('switches to the next visible threat in the right-stick flick direction', () => {
    const mk = (id: string, x: number, z: number): LockCandidate<string> => ({
      ref: id, x, y: 1.24, z, threat: { alive: true, role: 'gang', armed: true, attacking: true, heat: 0 },
    });
    const list = [mk('left', -4, -20), mk('mid', 0, -20), mk('rightNear', 3.5, -20), mk('rightFar', 8, -20)];
    const r = selectSwitchTarget(0, 0, 0, 1.24, 0, list, 'mid', 1, () => true);
    expect(r?.ref).toBe('rightNear');
    const l = selectSwitchTarget(0, 0, 0, 1.24, 0, list, 'mid', -1, () => true);
    expect(l?.ref).toBe('left');
  });

  it('snaps to chest on press, tracks in full mode, and lets vertical stick nudge aim up for headshots', () => {
    const o = makeAssistOut();
    // Target slightly right (+x -> negative eYaw) and slightly above
    lockPullStep(0, 0, 0, 1.24, 0, 2, 1.5, -20, 'partial', true, false, 1 / 60, o);
    expect(o.dYaw).toBeLessThan(0);
    expect(o.dPitch).toBeGreaterThan(0);

    // Partial mode after snap window: no pull
    lockPullStep(0, 0, 0, 1.24, 0, 2, 1.5, -20, 'partial', false, false, 1 / 60, o);
    expect(o.dYaw).toBe(0);
    expect(o.dPitch).toBe(0);

    // Full mode after snap window with vertical nudge for headshot: tracks yaw, leaves pitch free
    lockPullStep(0, 0, 0, 1.24, 0, 2, 1.5, -20, 'full', false, true, 1 / 60, o);
    expect(o.dYaw).toBeLessThan(0);
    expect(o.dPitch).toBe(0);
  });
});

describe('shoulder swap and cover bindings', () => {
  it('defaults without clashing with other bindings', () => {
    expect(DEFAULT_BINDINGS.shoulder).toEqual(['KeyT']);
    expect(DEFAULT_BINDINGS.cover).toEqual(['KeyQ']);
    expect(findConflicts(DEFAULT_BINDINGS).size).toBe(0);
  });
});
