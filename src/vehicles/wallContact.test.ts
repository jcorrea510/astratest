/**
 * Regressions from the Batch 1 driving commit (e70cf4a):
 * - a pair whose bounding boxes merely overlapped (no contact points) counted as a wall: on diagonal streets the car "scraped"
 *   a building it never touched and crawled at 4 mph with the throttle floored;
 * - a car-to-car tap was scored with the car's whole speed (70 mph rear-ending a 60 mph car = a 75 mph head-on: glass
 *   shattered, driver ejected) and 3.5-4 m/s nudges became crash events that stopped traffic;
 * - the rounded bumper rode up the 0.9 m median barrier's top edge head-on instead of hitting it.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { RAPIER, Physics, initPhysics, G_STATIC, ALL, groups } from '../core/physics';
import { VehiclePhysics, manifoldTouches, isWallContact, WALL_EDGE_HEIGHT, type DriveInput } from './vehiclePhysics';
import { layoutFor } from './shapes';
import { VEHICLES } from './specs';
import { crashRegistered, crashEffects } from '../game/impact';

const DT = 1 / 60;
function flatWorld() {
  const p = new Physics();
  const floor = p.world.createCollider(RAPIER.ColliderDesc.cuboid(4000, 1, 4000).setTranslation(0, -1, 0).setFriction(0.7));
  p.tag(floor, { kind: 'static' });
  return p;
}
function staticBox(p: Physics, hx: number, hy: number, hz: number, x: number, y: number, z: number, yaw = 0) {
  const c = p.world.createCollider(RAPIER.ColliderDesc.cuboid(hx, hy, hz).setTranslation(x, y, z)
    .setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }).setFriction(0.9).setCollisionGroups(groups(G_STATIC, ALL)));
  p.tag(c, { kind: 'static' });
  return c;
}

describe('wall contact detection', () => {
  beforeAll(async () => { await initPhysics(); });

  it('only manifolds with a real contact point count', () => {
    expect(manifoldTouches(0, Infinity)).toBe(false);
    expect(manifoldTouches(1, 0.4)).toBe(false); // predicted contact 40 cm away
    expect(manifoldTouches(1, 0.01)).toBe(true);
    expect(manifoldTouches(2, -0.05)).toBe(true); // penetrating
  });

  it('walls are vertical faces or high edges; road, kerbs and unknown ground are not', () => {
    expect(isWallContact(0, 1, 0.5, 0)).toBe(true); // vertical face
    expect(isWallContact(1, 0, 0, 0)).toBe(false); // road deck
    expect(isWallContact(0.7, 0.71, 0.15, 0)).toBe(false); // kerb top edge
    expect(isWallContact(0.7, 0.71, WALL_EDGE_HEIGHT + 0.25, 0)).toBe(true); // median barrier top edge
    expect(isWallContact(0.7, 0.71, 0.9, NaN)).toBe(false); // airborne: no ground reference
  });

  it('driving alongside a diagonal wall without touching it is not a scrape (car keeps its speed)', () => {
    const p = flatWorld();
    // 100 m wall at 45 degrees: its bounding box covers the whole road next to it
    const yaw = Math.PI / 4, fx = Math.sin(yaw), fz = Math.cos(yaw), nx = fz, nz = -fx;
    staticBox(p, 50, 1.5, 0.3, 0, 1.5, 0, -Math.PI / 4);
    const L = layoutFor('sedan'), gap = 0.3 + L.half[0] + 0.5;
    const car = new VehiclePhysics(p, VEHICLES.sedan, L, nx * gap - fx * 30, 0.8, nz * gap - fz * 30, yaw);
    const step = (input: DriveInput) => { car.fixedUpdate(DT, input); p.step(DT); car.postStep(); };
    for (let i = 0; i < 30; i++) step({ throttle: 0, steer: 0, handbrake: false });
    let wallFrames = 0;
    for (let i = 0; i < 240; i++) { step({ throttle: 1, steer: 0, handbrake: false }); if (car.wallContact) wallFrames++; }
    expect(wallFrames).toBe(0);
    expect(car.speed).toBeGreaterThan(12); // the bug left it at ~2 m/s
  });

  it('head-on into a 0.9 m median barrier at 52 mph stops the car instead of launching it over', () => {
    const p = flatWorld();
    staticBox(p, 50, 0.45, 0.32, 0, 0.45, 0);
    const car = new VehiclePhysics(p, VEHICLES.sportsedan, layoutFor('sportsedan'), 0, 0.8, 6.5, Math.PI); // heading -Z
    const step = (input: DriveInput) => { car.fixedUpdate(DT, input); p.step(DT); car.postStep(); };
    for (let i = 0; i < 60; i++) step({ throttle: 0, steer: 0, handbrake: false });
    const y0 = car.position.y;
    car.setVelocity(0, 0, -23.5);
    let maxRise = 0, peak = 0, wall = false;
    for (let i = 0; i < 40; i++) {
      step({ throttle: 1, steer: 0, handbrake: false });
      maxRise = Math.max(maxRise, car.position.y - y0); peak = Math.max(peak, car.impactNormal); wall ||= car.wallContact;
    }
    expect(wall).toBe(true);
    expect(maxRise).toBeLessThan(0.15);
    expect(car.position.z).toBeGreaterThan(0.32);
    expect(peak).toBeGreaterThan(17); // a real head-on: severe
  });

  it('rear-ending a car that is 10 mph slower at 70 mph is a small knock, not a 70 mph crash', () => {
    const p = flatWorld();
    const L = layoutFor('sportsedan');
    const a = new VehiclePhysics(p, VEHICLES.sportsedan, L, 0, 0.8, 0, Math.PI / 2); // heading +X
    const b = new VehiclePhysics(p, VEHICLES.sedan, layoutFor('sedan'), 8, 0.8, 0, Math.PI / 2);
    p.tag(a.collider, { kind: 'vehicle', ref: a }); p.tag(b.collider, { kind: 'vehicle', ref: b }); // as Vehicle does
    const step = () => { a.fixedUpdate(DT, { throttle: 1, steer: 0, handbrake: false }); b.fixedUpdate(DT, { throttle: 1, steer: 0, handbrake: false }); p.step(DT); a.postStep(); b.postStep(); };
    for (let i = 0; i < 30; i++) step();
    a.setVelocity(70 / 2.237, 0, 0); b.setVelocity(60 / 2.237, 0, 0);
    let peak = 0, peakDv = 0, frontDot = 0;
    for (let i = 0; i < 90; i++) {
      step();
      if (a.impactNormal > peak) { peak = a.impactNormal; peakDv = a.impact; const f = a.forward(); frontDot = a.impactDir.x * f.x + a.impactDir.z * f.z; }
    }
    expect(peak).toBeGreaterThan(0); // they did touch
    expect(peak).toBeLessThanOrEqual(peakDv + 1e-6); // never more than the velocity change itself
    expect(peak).toBeLessThan(10 / 2.237 + 2); // about the closing speed, not the car's 31 m/s
    expect(crashEffects(peak, frontDot, false, true, 70 / 2.237).severe).toBe(false);
  });

  it('a 3.5-4 m/s nudge from another car is not a crash event; the same speed into a wall is', () => {
    expect(crashRegistered(3.8, 3.8, false)).toBe(false);
    expect(crashRegistered(4.5, 4.5, false)).toBe(true);
    expect(crashRegistered(3.8, 3.8, true)).toBe(true);
  });
});
