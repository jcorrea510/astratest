/** Keyboard, mouse and gamepad input mapped to rebindable actions. */
import type { Action, Settings } from './settings';
import { padHeld, setPadContext, type PadContext, readPad, padActive, radialDeadzone, lookStick, EMPTY_PAD, type PadState, setPadOverrides, setPadFamilyFromId } from './gamepad';
import { publishRuntime } from './runtime';
import { pointerLockSupported, isIPad } from './platform';
export type { PadState };
export type ActionSource = 'kbm' | 'pad';

export class Input {
  private down = new Set<string>();
  private pressed = new Set<string>();
  private released = new Set<string>();
  mouseDX = 0; mouseDY = 0; wheel = 0;
  locked = false;
  /** True when the browser has no Pointer Lock (iPad Safari): the cursor itself looks around and a finger drag looks too. */
  virtualLock = false;
  private lastTouch = new Map<number, { x: number; y: number }>();
  /** On-screen touch controls (ui/touch.ts) drive these: held actions, the floating stick and drag-look. */
  touchActive = false;
  private touchHeld = new Set<Action>();
  private touchPressed = new Set<Action>();
  private touchReleased = new Set<Action>();
  private touchDeferred = new Set<Action>();
  touchMove = { x: 0, y: 0 };
  pad: PadState = { ...EMPTY_PAD, buttons: [] };
  private padPrev: PadState = { ...EMPTY_PAD, buttons: [] };
  lastSource: ActionSource = 'kbm';
  /** True when the most recent aim/move interaction came from on-screen touch controls. */
  private touchUsed = false;
  private _rs = { x: 0, y: 0 };
  /** What the gamepad buttons mean right now; the game sets it each frame (on foot / in a car / in a helicopter). */
  private _padCtx: PadContext = 'foot';
  get padContext(): PadContext { return this._padCtx; }
  set padContext(c: PadContext) { this._padCtx = c; setPadContext(c); }
  enabled = true;
  /** Synthetic codes held by automated tests / scripted input. */
  scripted = new Set<string>();
  private captureCb: ((code: string) => void) | null = null;

  constructor(private settings: Settings, private canvas: HTMLElement) {
    window.addEventListener('keydown', e => {
      if (this.captureCb) { e.preventDefault(); const cb = this.captureCb; this.captureCb = null; cb(e.code); return; }
      if (['Tab', 'Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ControlLeft'].includes(e.code) && this.enabled) e.preventDefault();
      if (!e.repeat) { this.pressed.add(e.code); if (this.settings.aimToggle && this.enabled && this.codes('aim').includes(e.code)) this.aimLatch = !this.aimLatch; }
      this.down.add(e.code); this.lastSource = 'kbm'; this.touchUsed = false;
    });
    window.addEventListener('keyup', e => { this.down.delete(e.code); this.released.add(e.code); });
    window.addEventListener('blur', () => { for (const c of this.down) this.released.add(c); this.down.clear(); });
    window.addEventListener('mousedown', e => {
      const code = `Mouse${e.button}`;
      if (this.captureCb) { e.preventDefault(); const cb = this.captureCb; this.captureCb = null; cb(code); return; }
      if (e.target !== canvas && !this.locked) return;
      this.down.add(code); this.pressed.add(code); this.lastSource = 'kbm'; this.touchUsed = false;
      if (this.settings.aimToggle && this.codes('aim').includes(code)) this.aimLatch = !this.aimLatch;
    });
    window.addEventListener('mouseup', e => { const code = `Mouse${e.button}`; this.down.delete(code); this.released.add(code); });
    window.addEventListener('contextmenu', e => { if (e.target === canvas || this.locked) e.preventDefault(); });
    window.addEventListener('mousemove', e => { if (this.locked) { this.mouseDX += e.movementX; this.mouseDY += e.movementY; this.touchUsed = false; } });
    window.addEventListener('wheel', e => {
      if (!this.locked) return;
      // Round 7: a trackpad (smooth pixel deltas, sideways too) steers the aim while aiming instead of switching weapons
      if (e.deltaMode === 0 && (e.deltaX !== 0 || Math.abs(e.deltaY) < 40 || !Number.isInteger(e.deltaY)) && this.held('aim')) { this.mouseDX += e.deltaX * 0.9; this.mouseDY += e.deltaY * 0.9; return; }
      const code = e.deltaY > 0 ? 'WheelDown' : 'WheelUp';
      this.pressed.add(code); this.wheel += Math.sign(e.deltaY);
    }, { passive: true });
    canvas.addEventListener('pointermove', e => {
      if (!this.virtualLock || e.pointerType !== 'touch') return;
      const prev = this.lastTouch.get(e.pointerId);
      this.lastTouch.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (prev) { this.mouseDX += (e.clientX - prev.x) * 1.4; this.mouseDY += (e.clientY - prev.y) * 1.4; }
    });
    const dropTouch = (e: PointerEvent) => { this.lastTouch.delete(e.pointerId); };
    canvas.addEventListener('pointerup', dropTouch); canvas.addEventListener('pointercancel', dropTouch);
    document.addEventListener('pointerlockchange', () => { this.locked = document.pointerLockElement === canvas; });
  }
  captureNext(cb: (code: string) => void) { this.captureCb = cb; }
  requestLock() {
    if (document.pointerLockElement === this.canvas) return;
    if (this.touchActive || !pointerLockSupported(this.canvas)) { this.virtualLock = true; this.locked = true; return; }
    try {
      const r = (this.canvas as HTMLCanvasElement).requestPointerLock?.() as unknown as Promise<void> | undefined;
      if (r && typeof r.catch === 'function') r.catch(() => { if (isIPad()) { this.virtualLock = true; this.locked = true; } /* else: user gesture required; we retry on next click */ });
    } catch { /* ignore */ }
  }
  /** click-to-aim state (settings.aimToggle) */
  aimLatch = false;
  exitLock() { this.aimLatch = false; if (this.virtualLock) this.locked = false; if (document.pointerLockElement) document.exitPointerLock(); }
  private codes(a: Action) { return this.settings.bindings[a] ?? []; }
  private isCodeDown(c: string) { return this.down.has(c) || this.scripted.has(c); }
  held(a: Action): boolean {
    if (!this.enabled) return false;
    if (a === 'aim' && this.settings.aimToggle && this.aimLatch && this.lastSource === 'kbm') return true;
    if (a === 'aim' && this.settings.aimToggle && this.lastSource === 'kbm' && this.codes(a).some(c => c.startsWith('Mouse') && this.down.has(c))) return this.aimLatch;
    if (this.codes(a).some(c => this.isCodeDown(c))) return true;
    if (this.touchHeld.has(a)) return true;
    return padHeld(a, this.pad, this._padCtx);
  }
  justPressed(a: Action): boolean {
    if (!this.enabled && a !== 'pause') return false;
    if (this.codes(a).some(c => this.pressed.has(c))) return true;
    if (this.touchPressed.has(a)) return true;
    // edges of the pad's level state, so trigger-bound actions (RT fire, LT aim) get presses too (Round 8: a pistol on RT never fired)
    if (this.pad.connected && padHeld(a, this.pad, this._padCtx) && !padHeld(a, this.padPrev, this._padCtx)) return true;
    return false;
  }
  /** A raw key code pressed this frame (menu digits, tests); not tied to a rebindable action. */
  rawPressed(code: string): boolean { return this.enabled && this.pressed.has(code); }
  justReleased(a: Action): boolean {
    if (this.codes(a).some(c => this.released.has(c))) return true;
    if (this.touchReleased.has(a)) return true;
    if (!padHeld(a, this.pad, this._padCtx) && padHeld(a, this.padPrev, this._padCtx)) return true;
    return false;
  }
  /** Movement axes in [-1,1]: x = right, y = forward. */
  moveAxes(): { x: number; y: number } {
    if (!this.enabled) return { x: 0, y: 0 };
    let x = (this.held('right') ? 1 : 0) - (this.held('left') ? 1 : 0);
    let y = (this.held('forward') ? 1 : 0) - (this.held('back') ? 1 : 0);
    if (this.pad.connected) {
      const m = radialDeadzone(this.pad.lx, this.pad.ly, this.padDz(), this._mv);
      if (m.x !== 0 || m.y !== 0) { x = m.x; y = -m.y; }
    }
    if (this.touchMove.x !== 0 || this.touchMove.y !== 0) { x = this.touchMove.x; y = this.touchMove.y; }
    const l = Math.hypot(x, y); if (l > 1) { x /= l; y /= l; }
    return { x, y };
  }
  /** True when steering is driven by an analog stick (gamepad or touch) rather than digital keyboard keys. */
  isAnalogSteer(): boolean {
    if (!this.enabled) return false;
    const kbSteer = this.codes('left').some(c => this.isCodeDown(c)) || this.codes('right').some(c => this.isCodeDown(c));
    if (kbSteer) return false;
    if (this.touchMove.x !== 0) return true;
    if (this.pad.connected) {
      const m = radialDeadzone(this.pad.lx, this.pad.ly, this.padDz(), this._mv);
      if (m.x !== 0 || this.lastSource === 'pad') return true;
    }
    return false;
  }
  /** True while the right stick is pushed past the deadzone (aim assist pulls only then). */
  lookStickActive(): boolean { return Math.abs(this.pad.rx) + Math.abs(this.pad.ry) > this.padDz(); }
  /** Active aiming input device: mouse, gamepad, or touch. */
  aimDevice(): 'mouse' | 'pad' | 'touch' {
    if (this.lastSource === 'pad') return 'pad';
    if (this.touchUsed || (this.touchActive && this.touchHeld.size > 0)) return 'touch';
    return 'mouse';
  }
  /** Radial-deadzoned right stick axes in [-1, 1] (reuses a scratch object; zero per-frame allocations). */
  padLookStick(): { x: number; y: number } {
    if (!this.pad.connected) { this._rs.x = 0; this._rs.y = 0; return this._rs; }
    return radialDeadzone(this.pad.rx, this.pad.ry, this.padDz(), this._rs);
  }
  /** Look delta in "mouse pixel" units for this frame. */
  lookDelta(dt: number): { x: number; y: number } {
    let x = this.mouseDX, y = this.mouseDY;
    if (this.pad.connected) {
      const st = lookStick(this.pad.rx, this.pad.ry, this.padDz(), this._mv);
      const k = (this.settings.padSensitivity ?? 1) * (this.held('aim') ? (this.settings.adsSensitivity ?? 0.8) / 0.8 : 1);
      x += st.x * 900 * dt * k; y += st.y * 600 * dt * k * padYSign(this.settings);
    }
    if (!this.enabled) return { x: 0, y: 0 };
    return { x, y };
  }
  /** Triggers as analog throttle for driving. */
  throttle(): number {
    if (!this.enabled) return 0;
    if (this.pad.connected && (this.pad.rt > 0.05 || this.pad.lt > 0.05)) return this.pad.rt - this.pad.lt;
    if (this.touchMove.y !== 0 && !this.touchHeld.has('forward') && !this.touchHeld.has('back')) return this.touchMove.y;
    return (this.held('forward') ? 1 : 0) - (this.held('back') ? 1 : 0);
  }
  private _mv = { x: 0, y: 0 };
  private padDz() { return this.settings.padDeadzone ?? 0.12; }
  pollGamepad() {
    publishRuntime(this.settings);
    this.padPrev = this.pad;
    this.pad = readPad();
    setPadOverrides(this.settings.padBindings);
    if (this.pad.connected) setPadFamilyFromId(this.pad.id);
    if (padActive(this.pad)) { this.lastSource = 'pad'; this.touchUsed = false; }
  }
  /** Call at the end of every frame. */
  endFrame() {
    this.touchPressed.clear(); this.touchReleased.clear();
    for (const a of this.touchDeferred) { this.touchHeld.delete(a); this.touchReleased.add(a); }
    this.touchDeferred.clear();
    this.pressed.clear(); this.released.clear(); this.mouseDX = 0; this.mouseDY = 0; this.wheel = 0;
  }
  /** Touch: a button went down / up. A tap shorter than a frame still reads as held for that frame. */
  setTouchAction(a: Action, down: boolean) {
    if (down) { this.touchDeferred.delete(a); if (!this.touchHeld.has(a)) this.touchPressed.add(a); this.touchHeld.add(a); this.lastSource = 'kbm'; this.touchUsed = true; return; }
    if (!this.touchHeld.has(a)) return;
    if (this.touchPressed.has(a)) { this.touchDeferred.add(a); return; }
    this.touchHeld.delete(a); this.touchReleased.add(a);
  }
  touchIsHeld(a: Action): boolean { return this.touchHeld.has(a); }
  setTouchMove(x: number, y: number) { this.touchMove.x = x; this.touchMove.y = y; if (x !== 0 || y !== 0) this.touchUsed = true; }
  /** Touch drag-look, in mouse-pixel units. */
  addLook(dx: number, dy: number) { this.mouseDX += dx; this.mouseDY += dy; if (dx !== 0 || dy !== 0) this.touchUsed = true; }
  clearTouch() { this.touchHeld.clear(); this.touchPressed.clear(); this.touchDeferred.clear(); this.touchMove.x = 0; this.touchMove.y = 0; }
  /** Scripted input helpers (used by automated playtests). */
  press(code: string) { this.pressed.add(code); this.scripted.add(code); }
  release(code: string) { this.scripted.delete(code); this.released.add(code); }
  tap(code: string) { this.pressed.add(code); }
  clearAll() { this.down.clear(); this.scripted.clear(); this.clearTouch(); }
}

/** Pad-only Y invert. The global invertY already flips mouse and pad together (game.ts), so padInvertY only adds an invert when the global one is off; ticking both never cancels out. */
export function padYSign(s: { invertY?: boolean; padInvertY?: boolean }): number { return s.padInvertY && !s.invertY ? -1 : 1; }
