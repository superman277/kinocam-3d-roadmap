/**
 * UV line head in the Lighting Lab and Thermal 3D view: open and closed head, exploded bar, sliding drawer,
 * heat colours, warm air. All movements are eased and stop at once when the system asks for reduced motion.
 */
import * as T from 'three';
import {getUvHead, disposeHead, isFront, isMount, isHousing, isSink} from './uvhead.js';
import {HEADS} from './uvhead_optics.js';
import {heatSurface} from './heat_look.js';
import {risingAir, blownAir, waterFlow} from './air.js';
import {weld, weldMaterial, plain, APART} from '../../js/weld.js';

export const OPEN_X = 30;                               // the open view is cut here, between two fins and just past the glass
const DRAWER_OUT = 132, calm = matchMedia('(prefers-reduced-motion: reduce)');
const ease = t => t < .5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2, clamp01 = v => Math.max(0, Math.min(1, v));

/** Which temperature belongs to a part: carrier, heatsink, rail, rod, filter, lens, board, chip. Everything else keeps its finish. */
const ALSO = {rodbox: {hood: 1, hood_screws: 1, side_L: 1, side_R: 1, side_screws_L: 1, side_screws_R: 1, hoodpad: 0, clip: 0, clip_screw: 0}, rodwater: {fit: 1, fit_ring: 1, elbow: 1, elbow_ring: 1, hose: 1, jumper: 1, cover: 0, cover_screws: 0, clip: 0, clip_screw: 0}};
function heatPart(name, kind) {
  const n = name.replace(/_[PN](_[fr])?$/, '');
  return ALSO[kind]?.[n] ?? {carrier: 0, sinkpad: 0, sink_screws: 0, thermostats: 0, ntc: 0, sink: 1, rail_a: 2, rail_b: 2, cord_a: 2, cord_b: 2, rod: 3, filter: 4, lens_a: 5, lens_b: 5,
    pcb: 6, pcb_print: 6, pad: 6, pcb_screws: 6, term: 6, term_btn: 6, term_pin: 6, led_body: 7, led_glass: 7, led_chip: 7}[n];
}

/** kind: 'rodlens', 'rodfan', 'rodbox' or 'rodwater'. */
export function createHeadView(kind = 'rodlens') {
  const root = new T.Group();                           // three.x = X, three.y = Z, three.z = -Y
  root.name = 'UV_line_head_view'; root.rotation.x = -Math.PI / 2; root.visible = false;
  const uniforms = {body: {value: null}, glass: {value: null}, bodySize: {value: new T.Vector3(1, 1, 1)}, body0: {value: new T.Vector3()}, bodySym: {value: 1}, kCar: {value: 1}, bodyRange: {value: new T.Vector4()}, sinkTop: {value: 46.5}, glassLong: {value: 0},
    glassSize: {value: new T.Vector2(1, 1)}, glassW0: {value: 0}, glassLo: {value: new T.Vector4()}, glassHi: {value: new T.Vector4()}, glassK: {value: new T.Vector4(1, 1, 1, 1)},
    base: {value: 25}, leg: {value: 25}, fBody: {value: 1}, fGlass: {value: 1}, tBoard: {value: 25}, tChip: {value: 25}, lo: {value: 25}, hi: {value: 130}};
  let lib = null, model = null, n = 0, station = '', parts = [], heatMats = [], heatOn = false, planes = [], heat = null, moving = false, listener = null;
  const solids = new Map();
  const pose = {open: false, sinks: true, mount: true, only: ''}, anim = {explode: {v: 0, to: 0, ms: 1250}, drawer: {v: 0, to: 0, ms: 1100}};
  const fan = kind === 'rodfan', wet = kind === 'rodwater', air = fan ? blownAir() : wet ? waterFlow() : kind === 'rodbox' ? risingAir({y: 44.5, base: -2, h: 7, z0: 8, len: 84, x0: -121, n: 18, join: 32}) : risingAir({y: 37.17, base: 10, h: 40, z0: 32, len: 150}); root.add(air.mesh);

  async function load() { lib ??= await getUvHead(kind); return lib; }
  /** count: LEDs per bar. led: 'nichia' or 'nir', the station it stands at. */
  function build(count, led) {
    if (!lib || (model && n === count && station === led)) return false;
    clear(); n = count; station = led; model = lib.build(n, led); root.add(model);
    parts = model.children.map(m => ({m, u: m.userData.unit, finish: m.material, opacity: m.material.opacity, glassy: m.material.transparent, id: heatPart(m.name, kind), heat: null}));
    const far = Math.max(...parts.map(p => p.u.explode?.length() || 0));
    for (const p of parts) {
      p.delay = p.u.explode ? .34 * (1 - p.u.explode.length() / far) : 0;
      if (p.id !== undefined) { p.heat = heatMaterial(uniforms, p.id, HEADS[kind]); heatMats.push(p.heat); }
    }
    parts.forEach(p => { const l = p.finish.userData.look; if (l?.uPart) l.uPart.value = hatch(p.m.name); });
    setClipping(planes); setHeat(heatOn); place();
    return true;
  }
  /**
   * A head that stands still is drawn in a few meshes instead of one per part. The parts themselves stay, for names, picking and all
   * movements. Every set of visible parts is put together once and kept.
   */
  const packs = new Map(), packMaterial = weldMaterial.clone(); let packed = null, quiet = 0; packMaterial.name = 'weld head'; packMaterial.userData = {keep: true};
  function release() { if (!packed) return false; for (const m of packed.meshes) m.visible = false; for (const p of packed.from) { p.m.userData.welded = false; p.m.layers.set(0); } packed = null; return true; }
  function packKey() { const a = anim; return model && a.explode.v === 0 && a.explode.to === 0 && a.drawer.v === a.drawer.to && pose.only !== 'bar' && !(heatOn && heat && a.drawer.v) ? [pose.open, pose.sinks, pose.mount, a.drawer.v, heatOn && !!heat].join() : ''; }
  /** Returns true when the parts are drawn in another way from now on. now: also when it has to be put together first. */
  function pack(now = true) {
    const key = packKey(); if (key === (packed?.key ?? '')) return false;
    const had = release(); if (!key || !now && !packs.has(key)) return had;
    if (!packs.has(key)) {
      const seen = parts.filter(p => p.m.visible), hot = seen.filter(p => p.m.material === p.heat), cold = seen.filter(p => p.m.material === p.finish && plain(p.m) && !p.u.mat.endsWith('_chip')), meshes = [];
      const w = weld(model, cold.map(p => p.m), {name: 'Head_still', material: packMaterial}); if (w) meshes.push(w);
      if (hot.length) meshes.push(packHeat(hot));
      packs.set(key, {key, meshes, from: [...cold, ...hot]});
    }
    packed = packs.get(key); for (const m of packed.meshes) m.visible = true; for (const p of packed.from) { p.m.userData.welded = true; p.m.layers.set(APART); }
    return true;
  }
  let hotMaterial = null;
  function packHeat(list) {
    let nv = 0, ni = 0; for (const {u} of list) { nv += u.geo.attributes.position.count; ni += (u.geo.index ?? u.geo.attributes.position).count; }
    const P = new Float32Array(3 * nv), N = new Float32Array(3 * nv), K = new Uint8Array(nv), I = new Uint32Array(ni); let a = 0, b = 0;
    for (const {u, id} of list) { const c = u.geo.attributes.position.count, s = u.geo.index?.array ?? Array.from({length: c}, (_, i) => i); P.set(u.geo.attributes.position.array, 3 * a); N.set(u.geo.attributes.normal.array, 3 * a); K.fill(id, a, a + c); for (let k = 0; k < s.length; k++) I[b + k] = s[k] + a; a += c; b += s.length; }
    const g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(P, 3)); g.setAttribute('normal', new T.BufferAttribute(N, 3)); g.setAttribute('kind', new T.BufferAttribute(K, 1)); g.setIndex(new T.BufferAttribute(I, 1));
    if (!hotMaterial) { hotMaterial = heatMaterial(uniforms, -1, HEADS[kind]); hotMaterial.clippingPlanes = planes; }
    const m = new T.Mesh(g, hotMaterial); m.name = 'Heat_still'; m.raycast = () => {}; m.userData = {ownGeometry: true, noBox: true}; model.add(m); return m;
  }
  function clear() {
    release(); packs.clear();
    for (const p of parts) p.m.material = p.finish;
    for (const m of heatMats) m.dispose(); heatMats = []; parts = [];
    if (model) disposeHead(model); model = null;
  }
  /** The program of a part changes only when a cut comes or goes. Cut parts are drawn from both sides: their inside is the cut face (js/look.js). */
  function setClipping(list) {
    planes = list;
    for (const [m, glassy] of [...parts.flatMap(p => [[p.finish, p], [p.heat]]), [packMaterial, true], [hotMaterial]]) {
      if (!m) continue; const was = m.clippingPlanes?.length || 0; m.clippingPlanes = list; if (was === list.length) continue;
      if (glassy && !m.map) m.side = list.length ? T.DoubleSide : T.FrontSide; m.needsUpdate = true;
    }
    air.clip(list);
  }
  function setHeat(on) { heatOn = on; for (const p of parts) p.m.material = on && heat && p.heat ? p.heat : p.finish; showAir(); }
  /** Warm air rises along the closed head only: in the open view it would hide the parts. The water shows in both. */
  const showAir = () => { air.mesh.visible = heatOn && air.wanted && !air.replaced && !!heat && (wet || !pose.open) && pose.only !== 'bar' && anim.explode.v < .02; };

  /** Puts every part where the current animation state wants it. */
  function place() {
    const e = anim.explode.v, d = ease(anim.drawer.v) * DRAWER_OUT, gone = e > 0 ? 0 : 1;      // what is not taken apart goes away under the cross-fade of the stage
    for (const p of parts) {
      const {m, u} = p, go = u.bar !== 'N' ? u.explode : null, k = go ? ease(clamp01((e * 1.34 - p.delay))) : 0;
      m.position.set(0, 0, 0); if (go) m.position.copy(go).multiplyScalar(k * spreadScale);
      if (u.drawer === 'P') m.position.x += d;
      let show = true, a = 1;
      if (pose.only === 'bar' || e > 0) { if (!go) { a = pose.only === 'bar' ? 0 : gone; } }
      if (isMount(u)) show = pose.mount && !pose.open && e === 0;
      if (pose.open && e === 0 && isFront(u)) show = false;
      if (isSink(u) && !pose.sinks) show = false;
      m.visible = show && a > .01;
      const mat = m.material;
      if (mat === p.finish) { const t = p.glassy || a < 1; if (mat.transparent !== t) { mat.transparent = t; mat.needsUpdate = true; } mat.opacity = p.opacity * a; mat.depthWrite = p.glassy ? false : a > .6; }
      else if (a < 1) m.visible = show && a > .5;
    }
  }
  let spreadScale = 1;
  function animate(key, on, now = false) {
    const a = anim[key]; a.to = on ? 1 : 0;
    if (now || calm.matches) a.v = a.to;
    moving = true;
  }
  /** Advances the movements. Returns 3 while parts move or change, 2 when they are only drawn in another way, 1 while only the air moves, else 0. */
  function update(dt) {
    let active = moving; moving = false; const sliding = anim.explode.v !== anim.explode.to || anim.drawer.v !== anim.drawer.to; if (sliding && release()) active = true;
    for (const a of Object.values(anim)) if (a.v !== a.to) { const s = dt * 1000 / a.ms; a.v = a.to > a.v ? Math.min(a.to, a.v + s) : Math.max(a.to, a.v - s); active = true; }
    if (active) { place(); const lit = lightOn(); if (lit !== update.lit) { update.lit = lit; listener?.(lit); } }
    quiet = active ? 0 : quiet + dt; const other = !sliding && pack(quiet > .12), blows = air.mesh.visible && root.visible && !calm.matches; if (blows) air.step(dt);
    return active ? 3 : other ? 2 : blows ? 1 : 0;
  }
  const lightOn = () => anim.drawer.v < .06 && anim.drawer.to === 0 && anim.explode.v < .02;
  function setGlow(k) { for (const p of parts) { if (p.u.mat.endsWith('_chip')) p.finish.emissiveIntensity = 2.2 * k; if (/^(led|nir)_glass$/.test(p.u.mat)) p.finish.emissiveIntensity = .5 * k; } }

  // ------------------------------------------------ heat
  function setHeatModel(H) {
    heat = H; if (H) showFields(H.data); setHeat(heatOn);
  }
  /** The fields on the chip: those of the design calculation, or a moment of a run of the Simulation menu. */
  let shown = null;
  function showFields(D) {
    if (D === shown) return; shown = D; const B = D.body, G = D.glass, [nz, ny, nx] = B.shape, [nw, nu] = G.shape, long = G.nx ?? 1;
    const put = (slot, data, w, h, d, format) => { const t = slot.value; if (t && t.image.width === w && t.image.height === h && t.image.depth === d) { t.image.data = data; t.needsUpdate = true; return; } t?.dispose(); const n = new T.Data3DTexture(data, w, h, d); Object.assign(n, {format, type: T.UnsignedByteType, minFilter: T.LinearFilter, magFilter: T.LinearFilter, unpackAlignment: 1}); n.needsUpdate = true; slot.value = n; };
    put(uniforms.body, D.bodyData, nx, ny, nz, T.RGFormat); put(uniforms.glass, D.glassData, nu, nw, long, T.RGBAFormat);
    uniforms.bodySize.value.set(nx * B.dx, ny * B.dy, nz * B.dz); uniforms.body0.value.set(B.x0, B.y0, B.z0); uniforms.bodySym.value = B.full ? 0 : 1; uniforms.bodyRange.value.set(...B.range[0], ...B.range[1]); uniforms.sinkTop.value = B.top ?? 46.5;
    uniforms.glassSize.value.set(nu * G.d, nw * G.d); uniforms.glassLong.value = long > 1 ? 1 / (long * G.dx) : 0; uniforms.glassW0.value = G.w0; uniforms.glassLo.value.fromArray(G.range.map(r => r[0])); uniforms.glassHi.value.fromArray(G.range.map(r => r[1]));
  }
  function paintHeat(s, lo, hi) {
    if (!heat) return; showFields(s.D ?? heat.data);
    const st = heat.steady, base = st.room + s.S, set = (k, v) => { uniforms[k].value = v; };
    set('base', base); set('leg', base + st.K.leg * st.f * s.body); set('kCar', st.kc); set('fBody', st.f * s.body); set('fGlass', st.g); uniforms.glassK.value.set(s.rails, s.rod, s.filter, s.lens);
    set('tBoard', s.board); set('tChip', s.chip); set('lo', lo); set('hi', hi);
    // air: room temperature below, up to two thirds of the way to the fins above them; with fans as calculated. Water: as it comes in and as it leaves
    const level = t => (t - lo) / Math.max(1e-3, hi - lo), rise = s.fins - st.room, leaves = fan && st.airOut ? st.room + (st.airOut - st.room) * clamp01(rise / Math.max(1, st.fins - st.room)) : st.room + .62 * rise;
    if (wet) air.set(1, level(s.fins), level(s.fins + st.waterOut - st.fins)); else air.set(fan ? 1 : clamp01(rise / 14), level(st.room), level(leaves));
  }

  return {
    root, load, build, animate, update, place, showAir, setClipping, setHeat, setGlow, setHeatModel, paintHeat, lightOn, air, anim, pose,
    get ready() { return !!model; }, get parts() { return parts; }, get lib() { return lib; },
    setPose(next) { Object.assign(pose, next); moving = true; place(); showAir(); },
    setSpread(k) { spreadScale = k; moving = true; place(); },
    onLight(f) { listener = f; update.lit = lightOn(); },
    /** Everything solid in the assembled head as one geometry, for the filled cut faces. */
    solid() {
      const key = n + '/' + (pose.open ? 1 : 0) + (pose.sinks ? 1 : 0) + (pose.mount && !pose.open ? 1 : 0); if (solids.has(key)) return solids.get(key);
      const g = lib.join(parts.filter(p => p.m.visible && !p.glassy && !/^(print|mask)/.test(p.u.mat)).map(p => p.u.geo)); solids.set(key, g); return g;
    },
    /** Box of what is visible, in three.js coordinates. */
    box() { const b = new T.Box3(), t = new T.Box3(); root.updateMatrixWorld(true); for (const p of parts) if (p.m.visible) { t.copy(p.u.geo.boundingBox).applyMatrix4(p.m.matrixWorld); b.union(t); } return b; },
    dispose() { clear(); disposeHead(air.mesh); },
  };
}

/** Direction and spacing of the hatching on a cut: neighbours differ, like in a drawing. */
function hatch(name) {
  const n = name.replace(/_[PN](_[fr])?$/, '');
  return {sink: 0, carrier: 1, sinkpad: 7, pad: 7, rail_a: 2, rail_b: 2, pcb: 4, cover: 3, liner: 5, skirt: 6, rod: 5, filter: 4, lens_a: 3, lens_b: 3, fan: 4, rotor: 1, boxin_frame: 3, boxout_frame: 3, boxin_back: 6, boxout_back: 6}[n] ?? 5 + [...n].reduce((a, c) => a + c.charCodeAt(0), 0) % 3;
}

/** Colour of the solved temperature at every pixel, taken at the assembled position, so parts keep their colour when they move apart. */
function heatMaterial(uniforms, part, {L: HEAD_L, tilt: angle}) {
  const tilt = angle * Math.PI / 180;
  const many = part < 0;                                 // all parts in one mesh: the number of the part comes with every point
  return heatSurface({...uniforms, part: {value: part}}, /* glsl */`
    uniform highp sampler3D body, glass;
    uniform vec3 bodySize; uniform vec4 bodyRange, glassLo, glassHi, glassK; uniform vec2 glassSize;
    uniform vec3 body0; uniform float sinkTop, glassLong, bodySym, kCar, glassW0, base, leg, fBody, fGlass, tBoard, tChip, lo, hi; ${many ? '' : 'uniform int part;'}
    float level(vec3 p, vec3 n) {
      ${many ? 'int part = int(vKind + .5);' : ''}
      float t = tChip;
      if (part == 6) t = tBoard;
      else if (part < 2) {
        vec3 q = (vec3(bodySym > .5 ? abs(p.x) : p.x, part == 1 && bodySym > .5 ? min(abs(p.y), sinkTop) : abs(p.y), p.z) - body0) / bodySize;
        vec2 v = texture(body, q).rg;
        t = base + fBody * (part == 0 ? kCar * mix(bodyRange.x, bodyRange.y, v.r) : mix(bodyRange.z, bodyRange.w, v.g));
      } else if (part < 6) {
        float y = abs(p.y), u = y * ${Math.cos(tilt).toFixed(6)} - p.z * ${Math.sin(tilt).toFixed(6)}, w = ${HEAD_L.toFixed(3)} - (y * ${Math.sin(tilt).toFixed(6)} + p.z * ${Math.cos(tilt).toFixed(6)});
        vec4 v = mix(glassLo, glassHi, texture(glass, vec3(vec2(abs(u), w - glassW0) / glassSize, glassLong > 0. ? abs(p.x) * glassLong : .5))) * glassK;
        t = leg + fGlass * (part == 2 ? v.r : part == 3 ? v.g : part == 4 ? v.b : v.a);
      }
      return max(0., (t - lo) / max(1e-3, hi - lo));
    }`, many ? {vary: 'varying float vKind;', body: 'vKind = kind;', head: 'attribute float kind;'} : {});
}
