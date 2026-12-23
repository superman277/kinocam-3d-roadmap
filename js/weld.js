/**
 * Welds many rigid parts into one mesh, so the machine is drawn in a few calls instead of hundreds. Colour, metal, roughness, glow and
 * finish of every part go into its vertices (look.js reads them), so parts of different materials fit into the same mesh.
 *
 * The original meshes stay in the scene as they were: sizes, names, picking and switches keep working. They are only not drawn any more
 * (layer 31 is seen by no camera).
 */
import * as T from 'three';
import {capNumber} from './look.js';

const one = new T.MeshStandardMaterial({vertexColors: true}); one.name = 'weld'; one.userData.keep = true;
/** The material of all welded parts. */
export const weldMaterial = one;
/** Plain and opaque: everything that weld() can take in. */
export const plain = o => o.isMesh && !o.isInstancedMesh && !o.userData.welded && !Array.isArray(o.material) && o.material.isMeshStandardMaterial && !o.material.transparent && !o.material.map && !o.material.flatShading && !o.material.vertexColors;

const byte = v => Math.max(0, Math.min(255, Math.round(255 * v)));
/** host: the new mesh hangs here and moves along. meshes: what goes in. */
export const APART = 31;
export function weld(host, meshes, {name = 'Weld', material = one} = {}) {
  meshes = meshes.filter(plain); if (!meshes.length) return null;
  host.updateWorldMatrix(true, true);
  const inv = new T.Matrix4().copy(host.matrixWorld).invert(), m = new T.Matrix4(), q = new T.Matrix3(), v = new T.Vector3(), box = new T.Box3();
  let nv = 0, ni = 0, travels = false; for (const o of meshes) { nv += o.geometry.attributes.position.count; ni += o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count; travels ||= Boolean(o.morphTargetInfluences?.length); }
  const P = new Float32Array(3 * nv), N = new Int16Array(4 * nv), C = new Uint8Array(4 * nv), M = new Uint8Array(4 * nv), F = new Uint8Array(4 * nv), D = travels ? new Float32Array(4 * nv) : null, I = nv < 65536 ? new Uint16Array(ni) : new Uint32Array(ni);
  let a = 0, b = 0;
  for (const o of meshes) {
    const g = o.geometry, p = g.attributes.position, n = g.attributes.normal, x = g.attributes.fx, count = p.count, mat = o.material; m.multiplyMatrices(inv, o.matrixWorld); q.getNormalMatrix(m);
    const look = mat.userData.look?.uFinish?.value, kind = !look ? 0 : look.y > .4 ? 2 : look.y > .1 ? 3 : look.x > .1 ? 1 : 0, hatch = mat.userData.look?.uPart?.value ?? 0, cap = capNumber(mat.userData.look?.uCap?.value), glowing = mat.emissive && (mat.emissive.r + mat.emissive.g + mat.emissive.b) > 0 ? mat.emissiveIntensity : 0, own = glowing ? mat.emissive : mat.color;
    const col = [byte(Math.sqrt(own.r)), byte(Math.sqrt(own.g)), byte(Math.sqrt(own.b)), 255], mr = [byte(mat.metalness), byte(mat.roughness), byte(Math.min(1, glowing / 2.2)), 0];
    let way = null, code = 1; if (o.morphTargetInfluences?.length) { const key = Object.keys(o.morphTargetDictionary).find(k => k === 'GantryTravel' || k === 'BeltWidth'); if (key) { way = g.morphAttributes.position[o.morphTargetDictionary[key]]; code = key === 'BeltWidth' ? 2 : 0; } }
    const e = m.elements, relative = g.morphTargetsRelative;
    for (let i = 0; i < count; i++) {
      const k = a + i; v.fromBufferAttribute(p, i).applyMatrix4(m); box.expandByPoint(v); v.toArray(P, 3 * k);
      if (n) { v.fromBufferAttribute(n, i).applyMatrix3(q).normalize(); N[4 * k] = v.x * 32767; N[4 * k + 1] = v.y * 32767; N[4 * k + 2] = v.z * 32767; }
      C.set(col, 4 * k); M.set(mr, 4 * k); F[4 * k] = x ? byte(x.getX(i)) : 0; F[4 * k + 1] = hatch; F[4 * k + 2] = kind; F[4 * k + 3] = cap;
      if (D) {
        let dx = 0, dy = 0, dz = 0; if (way) { dx = way.getX(i); dy = way.getY(i); dz = way.getZ(i); if (!relative) { dx -= p.getX(i); dy -= p.getY(i); dz -= p.getZ(i); } }
        const X = e[0] * dx + e[4] * dy + e[8] * dz, Y = e[1] * dx + e[5] * dy + e[9] * dz, Z = e[2] * dx + e[6] * dy + e[10] * dz; D.set([X, Y, Z, way ? code : 1], 4 * k); if (way) box.expandByPoint(v.set(P[3 * k] + X, P[3 * k + 1] + Y, P[3 * k + 2] + Z));
      }
    }
    const turn = m.determinant() < 0, src = g.index, len = src ? src.count : count;     // a mirrored part would show its inside
    for (let i = 0; i < len; i += 3) { const i0 = src ? src.getX(i) : i, i1 = src ? src.getX(i + 1) : i + 1, i2 = src ? src.getX(i + 2) : i + 2; I[b + i] = a + i0; I[b + i + 1] = a + (turn ? i2 : i1); I[b + i + 2] = a + (turn ? i1 : i2); }
    a += count; b += len; o.userData.welded = true; o.layers.set(APART);
  }
  const geo = new T.BufferGeometry(); geo.setAttribute('position', new T.BufferAttribute(P, 3)); geo.setAttribute('normal', new T.BufferAttribute(N, 4, true)); geo.setAttribute('color', new T.BufferAttribute(C, 4, true)); geo.setAttribute('mr', new T.BufferAttribute(M, 4, true)); geo.setAttribute('fx', new T.BufferAttribute(F, 4, true));
  if (D) geo.setAttribute('travel', new T.BufferAttribute(D, 4)); geo.setIndex(new T.BufferAttribute(I, 1)); geo.boundingBox = box; geo.boundingSphere = box.getBoundingSphere(new T.Sphere());
  const mesh = new T.Mesh(geo, material); mesh.name = name; mesh.userData.noBox = mesh.userData.isWeld = mesh.userData.ownGeometry = true; mesh.raycast = () => {}; host.add(mesh); return mesh;
}
/** Every plain mesh under an object, without those under the names in skip. */
export function partsOf(root, skip = /(?!)/) {
  const out = []; (function walk(o) { if (skip.test(o.name)) return; if (o.isMesh) out.push(o); for (const c of o.children) walk(c); })(root); return out;
}
