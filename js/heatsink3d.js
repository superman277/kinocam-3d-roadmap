/**
 * Procedural 3D models of the heatsink forms (heatsinks.js) and of the ducted
 * fans, built in an LED bar's optical frame so they sit exactly on the drawn
 * MCPCB of both rows. Geometry is generated from the same numbers the thermal
 * solver uses. The fans pull air through the fins and blow it away from the
 * flour (along -w); tick(dt) spins the rotors and moves the exhaust particles.
 */
import * as T from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import {FAN, heatsinkGeometry} from './heatsinks.js';

const MM = .001;
const SPIN_HZ = 3.2;     // displayed rotor speed (a real 7500 rpm would strobe at 60 fps)

let roundSprite = null;
function sprite() {
  if (roundSprite) return roundSprite;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d'), r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  r.addColorStop(0, 'rgba(255,255,255,1)');
  r.addColorStop(.35, 'rgba(255,255,255,.55)');
  r.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = r;
  g.fillRect(0, 0, 64, 64);
  roundSprite = new T.CanvasTexture(c);
  roundSprite.colorSpace = T.SRGBColorSpace;
  return roundSprite;
}

/**
 * Local (u, y, w) in mm -> bar frame in metres for row side s = +1 / -1:
 * X = y, Y = s (F1x + u t_x + w a_x), Z = F1z + u t_z + w a_z.
 * The mirrored row has a negative determinant; three.js flips its winding.
 */
function rowMatrix(tm, side, liftMm) {
  const F1x = tm.F1[0], F1z = tm.F1[1] - liftMm, [ax, az] = tm.a, [tx, tz] = tm.t;
  return new T.Matrix4().set(
    0, MM, 0, 0,
    side * tx * MM, 0, side * ax * MM, side * F1x * MM,
    tz * MM, 0, az * MM, F1z * MM,
    0, 0, 0, 1,
  );
}

function box(u0, u1, y0, y1, w0, w1) {
  const g = new T.BoxGeometry(Math.abs(u1 - u0), Math.abs(y1 - y0), Math.abs(w1 - w0));
  g.translate((u0 + u1) / 2, (y0 + y1) / 2, (w0 + w1) / 2);
  return g;
}

/** Heatsink solid of one row in local mm (u, y, w). */
function heatsinkGeometryMesh(hs) {
  const g = heatsinkGeometry(hs), parts = [];
  parts.push(box(g.b0, g.b1, -g.L / 2, g.L / 2, g.wBase1, g.wBase0));
  if (hs.type === 'xcut') {
    for (let k = 0; k < hs.fin.n; k++) {
      const y = -g.L / 2 + g.pitchY * (k + .5);
      parts.push(box(g.b0 + .15, g.b1 - .15, y - hs.fin.t / 2, y + hs.fin.t / 2, g.wTip, g.wBase1 + .01));
    }
  } else if (hs.type === 'long') {
    for (let k = 0; k < hs.fin.n; k++) {
      const u = g.b0 + g.pitchU * (k + .5);
      parts.push(box(u - hs.fin.t / 2, u + hs.fin.t / 2, -g.L / 2 + .2, g.L / 2 - .2, g.wTip, g.wBase1 + .01));
    }
  } else {
    const pin = new T.CylinderGeometry(hs.fin.d / 2, hs.fin.d / 2 * 1.08, hs.fin.h, 16, 1);
    pin.rotateX(Math.PI / 2);                 // axis along w
    for (let i = 0; i < hs.fin.nu; i++) for (let j = 0; j < hs.fin.ny; j++) {
      const p = pin.clone();
      p.translate(g.b0 + g.pitchU * (i + .5), -g.L / 2 + g.pitchY * (j + .5), g.wBase1 - hs.fin.h / 2);
      parts.push(p);
    }
    pin.dispose();
  }
  const nonIndexed = parts.map(p => p.index ? p.toNonIndexed() : p);
  for (const p of nonIndexed) { p.deleteAttribute('uv'); }
  const merged = mergeGeometries(nonIndexed, false);
  for (const p of parts) p.dispose();
  for (const p of nonIndexed) p.dispose();
  merged.computeVertexNormals();
  return merged;
}

/** One 30 mm axial fan in local fan coordinates (axis +z = exhaust). */
function buildFan(mats) {
  const S = FAN.size_mm, D = FAN.depth_mm, R = S / 2 - 1.1, hub = .3 * S;
  const fan = new T.Group();
  fan.name = 'Fan_30mm';
  // Frame: rounded square with the venturi bore and four screw holes.
  const shape = new T.Shape(), r = 2.4, h = S / 2;
  shape.moveTo(-h + r, -h); shape.lineTo(h - r, -h); shape.quadraticCurveTo(h, -h, h, -h + r);
  shape.lineTo(h, h - r); shape.quadraticCurveTo(h, h, h - r, h); shape.lineTo(-h + r, h);
  shape.quadraticCurveTo(-h, h, -h, h - r); shape.lineTo(-h, -h + r); shape.quadraticCurveTo(-h, -h, -h + r, -h);
  const bore = new T.Path(); bore.absarc(0, 0, R, 0, Math.PI * 2, true); shape.holes.push(bore);
  for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    const hole = new T.Path(); hole.absarc(x * (h - 2.6), y * (h - 2.6), 1.1, 0, Math.PI * 2, true); shape.holes.push(hole);
  }
  const frame = new T.Mesh(new T.ExtrudeGeometry(shape, {depth: D, bevelEnabled: true, bevelSize: .25, bevelThickness: .25, bevelSegments: 2, curveSegments: 28}), mats.frame);
  frame.name = 'Fan_Frame';
  fan.add(frame);
  // Motor struts on the exhaust face.
  for (let k = 0; k < 4; k++) {
    const strut = new T.Mesh(new T.BoxGeometry(R - hub + .6, 1.1, 1.2), mats.frame);
    const a = k * Math.PI / 2 + Math.PI / 4;
    strut.position.set(Math.cos(a) * (hub + R) / 2, Math.sin(a) * (hub + R) / 2, D - .6);
    strut.rotation.z = a;
    strut.name = 'Fan_Strut';
    fan.add(strut);
  }
  // Rotor: hub + 7 pitched, swept blades.
  const rotor = new T.Group();
  rotor.name = 'Fan_Rotor';
  const hubMesh = new T.Mesh(new T.CylinderGeometry(hub, hub, D - 2.2, 28), mats.blade);
  hubMesh.rotation.x = Math.PI / 2; hubMesh.position.z = D / 2 - .4;
  rotor.add(hubMesh);
  const cap = new T.Mesh(new T.CircleGeometry(hub * .78, 28), mats.label);
  cap.position.z = .55; cap.rotation.y = Math.PI;
  rotor.add(cap);
  const blade = new T.Shape();
  blade.moveTo(hub - .4, -1.6);
  blade.bezierCurveTo(hub + 3, -2.6, R - 3, -3.2, R - .5, -1.4);
  blade.bezierCurveTo(R, .6, R - 1.5, 2.6, R - 3.4, 3.2);
  blade.bezierCurveTo(hub + 3.5, 3.6, hub + 1, 2.6, hub - .4, 1.8);
  const bladeGeo = new T.ExtrudeGeometry(blade, {depth: .6, bevelEnabled: false, curveSegments: 10});
  bladeGeo.translate(0, 0, -.3);
  for (let k = 0; k < FAN.blades; k++) {
    const pivot = new T.Group();
    pivot.rotation.z = k * Math.PI * 2 / FAN.blades;
    const b = new T.Mesh(bladeGeo, mats.blade);
    b.rotation.x = .5;                      // blade pitch
    b.position.z = D / 2 - .3;
    pivot.add(b);
    rotor.add(pivot);
  }
  fan.add(rotor);
  // Translucent disc that suggests the swept blade area at speed.
  const blur = new T.Mesh(new T.RingGeometry(hub + .2, R - .3, 48, 1), mats.blur);
  blur.position.z = D / 2;
  blur.name = 'Fan_Blur';
  fan.add(blur);
  // Wire guard on the exhaust side.
  for (const rr of [R * .55, R * .9]) {
    const ring = new T.Mesh(new T.TorusGeometry(rr, .28, 6, 48), mats.guard);
    ring.position.z = D + .9;
    fan.add(ring);
  }
  for (let k = 0; k < 4; k++) {
    const wire = new T.Mesh(new T.CylinderGeometry(.24, .24, 2 * R * .92, 6), mats.guard);
    wire.rotation.z = k * Math.PI / 4;
    wire.position.z = D + .9;
    fan.add(wire);
  }
  fan.userData.rotor = rotor;
  return fan;
}

/** Sheet-metal plenum from the fin tips to the fan plate, with the two bores. */
function buildHood(g, plateU0, plateU1, wPlate, mats) {
  const parts = new T.Group();
  parts.name = 'Fan_Hood';
  const L = g.L, t = .8;
  const shape = new T.Shape();
  shape.moveTo(plateU0, -L / 2); shape.lineTo(plateU1, -L / 2); shape.lineTo(plateU1, L / 2); shape.lineTo(plateU0, L / 2);
  const uc = (plateU0 + plateU1) / 2;
  for (const y of [-L / 4, L / 4]) {
    const hole = new T.Path(); hole.absarc(uc, y, FAN.size_mm / 2 - 1.1, 0, Math.PI * 2, true); shape.holes.push(hole);
  }
  const plate = new T.Mesh(new T.ExtrudeGeometry(shape, {depth: t, bevelEnabled: false, curveSegments: 32}), mats.hood);
  plate.position.z = wPlate - t;          // plate normal along w
  plate.name = 'Fan_Hood_Plate';
  parts.add(plate);
  // Skirt from the fin-tip footprint to the plate (four trapezoids).
  const a = [[g.b0, -L / 2], [g.b1, -L / 2], [g.b1, L / 2], [g.b0, L / 2]];
  const b = [[plateU0, -L / 2], [plateU1, -L / 2], [plateU1, L / 2], [plateU0, L / 2]];
  const pos = [];
  for (let k = 0; k < 4; k++) {
    const k2 = (k + 1) % 4;
    const p0 = [...a[k], g.wTip], p1 = [...a[k2], g.wTip], p2 = [...b[k2], wPlate], p3 = [...b[k], wPlate];
    pos.push(...p0, ...p1, ...p2, ...p0, ...p2, ...p3);
  }
  const skirtGeo = new T.BufferGeometry();
  skirtGeo.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
  skirtGeo.computeVertexNormals();
  const skirt = new T.Mesh(skirtGeo, mats.hoodSkirt);
  skirt.name = 'Fan_Hood_Skirt';
  parts.add(skirt);
  return parts;
}

/**
 * Heatsinks (and fans) for both rows of one LED bar.
 *   design: heatsinks.js entry, tm: preset.thermal_model, fan: boolean,
 *   liftMm: the optic's lift (tm.F1 is in the flour frame).
 */
export function createHeatsinkAssembly({design, tm, fan = false, liftMm = 0, sinkMaterial = null}) {
  const root = new T.Group();
  root.name = 'Custom_Heatsink_Assembly';
  root.userData.custom = true;
  const mats = {
    sink: sinkMaterial || new T.MeshStandardMaterial({color: 0x23272f, metalness: .55, roughness: .42, name: 'Custom heatsink'}),
    frame: new T.MeshStandardMaterial({color: 0x17191e, roughness: .62, metalness: .05, name: 'Fan frame PBT'}),
    blade: new T.MeshStandardMaterial({color: 0x101216, roughness: .48, metalness: .05, side: T.DoubleSide, name: 'Fan blades'}),
    label: new T.MeshStandardMaterial({color: 0xd6d9df, roughness: .5, metalness: 0, name: 'Fan label'}),
    guard: new T.MeshStandardMaterial({color: 0xb9c0c9, roughness: .25, metalness: .95, name: 'Fan guard'}),
    blur: new T.MeshBasicMaterial({color: 0x2b2f38, transparent: true, opacity: .32, depthWrite: false, side: T.DoubleSide, name: 'Fan blur'}),
    hood: new T.MeshStandardMaterial({color: 0x3a3f48, roughness: .5, metalness: .7, name: 'Fan hood'}),
    hoodSkirt: new T.MeshStandardMaterial({color: 0x3a3f48, roughness: .5, metalness: .7, side: T.DoubleSide, name: 'Fan hood skirt'}),
  };
  const g = heatsinkGeometry(design);
  const sinkGeo = design.glb ? null : heatsinkGeometryMesh(design);
  const rotors = [], flows = [];
  for (const side of [1, -1]) {
    const row = new T.Group();
    row.name = 'Custom_Heatsink_Row' + (side > 0 ? 'A' : 'B');
    row.matrixAutoUpdate = false;
    row.matrix.copy(rowMatrix(tm, side, liftMm));
    if (sinkGeo) {
      const mesh = new T.Mesh(sinkGeo, mats.sink);
      mesh.name = 'Custom_Heatsink_' + design.id;
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.userData.custom = true;
      row.add(mesh);
    }
    if (fan) {
      const plateU0 = Math.min(g.b0, (g.b0 + g.b1) / 2 - FAN.size_mm / 2 - 1);
      const plateU1 = Math.max(g.b1, (g.b0 + g.b1) / 2 + FAN.size_mm / 2 + 1);
      const wPlate = g.wTip - FAN.gap_mm;
      const unit = new T.Group();
      unit.add(buildHood(g, plateU0, plateU1, wPlate, mats));
      const uc = (plateU0 + plateU1) / 2;
      for (const y of [-g.L / 4, g.L / 4]) {
        const f = buildFan(mats);
        // Fan axis +z must point along -w (away from the flour).
        f.rotation.x = Math.PI;
        f.position.set(uc, y, wPlate - .8);
        unit.add(f);
        rotors.push(f.userData.rotor);
      }
      // Exhaust particles: in through the fin field, out through the fans.
      const n = 90, pos = new Float32Array(n * 3), col = new Float32Array(n * 3);
      const seeds = Array.from({length: n}, (_, i) => ({phase: i / n, ...spawn(g)}));
      const geo = new T.BufferGeometry();
      geo.setAttribute('position', new T.BufferAttribute(pos, 3).setUsage(T.DynamicDrawUsage));
      geo.setAttribute('color', new T.BufferAttribute(col, 3).setUsage(T.DynamicDrawUsage));
      const pts = new T.Points(geo, new T.PointsMaterial({size: 1.7 * MM, map: sprite(), vertexColors: true, transparent: true,
        depthWrite: false, blending: T.AdditiveBlending, sizeAttenuation: true, toneMapped: false}));
      pts.name = 'Fan_Airflow';
      pts.frustumCulled = false;
      unit.add(pts);
      flows.push({geo, seeds, g, uc, wPlate});
      row.add(unit);
    }
    root.add(row);
  }
  function spawn(geom) {
    const side = Math.random();
    const u = side < .5 ? (Math.random() < .5 ? geom.b0 - 3 : geom.b1 + 3) : geom.b0 + Math.random() * geom.width;
    const y = side < .5 ? (Math.random() - .5) * geom.L : (Math.random() < .5 ? -1 : 1) * (geom.L / 2 + 3);
    const w = geom.wBase1 - Math.random() * (geom.wBase1 - geom.wTip) * .8;
    return {u, y, w, fy: (Math.random() < .5 ? -1 : 1) * geom.L / 4 + (Math.random() - .5) * 18, du: (Math.random() - .5) * 18};
  }
  const tint = new T.Color(0x8fe3ff);
  function tick(dt) {
    for (const r of rotors) r.rotation.z += dt * SPIN_HZ * Math.PI * 2;
    for (const f of flows) {
      const pos = f.geo.attributes.position.array, col = f.geo.attributes.color.array;
      f.seeds.forEach((s, i) => {
        s.phase += dt * .42;
        if (s.phase >= 1) Object.assign(s, {phase: s.phase - 1}, spawn(f.g));
        const p = s.phase;
        let u, y, w;
        if (p < .5) {           // drawn in between the fins towards the fan bore
          const e = p / .5, k = e * e * (3 - 2 * e);
          u = s.u + (f.uc + s.du * .3 - s.u) * k;
          y = s.y + (s.fy - s.y) * k;
          w = s.w + (f.wPlate - s.w) * e;
        } else {                // exhausted away from the flour
          const e = (p - .5) / .5;
          u = f.uc + s.du * (.3 + e * .9);
          y = s.fy + (s.fy > 0 ? 1 : -1) * e * 6;
          w = f.wPlate - FAN.depth_mm * 1.2 - e * 46;
        }
        pos[3 * i] = u; pos[3 * i + 1] = y; pos[3 * i + 2] = w;
        const a = Math.sin(Math.PI * p) ** .7 * .9;
        col[3 * i] = tint.r * a; col[3 * i + 1] = tint.g * a; col[3 * i + 2] = tint.b * a;
      });
      f.geo.attributes.position.needsUpdate = true;
      f.geo.attributes.color.needsUpdate = true;
    }
  }
  tick(0);
  return {
    root, hasFans: fan, design,
    tick,
    dispose() {
      root.traverse(o => { if (o.geometry) o.geometry.dispose(); });
      for (const m of Object.values(mats)) if (m !== sinkMaterial) m.dispose();
      root.removeFromParent();
    },
  };
}
