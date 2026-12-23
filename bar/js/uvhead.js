/**
 * Line head of both stations: the 3D model for the Lighting Lab, the Thermal tab and the machine view.
 * Head frame in mm: X along the light line, Y along the belt, Z up, origin on the mean flour under the camera.
 * Bar P sits on +Y, bar N on -Y. Both glass drawers slide out to +X. Shapes: assets/uvhead, and uvhead-fan,
 * uvhead-box and uvhead-water for the heads with fans, without fan and with water (all exported from the CAD).
 */
import * as T from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {refine} from '../../js/finishes.js';
import {HEAD_ASSETS} from './uvhead_optics.js';

const at = (file, kind = 'rodlens') => new URL('../assets/' + HEAD_ASSETS[kind] + '/' + file + '?v=box1', import.meta.url).href;
const RAD = Math.PI / 180;
/** Unit vectors of a bar in the head frame: along its light and across it. */
function axes(tilt) { const S = Math.sin(tilt * RAD), C = Math.cos(tilt * RAD); return {S, C, LIGHT: {P: [0, -S, -C], N: [0, S, -C]}, ACROSS: {P: [0, C, -S], N: [0, C, S]}}; }

// colour, metalness, roughness, extras. The real parts are black anodised; here they are a little lighter to stay readable.
const LOOK = {
  anod_black: [0x68707e, .30, .46], anod_black2: [0x8b95a5, .32, .42], anod_grey: [0xc3cad5, .35, .38], sheet_black: [0x555c69, .28, .52],
  mirror: [0xe3e9f2, .55, .16], steel: [0xccd2da, .70, .28], stainless: [0xd3d8df, .70, .32], nickel: [0xcbc4b2, .70, .28], steel_black: [0x4a515d, .35, .46],
  pcb: [0xd59a70, .55, .36], graphite: [0x33373f, .20, .58], silicone: [0xd2553a, 0, .55], white_plastic: [0xe7e8e6, 0, .42], white_plastic2: [0xd6d8d8, 0, .36],
  black_plastic: [0x22252b, 0, .45], gold: [0xe8bd62, .9, .25], tin: [0xc4c8cd, .85, .32], ceramic: [0xf1efe4, 0, .5], thermostat: [0x2f55c8, .1, .42],
  alu: [0xd5dae1, .62, .34], fan_black: [0x3d424c, .12, .55], fan_rotor: [0x525966, .12, .45], filter_mat: [0xeae5d6, 0, .92], poly_black: [0x2c3037, 0, .48],
  violet: [0x8559ee, .28, .38], ember: [0xd9552f, .28, .38], led_chip: [0xcbb8ff, .1, .4], nir_chip: [0xffd2bd, .1, .4], mask: [0x1c1e22, .05, .5],
  quartz: [0xcfeaff, .05, .06, .30], bk7: [0xbfe6ff, .05, .06, .34], zwb2: [0x3f1aa6, .05, .10, .78], led_glass: [0xe9f0ff, 0, .05, .22], nir_glass: [0xfff0ea, 0, .05, .22],
};
/** What is different at the NIR station: the LEDs and an orange front instead of the violet one. There is no filter in the drawer and no print of the UV version on the boards. */
const AT_NIR = {violet: 'ember', led_chip: 'nir_chip', led_glass: 'nir_glass'}, NIR_LED = 'NIR LED, 980 nm, type still open';
const isGlass = key => LOOK[key]?.length > 3;

const library = new Map();
/** kind: 'rodbox' for the standard head without fan, 'rodlens' with heatsinks, 'rodfan' with fans, 'rodwater' water-cooled. Each is loaded when it is first asked for. */
export function getUvHead(kind = 'rodlens') {
  if (!library.has(kind)) library.set(kind, Promise.all([
    new GLTFLoader().loadAsync(at('uvhead.glb', kind)),
    fetch(at('uvhead.json', kind)).then(r => { if (!r.ok) throw Error('UV head model missing'); return r.json(); }),
  ]).then(([glb, data]) => makeLibrary(glb.scene, data)).catch(e => { library.delete(kind); throw e; }));
  return library.get(kind);
}

function makeLibrary(root, data) {
  const {L: HEAD_L, tilt: HEAD_TILT} = data.geo, {S, C, LIGHT, ACROSS} = axes(HEAD_TILT);
  // the file holds small integers: back to millimetres, once
  const raw = [];
  root.updateMatrixWorld(true);
  root.traverse(o => {
    if (!o.isMesh) return;
    let p = o; while (!/^\d+_/.test(p.name)) p = p.parent;
    const pos = o.geometry.attributes.position, nor = o.geometry.attributes.normal, n = pos.count;
    const P = new Float32Array(3 * n), N = new Float32Array(3 * n), v = new T.Vector3();
    for (let i = 0; i < n; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld).toArray(P, 3 * i);
      v.fromBufferAttribute(nor, i).normalize().toArray(N, 3 * i);
    }
    raw[parseInt(p.name)] = {P, N, I: o.geometry.index.array};
    o.geometry.dispose();
  });

  function merge(list) {
    let nv = 0, ni = 0;
    for (const [i] of list) { nv += raw[i].P.length / 3; ni += raw[i].I.length; }
    const P = new Float32Array(3 * nv), N = new Float32Array(3 * nv), I = nv < 65536 ? new Uint16Array(ni) : new Uint32Array(ni), v = new T.Vector3();
    let a = 0, b = 0;
    for (const [i, m] of list) {
      const s = raw[i], n = s.P.length / 3, q = new T.Matrix3().setFromMatrix4(m);
      for (let k = 0; k < n; k++) {
        v.fromArray(s.P, 3 * k).applyMatrix4(m).toArray(P, 3 * (a + k));
        v.fromArray(s.N, 3 * k).applyMatrix3(q).toArray(N, 3 * (a + k));
      }
      for (let k = 0; k < s.I.length; k++) I[b + k] = s.I[k] + a;
      a += n; b += s.I.length;
    }
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.BufferAttribute(P, 3));
    g.setAttribute('normal', new T.BufferAttribute(N, 3));
    g.setIndex(new T.BufferAttribute(I, 1));
    g.computeBoundingBox(); g.computeBoundingSphere();
    return g;
  }

  const one = new T.Vector3(1, 1, 1), units = new Map();
  for (const it of data.items) {
    const m = new T.Matrix4().compose(new T.Vector3(...it.t), new T.Quaternion(...it.q), one);
    // screws of the two end plates move apart in the exploded view: one unit per side
    const name = /^mirror_screws_/.test(it.n) ? it.n + (it.t[0] > 0 ? '_f' : '_r') : it.n;
    if (!units.has(name)) units.set(name, {name, part: it.p, group: it.g, mat: /^front_[PN]$/.test(it.n) ? 'violet' : it.m, solids: []});
    units.get(name).solids.push([it.i, m]);
  }
  for (const u of units.values()) { u.geo = merge(u.solids); delete u.solids; finish(u); }
  function finish(u) {
    u.bar = /_P(_[fr])?$/.test(u.name) ? 'P' : /_N(_[fr])?$/.test(u.name) ? 'N' : '';
    u.label = data.label[u.part] || u.part;
    u.drawer = u.group.startsWith('drawer_') ? u.bar : '';
    u.explode = spread(u, LIGHT, ACROSS, data.geo.sink.kind);
  }

  const twins = new Map();
  /** A part as it is at the NIR station. */
  function atNir(u) {
    if (!AT_NIR[u.mat] && u.part !== 'E2') return u;
    if (!twins.has(u)) twins.set(u, {...u, mat: AT_NIR[u.mat] ?? u.mat, label: u.part === 'E2' ? NIR_LED : u.label});
    return twins.get(u);
  }

  /** Bar frame of the CAD (x, u, t = -w) to the head frame. */
  const barFrame = bar => new T.Matrix4().makeTranslation(0, (bar === 'P' ? 1 : -1) * HEAD_L * S, HEAD_L * C)
    .multiply(new T.Matrix4().makeRotationX((bar === 'P' ? -1 : 1) * HEAD_TILT * RAD));

  // LEDs: 4 to 8 per bar, every second one turned (cut corner = minus = white bar on the board)
  const ledSets = new Map();
  function leds(n) {
    if (ledSets.has(n)) return ledSets.get(n);
    const half = Math.ceil(n / 2), pitch = 50.5 / n, out = [];
    const anode = Array.from({length: n}, (_, i) => i < half ? (i % 2 ? 1 : -1) : ((i - half) % 2 ? -1 : 1));
    for (const bar of ['P', 'N']) {
      const base = barFrame(bar);
      const places = anode.map((a, i) => base.clone().multiply(new T.Matrix4().makeTranslation((i - (n - 1) / 2) * pitch, 0, .68))
        .multiply(new T.Matrix4().makeRotationX(Math.PI)).multiply(new T.Matrix4().makeRotationZ((a > 0 ? -90 : 90) * RAD)));
      for (const [kind, mat] of [['body', 'ceramic'], ['glass', 'led_glass'], ['chip', 'led_chip']]) {
        const u = {name: 'led_' + kind + '_' + bar, part: 'E2', group: 'board_' + bar, mat, geo: merge(places.map(m => [data.led[kind], m]))};
        finish(u); out.push(u);
      }
    }
    ledSets.set(n, out);
    return out;
  }

  // printed side of the LED board: the face towards the light, with the artwork of the real board (n = 0: plain black)
  const prints = new Map(), textures = new Map(), [x0, x1, hw] = data.geo.pcb;
  function boardPrint(n) {
    if (prints.has(n)) return prints.get(n);
    if (n && !textures.has(n)) {
      const t = new T.TextureLoader().load(at('board' + n + '.webp'), () => onTexture.forEach(f => f()));
      t.colorSpace = T.SRGBColorSpace; t.anisotropy = 8; textures.set(n, t);
    }
    const out = [];
    for (const bar of ['P', 'N']) {
      const g = units.get('pcb_' + bar).geo, inv = barFrame(bar).invert(), P = [], N = [], U = [], v = new T.Vector3(), q = new T.Vector3(), l = new T.Vector3(...LIGHT[bar]);
      const p = g.attributes.position, nn = g.attributes.normal, I = g.index.array;
      for (let k = 0; k < I.length; k += 3) {
        q.fromBufferAttribute(nn, I[k]); if (q.dot(l) < .99) continue;
        for (let j = 0; j < 3; j++) {
          v.fromBufferAttribute(p, I[k + j]).addScaledVector(l, .012); P.push(v.x, v.y, v.z); N.push(l.x, l.y, l.z);
          v.applyMatrix4(inv); U.push((v.x - x0) / (x1 - x0), (hw - v.y) / (2 * hw));
        }
      }
      const geo = new T.BufferGeometry();
      geo.setAttribute('position', new T.Float32BufferAttribute(P, 3)); geo.setAttribute('normal', new T.Float32BufferAttribute(N, 3)); geo.setAttribute('uv', new T.Float32BufferAttribute(U, 2));
      geo.computeBoundingBox(); geo.computeBoundingSphere();
      const u = {name: 'pcb_print_' + bar, part: 'E1', group: 'board_' + bar, mat: n ? 'print' + n : 'mask', geo};
      finish(u); out.push(u);
    }
    prints.set(n, out);
    return out;
  }
  const onTexture = new Set();

  function material(key) {
    if (key.startsWith('print')) return new T.MeshStandardMaterial({name: key, map: textures.get(+key.slice(5)), roughness: .5, metalness: .08});
    const [color, metalness, roughness, opacity] = LOOK[key] || [0x888888, .2, .5];
    const m = new T.MeshStandardMaterial({name: key, color, metalness, roughness});
    if (opacity) Object.assign(m, {transparent: true, opacity, depthWrite: false, side: T.DoubleSide, envMapIntensity: 1.6});
    if (key === 'led_chip' || key === 'nir_chip') { m.emissive.set(key === 'led_chip' ? 0x9a66ff : 0xff4a1e); m.emissiveIntensity = 2.2; }
    if (key === 'led_glass' || key === 'nir_glass') { m.emissive.set(key === 'led_glass' ? 0x7d4dff : 0xff5a2c); m.emissiveIntensity = .5; }
    return refine(m);                                       // the finish of the real part (js/finishes.js)
  }

  /** All parts for n LEDs per bar at a station (led: 'nichia' or 'nir'). */
  function list(n, led) {
    const nir = led === 'nir', all = [...[...units.values()].filter(u => !u.name.startsWith('led_')), ...leds(n), ...boardPrint(nir ? 0 : n)];
    return nir ? all.filter(u => !u.name.startsWith('filter_')).map(atNir) : all;
  }

  /**
   * One mesh per part, in the assembled position. Every mesh knows its label, bar, drawer and the way it moves apart.
   * filter(unit) picks the parts.
   */
  function build(n, led, filter = () => true) {
    const group = new T.Group(); group.name = 'UV_line_head';
    for (const u of list(n, led)) {
      if (!filter(u)) continue;
      const m = new T.Mesh(u.geo, material(u.mat));
      m.name = u.name; m.userData = {unit: u, label: u.label, bar: u.bar, drawer: u.drawer, glass: isGlass(u.mat), ownMaterial: true};
      m.castShadow = !m.userData.glass; m.receiveShadow = true;
      if (m.userData.glass) m.renderOrder = 2;
      group.add(m);
    }
    return group;
  }

  /** Few meshes, one per material: for the machine view. */
  function buildMerged(n, led, filter = () => true) {
    const group = new T.Group(), by = new Map(); group.name = 'UV_line_head';
    for (const u of list(n, led)) if (filter(u)) { if (!by.has(u.mat)) by.set(u.mat, []); by.get(u.mat).push(u.geo); }
    for (const [key, geos] of by) {
      const m = new T.Mesh(/^(print|mask)/.test(key) ? joinPrint(geos) : join(geos), material(key));
      m.name = 'uvhead_' + key; m.userData.ownGeometry = m.userData.ownMaterial = true;
      m.castShadow = !isGlass(key); m.receiveShadow = true; if (isGlass(key)) m.renderOrder = 2;
      group.add(m);
    }
    return group;
  }
  function join(geos) {
    let nv = 0, ni = 0; for (const g of geos) { nv += g.attributes.position.count; ni += g.index.count; }
    const P = new Float32Array(3 * nv), N = new Float32Array(3 * nv), I = new Uint32Array(ni); let a = 0, b = 0;
    for (const g of geos) { P.set(g.attributes.position.array, 3 * a); N.set(g.attributes.normal.array, 3 * a); const s = g.index.array; for (let k = 0; k < s.length; k++) I[b + k] = s[k] + a; a += g.attributes.position.count; b += s.length; }
    const g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(P, 3)); g.setAttribute('normal', new T.BufferAttribute(N, 3)); g.setIndex(new T.BufferAttribute(I, 1)); return g;
  }
  function joinPrint(geos) {
    const g = new T.BufferGeometry();
    for (const k of ['position', 'normal', 'uv']) { const s = geos[0].attributes[k].itemSize; g.setAttribute(k, new T.Float32BufferAttribute(geos.flatMap(q => [...q.attributes[k].array]), s)); }
    return g;
  }

  return {data, geo: data.geo, units, list, build, buildMerged, join, material, barFrame, onTexture};
}

/** Direction (mm at full spread) in which a part of bar P leaves the assembly. Parts of the housing return null: they fade out. */
function spread(u, LIGHT, ACROSS, kind) {
  const n = u.name.replace(/_[PN](_[fr])?$/, ''), bar = u.bar, fan = kind === 'tube';
  if (kind === 'hood' && /^hood/.test(n)) return new T.Vector3(0, 0, {hood: 116, hood_screws: 138, hoodpad: 46}[n]);          // the hood of both bars lifts off
  if (!bar) return null;
  if (kind === 'water') { const x = {fit: -26, fit_ring: -26, hose: -52, elbow: 34, elbow_ring: 34}[n]; if (x) return new T.Vector3(x, 0, 0); }
  const l = LIGHT[bar], a = ACROSS[bar], y = bar === 'P' ? 1 : -1, go = (d, x = 0, c = 0) => new T.Vector3(x, l[1] * d + a[1] * c, l[2] * d + a[2] * c), DRAWER = 78;
  if (fan && u.group !== 'mount') { const v = coolerSpread(n, y); if (v) return v; }
  switch (n) {
    case 'sink': return new T.Vector3(0, 74 * y, 26);
    case 'sinkpad': return new T.Vector3(0, 40 * y, 14);
    case 'sink_screws': return new T.Vector3(0, -40 * y, 14);
    case 'thermostats': case 'ntc': return new T.Vector3(0, 0, kind === 'hood' ? 22 : 40);
    case 'clip': return new T.Vector3(0, 0, kind === 'hood' ? 28 : 50);
    case 'clip_screw': return new T.Vector3(0, 0, kind === 'hood' ? 33 : 62);
    case 'carrier': return new T.Vector3(0, 0, 0);
    case 'pad': return go(10);
    case 'pcb': case 'pcb_print': case 'led_body': case 'led_glass': case 'led_chip': case 'term': case 'term_btn': case 'term_pin': return go(24);
    case 'pcb_screws': return go(42);
    case 'rod': return go(66);
    case 'cord_a': return go(DRAWER - 6, 0, 13);
    case 'cord_b': return go(DRAWER - 6, 0, -13);
    case 'rail_a': return go(DRAWER, 0, 20);
    case 'rail_b': return go(DRAWER, 0, -20);
    case 'filter': return go(DRAWER + 24);
    case 'lens_a': return go(DRAWER + 40, 3);
    case 'lens_b': return go(DRAWER + 40, -3);
    case 'mirror_front': return go(DRAWER, 24);
    case 'mirror_rear': return go(DRAWER, -24);
    case 'mirror_screws': return go(DRAWER, u.name.endsWith('_f') ? 36 : -38);
    case 'standoffs': return go(DRAWER, 42);
    case 'front': case 'magnets': return go(DRAWER, 60);
    case 'front_screws': return go(DRAWER, 72);
    case 'thumb': return go(DRAWER, 82);
    default: return null;
  }
}

/** The cooler with fan comes apart along its air: fan and intake to +X, outlet to -X, the tube to the side. */
function coolerSpread(n, y) {
  const x = {sink: 0, fan: 26, rotor: 26, boxin_screws: 35, boxin_rear: 39, boxin_back: 44, m8: 44, boxin_posts: 58, boxin_frame: 62, boxin_mat: 92, boxin_grille: 108, boxin_lids: 120,
    boxout_screws: -14, boxout_rear: -15, boxout_back: -20, boxout_posts: -34, boxout_frame: -38, boxout_mat: -68, boxout_grille: -84, boxout_lids: -96}[n];
  return n === 'sinkpad' ? new T.Vector3(0, 24 * y, 4) : x === undefined ? null : new T.Vector3(x, 48 * y, 8);
}

/** Parts taken away in the open close-up: everything in front of the glass, seen from the drawer side. */
export const isFront = u => /^(side_R|side_screws_R|reed_|front_|front_screws_|thumb_|standoffs_|magnets_|mirror_front_|fan_|rotor_|boxin_|m8_|elbow_|jumper)/.test(u.name) || /^mirror_screws_._f$/.test(u.name);
export const isMount = u => u.group === 'mount';
export const isHousing = u => /^(side_|sidescrew_|cover|coverscrew|liner_|tunnel|skirt_|m12_)/.test(u.group);
/** The heatsink, the tube with its fan and air boxes, the hood, or fittings and tubes. */
export const isSink = u => u.name.startsWith('sink_') && u.part === 'S1' || /^(fan_|rotor_|boxin_|boxout_|m8_|hood|fit_|elbow_|hose_|jumper)/.test(u.name);

export function disposeHead(root) {
  root.traverse(o => {
    if (!o.isMesh) return;
    if (o.userData.ownGeometry) o.geometry.dispose();
    if (o.userData.ownMaterial) for (const m of [o.material].flat()) if (!m.userData.keep) m.dispose();
  });
  root.removeFromParent();
}
