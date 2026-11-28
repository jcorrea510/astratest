import { describe, expect, it } from 'vitest';
import { leftClearing, followGap, LEFT_COMMIT_SPEED, BOX_EDGE, signalCap } from './trafficRules';
import { layoutFor } from '../vehicles/shapes';

// 28 Nov: the traffic6 red-runners after the crash update were all left turners (each case seen in CI, see docs/PROGRESS.md)
describe('red-light runners (28 Nov)', () => {
  it('a committed left turner crawling short of the box gives up its go when the red comes', () => {
    // seen: an SUV held by oncoming cars mid-commit crawled on at 1.1-2.2 m/s and entered the box 1 s into the red
    expect(leftClearing('red', 0, -2.5, 1.6, true)).toBe(false);
    expect(leftClearing('red', 0, -4.5, 2.2, true)).toBe(false);
    // ...and then stops: at that speed signalCap halts it short of the box
    expect(signalCap('red', -2.5, 1.6, 0)).toBe(0);
    expect(1.6 ** 2 / (2 * 5.5)).toBeLessThan(-2.5 + BOX_EDGE);
    // a turner really under way still finishes (Round 13 rules unchanged)
    expect(leftClearing('red', 0, -2, LEFT_COMMIT_SPEED + 0.5, true)).toBe(true);
    expect(leftClearing('red', 0, -BOX_EDGE - 0.5, 1, true)).toBe(true);
  });
  it('the following gap counts long bodies, so a bus never touches the bus ahead', () => {
    const bus = layoutFor('bus').half[2], sedan = layoutFor('sedan').half[2], minivan = layoutFor('minivan').half[2];
    // two ordinary cars keep the old gap
    expect(followGap(0, sedan, minivan)).toBeCloseTo(6.5, 5);
    expect(followGap(10, sedan, sedan)).toBeCloseTo(10.5, 5);
    // seen: bus behind bus at 12.6 m centre to centre (bumpers ~1 m apart) still had a 4 m/s target and shoved the leader over the line
    const g = followGap(2, bus, bus);
    expect(g).toBeGreaterThan(12.6);
    expect(g - 2 * bus).toBeGreaterThan(1.5); // a real gap between bumpers
    expect(followGap(0, sedan, bus) - sedan - bus).toBeGreaterThan(1.2); // bumpers >1.2 m apart when stopped
  });
});
