/**
 * Remote blower of the B01 bars with duct cooler: two hoses per bar run back between the bars and the cameras and down behind the
 * frame to a twin blower on the bench. One line of each bar brings filtered air, the other one goes to its blower (flow.js).
 * Head frame in mm: X along the line, Y along the belt, Z up. The bench is 83 mm below the belt.
 */
import * as T from 'three';
import {refineAll} from '../../js/finishes.js';

const BENCH = -83, RADIUS = 9.35, V = (x, y, z) => new T.Vector3(x, y, z);

/** Flexible hose with ribs along a curve. */
function hose(curve, material, pitch = 7) {
  const length = curve.getLength(), rings = Math.round(length / pitch) * 4, around = 18, P = [], N = [], I = [], frames = curve.computeFrenetFrames(rings, false), c = V(0, 0, 0), n = V(0, 0, 0);
  for (let i = 0; i <= rings; i++) {
    curve.getPointAt(i / rings, c); const wave = Math.sin(i * Math.PI / 2), r = RADIUS + .55 * wave;
    for (let k = 0; k <= around; k++) { const a = 2 * Math.PI * k / around; n.copy(frames.normals[i]).multiplyScalar(Math.cos(a)).addScaledVector(frames.binormals[i], Math.sin(a)); P.push(c.x + n.x * r, c.y + n.y * r, c.z + n.z * r); n.addScaledVector(frames.tangents[i], -.42 * Math.cos(i * Math.PI / 2)).normalize(); N.push(n.x, n.y, n.z); }
  }
  for (let i = 0; i < rings; i++) for (let k = 0; k < around; k++) { const a = i * (around + 1) + k, b = a + around + 1; I.push(a, a + 1, b, b, a + 1, b + 1); }
  const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new T.Float32BufferAttribute(N, 3)); g.setIndex(I);
  return new T.Mesh(g, material);
}
/** Box with rounded edges along Z. */
function block(x, y, z, r) {
  const s = new T.Shape(), a = x / 2, b = y / 2; s.moveTo(-a + r, -b); s.lineTo(a - r, -b); s.absarc(a - r, -b + r, r, -Math.PI / 2, 0); s.lineTo(a, b - r); s.absarc(a - r, b - r, r, 0, Math.PI / 2); s.lineTo(-a + r, b); s.absarc(-a + r, b - r, r, Math.PI / 2, Math.PI); s.lineTo(-a, -b + r); s.absarc(-a + r, -b + r, r, Math.PI, 1.5 * Math.PI);
  return new T.ExtrudeGeometry(s, {depth: z - 2, bevelEnabled: true, bevelSize: 1, bevelThickness: 1, bevelSegments: 2, curveSegments: 5}).translate(0, 0, 1);
}

/** d: the design with the duct cooler. The caller scales and turns the group to the frame of its scene. */
export function blowerRun(d) {
  const root = new T.Group(), made = {}, mat = name => made[name] ??= new T.MeshStandardMaterial({name}); root.name = 'Remote_blower';
  const put = (geometry, name, x, y, z, turn) => { const m = new T.Mesh(geometry, mat(name)); m.position.set(x, y, z); turn?.(m); root.add(m); return m; };
  const t = d.tilt * Math.PI / 180, C = Math.cos(t), S = Math.sin(t), at = (x, u, h, s) => V(x, s * (C * u + S * h + d.L * S), -S * u + C * h + d.L * C);    // point of the bar: along, across, away from the light
  const X = -262, lift = BENCH + 9;
  for (const s of [1, -1]) {
    // where the short hoses of the bar end (bar.js), then on
    const rear = [at(-81.5, 7.5, 31.2, s), at(-77.5, 14, 45.5, s)], front = [at(85, 7.5, 31.2, s), at(81, 14, 45.5, s)], ways = [
      [...rear, V(-82, s * 66, 78), V(-98, s * 66, 106), V(-132, s * 61, 121), V(-172, s * 54, 108), V(-203, s * 48, 62), V(-216, s * 45, 10), V(X + 40, s * 44, lift + 55)],
      [...front, V(82, s * 67, 80), V(72, s * 68, 112), V(42, s * 68, 135), V(-4, s * 67, 144), V(-60, s * 66, 146), V(-118, s * 65, 145), V(-176, s * 60, 134), V(-226, s * 52, 92), V(-252, s * 46, 30), V(X + 2, s * 44, lift + 55)]];
    ways.forEach((points, i) => {
      const whole = new T.CatmullRomCurve3(points, false, 'centripetal'), cut = whole.getUtoTmapping(0, points[0].distanceTo(points[1]) * 1.02), curve = new T.CatmullRomCurve3(Array.from({length: 40}, (_, k) => whole.getPoint(cut + (1 - cut) * k / 39)));
      root.add(hose(curve, mat('rubber')));
      const x = X + (i ? 2 : 40);
      put(new T.CylinderGeometry(10.9, 10.9, 9, 28), 'stainless', x, s * 44, lift + 52, m => { m.rotation.x = Math.PI / 2; });
      put(new T.CylinderGeometry(12.4, 12.4, 3, 28), 'anod_black2', x, s * 44, lift + 46, m => { m.rotation.x = Math.PI / 2; });
      if (!i) put(new T.TorusGeometry(10.9, .7, 8, 28), 'VIS | violet', x, s * 44, lift + 54.5);      // this line sucks
    });
    // blower wheel behind its grille, air leaves to the back
    put(new T.CylinderGeometry(19.5, 19.5, 2.2, 40), 'black_plastic', X - 28, s * 44, lift + 45, m => { m.rotation.x = Math.PI / 2; });
    for (const r of [7, 11.5, 16]) put(new T.TorusGeometry(r, .75, 6, 40), 'anod_grey', X - 28, s * 44, lift + 46.4);
    for (const a of [0, 1, 2]) put(new T.BoxGeometry(37, 1.4, 1.2), 'anod_grey', X - 28, s * 44, lift + 46.4, m => { m.rotation.z = a * Math.PI / 3; });
  }
  put(block(112, 146, 44, 7), 'anod_black', X, 0, lift); put(block(116, 60, 8, 4), 'anod_grey', X, 0, lift - 3);
  for (const x of [-46, 46]) for (const y of [-62, 62]) put(new T.CylinderGeometry(7, 8, 9, 20), 'rubber', X + x, y, BENCH + 4.5, m => { m.rotation.x = Math.PI / 2; });
  root.traverse(o => { if (o.isMesh) o.userData = {ownGeometry: true, ownMaterial: true, rear: true, noBox: true}; });
  return refineAll(root);
}
