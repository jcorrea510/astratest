/**
 * Game-facing audio facade (implements GameAudio from src/ui/contracts.ts).
 *
 * Nothing touches Web Audio until resume() is called after a user gesture, so there are never autoplay warnings.
 * Every method is safe to call before resume(): state is remembered and applied once the context exists;
 * one-shot sounds requested before then are dropped.
 */
import type { EngineVoice, GameAudio, LoopVoice, SfxName, Vec3Like } from '../ui/contracts';
import { AudioCore } from './core';
import { type SampleName, registerSample } from './dsp';
import { decodeGunSamples, fetchGunSampleBytes, gunSampleCount, gunSamplesPlayed } from './gunSamples';
import { EngineVoiceImpl, SirenVoice, SkidVoice, GrindVoice } from './loops';
import { STATIONS } from './composer';
import { isFiniteVec } from './spatial';
import { type Channel, type ChannelVolumes, type UiSoundName, channelsFromSettings, defaultChannels, isUiSound } from './mixer';
import type { Acoustics, AudioExtras, ExtraSfx } from './sfx';
import type { StepSurface } from './sfx2';

type AmbienceArg = { night: number; water: number; traffic: number; park: number; indoors?: number; crowd?: number; altitude?: number };
type Mood = 'none' | 'tension' | 'action';
const SAMPLE_KEYS: readonly SampleName[] = ['engine', 'engineBike', 'impact', 'skid'];

interface AudioCtor { new (opts?: AudioContextOptions): AudioContext }

export class Audio implements GameAudio, AudioExtras {
  private ctx: AudioContext | null = null;
  private core: AudioCore | null = null;
  private resuming: Promise<void> | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private lastTick = 0; private tickGap = 0.025;
  // remembered state (applied when the context is created)
  private vols: [number, number, number] = [1, 0.7, 1];
  private lis = { pos: { x: 0, y: 0, z: 0 }, fwd: { x: 0, y: 0, z: -1 } };
  private amb: AmbienceArg = { night: 0, water: 0, traffic: 0.5, park: 0 };
  private radioActive = false; private station = 0; private slow = 0; private paused = false; private mood: Mood = 'none';
  private acoustics: Acoustics | null = null;
  private channels: ChannelVolumes = defaultChannels();
  private hidden = false; private suspendTimer: ReturnType<typeof setTimeout> | null = null; private visBound = false;

  /** Compressed gunshot recordings, fetched at game load (decoded once the context exists, never during play). */
  private gunBytes: Promise<Record<string, ArrayBuffer>> | null = null;
  /** Resolves with the number of decoded gun takes once the context exists (0 until then / when nothing loaded). */
  gunSamplesReady: Promise<number> = Promise.resolve(0);

  constructor(private buffers: Record<string, ArrayBuffer>) {
    if (typeof document !== 'undefined' && typeof fetch === 'function') {
      try { this.gunBytes = fetchGunSampleBytes(new URL('./', document.baseURI).href); this.gunBytes.catch(() => undefined); } catch { /* synth fallback */ }
    }
  }

  /** Must be called from a user gesture. Idempotent; never throws or rejects. */
  resume(): Promise<void> {
    if (this.resuming) return this.resuming;
    const p = this.doResume().catch(() => undefined).finally(() => { this.resuming = null; });
    this.resuming = p; return p;
  }

  private async doResume(): Promise<void> {
    if (typeof window === 'undefined') return;
    if (!this.ctx) {
      const w = window as unknown as { AudioContext?: AudioCtor; webkitAudioContext?: AudioCtor };
      const AC = w.AudioContext ?? w.webkitAudioContext; if (!AC) return;
      // Avoid the browser's autoplay warning: only create the context once the page has had a user gesture.
      const ua = (navigator as Navigator & { userActivation?: { hasBeenActive: boolean } }).userActivation;
      if (ua && !ua.hasBeenActive) return;
      // Round 8: iPad/iPhone treat web audio as 'ambient' (muted by Silent mode, odd volume); a game is 'playback'
      try { const n = navigator as Navigator & { audioSession?: { type: string } }; if (n.audioSession) n.audioSession.type = 'playback'; } catch { /* older Safari */ }
      const ctx = new AC({ latencyHint: 'balanced' });
      this.ctx = ctx;
      const core = new AudioCore(ctx);
      this.core = core;
      core.setVolumes(...this.vols);
      for (const ch of Object.keys(this.channels) as Channel[]) core.setChannelVolume(ch, this.channels[ch]);
      this.bindVisibility();
      core.setListener(this.lis.pos, this.lis.fwd);
      core.ambience.set(this.amb, 0.3);
      core.setSlowMo(this.slow); core.setPaused(this.paused);
      while (core.radio.station !== this.station) core.radio.next();
      core.setRadioActive(this.radioActive);
      core.setMood(this.mood);
      if (this.acoustics) core.setAcoustics(this.acoustics, 0);
      this.decodeSamples(ctx, core);
      if (this.gunBytes) this.gunSamplesReady = this.gunBytes.then(b => decodeGunSamples(ctx, core.kit, b)).catch(() => 0);
      this.lastTick = performance.now();
      this.timer = setInterval(() => this.tick(), 25);
    }
    if (this.ctx.state !== 'running') {
      // iOS / iPadOS (incl. home-screen apps) only unlocks audio when a sound starts inside the gesture itself: play one
      // silent sample synchronously, then resume
      try { const b = this.ctx.createBuffer(1, 1, 22050), src = this.ctx.createBufferSource(); src.buffer = b; src.connect(this.ctx.destination); src.start(0); } catch { /* ignore */ }
      await this.ctx.resume();
    }
  }
  /** True once the audio context is actually playing (iPad needs a tap or key press first). */
  get running(): boolean { return !!this.ctx && this.ctx.state === 'running'; }

  private decodeSamples(ctx: AudioContext, core: AudioCore): void {
    for (const key of SAMPLE_KEYS) {
      const buf = this.buffers?.[key];
      if (!(buf instanceof ArrayBuffer) || buf.byteLength === 0) continue;
      let copy: ArrayBuffer;
      try { copy = buf.slice(0); } catch { continue; }
      // Callback form + promise guard: works in old Safari and never surfaces an unhandled rejection.
      try {
        const pr = ctx.decodeAudioData(copy, b => { try { registerSample(core.kit, key, b); } catch { /* keep synth fallback */ } }, () => undefined);
        if (pr && typeof pr.catch === 'function') pr.catch(() => undefined);
      } catch { /* undecodable: synth fallbacks are used */ }
    }
  }

  private tick(): void {
    const core = this.core; if (!core || !this.ctx) return;
    const t = performance.now(); const gap = (t - this.lastTick) / 1000; this.lastTick = t;
    this.tickGap = this.tickGap * 0.8 + Math.min(1, gap) * 0.2;
    if (this.ctx.state !== 'running') return;
    const ahead = Math.min(1.2, Math.max(0.12, Math.max(gap, this.tickGap) * 1.6 + 0.04));
    try { core.tick(ahead); } catch { /* never let audio break the game loop */ }
  }

  /** Per-channel volume (0..1): music, sfx, ambience, voice, ui. Settings owner calls this on change. */
  setChannelVolume(ch: Channel, v: number): void {
    if (!(ch in this.channels)) return;
    this.channels[ch] = Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 1; this.core?.setChannelVolume(ch, this.channels[ch]);
  }
  /** Read musicVolume / sfxVolume / ambienceVolume / voiceVolume / uiVolume from a settings object (missing = 1). */
  applyChannelSettings(settings: unknown): void { const c = channelsFromSettings(settings); for (const ch of Object.keys(c) as Channel[]) this.setChannelVolume(ch, c[ch]); }

  /** Subtle synthesized UI sound: 'hover' | 'select' | 'back' | 'purchase' | 'error' | 'notification'. Safe before resume() (dropped). */
  ui(name: UiSoundName): void {
    const core = this.core; if (!core || this.ctx?.state !== 'running' || !isUiSound(name)) return;
    try { core.playUi(name); } catch { /* ignore */ }
  }

  /** Hidden tab: fade out then suspend the context (saves CPU / battery); visible again: resume and fade in. */
  private bindVisibility(): void {
    if (this.visBound || typeof document === 'undefined') return; this.visBound = true;
    document.addEventListener('visibilitychange', () => this.onVisibility(document.hidden));
  }
  private onVisibility(hidden: boolean): void {
    const ctx = this.ctx, core = this.core; if (!ctx || !core) return;
    this.hidden = hidden;
    if (this.suspendTimer) { clearTimeout(this.suspendTimer); this.suspendTimer = null; }
    try {
      if (hidden) {
        core.setHidden(true);
        this.suspendTimer = setTimeout(() => { this.suspendTimer = null; if (this.hidden && ctx.state === 'running') ctx.suspend().catch(() => undefined); }, 260);
      } else {
        const go = () => { if (!this.hidden) core.setHidden(false); };
        if (ctx.state === 'suspended') ctx.resume().then(go, go); else go();
      }
    } catch { /* ignore */ }
  }

  setVolumes(master: number, music: number, sfx: number): void { this.vols = [master, music, sfx]; this.core?.setVolumes(master, music, sfx); }

  setListener(pos: Vec3Like, forward: Vec3Like): void {
    if (!isFiniteVec(pos)) return;
    this.lis.pos = { x: pos.x, y: pos.y, z: pos.z };
    if (isFiniteVec(forward)) this.lis.fwd = { x: forward.x, y: forward.y, z: forward.z };
    this.core?.setListener(this.lis.pos, this.lis.fwd);
  }

  play(name: SfxName, opts?: { pos?: Vec3Like; volume?: number; pitch?: number }): void {
    const core = this.core; if (!core || this.ctx?.state !== 'running') return;
    try { core.play(name, opts); } catch { /* ignore */ }
  }

  // ---- weapon extras (not part of GameAudio; combat code feature-detects them) ----
  playExtra(name: ExtraSfx, opts?: { pos?: Vec3Like; volume?: number; pitch?: number }): void {
    const core = this.core; if (!core || this.ctx?.state !== 'running') return;
    try { core.play(name, opts); } catch { /* ignore */ }
  }
  /**
   * Vehicle / body impact. `intensity` 0..1+ (0.1 scrape ... 1 head-on): scales loudness and picks the light or heavy
   * crunch, the heaviest also get the recorded-style impact thump. Safe before resume(); feature-detect with `typeof a.crash`.
   */
  crash(intensity: number, pos?: Vec3Like): void {
    const i = Math.min(1.5, Math.max(0, Number.isFinite(intensity) ? intensity : 0)); if (i < 0.04) return;
    const o = { pos, volume: 0.35 + 0.65 * Math.min(1, i) };
    this.playExtra(i < 0.4 ? 'crashLight' : 'crashHeavy', o);
    if (i > 0.75) this.play('crash', { pos, volume: 0.5 * Math.min(1, i), pitch: 0.9 });
  }
  /** Footstep on a surface ('concrete' | 'grass' | 'gravel' | 'metal' | 'wood' | 'sand'); `vol` scales (run 1, sneak 0.4). */
  footstep(surface: StepSurface, pos?: Vec3Like, vol = 1): void {
    this.playExtra(`step${surface[0].toUpperCase()}${surface.slice(1)}` as ExtraSfx, { pos, volume: vol });
  }
  /** Shop door bell / cash drawer / car door: thin wrappers so callers don't need the extra names. */
  storeBell(pos?: Vec3Like): void { this.playExtra('storeBell', { pos }); }
  registerDrawer(pos?: Vec3Like): void { this.playExtra('registerDrawer', { pos }); }
  carDoor(open: boolean, pos?: Vec3Like): void { this.playExtra(open ? 'carDoorOpen' : 'carDoorClose', { pos }); }
  setAcoustics(a: Acoustics): void {
    if (!a || !Array.isArray(a.walls)) return;
    this.acoustics = { walls: a.walls.map(w => ({ d: w.d, x: w.x, z: w.z })), open: a.open, indoors: a.indoors };
    try { this.core?.setAcoustics(this.acoustics); } catch { /* ignore */ }
  }

  engine(): EngineVoice { return new EngineVoiceImpl(() => this.core); }
  siren(): LoopVoice { return new SirenVoice(() => this.core); }
  skid(): LoopVoice { return new SkidVoice(() => this.core); }
  grind(): LoopVoice { return new GrindVoice(() => this.core); }

  setAmbience(a: AmbienceArg): void {
    if (!a) return; this.amb = { ...a }; this.core?.setAmbience(this.amb);
  }

  radioNext(): string | null {
    this.station = this.station + 1 >= STATIONS.length ? -1 : this.station + 1;
    if (this.core) this.core.radioNext();
    return this.station >= 0 ? STATIONS[this.station].name : null;
  }

  setRadioActive(active: boolean): void { this.radioActive = !!active; this.core?.setRadioActive(this.radioActive); }
  setSlowMo(amount: number): void { this.slow = amount; this.core?.setSlowMo(amount); }
  setPausedMuffle(paused: boolean): void { this.paused = !!paused; this.core?.setPaused(this.paused); }
  setMusicMood(mood: Mood): void { this.mood = mood === 'tension' || mood === 'action' ? mood : 'none'; this.core?.setMood(this.mood); }

  // ---- extras (not part of GameAudio) ----
  /** Name of the currently selected station (null = off). */
  get stationName(): string | null { return this.station >= 0 ? STATIONS[this.station].name : null; }
  /** Diagnostics for dev tools / tests. */
  stats(): { running: boolean; voices: number; engines: number; sirens: number; skids: number; samples: string[]; gunTakes: number; gunPlayed: number; diag: { started: number; stolen: number; rejected: number; limited: number; engineBuilds: number } | null } {
    const c = this.core;
    return { running: this.ctx?.state === 'running', voices: c?.activeVoices ?? 0, engines: c?.engines.active.size ?? 0, sirens: c?.sirens.active.size ?? 0, skids: c?.skids.active.size ?? 0, samples: c ? Object.keys(c.kit.samples) : [], gunTakes: c ? gunSampleCount(c.kit) : 0, gunPlayed: c ? gunSamplesPlayed(c.kit) : 0, diag: c ? { ...c.diag } : null };
  }
  /** Stop everything and close the context. */
  dispose(): void {
    if (this.timer) clearInterval(this.timer); this.timer = null;
    const ctx = this.ctx; this.ctx = null; this.core = null;
    if (ctx) ctx.close().catch(() => undefined);
  }
}

// Debug / test hook: lets tests build the mix graph on an OfflineAudioContext and run click detection (see tests/e2e/audio6a.spec.ts).
if (typeof window !== 'undefined') (window as unknown as { __audioLab?: unknown }).__audioLab = { AudioCore, registerSample, EngineVoiceImpl, SirenVoice, SkidVoice };
