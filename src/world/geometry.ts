/** Geometry helpers: vertex-coloured merges and chunked instancing. */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Rng } from '../core/rng';



/** Applies a solid vertex colour to a geometry (used to merge flat-shaded props). */
export function colorize(g: THREE.BufferGeometry, color: THREE.ColorRepresentation, jitter = 0, rng?: Rng): THREE.BufferGeometry {
  const geo = g.index ? g.toNonIndexed() : g;
  const n = geo.attributes.position.count; const c = new THREE.Color(color); const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i += 3) {
    const j = rng && jitter ? rng.range(-jitter, jitter) : 0;
    for (let k = 0; k < 3 && i + k < n; k++) { arr[(i + k) * 3] = c.r * (1 + j); arr[(i + k) * 3 + 1] = c.g * (1 + j); arr[(i + k) * 3 + 2] = c.b * (1 + j); }
  }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  if (geo.attributes.uv) geo.deleteAttribute('uv');
  return geo;
}
export function mergeColored(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const m = mergeGeometries(parts.map(p => { const q = p.index ? p.toNonIndexed() : p; if (!q.attributes.normal) q.computeVertexNormals(); for (const k of Object.keys(q.attributes)) if (!['position', 'normal', 'color'].includes(k)) q.deleteAttribute(k); return q; }), false);
  if (!m) throw new Error('merge failed');
  m.computeVertexNormals(); m.computeBoundingBox(); m.computeBoundingSphere();
  return m;
}


/** Where an added instance lives, so it can be hidden / restored later (breakable street furniture). `im` is set by build(). */
export interface InstHandle { key: string; ck: string; idx: number; im: THREE.InstancedMesh | null }
/** Groups instances into spatial chunks so frustum and distance culling stay effective. */
export class ChunkInstancer {
  private sets = new Map<string, { geo: THREE.BufferGeometry; mat: THREE.Material; shadow: boolean; receive: boolean; chunks: Map<string, { m: THREE.Matrix4[]; c: THREE.Color[]; h: InstHandle[] }> }>();
  constructor(public chunkSize = 250) { }
  register(key: string, geo: THREE.BufferGeometry, mat: THREE.Material, castShadow = true, receiveShadow = true) {
    if (!this.sets.has(key)) this.sets.set(key, { geo, mat, shadow: castShadow, receive: receiveShadow, chunks: new Map() });
  }
  add(key: string, x: number, y: number, z: number, yaw = 0, scale: number | THREE.Vector3 = 1, color?: THREE.Color): InstHandle {
    const set = this.sets.get(key); if (!set) throw new Error(`unregistered instance key ${key}`);
    const ck = `${Math.floor(x / this.chunkSize)},${Math.floor(z / this.chunkSize)}`;
    let ch = set.chunks.get(ck); if (!ch) { ch = { m: [], c: [], h: [] }; set.chunks.set(ck, ch); }
    const s = typeof scale === 'number' ? new THREE.Vector3(scale, scale, scale) : scale;
    ch.m.push(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw), s));
    ch.c.push(color ?? new THREE.Color(1, 1, 1));
    const h: InstHandle = { key, ck, idx: ch.m.length - 1, im: null }; ch.h.push(h); return h;
  }
  build(parent: THREE.Object3D): THREE.InstancedMesh[] {
    const out: THREE.InstancedMesh[] = [];
    for (const [key, set] of this.sets) for (const [ck, ch] of set.chunks) {
      const im = new THREE.InstancedMesh(set.geo, set.mat, ch.m.length);
      ch.m.forEach((m, i) => { im.setMatrixAt(i, m); im.setColorAt(i, ch.c[i]); });
      im.instanceMatrix.needsUpdate = true; if (im.instanceColor) im.instanceColor.needsUpdate = true;
      im.castShadow = set.shadow; im.receiveShadow = set.receive;
      im.computeBoundingSphere(); im.computeBoundingBox();
      im.name = `${key}@${ck}`; for (const h of ch.h) h.im = im;
      parent.add(im); out.push(im);
    }
    return out;
  }
}
