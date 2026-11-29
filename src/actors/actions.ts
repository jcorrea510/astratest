/**
 * Action library for people: named one-shot / looping / held moves built from the Universal Animation Library clips
 * plus procedural pose layers (body-space bone rotations keyed over normalised time).
 *
 * Pose rotations are degrees about the character's body axes, applied parent-first after the animation mixer:
 *   x = about the left axis   (+ bends the spine forward; + swings a hanging arm/leg backwards)
 *   y = about the up axis     (+ turns to the character's left)
 *   z = about the forward axis (+ tips the top to the character's right; + swings a hanging LEFT arm outwards)
 * Right-side entries are mirrored automatically when given through `sym()`.
 */
export type BoneKey = 'hips' | 'spine' | 'spine2' | 'chest' | 'neck' | 'head'
  | 'shL' | 'armL' | 'foreL' | 'handL' | 'shR' | 'armR' | 'foreR' | 'handR'
  | 'thighL' | 'shinL' | 'footL' | 'thighR' | 'shinR' | 'footR';
export type Euler = [number, number, number];
export type Pose = Partial<Record<BoneKey, Euler>>;

export const BONE_OF: Record<BoneKey, string> = {
  hips: 'DEF-hips', spine: 'DEF-spine001', spine2: 'DEF-spine002', chest: 'DEF-spine003', neck: 'DEF-neck', head: 'DEF-head',
  shL: 'DEF-shoulderL', armL: 'DEF-upper_armL', foreL: 'DEF-forearmL', handL: 'DEF-handL',
  shR: 'DEF-shoulderR', armR: 'DEF-upper_armR', foreR: 'DEF-forearmR', handR: 'DEF-handR',
  thighL: 'DEF-thighL', shinL: 'DEF-shinL', footL: 'DEF-footL', thighR: 'DEF-thighR', shinR: 'DEF-shinR', footR: 'DEF-footR',
};
/** Parent-first application order. */
export const BONE_ORDER: BoneKey[] = ['hips', 'spine', 'spine2', 'chest', 'neck', 'head', 'shL', 'armL', 'foreL', 'handL', 'shR', 'armR', 'foreR', 'handR', 'thighL', 'shinL', 'footL', 'thighR', 'shinR', 'footR'];

/** Mirrors left-side entries onto the right side (and keeps both). */
export function sym(p: Pose): Pose {
  const out: Pose = { ...p };
  for (const [k, v] of Object.entries(p) as [BoneKey, Euler][]) {
    if (k.endsWith('L')) { const r = (k.slice(0, -1) + 'R') as BoneKey; if (!(r in p)) out[r] = [v[0], -v[1], -v[2]]; }
  }
  return out;
}

export interface ActionDef {
  /** Base UAL clip (omit for a pure pose layer over the current state). */
  clip?: string;
  layer: 'full' | 'upper';
  from?: number; to?: number; rate?: number;
  /** Play the clip backwards (e.g. a get-up from a fall). */
  reverse?: boolean;
  loop?: boolean;
  /** Stay in the final pose until stopAction(). */
  hold?: boolean;
  /** Duration (s) for pose-only actions, or to override the clip span. */
  dur?: number;
  fade?: number;
  poses?: [number, Pose][];
  /** Named events at normalised times (e.g. 'strike' for melee contact). */
  events?: [number, string][];
  /** Never blocks other actions (busy stays false). */
  soft?: boolean;
}

const WIND_R: Pose = { chest: [0, -28, 0], armR: [28, 0, -12], foreR: [-40, 0, 0], armL: [-30, 0, 8], foreL: [-60, 0, 0] };

/** Built-in actions. Clip names from the UAL are also valid action names. */
export const ACTIONS: Record<string, ActionDef> = {
  // --- melee (wind-up -> strike -> recover); 'strike' is the contact frame
  punch_jab: { clip: 'Punch_Jab', layer: 'upper', rate: 1.3, fade: 0.06, events: [[0.38, 'strike']], poses: [[0, { chest: [0, 10, 0] }], [0.25, { chest: [4, 14, 0] }], [0.4, { chest: [6, -8, 0] }], [1, {}]] },
  punch_cross: { clip: 'Punch_Cross', layer: 'upper', rate: 1.2, fade: 0.06, events: [[0.42, 'strike']], poses: [[0, {}], [0.22, { chest: [0, -24, 0], spine: [0, -8, 0] }], [0.45, { chest: [8, 20, 0], spine: [4, 8, 0] }], [1, {}]] },
  punch_hook: { clip: 'Punch_Cross', layer: 'upper', rate: 1.05, fade: 0.07, events: [[0.46, 'strike']], poses: [[0, {}], [0.25, { chest: [0, -38, -4], spine: [0, -12, 0], armR: [10, 0, -35] }], [0.5, { chest: [10, 32, 6], spine: [4, 14, 0], armR: [0, 0, -55], foreR: [0, 30, 0] }], [1, {}]] },
  stab: { clip: 'Punch_Jab', layer: 'upper', rate: 1.25, fade: 0.05, events: [[0.4, 'strike']], poses: [[0, {}], [0.2, { armR: [20, 0, 0], foreR: [-30, 0, 0] }], [0.42, { chest: [8, 10, 0] }], [1, {}]] },
  swing_bat: { clip: 'Sword_Attack', layer: 'upper', rate: 1.15, fade: 0.08, events: [[0.42, 'strike']] },
  punch_windup: { layer: 'upper', dur: 0.22, fade: 0.05, poses: [[0, {}], [1, WIND_R]] },
  // --- hit reactions
  hit_light: { clip: 'Hit_Chest', layer: 'upper', rate: 1.25, fade: 0.05, soft: true },
  hit_head: { clip: 'Hit_Head', layer: 'full', rate: 1.1, fade: 0.05 },
  stagger: { clip: 'Hit_Chest', layer: 'full', rate: 0.9, fade: 0.06, poses: [[0, {}], [0.3, { spine: [-14, 0, 6], chest: [-10, 0, 0], head: [-12, 0, 0], armL: [-20, 0, 25], armR: [-20, 0, -25] }], [1, {}]] },
  stagger_back: { clip: 'Hit_Chest', layer: 'full', rate: 0.88, fade: 0.05, poses: [
    [0, {}],
    [0.28, { spine: [-18, 6, 4], chest: [-16, 4, 2], head: [-18, -4, 0], armL: [-28, 0, 34], armR: [-24, 0, -30] }],
    [0.7, { spine: [-8, 2, 2], chest: [-6, 0, 0], head: [-8, 0, 0], armL: [-12, 0, 14], armR: [-10, 0, -12] }],
    [1, {}],
  ] },
  stagger_fwd: { clip: 'Hit_Chest', layer: 'full', rate: 0.88, fade: 0.05, poses: [
    [0, {}],
    [0.28, { spine: [20, -4, 0], chest: [22, -6, 0], head: [14, 0, 0], armL: [-42, 0, 20], armR: [-38, 0, -22] }],
    [0.7, { spine: [10, -2, 0], chest: [10, -2, 0], head: [6, 0, 0], armL: [-18, 0, 10], armR: [-16, 0, -10] }],
    [1, {}],
  ] },
  stagger_left: { clip: 'Hit_Chest', layer: 'full', rate: 0.88, fade: 0.05, poses: [
    [0, {}],
    [0.28, { spine: [4, -14, -18], chest: [6, -18, -16], head: [-4, 10, -12], armL: [-14, 0, 42], armR: [-30, 0, -12] }],
    [0.7, { spine: [2, -6, -8], chest: [2, -8, -6], head: [0, 4, -4] }],
    [1, {}],
  ] },
  stagger_right: { clip: 'Hit_Chest', layer: 'full', rate: 0.88, fade: 0.05, poses: [
    [0, {}],
    [0.28, { spine: [4, 14, 18], chest: [6, 18, 16], head: [-4, -10, 12], armR: [-14, 0, -42], armL: [-30, 0, 12] }],
    [0.7, { spine: [2, 6, 8], chest: [2, 8, 6], head: [0, -4, 4] }],
    [1, {}],
  ] },
  clutch_torso: { clip: 'Hit_Chest', layer: 'upper', rate: 0.72, dur: 0.95, fade: 0.06, poses: [
    [0, {}],
    [0.22, { spine: [16, -6, 4], chest: [22, -8, 4], head: [14, 4, -4], armL: [-48, -22, -14], foreL: [-102, 0, -26], armR: [-44, 18, 12], foreR: [-96, 0, 22] }],
    [0.72, { spine: [14, -4, 3], chest: [18, -6, 3], head: [12, 2, -2], armL: [-46, -20, -12], foreL: [-98, 0, -24], armR: [-40, 16, 10], foreR: [-90, 0, 20] }],
    [1, {}],
  ] },
  clutch_leg: { clip: 'Hit_Chest', layer: 'full', rate: 0.68, dur: 1.05, fade: 0.06, poses: [
    [0, {}],
    [0.25, { hips: [14, 0, 8], spine: [24, 8, 8], chest: [22, 10, 6], head: [18, -6, -4], thighR: [-36, 0, -6], shinR: [54, 0, 0], armR: [-58, -10, 10], foreR: [-44, 0, 0], armL: [-40, -16, -12], foreL: [-52, 0, 0] }],
    [0.74, { hips: [10, 0, 5], spine: [18, 6, 6], chest: [16, 6, 4], head: [12, -4, -2], thighR: [-26, 0, -4], shinR: [40, 0, 0], armR: [-46, -8, 8], foreR: [-36, 0, 0] }],
    [1, {}],
  ] },
  clutch_arm: { clip: 'Hit_Chest', layer: 'upper', rate: 0.78, dur: 0.92, fade: 0.06, poses: [
    [0, {}],
    [0.24, { spine: [6, 14, 10], chest: [10, 18, 12], head: [10, -14, -8], shR: [-10, 0, 0], armR: [-12, 10, 8], foreR: [-62, 0, 14], armL: [-54, -26, -24], foreL: [-110, 0, -28] }],
    [0.74, { spine: [4, 10, 6], chest: [8, 12, 8], head: [8, -10, -4], armR: [-8, 8, 6], foreR: [-52, 0, 10], armL: [-48, -22, -20], foreL: [-96, 0, -22] }],
    [1, {}],
  ] },
  wounded_writhe: { clip: 'Death01', from: 0.72, to: 1.0, layer: 'full', loop: true, hold: true, dur: 1.4, fade: 0.14, poses: [
    [0, { spine: [12, -8, 10], chest: [16, -12, 8], head: [-14, 12, -10], armL: [-42, -14, -10], foreL: [-92, 0, -18], armR: [-36, 12, 8], foreR: [-84, 0, 14], thighL: [-24, 0, 10], shinL: [48, 0, 0], thighR: [-10, 0, -6], shinR: [22, 0, 0] }],
    [0.5, { spine: [18, 10, -8], chest: [22, 14, -6], head: [-8, -14, 10], armL: [-34, -10, -6], foreL: [-80, 0, -12], armR: [-48, 16, 12], foreR: [-102, 0, 20], thighL: [-12, 0, 4], shinL: [24, 0, 0], thighR: [-28, 0, -10], shinR: [54, 0, 0] }],
    [1, { spine: [12, -8, 10], chest: [16, -12, 8], head: [-14, 12, -10], armL: [-42, -14, -10], foreL: [-92, 0, -18], armR: [-36, 12, 8], foreR: [-84, 0, 14], thighL: [-24, 0, 10], shinL: [48, 0, 0], thighR: [-10, 0, -6], shinR: [22, 0, 0] }],
  ] },
  knockdown: { clip: 'Death01', layer: 'full', rate: 1.35, fade: 0.06, hold: true },
  get_up: { clip: 'Death01', layer: 'full', reverse: true, rate: 1.1, fade: 0.12 },
  // --- player cover poses (S1)
  // Back to the cover, crouched upright and alert: Crouch_Idle_Loop already leans forward, so the spine straightens and the
  // head comes up (a forward bend on top of it folded the body double, head down at the ground).
  cover_low: { clip: 'Crouch_Idle_Loop', layer: 'full', loop: true, hold: true, dur: 1.6, fade: 0.12, soft: true, poses: [
    [0, { spine: [-10, 0, 0], chest: [-8, 0, 0], neck: [-6, 0, 0], head: [-8, 0, 0] }],
    [0.5, { spine: [-9, 0, 0], chest: [-7, 0, 0], neck: [-6, 0, 0], head: [-7, 0, 0] }],
    [1, { spine: [-10, 0, 0], chest: [-8, 0, 0], neck: [-6, 0, 0], head: [-8, 0, 0] }],
  ] },
  cover_high_r: { layer: 'upper', loop: true, hold: true, dur: 1.6, fade: 0.12, soft: true, poses: [
    [0, { spine: [-4, 12, -3], chest: [-4, 16, -2], head: [0, -18, 0], armL: [-28, -10, -8], foreL: [-96, 0, 0], armR: [-32, 12, 6], foreR: [-104, 0, 0] }],
    [0.5, { spine: [-3, 14, -2], chest: [-3, 18, -2], head: [1, -20, 0], armL: [-30, -10, -8], foreL: [-98, 0, 0], armR: [-34, 12, 6], foreR: [-106, 0, 0] }],
    [1, { spine: [-4, 12, -3], chest: [-4, 16, -2], head: [0, -18, 0], armL: [-28, -10, -8], foreL: [-96, 0, 0], armR: [-32, 12, 6], foreR: [-104, 0, 0] }],
  ] },
  cover_high_l: { layer: 'upper', loop: true, hold: true, dur: 1.6, fade: 0.12, soft: true, poses: [
    [0, { spine: [-4, -12, 3], chest: [-4, -16, 2], head: [0, 18, 0], armL: [-28, -12, -6], foreL: [-104, 0, 0], armR: [-32, 10, 8], foreR: [-96, 0, 0] }],
    [0.5, { spine: [-3, -14, 2], chest: [-3, -18, 2], head: [1, 20, 0], armL: [-30, -12, -6], foreL: [-106, 0, 0], armR: [-34, 10, 8], foreR: [-98, 0, 0] }],
    [1, { spine: [-4, -12, 3], chest: [-4, -16, 2], head: [0, 18, 0], armL: [-28, -12, -6], foreL: [-104, 0, 0], armR: [-32, 10, 8], foreR: [-96, 0, 0] }],
  ] },
  cover_blind_low: { layer: 'upper', loop: true, hold: true, dur: 0.6, fade: 0.08, soft: true, poses: [
    [0, { spine: [-8, -6, 0], chest: [-6, -8, 0], head: [-4, 4, 0], armR: [-142, 0, -16], foreR: [-16, 0, 0], armL: [-32, 0, 10], foreL: [-80, 0, 0] }],
    [1, { spine: [-8, -6, 0], chest: [-6, -8, 0], head: [-4, 4, 0], armR: [-142, 0, -16], foreR: [-16, 0, 0], armL: [-32, 0, 10], foreL: [-80, 0, 0] }],
  ] },
  cover_blind_high_r: { layer: 'upper', loop: true, hold: true, dur: 0.6, fade: 0.08, soft: true, poses: [
    [0, { spine: [0, 10, 8], chest: [2, 14, 10], head: [4, -12, -6], armR: [-86, -24, -42], foreR: [-10, 0, 0], armL: [-26, 0, 8], foreL: [-82, 0, 0] }],
    [1, { spine: [0, 10, 8], chest: [2, 14, 10], head: [4, -12, -6], armR: [-86, -24, -42], foreR: [-10, 0, 0], armL: [-26, 0, 8], foreL: [-82, 0, 0] }],
  ] },
  cover_blind_high_l: { layer: 'upper', loop: true, hold: true, dur: 0.6, fade: 0.08, soft: true, poses: [
    [0, { spine: [0, -10, -8], chest: [2, -14, -10], head: [4, 12, 6], armR: [-86, 28, 30], foreR: [-12, 0, 0], armL: [-26, 0, 14], foreL: [-82, 0, 0] }],
    [1, { spine: [0, -10, -8], chest: [2, -14, -10], head: [4, 12, 6], armR: [-86, 28, 30], foreR: [-12, 0, 0], armL: [-26, 0, 14], foreL: [-82, 0, 0] }],
  ] },
  // --- reactions / civilians (asymmetric, organic weight & breathing loops — never mirrored statues)
  cower: { clip: 'Crouch_Idle_Loop', layer: 'full', loop: true, hold: true, dur: 1.4, fade: 0.2, poses: [
    [0, { spine: [10, -4, 3], chest: [20, -6, 4], neck: [14, 4, 0], head: [18, 8, -5], armL: [-112, 12, 34], foreL: [-116, 0, -14], armR: [-94, -10, -24], foreR: [-102, 0, 18] }],
    [0.5, { spine: [12, -2, 2], chest: [23, -4, 3], neck: [16, 2, 0], head: [21, 5, -3], armL: [-116, 14, 38], foreL: [-120, 0, -16], armR: [-98, -12, -26], foreR: [-108, 0, 20] }],
    [1, { spine: [10, -4, 3], chest: [20, -6, 4], neck: [14, 4, 0], head: [18, 8, -5], armL: [-112, 12, 34], foreL: [-116, 0, -14], armR: [-94, -10, -24], foreR: [-102, 0, 18] }],
  ] },
  // Round 7 / Round 16: natural nervous surrender (hands lead elbows on the way up, asymmetric shoulders & head at top)
  hands_up: { layer: 'upper', hold: true, dur: 0.48, fade: 0.06, poses: [
    [0, {}],
    [0.45, { chest: [-1, -2, 0], head: [-2, 3, -1], shL: [3, 0, 0], shR: [4, 0, 0], armL: [-14, 2, 26], foreL: [-10, 0, 128], handL: [-8, 0, 0], armR: [-12, -3, -24], foreR: [-8, 0, -124], handR: [-6, 0, 0] }],
    [1, { chest: [-3, -4, 1], head: [-3, 5, -2], shL: [4, 0, 0], shR: [6, 0, 0], armL: [-16, 4, 82], foreL: [-8, 0, 90], handL: [-8, 0, 0], armR: [-12, -5, -86], foreR: [-4, 0, -94], handR: [-6, 0, 0] }],
  ] },
  // authentic bladed street-fighter guard: lead left hand higher, rear right hand cocked near chin, torso angled
  guard: { layer: 'upper', loop: true, hold: true, dur: 1.2, fade: 0.15, poses: [
    [0, { spine: [4, -12, 0], chest: [10, -16, 2], neck: [0, 14, 0], head: [6, 14, -2], armL: [-46, 10, 14], foreL: [-106, 0, -8], armR: [-30, -8, -14], foreR: [-126, 0, 12] }],
    [0.5, { spine: [6, -10, -1], chest: [13, -14, 1], neck: [0, 12, 0], head: [8, 12, 0], armL: [-50, 12, 16], foreL: [-110, 0, -6], armR: [-33, -6, -12], foreR: [-128, 0, 10] }],
    [1, { spine: [4, -12, 0], chest: [10, -16, 2], neck: [0, 14, 0], head: [6, 14, -2], armL: [-46, 10, 14], foreL: [-106, 0, -8], armR: [-30, -8, -14], foreR: [-126, 0, 12] }],
  ] },
  // covering up: forearms in front of the face
  block: { layer: 'upper', dur: 0.6, fade: 0.08, soft: true, poses: [[0, {}], [0.2, sym({ armL: [-62, 0, -6], foreL: [-135, 0, 8], head: [12, 0, 0], chest: [12, 0, 0] })], [0.8, sym({ armL: [-62, 0, -6], foreL: [-135, 0, 8], head: [12, 0, 0], chest: [12, 0, 0] })], [1, {}]] },
  // panicked flee: frantic asymmetric arms + quick glances back over the shoulder
  panic: { layer: 'upper', loop: true, hold: true, dur: 0.65, fade: 0.14, poses: [
    [0, { chest: [10, -6, 3], neck: [-4, 10, 0], head: [-6, 18, -3], armL: [-46, 8, 52], foreL: [-68, 0, -8], armR: [-28, -6, -34], foreR: [-76, 0, 6] }],
    [0.5, { chest: [12, 6, -3], neck: [-2, -8, 0], head: [-4, -14, 3], armL: [-32, 6, 34], foreL: [-78, 0, -6], armR: [-58, -8, -46], foreR: [-84, 0, 8] }],
    [1, { chest: [10, -6, 3], neck: [-4, 10, 0], head: [-6, 18, -3], armL: [-46, 8, 52], foreL: [-68, 0, -8], armR: [-28, -6, -34], foreR: [-76, 0, 6] }],
  ] },
  // startled flinch when player sprints at them, swerves a car near the kerb, or brandishes a weapon
  flinch: { layer: 'upper', dur: 0.68, fade: 0.08, soft: true, poses: [
    [0, {}],
    [0.24, { spine: [-6, 8, 4], chest: [-8, 12, 5], neck: [6, -6, 0], head: [8, -10, -6], shL: [12, 0, 0], shR: [10, 0, 0], armL: [-44, 10, 32], foreL: [-82, 0, -14], armR: [-36, -8, -28], foreR: [-74, 0, 10] }],
    [0.65, { spine: [-3, 4, 2], chest: [-4, 6, 2], head: [4, -5, -2], armL: [-20, 4, 14], foreL: [-40, 0, -6], armR: [-16, -4, -12], foreR: [-34, 0, 4] }],
    [1, {}],
  ] },
  // annoyed / "watch it!" gesture when bumped or crowded by the player
  annoyed: { layer: 'upper', dur: 1.05, fade: 0.12, soft: true, poses: [
    [0, {}],
    [0.28, { chest: [-4, -10, -3], head: [-4, 8, 6], armR: [-34, -12, -32], foreR: [-52, 0, 18], handR: [0, 0, -18], armL: [-8, 4, 12], foreL: [-24, 0, 0] }],
    [0.68, { chest: [-2, -8, -2], head: [-3, 6, 4], armR: [-38, -14, -42], foreR: [-44, 0, 22], handR: [0, 0, -24], armL: [-6, 4, 10], foreL: [-20, 0, 0] }],
    [1, {}],
  ] },
  point: { layer: 'upper', dur: 1.4, fade: 0.15, poses: [[0, {}], [0.2, { armR: [-85, 0, 0], foreR: [-5, 0, 0], head: [0, -8, 0] }], [0.8, { armR: [-85, 0, 0], foreR: [-5, 0, 0] }], [1, {}]] },
  wave: { layer: 'upper', dur: 1.6, fade: 0.15, poses: [[0, {}], [0.2, { armR: [0, 0, -150], foreR: [0, 0, 30] }], [0.4, { armR: [0, 0, -150], foreR: [0, 0, -10] }], [0.6, { armR: [0, 0, -150], foreR: [0, 0, 30] }], [0.8, { armR: [0, 0, -150], foreR: [0, 0, -10] }], [1, {}]] },
  // --- arrests
  // taser: rigid, arms clawed up and in, back arched, head snapping side to side (stunned for ~1.2 s, then the caller drops to the knees)
  tased: { layer: 'upper', loop: true, hold: true, dur: 0.16, fade: 0.04, poses: [[0, { chest: [-14, 6, 5], neck: [-10, 0, 0], head: [-14, 10, 8], ...sym({ shL: [8, 0, 0], armL: [-28, 0, 62], foreL: [-100, 0, 0] }) }], [0.5, { chest: [-8, -7, -5], neck: [-6, 0, 0], head: [-8, -10, -8], ...sym({ shL: [5, 0, 0], armL: [-20, 0, 52], foreL: [-86, 0, 0] }) }], [1, { chest: [-14, 6, 5], neck: [-10, 0, 0], head: [-14, 10, 8], ...sym({ shL: [8, 0, 0], armL: [-28, 0, 62], foreL: [-100, 0, 0] }) }]] },
  handcuffed: { layer: 'upper', hold: true, dur: 0.6, fade: 0.25, poses: [[0, {}], [1, sym({ shL: [10, 0, 0], armL: [28, 0, -6], foreL: [12, 0, -58], chest: [-4, 0, 0], head: [12, 0, 0] })]] },
  cuffing: { clip: 'Interact', layer: 'upper', rate: 0.8, fade: 0.15, poses: [[0, {}], [0.4, sym({ chest: [14, 0, 0], armL: [-45, 0, -5], foreL: [-40, 0, 0] })], [1, {}]] },
  // officer reaches down for both wrists from behind, then the suspect's arms are drawn down and back to the cuffs
  cuff_reach: { layer: 'upper', hold: true, dur: 0.45, fade: 0.15, poses: [[0, {}], [1, { chest: [20, 0, 0], head: [14, 0, 0], ...sym({ armL: [-52, 0, -10], foreL: [-38, 0, 0] }) }]] },
  wrists_back: { layer: 'upper', hold: true, dur: 0.75, fade: 0.12, poses: [[0, sym({ armL: [0, 0, 150], foreL: [0, 0, -70], head: [-6, 0, 0] })], [0.5, sym({ shL: [6, 0, 0], armL: [14, 0, 70], foreL: [-10, 0, -40], chest: [8, 0, 0], head: [10, 0, 0] })], [1, sym({ shL: [10, 0, 0], armL: [28, 0, -6], foreL: [12, 0, -58], chest: [-4, 0, 0], head: [12, 0, 0] })]] },
  kneel: { clip: 'Fixing_Kneeling', layer: 'full', loop: true, hold: true, fade: 0.25 },
  // "get down" order: both knees down, torso upright, fingers laced behind the head, elbows out, head slightly down (tuned from the one-knee clip: front thigh swung down, clip frozen at its first frame so the pose never drifts; forearms folded back about the vertical axis, elbows up and out, shins flat)
  kneel_head: { clip: 'Fixing_Kneeling', from: 0, to: 0.05, layer: 'full', loop: true, hold: true, fade: 0.25, poses: [[0, { spine: [-22, 0, 0], chest: [-22, 0, 0], neck: [-4, 0, 0], head: [16, 0, 0], thighL: [80, 0, 0], shinL: [-25, 0, 0], shinR: [-25, 0, 0], armL: [10, 0, 115], armR: [10, 0, -115], foreL: [0, -120, 0], foreR: [0, -120, 0] }]] },
  // --- vehicles
  // driver side: left hand on the handle, pull the door round to the left (the player steps back on the legs layer)
  open_door: { layer: 'upper', dur: 1.05, fade: 0.12, events: [[0.42, 'open']], poses: [[0, {}], [0.3, { chest: [10, 8, 0], armL: [-30, 0, 6], foreL: [-28, 0, 0], head: [6, 0, 0] }], [0.45, { chest: [12, 10, 0], armL: [-34, 0, 4], foreL: [-22, 0, 0], head: [8, 0, 0] }], [0.78, { chest: [-2, 24, 0], spine: [0, 8, 0], armL: [-26, 0, 22], foreL: [-30, 0, 0] }], [1, {}]] },
  // passenger side: the mirror image with the right hand
  open_door_r: { layer: 'upper', dur: 1.05, fade: 0.12, events: [[0.42, 'open']], poses: [[0, {}], [0.3, { chest: [10, -8, 0], armR: [-30, 0, -6], foreR: [-28, 0, 0], head: [6, 0, 0] }], [0.45, { chest: [12, -10, 0], armR: [-34, 0, -4], foreR: [-22, 0, 0], head: [8, 0, 0] }], [0.78, { chest: [-2, -24, 0], spine: [0, -8, 0], armR: [-26, 0, -22], foreR: [-30, 0, 0] }], [1, {}]] },
  // sit down with the head ducked under the roof line
  enter_car: { clip: 'Sitting_Enter', layer: 'full', rate: 1.45, fade: 0.12, poses: [[0, {}], [0.35, { chest: [22, 0, 0], neck: [10, 0, 0], head: [18, 0, 0] }], [0.8, { chest: [18, 0, 0], head: [12, 0, 0] }], [1, {}]] },
  exit_car: { clip: 'Sitting_Exit', layer: 'full', rate: 1.45, fade: 0.1, poses: [[0, { chest: [18, 0, 0], head: [14, 0, 0] }], [0.45, { chest: [24, 0, 0], head: [16, 0, 0] }], [1, {}]] },
  // reach in with both hands, grab the collar, haul back
  pull_out: { layer: 'upper', dur: 1.4, fade: 0.1, events: [[0.42, 'grab']], poses: [[0, {}], [0.32, { chest: [22, 0, 0], spine: [8, 0, 0], ...sym({ armL: [-46, 0, -14], foreL: [-18, 0, 0] }) }], [0.45, { chest: [24, 0, 0], spine: [8, 0, 0], ...sym({ armL: [-44, 0, -16], foreL: [-30, 0, 0] }) }], [0.7, { chest: [-12, 0, 0], spine: [-6, 0, 0], ...sym({ armL: [-14, 0, -8], foreL: [-95, 0, 0] }) }], [1, {}]] },
  // dragged out backwards, arms flailing, then dumped (the knockdown follows)
  pulled_out: { clip: 'Hit_Chest', layer: 'full', rate: 0.75, fade: 0.06, poses: [[0, sym({ armL: [-50, 0, 40], foreL: [-30, 0, 0] })], [0.5, { spine: [-20, 0, 0], head: [-15, 0, 0], ...sym({ armL: [-80, 0, 50], foreL: [-40, 0, 0] }) }], [1, sym({ armL: [-40, 0, 30], foreL: [-20, 0, 0] })]] },
  thrown_out: { clip: 'Death01', layer: 'full', rate: 1.6, fade: 0.05, hold: true },
  // wind up and drive the fist through the side window
  smash_window: { layer: 'upper', dur: 1.05, fade: 0.08, events: [[0.42, 'smash']], poses: [[0, {}], [0.3, { chest: [0, -36, 0], spine: [0, -10, 0], armR: [35, 0, -35], foreR: [-125, 0, 0], armL: [-30, 0, 10], foreL: [-60, 0, 0] }], [0.44, { chest: [14, 22, 0], spine: [6, 8, 0], armR: [-38, 0, -8], foreR: [-6, 0, 0], armL: [-10, 0, 10], foreL: [-50, 0, 0] }], [0.62, { chest: [8, 10, 0], armR: [-28, 0, -10], foreR: [-40, 0, 0] }], [1, {}]] },
  // hunched under the dash, hands twisting the wires
  hotwire: { clip: 'Driving_Loop', layer: 'full', loop: true, hold: true, dur: 0.6, fade: 0.25, poses: [[0, { spine: [10, 0, 0], chest: [28, -6, 0], neck: [10, 0, 0], head: [22, 0, 0], ...sym({ armL: [-30, 0, -18], foreL: [-75, 0, 0], handL: [0, 0, 20] }) }], [0.5, { spine: [10, 0, 0], chest: [30, -4, 0], neck: [10, 0, 0], head: [24, 0, 0], ...sym({ armL: [-34, 0, -22], foreL: [-62, 0, 0], handL: [0, 0, -15] }) }], [1, { spine: [10, 0, 0], chest: [28, -6, 0], neck: [10, 0, 0], head: [22, 0, 0], ...sym({ armL: [-30, 0, -18], foreL: [-75, 0, 0], handL: [0, 0, 20] }) }]] },
  // --- misc
  pick_up: { clip: 'PickUp_Table', layer: 'full', fade: 0.12 },
  push: { clip: 'Push_Loop', layer: 'full', loop: true, hold: true, fade: 0.2 },
  // --- street life (civilians): phone call, filming, smoking, hailing a cab
  phone: { layer: 'upper', loop: true, hold: true, dur: 0.8, fade: 0.3, poses: [[0, { armR: [-62, 0, -10], foreR: [-120, 0, 0], head: [-4, 14, 0] }], [0.5, { armR: [-64, 0, -12], foreR: [-124, 0, 0], head: [-2, 10, 0] }], [1, { armR: [-62, 0, -10], foreR: [-120, 0, 0], head: [-4, 14, 0] }]] },
  film: { layer: 'upper', loop: true, hold: true, dur: 1, fade: 0.35, poses: [[0, sym({ armL: [-72, 0, 16], foreL: [-70, 0, 0], head: [2, 0, 0] })], [0.5, sym({ armL: [-74, 0, 18], foreL: [-72, 0, 0], head: [3, 3, 0] })], [1, sym({ armL: [-72, 0, 16], foreL: [-70, 0, 0], head: [2, 0, 0] })]] },
  smoke: { layer: 'upper', loop: true, hold: true, dur: 4, fade: 0.3, poses: [[0, { armR: [-6, 0, -8], foreR: [-30, 0, 0] }], [0.35, { armR: [-6, 0, -8], foreR: [-30, 0, 0] }], [0.5, { armR: [-62, 0, -14], foreR: [-135, 0, 0], head: [-6, 0, 0] }], [0.7, { armR: [-62, 0, -14], foreR: [-135, 0, 0], head: [-6, 0, 0] }], [0.85, { armR: [-6, 0, -8], foreR: [-30, 0, 0], head: [-10, 0, 0] }], [1, { armR: [-6, 0, -8], foreR: [-30, 0, 0] }]] },
  hail: { layer: 'upper', loop: true, hold: true, dur: 1.2, fade: 0.25, poses: [[0, { armR: [0, 0, -150], foreR: [0, 0, 20], head: [0, -10, 0] }], [0.5, { armR: [0, 0, -156], foreR: [0, 0, -6], head: [0, -10, 0] }], [1, { armR: [0, 0, -150], foreR: [0, 0, 20], head: [0, -10, 0] }]] },
  talk: { clip: 'Idle_Talking_Loop', layer: 'upper', loop: true, hold: true, fade: 0.25 },
  sit: { clip: 'Sitting_Idle_Loop', layer: 'full', loop: true, hold: true, fade: 0.3 },
  dance: { clip: 'Dance_Loop', layer: 'full', loop: true, hold: true, fade: 0.3 },
  // --- on-foot momentum: braced plant-and-lean sprint stop and 180-degree running pivot
  sprint_stop: { layer: 'full', dur: 0.78, fade: 0.10, soft: true, poses: [
    [0, {}],
    [0.24, { spine: [-13, -8, 4], chest: [-11, -10, 4], head: [11, 8, -2], armL: [-26, 0, 22], foreL: [-50, 0, 0], armR: [22, 0, -20], foreR: [-36, 0, 0], thighL: [-24, 0, 0], shinL: [18, 0, 0], thighR: [12, 0, 0], shinR: [26, 0, 0] }],
    [0.72, { spine: [-7, -4, 2], chest: [-6, -5, 2], head: [5, 4, 0], armL: [-12, 0, 12], foreL: [-24, 0, 0], armR: [10, 0, -12], foreR: [-18, 0, 0], thighL: [-12, 0, 0], shinL: [10, 0, 0], thighR: [6, 0, 0], shinR: [14, 0, 0] }],
    [1, {}],
  ] },
  pivot_turn_l: { layer: 'full', dur: 0.38, fade: 0.06, soft: true, poses: [
    [0, {}],
    [0.32, { hips: [6, 18, 10], spine: [8, 22, 8], chest: [8, 26, 8], head: [-4, 18, -6], armL: [16, 0, 26], foreL: [-52, 0, 0], armR: [-28, 0, -18], foreR: [-66, 0, 0], thighL: [-20, 0, 0], shinL: [34, 0, 0], thighR: [10, 0, 0], shinR: [24, 0, 0] }],
    [0.72, { hips: [4, -10, 4], spine: [10, -8, 4], chest: [12, -6, 3], head: [-4, 4, -2], armL: [-18, 0, 14], foreL: [-42, 0, 0], armR: [18, 0, -14], foreR: [-36, 0, 0], thighL: [8, 0, 0], shinL: [18, 0, 0], thighR: [-18, 0, 0], shinR: [20, 0, 0] }],
    [1, {}],
  ] },
  pivot_turn_r: { layer: 'full', dur: 0.38, fade: 0.06, soft: true, poses: [
    [0, {}],
    [0.32, { hips: [6, -18, -10], spine: [8, -22, -8], chest: [8, -26, -8], head: [-4, -18, 6], armR: [16, 0, -26], foreR: [-52, 0, 0], armL: [-28, 0, 18], foreL: [-66, 0, 0], thighR: [-20, 0, 0], shinR: [34, 0, 0], thighL: [10, 0, 0], shinL: [24, 0, 0] }],
    [0.72, { hips: [4, 10, -4], spine: [10, 8, -4], chest: [12, 6, -3], head: [-4, -4, 2], armR: [-18, 0, -14], foreR: [-42, 0, 0], armL: [18, 0, 14], foreL: [-36, 0, 0], thighR: [8, 0, 0], shinR: [18, 0, 0], thighL: [-18, 0, 0], shinL: [20, 0, 0] }],
    [1, {}],
  ] },
};

/** Every UAL clip shipped in public/assets/ual (usable directly as an action name). */
export const UAL_CLIPS = ['A_TPose', 'Crouch_Fwd_Loop', 'Crouch_Idle_Loop', 'Dance_Loop', 'Death01', 'Driving_Loop', 'Fixing_Kneeling', 'Hit_Chest', 'Hit_Head', 'Idle_Loop', 'Idle_Talking_Loop', 'Idle_Torch_Loop', 'Interact', 'Jog_Fwd_Loop', 'Jump_Land', 'Jump_Loop', 'Jump_Start', 'PickUp_Table', 'Pistol_Aim_Down', 'Pistol_Aim_Neutral', 'Pistol_Aim_Up', 'Pistol_Idle_Loop', 'Pistol_Reload', 'Pistol_Shoot', 'Punch_Cross', 'Punch_Enter', 'Punch_Jab', 'Push_Loop', 'Roll', 'Roll_RM', 'Sitting_Enter', 'Sitting_Exit', 'Sitting_Idle_Loop', 'Sitting_Talking_Loop', 'Spell_Simple_Enter', 'Spell_Simple_Exit', 'Spell_Simple_Idle_Loop', 'Spell_Simple_Shoot', 'Sprint_Loop', 'Swim_Fwd_Loop', 'Swim_Idle_Loop', 'Sword_Attack', 'Sword_Attack_RM', 'Sword_Idle', 'Walk_Formal_Loop', 'Walk_Loop'] as const;

const sm = (t: number) => t * t * (3 - 2 * t);
/** Evaluates a keyed pose track at normalised time u into `out` (degrees). */
export function samplePose(keys: [number, Pose][], u: number, out: Map<BoneKey, Euler>) {
  out.clear();
  if (!keys.length) return out;
  let i = 0; while (i < keys.length - 1 && keys[i + 1][0] <= u) i++;
  const [ta, a] = keys[i]; const nb = keys[Math.min(i + 1, keys.length - 1)]; const [tb, b] = nb;
  const k = tb > ta ? sm(Math.min(1, Math.max(0, (u - ta) / (tb - ta)))) : 0;
  const bones = new Set<BoneKey>([...Object.keys(a), ...Object.keys(b)] as BoneKey[]);
  for (const bk of bones) {
    const va = a[bk] ?? [0, 0, 0], vb = b[bk] ?? [0, 0, 0];
    out.set(bk, [va[0] + (vb[0] - va[0]) * k, va[1] + (vb[1] - va[1]) * k, va[2] + (vb[2] - va[2]) * k]);
  }
  return out;
}
