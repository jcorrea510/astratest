/** Loads all runtime assets with progress reporting. Paths are relative to the deployed base URL. */
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';

export interface Assets {
  human: GLTF;
  audio: Record<string, ArrayBuffer>;
}
export const AUDIO_FILES = { engine: 'assets/vehicles/audio/engine.ogg', engineBike: 'assets/vehicles/audio/engine-motorcycle.ogg', impact: 'assets/vehicles/audio/impact.ogg', skid: 'assets/vehicles/audio/skid.ogg' };

export function assetUrl(path: string) { return import.meta.env.BASE_URL + path; }

export async function loadAssets(onProgress: (fraction: number, label: string) => void): Promise<Assets> {
  const loader = new GLTFLoader();
  const jobs: { weight: number; done: number }[] = [];
  const report = (label: string) => {
    const total = jobs.reduce((a, j) => a + j.weight, 0), done = jobs.reduce((a, j) => a + j.done * j.weight, 0);
    onProgress(total ? done / total : 0, label);
  };
  const track = <T>(weight: number, label: string, p: (onP: (f: number) => void) => Promise<T>): Promise<T> => {
    const job = { weight, done: 0 }; jobs.push(job);
    return p(f => { job.done = f; report(label); }).then(r => { job.done = 1; report(label); return r; });
  };
  const gltf = (path: string, weight: number, label: string) => track(weight, label, onP => loader.loadAsync(assetUrl(path), e => { if (e.total) onP(e.loaded / e.total); }));

  const human = gltf('assets/ual/AnimationLibrary_Godot_Standard.gltf', 12, 'Waking up the locals');
  const audio = Object.entries(AUDIO_FILES).map(([k, p]) => track(1.5, 'Tuning engines', async () => {
    const r = await fetch(assetUrl(p)); if (!r.ok) throw new Error(`Failed to load ${p}`); return [k, await r.arrayBuffer()] as const;
  }));
  const [h, au] = await Promise.all([human, Promise.all(audio)]);
  onProgress(1, 'Ready');
  return { human: h, audio: Object.fromEntries(au) };
}
