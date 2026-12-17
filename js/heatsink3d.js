/**
 * Procedural 3D models of the LED holder designs (holder.js), built from the
 * very numbers the thermal solver rasterises, in the LED bar frame (metres):
 * X along the line, Y across, Z up from the bar origin (flour plane - lift).
 *
 *  - integrated holder: two extruded half-blocks carrying the boards, slot
 *    wall, fins or pins, rear end plate (takes the hanger arm, 2 x M4) and
 *    front bridge (4 x M3 each), optional fan hood with two 30 mm fans per
 *    half tilted outward, or a drilled coolant channel with a front U-bend
 *    and rear push-in fittings for the remote cooler;
 *  - drawn comb: the GLB comb stays, only the fans are added per row.
 * Airflow and coolant are animated flow lines (moving light along smooth
 * streamlines), not particles. tick(dt) drives rotors and flow.
 */
import * as T from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import {BOARD, HOLDER, FAN, WATER, holderSection, finGeometry, rowPoint} from './holder.js';

const MM = .001;
const SPIN_HZ = 3.2;     // displayed rotor speed (a real 7500 rpm would strobe at 60 fps)

/* ------------------------------------------------------------------ */
/* Flow lines: tubes whose light runs along them (uv.x = arc length).  */
/* ------------------------------------------------------------------ */
const flowVertex = /* glsl */`
  attribute float seed;
  attribute float pulses;
  varying vec2 vUV;
  varying float vSeed;
  varying float vPulses;
  void main(){
    vUV = uv; vSeed = seed; vPulses = pulses;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
  }`;
const flowFragment = /* glsl */`
  uniform float time;
  uniform float speed;
  uniform vec3 tint;
  uniform float strength;
  varying vec2 vUV;
  varying float vSeed;
  varying float vPulses;
  void main(){
    // uv.x runs 0..1 along the tube; vPulses = its length / pulse spacing.
    float s = vUV.x * vPulses - time * speed + vSeed * 7.31;
    float pulse = pow(fract(s), 2.6);                 // bright head, soft tail
    float ends = smoothstep(0., .08, vUV.x) * (1. - smoothstep(.86, 1., vUV.x));
    float a = (.16 + .84 * pulse) * ends * strength;
    gl_FragColor = vec4(tint * (.55 + .9 * pulse), a);
  }`;
function flowMaterial(tint, {speed = .9, spacing = 6, strength = .85} = {}) {
  const m = new T.ShaderMaterial({
    uniforms: {time: {value: 0}, speed: {value: speed}, tint: {value: new T.Color(tint)},
      strength: {value: strength}},
    vertexShader: flowVertex, fragmentShader: flowFragment,
    transparent: true, depthWrite: false, blending: T.AdditiveBlending, toneMapped: false,
  });
  m.userData.spacingMM = spacing;     // distance between two light pulses
  return m;
}
let WITH_FLOW = true;   // off while measuring envelopes: the flow lines are not hardware
let HI_RES = false;
/** Merge one tube per polyline (points in metres) with a per-line random seed. */
function flowLines(lines, radius, material, name) {
  if (!WITH_FLOW) { const g = new T.Group(); g.name = name; return g; }
  const spacing = material.userData.spacingMM || 6;
  const geos = lines.map((pts, k) => {
    const curve = new T.CatmullRomCurve3(pts, false, 'centripetal');
    const g = new T.TubeGeometry(curve, Math.max(24, pts.length * 10), radius, 5, false);
    const n = g.attributes.position.count;
    g.setAttribute('seed', new T.BufferAttribute(new Float32Array(n).fill((k * .618034) % 1), 1));
    g.setAttribute('pulses', new T.BufferAttribute(new Float32Array(n).fill(Math.max(1, curve.getLength() / MM / spacing)), 1));
    g.deleteAttribute('normal');
    return g;
  });
  const merged = mergeGeometries(geos, false);
  for (const g of geos) g.dispose();
  const mesh = new T.Mesh(merged, material);
  mesh.name = name; mesh.frustumCulled = false; mesh.renderOrder = 7;
  return mesh;
}

/* ------------------------------------------------------------------ */
/* Small geometry helpers (mm inputs, metre outputs).                  */
/* ------------------------------------------------------------------ */
const v3 = (x, y, z) => new T.Vector3(x * MM, y * MM, z * MM);
function boxMM(x0, x1, y0, y1, z0, z1) {
  const g = new T.BoxGeometry(Math.abs(x1 - x0) * MM, Math.abs(y1 - y0) * MM, Math.abs(z1 - z0) * MM);
  g.translate((x0 + x1) / 2 * MM, (y0 + y1) / 2 * MM, (z0 + z1) / 2 * MM);
  return g;
}
function cylMM(r, len, axis, x, y, z, seg = 20) {
  const s = HI_RES ? Math.max(seg, Math.round(seg * 1.6)) : seg;
  const g = new T.CylinderGeometry(r * MM, r * MM, len * MM, s);
  if (axis === 'x') g.rotateZ(Math.PI / 2);
  if (axis === 'z') g.rotateX(Math.PI / 2);
  g.translate(x * MM, y * MM, z * MM);
  return g;
}
/** Extrude a (Y, Z) polygon in mm along X from x0 to x1. */
function extrudeYZ(pts, x0, x1) {
  const shape = new T.Shape(pts.map(([y, z]) => new T.Vector2(y * MM, z * MM)));
  const g = new T.ExtrudeGeometry(shape, {depth: (x1 - x0) * MM, bevelEnabled: false, curveSegments: 1});
  // shape x -> Y, shape y -> Z, extrusion z -> X
  g.applyMatrix4(new T.Matrix4().set(0, 0, 1, x0 * MM, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1));
  return g;
}
/** Mirror Y -> -Y and keep the faces pointing outward. */
function mirrorY(g) {
  const m = g.clone();
  m.applyMatrix4(new T.Matrix4().makeScale(1, -1, 1));
  if (m.index) {
    const ix = m.index.array;
    for (let i = 0; i < ix.length; i += 3) { const t = ix[i + 1]; ix[i + 1] = ix[i + 2]; ix[i + 2] = t; }
  } else {
    const p = m.attributes.position;
    for (let i = 0; i < p.count; i += 3) {
      for (const key of Object.keys(m.attributes)) {
        const a = m.attributes[key], s = a.itemSize;
        for (let c = 0; c < s; c++) { const t = a.array[(i + 1) * s + c]; a.array[(i + 1) * s + c] = a.array[(i + 2) * s + c]; a.array[(i + 2) * s + c] = t; }
      }
    }
  }
  return m;
}
function merge(parts, {both = false} = {}) {
  const list = [];
  for (const p of parts) {
    const g = p.index ? p.toNonIndexed() : p;
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
    list.push(g);
    if (both) list.push(mirrorY(g));
  }
  const merged = mergeGeometries(list, false);
  for (const g of list) g.dispose();
  for (const p of parts) p.dispose();
  merged.computeVertexNormals();
  return merged;
}
/** Socket-head cap screw, axis along +axisSign X, head on the face at x. */
function screwHeads(points, axis = 'x', r = 2.75, h = 3) {
  const out = [];
  for (const [x, y, z, s = 1] of points) {
    const g = cylMM(r, h, axis, axis === 'x' ? x + s * h / 2 : x, y, axis === 'z' ? z + s * h / 2 : z, 18);
    out.push(g);
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Fans                                                                 */
/* ------------------------------------------------------------------ */
function buildFan(mats, size = FAN.size_mm, depth = FAN.depth_mm, blades = FAN.blades) {
  const S = size, D = depth, R = S / 2 - S * .037, hub = .3 * S;
  const fan = new T.Group();
  fan.name = 'Fan_' + Math.round(S) + 'mm';
  const shape = new T.Shape(), r = S * .08, h = S / 2;
  shape.moveTo(-h + r, -h); shape.lineTo(h - r, -h); shape.quadraticCurveTo(h, -h, h, -h + r);
  shape.lineTo(h, h - r); shape.quadraticCurveTo(h, h, h - r, h); shape.lineTo(-h + r, h);
  shape.quadraticCurveTo(-h, h, -h, h - r); shape.lineTo(-h, -h + r); shape.quadraticCurveTo(-h, -h, -h + r, -h);
  const bore = new T.Path(); bore.absarc(0, 0, R, 0, Math.PI * 2, true); shape.holes.push(bore);
  for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    const hole = new T.Path(); hole.absarc(x * (h - S * .087), y * (h - S * .087), S * .037, 0, Math.PI * 2, true); shape.holes.push(hole);
  }
  const scale = MM;
  const frameGeo = new T.ExtrudeGeometry(shape, {depth: D, bevelEnabled: true, bevelSize: S * .008, bevelThickness: S * .008, bevelSegments: HI_RES ? 4 : 2, curveSegments: HI_RES ? 44 : 28});
  frameGeo.scale(scale, scale, scale);
  fan.add(new T.Mesh(frameGeo, mats.frame));
  for (let k = 0; k < 4; k++) {
    const strut = new T.Mesh(new T.BoxGeometry((R - hub + .6) * MM, S * .036 * MM, 1.2 * MM), mats.frame);
    const a = k * Math.PI / 2 + Math.PI / 4;
    strut.position.set(Math.cos(a) * (hub + R) / 2 * MM, Math.sin(a) * (hub + R) / 2 * MM, (D - .6) * MM);
    strut.rotation.z = a;
    fan.add(strut);
  }
  const rotor = new T.Group();
  rotor.name = 'Fan_Rotor';
  const hubMesh = new T.Mesh(new T.CylinderGeometry(hub * MM, hub * MM, (D - 2.2) * MM, HI_RES ? 44 : 28), mats.blade);
  hubMesh.rotation.x = Math.PI / 2; hubMesh.position.z = (D / 2 - .4) * MM;
  rotor.add(hubMesh);
  const cap = new T.Mesh(new T.CircleGeometry(hub * .78 * MM, HI_RES ? 44 : 28), mats.label);
  cap.position.z = .55 * MM; cap.rotation.y = Math.PI;
  rotor.add(cap);
  const k = S / 30;
  const blade = new T.Shape();
  blade.moveTo(hub - .4 * k, -1.6 * k);
  blade.bezierCurveTo(hub + 3 * k, -2.6 * k, R - 3 * k, -3.2 * k, R - .5 * k, -1.4 * k);
  blade.bezierCurveTo(R, .6 * k, R - 1.5 * k, 2.6 * k, R - 3.4 * k, 3.2 * k);
  blade.bezierCurveTo(hub + 3.5 * k, 3.6 * k, hub + 1 * k, 2.6 * k, hub - .4 * k, 1.8 * k);
  const bladeGeo = new T.ExtrudeGeometry(blade, {depth: .6 * k, bevelEnabled: false, curveSegments: 10});
  bladeGeo.translate(0, 0, -.3 * k);
  bladeGeo.scale(MM, MM, MM);
  for (let b = 0; b < blades; b++) {
    const pivot = new T.Group();
    pivot.rotation.z = b * Math.PI * 2 / blades;
    const m = new T.Mesh(bladeGeo, mats.blade);
    m.rotation.x = .5;
    m.position.z = (D / 2 - .3) * MM;
    pivot.add(m);
    rotor.add(pivot);
  }
  fan.add(rotor);
  const blur = new T.Mesh(new T.RingGeometry((hub + .2) * MM, (R - .3) * MM, 48, 1), mats.blur);
  blur.position.z = D / 2 * MM;
  fan.add(blur);
  for (const rr of [R * .55, R * .9]) {
    const ring = new T.Mesh(new T.TorusGeometry(rr * MM, .28 * k * MM, 6, 48), mats.guard);
    ring.position.z = (D + .9) * MM;
    fan.add(ring);
  }
  for (let w = 0; w < 4; w++) {
    const wire = new T.Mesh(new T.CylinderGeometry(.24 * k * MM, .24 * k * MM, 2 * R * .92 * MM, 6), mats.guard);
    wire.rotation.z = w * Math.PI / 4;
    wire.position.z = (D + .9) * MM;
    fan.add(wire);
  }
  fan.userData.rotor = rotor;
  return fan;
}

function makeMaterials(sinkMaterial) {
  return {
    sink: sinkMaterial || new T.MeshStandardMaterial({color: 0x23272f, metalness: .55, roughness: .42, name: 'Holder 6061 black anodised'}),
    plate: new T.MeshStandardMaterial({color: 0x2a2f38, metalness: .6, roughness: .38, name: 'Holder end plate'}),
    screw: new T.MeshStandardMaterial({color: 0xc9d2dc, metalness: .95, roughness: .22, name: 'Holder fastener'}),
    socket: new T.MeshStandardMaterial({color: 0x0d141c, metalness: .3, roughness: .6, name: 'Holder hex_socket'}),
    frame: new T.MeshStandardMaterial({color: 0x17191e, roughness: .62, metalness: .05, name: 'Fan frame PBT'}),
    blade: new T.MeshStandardMaterial({color: 0x101216, roughness: .48, metalness: .05, side: T.DoubleSide, name: 'Fan blades'}),
    label: new T.MeshStandardMaterial({color: 0xd6d9df, roughness: .5, metalness: 0, name: 'Fan label'}),
    guard: new T.MeshStandardMaterial({color: 0xb9c0c9, roughness: .25, metalness: .95, name: 'Fan guard'}),
    blur: new T.MeshBasicMaterial({color: 0x2b2f38, transparent: true, opacity: .32, depthWrite: false, side: T.DoubleSide, name: 'Fan blur'}),
    hood: new T.MeshStandardMaterial({color: 0x3a3f48, roughness: .5, metalness: .7, side: T.DoubleSide, name: 'Fan hood'}),
    brass: new T.MeshStandardMaterial({color: 0xb9c3cc, roughness: .28, metalness: .9, name: 'Push-in fitting'}),
    collet: new T.MeshStandardMaterial({color: 0x1f6fd1, roughness: .4, metalness: .1, name: 'Fitting collet'}),
    tubeBlue: new T.MeshPhysicalMaterial({color: 0x3f8dff, roughness: .25, metalness: 0, transparent: true, opacity: .55,
      depthWrite: false, name: 'PU hose supply'}),
    tubeRed: new T.MeshPhysicalMaterial({color: 0xff5a3d, roughness: .25, metalness: 0, transparent: true, opacity: .55,
      depthWrite: false, name: 'PU hose return'}),
    air: flowMaterial(0x8fe3ff, {speed: .85, spacing: 5}),
    coolant: flowMaterial(0x9fd0ff, {speed: .6, spacing: 9, strength: .9}),
  };
}

/* ------------------------------------------------------------------ */
/* Integrated holder                                                    */
/* ------------------------------------------------------------------ */
function buildMono(form, tm, mats, cooling) {
  const sec = holderSection(form, tm), e = sec.extent, fin = sec.fin;
  const L = form.L || HOLDER.L, E = HOLDER.END;
  const group = new T.Group();
  group.name = 'Custom_Holder_' + form.id;
  const body = [];
  for (const r of sec.regions) {
    if (r.kind === 'pcb') continue;
    if (r.kind === 'body') body.push(extrudeYZ(r.pts, -L / 2, L / 2));
  }
  if (fin?.type === 'xcut') {
    for (let k = 0; k < fin.n; k++) {
      const x = -L / 2 + fin.pitch * (k + .5);
      body.push(boxMM(x - fin.t / 2, x + fin.t / 2, e.ySlot + HOLDER.WALL - .01, e.yOut, e.zTop - .01, e.zTip));
    }
  } else if (fin?.type === 'pin') {
    const nx = Math.round(L / fin.pitchX);
    for (let a = 0; a < nx; a++) for (const c of fin.columns) {
      const x = -L / 2 + L / nx * (a + .5);
      const g = new T.CylinderGeometry(fin.d / 2 * MM, fin.d / 2 * 1.08 * MM, fin.h * MM, HI_RES ? 24 : 14, 1);
      g.rotateX(Math.PI / 2);
      g.translate(x * MM, c * MM, (e.zTop + fin.h / 2) * MM);
      body.push(g);
    }
  }
  const sink = new T.Mesh(merge(body, {both: true}), mats.sink);
  sink.name = 'Custom_Holder_HalfBlocks';
  sink.castShadow = sink.receiveShadow = true;
  group.add(sink);
  // Rear end plate (takes the hanger arm) and front bridge over the slot.
  const plates = [
    boxMM(-L / 2 - E, -L / 2, -e.yOut, e.yOut, 12, e.zTop),
    boxMM(L / 2, L / 2 + E, -e.yOut, e.yOut, Math.max(22.5, e.zFace + 2), e.zTop),   // clears the reflectors (top 21.8)
  ];
  const plate = new T.Mesh(merge(plates), mats.plate);
  plate.name = 'Custom_Holder_EndPlates';
  plate.castShadow = plate.receiveShadow = true;
  group.add(plate);
  // Fasteners: 4 x M3 per plate into the half-blocks, 2 x M4 into the hanger yoke.
  const yS = (e.yOut + e.ySlot) / 2 + 2, zA = e.zTop - 4, zB = Math.max(e.zFace + 3, (e.zTop + e.zFace) / 2 - 2);
  const m3 = [];
  for (const s of [-1, 1]) {
    for (const z of [zA, zB]) {
      m3.push([-L / 2 - E, s * yS, z, -1]);
      if (z === zA) m3.push([L / 2 + E, s * yS, z, 1]);
    }
    m3.push([L / 2 + E, s * (e.ySlot + 2.5), e.zTop - 3.5, 1]);
  }
  const heads = screwHeads(m3, 'x', 2.75, 3);
  // 2 x M4 down through the rear plate into the hanger yoke (arm end, Y +-10).
  const m4 = [[-L / 2 - E / 2, -7, e.zTop, 1], [-L / 2 - E / 2, 7, e.zTop, 1]];
  heads.push(...screwHeads(m4, 'z', 3.5, 4));
  const screws = new T.Mesh(merge(heads), mats.screw);
  screws.name = 'Custom_Holder_fastener';
  group.add(screws);
  const sockets = [];
  for (const [x, y, z, s] of m3) sockets.push(cylMM(1.25, .6, 'x', x + s * 3.05, y, z, 6));
  for (const [x, y, z] of m4) sockets.push(cylMM(1.5, .6, 'z', x, y, z + 4.05, 6));
  const sock = new T.Mesh(merge(sockets), mats.socket);
  sock.name = 'Custom_Holder_hex_socket';
  group.add(sock);
  const out = {group, rotors: [], flows: [], fittings: [], sec, span: 0};
  if (cooling === 'fan' && fin) (fin.type === 'long' ? addMonoFans : addSideFans)(out, sec, mats);
  if (cooling === 'water' && sec.channel) addWater(out, sec, mats);
  return out;
}

function addMonoFans(out, sec, mats) {
  const e = sec.extent, L = sec.form.L || HOLDER.L, y0 = e.ySlot + HOLDER.WALL, y1 = e.yOut;
  const zPlate = e.zTip + FAN.gap_mm, yc = (y0 + y1) / 2, tilt = FAN.tilt_deg * Math.PI / 180;
  const hood = [];
  for (const s of [-1, 1]) {
    // Hood plate over the fin field (two bores), closed at both line ends
    // and along the slot wall: air can only enter from the outer side.
    const shape = new T.Shape([[y0 - .5, -L / 2], [y1 + 1, -L / 2], [y1 + 1, L / 2], [y0 - .5, L / 2]].map(([a, b]) => new T.Vector2(a * MM, b * MM)));
    for (const x of [-L / 4, L / 4]) {
      const h = new T.Path(); h.absarc(yc * MM, x * MM, (FAN.size_mm / 2 - 1.1) * MM, 0, Math.PI * 2, true); shape.holes.push(h);
    }
    const g = new T.ExtrudeGeometry(shape, {depth: .8 * MM, bevelEnabled: false, curveSegments: 32});
    // shape x -> Y, shape y -> X, extrusion -> Z
    g.applyMatrix4(new T.Matrix4().set(0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 1, zPlate * MM, 0, 0, 0, 1));
    hood.push(s > 0 ? g : mirrorY(g));
    for (const x of [-L / 2 - .4, L / 2 + .4]) {
      const end = boxMM(x - .4, x + .4, y0 - .5, y1 + 1, e.zTop, zPlate + .8);
      hood.push(s > 0 ? end : mirrorY(end));
    }
  }
  const hoodMesh = new T.Mesh(merge(hood), mats.hood);
  hoodMesh.name = 'Custom_Fan_Hood';
  out.group.add(hoodMesh);
  const lines = [];
  for (const s of [-1, 1]) for (const x of [-L / 4, L / 4]) {
    const f = buildFan(mats);
    // Fan axis +z = exhaust: up, tilted outward (away from the camera slot).
    const axis = new T.Vector3(0, s * Math.sin(tilt), Math.cos(tilt));
    f.quaternion.setFromUnitVectors(new T.Vector3(0, 0, 1), axis);
    const base = new T.Vector3(x * MM, s * yc * MM, (zPlate + .8) * MM);
    // Lift the outer edge so the tilted frame clears the plate.
    f.position.copy(base).add(new T.Vector3(0, 0, (Math.sin(tilt) * FAN.size_mm / 2 + .2) * MM));   // on a wedge spacer
    out.group.add(f);
    out.rotors.push(f.userData.rotor);
    // Streamlines: outer side -> between the fins -> up through the fan -> away.
    for (let k = 0; k < 9; k++) {
      const r = (k * .6180339 + .13 + (s + 1) * .21 + (x > 0 ? .37 : 0)) % 1;
      const r2 = (k * .7548776 + .41) % 1;
      const xi = x + (r - .5) * 22, zi = sec.extent.zTop + 3 + r2 * (sec.fin.h - 6);
      const exit = base.clone().addScaledVector(axis, (FAN.depth_mm + 2) * MM).divideScalar(MM);
      const far = base.clone().addScaledVector(axis, 48 * MM).divideScalar(MM);
      const off = (r - .5) * 14;
      lines.push([
        v3(xi, s * (y1 + 16), zi - 2), v3(xi, s * (y1 + 3), zi), v3(xi * .7 + x * .3, s * (yc + 3 + r2 * 4), zi + 2),
        v3(x + off * .4, s * yc, zPlate - 2), v3(exit.x + off * .3, exit.y, exit.z),
        v3(far.x + off * .9, far.y + s * r2 * 4, far.z),
      ]);
    }
  }
  const flow = flowLines(lines, .2 * MM, mats.air, 'Custom_Airflow');
  out.group.add(flow);
  out.flows.push(mats.air);
}

/**
 * Fans flush on the outer face of the fin field (2 x 30 mm per side cover the
 * 60 x 30 mm face exactly), in extraction: air is drawn down into the open
 * tops of the fin channels, crosses them and leaves through the fans. Angled
 * louvres turn the exhaust 35 deg upward, away from the flour.
 */
function addSideFans(out, sec, mats) {
  const e = sec.extent, L = sec.form.L || HOLDER.L, h = sec.fin.h, zc = e.zTop + h / 2, y0 = e.ySlot + HOLDER.WALL;
  const slats = [], lines = [];
  const up = 35 * Math.PI / 180;
  for (const s of [-1, 1]) for (const x of [-L / 4, L / 4]) {
    const f = buildFan(mats);
    const axis = new T.Vector3(0, s, 0);
    f.quaternion.setFromUnitVectors(new T.Vector3(0, 0, 1), axis);
    f.position.set(x * MM, s * (e.yOut + .3) * MM, zc * MM);
    out.group.add(f);
    out.rotors.push(f.userData.rotor);
    // Louvre: 5 slats across the fan exit, tilted up and outward.
    for (let k = 0; k < 5; k++) {
      const g = new T.BoxGeometry(30 * MM, 7 * MM, .7 * MM);
      g.rotateX(s * up);                 // slats parallel to the exhaust, 35 deg up
      g.translate(x * MM, s * (e.yOut + FAN.depth_mm + 4.2) * MM, (zc - 12 + k * 6) * MM);
      slats.push(g);
    }
    for (let k = 0; k < 9; k++) {
      const r = (k * .6180339 + (s + 1) * .21 + (x > 0 ? .37 : 0)) % 1, r2 = (k * .7548776 + .41) % 1;
      const xi = x + (r - .5) * 24, yi = y0 + 2 + r2 * (e.yOut - y0 - 4), zi = e.zTip + 10;
      const zf = zc + (r2 - .5) * 16;
      lines.push([
        v3(xi, s * yi, zi), v3(xi * .9 + x * .1, s * yi, e.zTip - 3), v3(xi * .6 + x * .4, s * (yi + e.yOut) / 2, zf + 3),
        v3(x + (r - .5) * 10, s * (e.yOut + FAN.depth_mm + 4), zf), v3(x + (r - .5) * 14, s * (e.yOut + FAN.depth_mm + 20), zf + 16 * Math.tan(up) + 4),
        v3(x + (r - .5) * 20, s * (e.yOut + FAN.depth_mm + 46), zf + 42 * Math.tan(up) + 8),
      ]);
    }
  }
  const louvre = new T.Mesh(merge(slats), mats.hood);
  louvre.name = 'Custom_Fan_Louvre';
  out.group.add(louvre);
  const flow = flowLines(lines, .2 * MM, mats.air, 'Custom_Airflow');
  out.group.add(flow);
  out.flows.push(mats.air);
}

function addWater(out, sec, mats) {
  const c = sec.channel, L = sec.form.L || HOLDER.L, E = HOLDER.END;
  const parts = [], collets = [];
  // Rear push-in fittings (in on row A, out on row B), front U-bend between halves.
  for (const s of [-1, 1]) {
    const y = s * c.y;
    parts.push(cylMM(4.2, 5, 'x', -L / 2 - E - 2.5, y, c.z, 6));      // hex body
    parts.push(cylMM(3.4, 4, 'x', -L / 2 - E - 7, y, c.z, 20));
    collets.push(cylMM(3.6, 1.6, 'x', -L / 2 - E - 9.6, y, c.z, 20));
    parts.push(cylMM(3.6, 3, 'x', L / 2 + E + 1.5, y, c.z, 6));       // front fittings: the channel runs on
    collets.push(cylMM(3.3, 1.4, 'x', L / 2 + E + 3.7, y, c.z, 20));  // through the bridge (O-ring seals)
    out.fittings.push({pos: v3(-L / 2 - E - 10.5, y, c.z), dir: new T.Vector3(-1, 0, 0), supply: s > 0});
  }
  const fit = new T.Mesh(merge(parts), mats.brass);
  fit.name = 'Custom_Water_Fittings';
  out.group.add(fit);
  const col = new T.Mesh(merge(collets), mats.collet);
  col.name = 'Custom_Water_Collets';
  out.group.add(col);
  const zTop = sec.extent.zTop;
  const xb = L / 2 + E;
  const bend = [v3(xb + 4.4, c.y, c.z), v3(xb + 11, c.y, c.z + 2), v3(xb + 14, c.y * .45, zTop + 6),
    v3(xb + 14, -c.y * .45, zTop + 6), v3(xb + 11, -c.y, c.z + 2), v3(xb + 4.4, -c.y, c.z)];
  const curve = new T.CatmullRomCurve3(bend, false, 'centripetal');
  const hose = new T.Mesh(new T.TubeGeometry(curve, 48, 3 * MM, 14, false), mats.tubeBlue);
  hose.name = 'Custom_Water_UBend';
  hose.renderOrder = 6;
  out.group.add(hose);
  // Coolant: along the drilled channels (seen through the translucent bend).
  const inner = [bend];
  for (const s of [1, -1]) inner.push([v3(-L / 2 - E - 10, s * c.y, c.z), v3(0, s * c.y, c.z), v3(xb + 4, s * c.y, c.z)]);
  const flow = flowLines(inner, .9 * MM, mats.coolant, 'Custom_Coolant_Flow');
  out.group.add(flow);
  out.flows.push(mats.coolant);
}

/* ------------------------------------------------------------------ */
/* Drawn comb + fans (row frame)                                       */
/* ------------------------------------------------------------------ */
function rowMatrix(tm, side) {
  const F1x = tm.F1[0], F1z = tm.F1[1], [ax, az] = tm.a, [tx, tz] = tm.t;
  return new T.Matrix4().set(
    0, MM, 0, 0,
    side * tx * MM, 0, side * ax * MM, side * F1x * MM,
    tz * MM, 0, az * MM, F1z * MM,
    0, 0, 0, 1,
  );
}
function buildCombFans(form, tm, mats) {
  const group = new T.Group();
  group.name = 'Custom_Comb_Fans';
  const out = {group, rotors: [], flows: [], fittings: [], span: 0};
  const L = form.L, b0 = BOARD.u[0], b1 = BOARD.u[1], wTip = BOARD.w[0] - form.base.t - form.fin.h;
  const wPlate = wTip - FAN.gap_mm, uc = (b0 + b1) / 2, p0 = uc - FAN.size_mm / 2 - 1, p1 = uc + FAN.size_mm / 2 + 1;
  const lines = [];
  for (const side of [1, -1]) {
    const row = new T.Group();
    row.matrixAutoUpdate = false;
    row.matrix.copy(rowMatrix(tm, side));
    const shape = new T.Shape([[p0, -L / 2], [p1, -L / 2], [p1, L / 2], [p0, L / 2]].map(([a, b]) => new T.Vector2(a, b)));
    for (const y of [-L / 4, L / 4]) { const h = new T.Path(); h.absarc(uc, y, FAN.size_mm / 2 - 1.1, 0, Math.PI * 2, true); shape.holes.push(h); }
    const plate = new T.Mesh(new T.ExtrudeGeometry(shape, {depth: .8, bevelEnabled: false, curveSegments: 32}), mats.hood);
    // Local (u, y, w) in mm: the row matrix maps u -> across, y -> along the line, w -> optical axis.
    plate.geometry.applyMatrix4(new T.Matrix4().set(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, wPlate - .8, 0, 0, 0, 1));
    row.add(plate);
    for (const y of [-L / 4, L / 4]) {
      const f = buildFan(mats);
      f.scale.setScalar(1 / MM);           // fans are built in metres; the row frame is in mm
      f.rotation.x = Math.PI;
      f.position.set(uc, y, wPlate - .8);
      row.add(f);
      out.rotors.push(f.userData.rotor);
    }
    group.add(row);
    // Streamlines in the row frame, converted to bar metres.
    const M = rowMatrix(tm, side);
    for (let k = 0; k < 14; k++) {
      const r = (k * .6180339 + (side > 0 ? .1 : .55)) % 1, r2 = (k * .7548776 + .3) % 1;
      const y = (r - .5) * L * .9, fy = (y > 0 ? 1 : -1) * L / 4;
      const pts = [[b0 - 8, y, BOARD.w[0] - form.base.t - 4 - r2 * 20], [b0 - 1, y, BOARD.w[0] - form.base.t - 6 - r2 * 18],
        [uc, (y + fy) / 2, wPlate + 4], [uc + (r2 - .5) * 6, fy, wPlate - FAN.depth_mm - 2], [uc + (r2 - .5) * 16, fy + (r - .5) * 10, wPlate - 50]];
      lines.push(pts.map(([u, yy, w]) => new T.Vector3(u, yy, w).applyMatrix4(M)));
    }
  }
  group.add(flowLines(lines, .2 * MM, mats.air, 'Custom_Airflow'));
  out.flows.push(mats.air);
  return out;
}

/**
 * Holder assembly for one LED bar.
 *   form: holder.js entry, tm: preset.thermal_model (flour frame),
 *   cooling: 'passive' | 'fan' | 'water', liftMm: the optic's lift.
 * Returns {root, hasFans, hasWater, fittings (bar frame, m), tick, dispose}.
 */
export function createHeatsinkAssembly({form, tm, cooling = 'passive', liftMm = 0, sinkMaterial = null, flow = true, highRes = false}) {
  WITH_FLOW = flow;
  HI_RES = Boolean(highRes);
  const root = new T.Group();
  root.name = 'Custom_Heatsink_Assembly';
  root.userData.custom = true;
  const mats = makeMaterials(sinkMaterial);
  const local = {...tm, F1: [tm.F1[0], tm.F1[1] - liftMm]};   // bar frame = flour frame - lift
  const built = form.kind === 'mono' ? buildMono(form, local, mats, cooling)
    : cooling === 'fan' ? buildCombFans(form, local, mats) : {group: new T.Group(), rotors: [], flows: [], fittings: []};
  root.add(built.group);
  WITH_FLOW = true;
  HI_RES = false;
  let time = 0;
  function tick(dt) {
    time += dt;
    for (const r of built.rotors) r.rotation.z += dt * SPIN_HZ * Math.PI * 2;
    for (const m of built.flows) m.uniforms.time.value = time;
  }
  return {
    root, form, hasFans: built.rotors.length > 0, hasWater: built.fittings.length > 0, animated: built.rotors.length > 0 || built.flows.length > 0,
    fittings: built.fittings, tick,
    dispose() {
      root.traverse(o => { if (o.geometry) o.geometry.dispose(); });
      for (const m of Object.values(mats)) if (m !== sinkMaterial) m.dispose();
      root.removeFromParent();
    },
  };
}

/* ------------------------------------------------------------------ */
/* Remote liquid cooler and hoses (world frame, metres)                */
/* ------------------------------------------------------------------ */
/**
 * Remote cooler on the bench behind the gantry: 120 mm radiator, 120 mm fan
 * blowing away from the belt (-X), pump + reservoir, manifold. hoses():
 * routes supply / return PU hoses from each head's fittings (world points).
 */
export function createRemoteCooler({floorZ, back, outset, spacing}) {
  const mats = makeMaterials();
  const root = new T.Group();
  root.name = 'Remote_Cooler';
  const [ux, uy, uz] = WATER.unit_mm;
  const [cx, cy] = WATER.unit_pos_mm;
  const base = new T.Group();
  base.position.set(cx * MM, cy * MM, floorZ * MM);
  root.add(base);
  const shell = new T.MeshStandardMaterial({color: 0x222831, metalness: .55, roughness: .4, name: 'Cooler frame'});
  const core = new T.MeshStandardMaterial({color: 0x9aa6b3, metalness: .85, roughness: .32, name: 'Radiator core'});
  const parts = [boxMM(-ux / 2, ux / 2, -uy / 2, uy / 2, 0, 6), boxMM(-ux / 2, ux / 2, -uy / 2, -uy / 2 + 6, 6, uz),
    boxMM(-ux / 2, ux / 2, uy / 2 - 6, uy / 2, 6, uz), boxMM(-ux / 2, ux / 2, -uy / 2, uy / 2, uz - 6, uz)];
  const frame = new T.Mesh(merge(parts), shell);
  base.add(frame);
  // Radiator core: tubes + louvered fins (fine plates), 120 x 120 face, 27 mm deep.
  const fins = [];
  for (let k = 0; k < 40; k++) fins.push(boxMM(-2, 25, -60 + k * 3, -60 + k * 3 + .35, 14, 134));
  for (let k = 0; k < 12; k++) fins.push(boxMM(-2, 25, -60, 60, 16 + k * 10, 17.6 + k * 10));
  const rad = new T.Mesh(merge(fins), core);
  base.add(rad);
  const fan = buildFan(mats, 120, 25, 9);
  fan.rotation.y = -Math.PI / 2;           // exhaust towards -X, away from the belt
  fan.position.set(-3 * MM, 0, 74 * MM);
  base.add(fan);
  const pump = new T.Mesh(new T.CylinderGeometry(20 * MM, 20 * MM, 70 * MM, 28), new T.MeshPhysicalMaterial({
    color: 0x7fc7ff, transparent: true, opacity: .45, roughness: .1, depthWrite: false, name: 'Reservoir'}));
  pump.rotation.x = Math.PI / 2;
  pump.position.set(15 * MM, (uy / 2 + 26) * MM, 41 * MM);
  base.add(pump);
  const pumpBody = new T.Mesh(cylMM(16, 22, 'z', 15, uy / 2 + 26, 11, 24), shell);
  base.add(pumpBody);
  const manifold = new T.Mesh(merge([boxMM(26, 40, -40, 40, 18, 30), cylMM(3.4, 8, 'x', 44, -30, 24), cylMM(3.4, 8, 'x', 44, -10, 24),
    cylMM(3.4, 8, 'x', 44, 10, 24), cylMM(3.4, 8, 'x', 44, 30, 24)]), mats.brass);
  base.add(manifold);
  const airLines = [];
  for (let k = 0; k < 22; k++) {
    const a = k * 2.399963, r = 14 + (k % 7) * 6.5;
    const y = Math.cos(a) * r, z = 74 + Math.sin(a) * r;
    airLines.push([v3(cx + 40, cy + y * .9, floorZ + z), v3(cx + 10, cy + y, floorZ + z), v3(cx - 40, cy + y * 1.15, floorZ + z + 4),
      v3(cx - 120, cy + y * 1.5, floorZ + z + 14)]);
  }
  const air = flowLines(airLines, .55 * MM, mats.air, 'Cooler_Airflow');
  root.add(air);
  let hoses = null;
  const manifoldPorts = [-30, -10, 10, 30].map(y => v3(cx + 48, cy + y, floorZ + 24));
  function setHoses(heads) {
    if (hoses) { hoses.traverse(o => o.geometry?.dispose()); hoses.removeFromParent(); }
    hoses = new T.Group();
    hoses.name = 'Coolant_Hoses';
    const flowPaths = [];
    let port = 0;
    heads.forEach((fits, h) => fits.forEach(fit => {
      const p = fit.pos.clone(), q = manifoldPorts[Math.min(3, port++)];
      // Along the hanger arm, over the low gantry rail, down the post side to the bench.
      const xr = -(back + 22) * MM, zr = 44 * MM;
      const lane = p.y + (fit.supply ? 1 : -1) * 3 * MM;
      const path = [p, new T.Vector3(p.x - 12 * MM, p.y, p.z), new T.Vector3(-(back - 20) * MM, lane, zr * .8 + p.z * .2),
        new T.Vector3(xr, lane, zr), new T.Vector3(xr - 18 * MM, lane, (floorZ + 40) * MM),
        new T.Vector3(xr - 30 * MM, (lane + q.y) / 2, (floorZ + 14) * MM), new T.Vector3(q.x + 24 * MM, q.y, q.z), q];
      const curve = new T.CatmullRomCurve3(path, false, 'centripetal');
      const tube = new T.Mesh(new T.TubeGeometry(curve, 160, 3 * MM, 12, false), fit.supply ? mats.tubeBlue : mats.tubeRed);
      tube.renderOrder = 6;
      hoses.add(tube);
      flowPaths.push(fit.supply ? path.slice().reverse() : path);
    }));
    if (flowPaths.length) hoses.add(flowLines(flowPaths, .9 * MM, mats.coolant, 'Hose_Coolant_Flow'));
    root.add(hoses);
  }
  let time = 0;
  return {
    root, setHoses,
    tick(dt) {
      time += dt;
      fan.userData.rotor.rotation.z += dt * 1.6 * Math.PI * 2;
      mats.air.uniforms.time.value = time;
      mats.coolant.uniforms.time.value = time;
    },
    dispose() {
      root.traverse(o => o.geometry?.dispose());
      for (const m of Object.values(mats)) m.dispose();
      shell.dispose(); core.dispose();
      root.removeFromParent();
    },
  };
}
