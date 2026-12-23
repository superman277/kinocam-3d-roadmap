/**
 * Small cooling unit of the water-cooled UV head (radiator, pump, tank and two fans in one flat housing, 386 x 156 x 64 mm) with the two
 * thin tubes and their quick couplings, for the machine view. Head frame in mm: X along the line, Y along the belt, Z up. The bench is
 * 83 mm below the belt. In the real plant the unit stands in a clean, dry place up to 10 m away.
 */
import * as T from 'three';
import {refineAll} from '../../js/finishes.js';

const BENCH = -83, V = (x, y, z) => new T.Vector3(x, y, z), LONG = 385.5, WIDE = 156, HIGH = 64, FEET = 30;
/** Box with rounded edges along Z. */
function block(x, y, z, r) {
  const s = new T.Shape(), a = x / 2, b = y / 2; s.moveTo(-a + r, -b); s.lineTo(a - r, -b); s.absarc(a - r, -b + r, r, -Math.PI / 2, 0); s.lineTo(a, b - r); s.absarc(a - r, b - r, r, 0, Math.PI / 2); s.lineTo(-a + r, b); s.absarc(-a + r, b - r, r, Math.PI / 2, Math.PI); s.lineTo(-a, -b + r); s.absarc(-a + r, -b + r, r, Math.PI, 1.5 * Math.PI);
  return new T.ExtrudeGeometry(s, {depth: z - 2, bevelEnabled: true, bevelSize: 1, bevelThickness: 1, bevelSegments: 2, curveSegments: 5}).translate(0, 0, 1);
}

/** at: middle of the unit on the bench, its long side runs along X and the two connections look to +X. The caller scales the group to the frame of its scene. */
export function coolingUnit({at = [-470, 0], ends = -132, y = 29.2, z = 67} = {}) {
  const root = new T.Group(), made = {}, mat = name => made[name] ??= new T.MeshStandardMaterial({name}); root.name = 'Cooling_unit';
  const put = (geometry, name, x, py, pz, turn) => { const m = new T.Mesh(geometry, mat(name)); m.position.set(x, py, pz); turn?.(m); root.add(m); return m; }, lie = m => { m.rotation.z = Math.PI / 2; };
  const [X, Y] = at, low = BENCH + FEET, top = low + HIGH, port = low + 32;
  put(block(LONG, WIDE, HIGH, 5), 'anod_black', X, Y, low);
  for (const dx of [-160, 160]) for (const dy of [-62, 62]) put(new T.CylinderGeometry(9, 10, FEET + 1, 20), 'rubber', X + dx, Y + dy, BENCH + FEET / 2, m => { m.rotation.x = Math.PI / 2; });
  for (const dx of [-112, 32]) {                              // two fans under their grilles
    put(new T.CylinderGeometry(69, 69, 1.6, 56), 'black_plastic', X + dx, Y, top + .4, m => { m.rotation.x = Math.PI / 2; });
    put(new T.CylinderGeometry(21, 21, 3, 36), 'fan_rotor', X + dx, Y, top + 1.6, m => { m.rotation.x = Math.PI / 2; });
    for (let k = 0; k < 9; k++) put(new T.BoxGeometry(44, 13, 1.2), 'fan_rotor', X + dx + 43 * Math.cos(k * 2 * Math.PI / 9), Y + 43 * Math.sin(k * 2 * Math.PI / 9), top + 1.2, m => { m.rotation.z = k * 2 * Math.PI / 9 + .35; });
    for (const r of [30, 44, 58, 69]) put(new T.TorusGeometry(r, 1, 6, 56), 'anod_grey', X + dx, Y, top + 4.2);
    for (const a of [0, 1, 2]) put(new T.BoxGeometry(138, 1.6, 1.4), 'anod_grey', X + dx, Y, top + 4.2, m => { m.rotation.z = a * Math.PI / 3; });
  }
  put(new T.CylinderGeometry(11, 11, 6, 28), 'nickel', X + 158, Y, top + 2.5, m => { m.rotation.x = Math.PI / 2; });      // filling cap of the tank
  for (const s of [1, -1]) {
    const face = X + LONG / 2, py = Y + s * 27;
    put(new T.CylinderGeometry(8.5, 8.5, 18, 24), 'nickel', face + 9, py, port, lie);
    // tube, quick coupling 30 mm behind the head, tube down to the bench
    const c0 = ends - 30, c1 = c0 - 52, way = [V(c1 + 4, s * y, z), V(c1 - 14, s * y, z - .5), V(c1 - 32, s * y, z - 12), V(c1 - 38, s * 28.5, z - 44), V(face + 24, py, port + 24), V(face + 17, py, port + 4), V(face + 6, py, port)];
    put(new T.CylinderGeometry(4, 4, 34, 18), 'poly_black', ends - 14, s * y, z, lie);
    put(new T.CylinderGeometry(10.5, 10.5, 24, 28), 'black_plastic', c0 - 14, s * y, z, lie); put(new T.CylinderGeometry(8.6, 8.6, 20, 28), 'black_plastic', c0 - 36, s * y, z, lie);
    for (const x of [c0 + 1, c1 + 3]) put(new T.CylinderGeometry(6.8, 6.8, 9, 24), 'nickel', x, s * y, z, lie);
    const g = new T.TubeGeometry(new T.CatmullRomCurve3(way, false, 'centripetal'), 72, 4, 14, false); root.add(new T.Mesh(g, mat('poly_black')));
  }
  root.traverse(o => { if (o.isMesh) { o.castShadow = o.receiveShadow = true; o.userData = {ownGeometry: true, ownMaterial: true, noBox: true}; } });
  return refineAll(root);
}
