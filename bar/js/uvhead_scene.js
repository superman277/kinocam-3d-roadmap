/**
 * UV line head in the Lighting Lab and Thermal 3D view: open and closed head, exploded bar, sliding drawer,
 * heat colours, warm air. All movements are eased and stop at once when the system asks for reduced motion.
 */
import * as T from 'three';
import {getUvHead, disposeHead, isFront, isMount, isHousing, isSink} from './uvhead.js';
import {HEADS} from './uvhead_optics.js';
import {sectionAcross} from './uvhead_heat.js';
import {turbo} from './colormaps.js';

export const OPEN_X = 30;                               // the open view is cut here, between two fins and just past the glass
const DRAWER_OUT = 132, calm = matchMedia('(prefers-reduced-motion: reduce)');
const ease = t => t < .5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2, clamp01 = v => Math.max(0, Math.min(1, v));

/** Which temperature belongs to a part: carrier, heatsink, rail, rod, filter, lens, board, chip. Everything else keeps its finish. */
function heatPart(name) {
  const n = name.replace(/_[PN](_[fr])?$/, '');
  return {carrier: 0, sinkpad: 0, sink_screws: 0, thermostats: 0, ntc: 0, sink: 1, rail_a: 2, rail_b: 2, cord_a: 2, cord_b: 2, rod: 3, filter: 4, lens_a: 5, lens_b: 5,
    pcb: 6, pcb_print: 6, pad: 6, pcb_screws: 6, term: 6, term_btn: 6, term_pin: 6, led_body: 7, led_glass: 7, led_chip: 7}[n];
}

/** kind: 'rodlens' or 'rodfan'. */
export function createHeadView(kind = 'rodlens') {
  const root = new T.Group();                           // three.x = X, three.y = Z, three.z = -Y
  root.name = 'UV_line_head_view'; root.rotation.x = -Math.PI / 2; root.visible = false;
  const uniforms = {body: {value: null}, glass: {value: null}, lut: {value: lutTexture()}, bodySize: {value: new T.Vector3(1, 1, 1)}, body0: {value: new T.Vector3()}, bodySym: {value: 1}, kCar: {value: 1}, bodyRange: {value: new T.Vector4()},
    glassSize: {value: new T.Vector2(1, 1)}, glassW0: {value: 0}, glassLo: {value: new T.Vector4()}, glassHi: {value: new T.Vector4()}, glassK: {value: new T.Vector4(1, 1, 1, 1)},
    base: {value: 25}, leg: {value: 25}, fBody: {value: 1}, fGlass: {value: 1}, tBoard: {value: 25}, tChip: {value: 25}, lo: {value: 25}, hi: {value: 130}};
  let lib = null, model = null, n = 0, parts = [], heatMats = [], heatOn = false, planes = [], heat = null, moving = false, listener = null;
  const solids = new Map();
  const pose = {open: false, sinks: true, mount: true, only: ''}, anim = {explode: {v: 0, to: 0, ms: 1250}, drawer: {v: 0, to: 0, ms: 1100}};
  const fan = kind === 'rodfan', air = fan ? createFanAir() : createAir(); root.add(air.mesh);
  const cap = createHeatCap(); root.add(cap.mesh);

  async function load() { lib ??= await getUvHead(kind); return lib; }
  function build(count) {
    if (!lib || (model && n === count)) return false;
    clear(); n = count; model = lib.build(n); root.add(model);
    parts = model.children.map(m => ({m, u: m.userData.unit, finish: m.material, opacity: m.material.opacity, glassy: m.material.transparent, id: heatPart(m.name), heat: null}));
    const far = Math.max(...parts.map(p => p.u.explode?.length() || 0));
    for (const p of parts) {
      p.delay = p.u.explode ? .34 * (1 - p.u.explode.length() / far) : 0;
      if (p.id !== undefined) { p.heat = heatMaterial(uniforms, p.id, HEADS[kind]); heatMats.push(p.heat); }
    }
    setClipping(planes); setHeat(heatOn); place();
    return true;
  }
  function clear() {
    for (const p of parts) p.m.material = p.finish;
    for (const m of heatMats) m.dispose(); heatMats = []; parts = [];
    if (model) disposeHead(model); model = null;
  }
  function setClipping(list) { planes = list; for (const p of parts) { p.finish.clippingPlanes = list; p.finish.needsUpdate = true; if (p.heat) p.heat.clippingPlanes = list; } }
  function setHeat(on) { heatOn = on; for (const p of parts) p.m.material = on && heat && p.heat ? p.heat : p.finish; showAir(); if (!on || !heat) cap.mesh.visible = false; }
  /** Warm air rises along the closed head only: in the open view it would hide the parts. */
  const showAir = () => { air.mesh.visible = heatOn && air.wanted && !!heat && !pose.open && pose.only !== 'bar' && anim.explode.v < .02; };

  /** Puts every part where the current animation state wants it. */
  function place() {
    const e = anim.explode.v, d = ease(anim.drawer.v) * DRAWER_OUT, gone = 1 - clamp01(e / .42);
    for (const p of parts) {
      const {m, u} = p, go = u.bar === 'P' ? u.explode : null, k = go ? ease(clamp01((e * 1.34 - p.delay))) : 0;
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
  /** Advances the movements. Returns true while something changes. */
  function update(dt) {
    let active = moving; moving = false;
    for (const a of Object.values(anim)) if (a.v !== a.to) { const s = dt * 1000 / a.ms; a.v = a.to > a.v ? Math.min(a.to, a.v + s) : Math.max(a.to, a.v - s); active = true; }
    if (active) { place(); const lit = lightOn(); if (lit !== update.lit) { update.lit = lit; listener?.(lit); } }
    if (air.mesh.visible && root.visible && !calm.matches) { air.step(dt); active = true; }
    return active;
  }
  const lightOn = () => anim.drawer.v < .06 && anim.drawer.to === 0 && anim.explode.v < .02;
  function setGlow(k) { for (const p of parts) { if (p.u.mat === 'led_chip') p.finish.emissiveIntensity = 2.2 * k; if (p.u.mat === 'led_glass') p.finish.emissiveIntensity = .5 * k; } }

  // ------------------------------------------------ heat
  function setHeatModel(H) {
    heat = H; if (!H) { setHeat(heatOn); return; }
    const D = H.data, [nz, ny, nx] = D.body.shape, [nw, nu] = D.glass.shape;
    if (!uniforms.body.value) {
      const b = new T.Data3DTexture(D.bodyData, nx, ny, nz); Object.assign(b, {format: T.RGFormat, type: T.UnsignedByteType, minFilter: T.LinearFilter, magFilter: T.LinearFilter, unpackAlignment: 1}); b.needsUpdate = true;
      const g = new T.DataTexture(D.glassData, nu, nw, T.RGBAFormat, T.UnsignedByteType); Object.assign(g, {minFilter: T.LinearFilter, magFilter: T.LinearFilter, unpackAlignment: 1}); g.needsUpdate = true;
      uniforms.body.value = b; uniforms.glass.value = g;
      uniforms.bodySize.value.set(nx * D.body.dx, ny * D.body.dy, nz * D.body.dz); uniforms.body0.value.set(D.body.x0, D.body.y0, D.body.z0); uniforms.bodySym.value = D.body.full ? 0 : 1; uniforms.bodyRange.value.set(...D.body.range[0], ...D.body.range[1]);
      uniforms.glassSize.value.set(nu * D.glass.d, nw * D.glass.d); uniforms.glassW0.value = D.glass.w0; uniforms.glassLo.value.fromArray(D.glass.range.map(r => r[0])); uniforms.glassHi.value.fromArray(D.glass.range.map(r => r[1]));
    }
    setHeat(heatOn);
  }
  function paintHeat(s, lo, hi, cut) {
    if (!heat) return;
    const st = heat.steady, base = st.room + s.S, set = (k, v) => { uniforms[k].value = v; };
    set('base', base); set('leg', base + st.K.leg * st.f * s.body); set('kCar', st.kc); set('fBody', st.f * s.body); set('fGlass', st.g); uniforms.glassK.value.set(s.rails, s.rod, s.filter, s.lens);
    set('tBoard', s.board); set('tChip', s.chip); set('lo', lo); set('hi', hi);
    air.warm = fan ? 1 : clamp01((s.fins - st.room) / 45);
    if (cut) cap.paint(heat, s, lo, hi, cut); else cap.mesh.visible = false;
  }

  return {
    root, load, build, animate, update, place, setClipping, setHeat, setGlow, setHeatModel, paintHeat, lightOn, cap, air, anim, pose,
    get ready() { return !!model; }, get parts() { return parts; }, get lib() { return lib; },
    setPose(next) { Object.assign(pose, next); moving = true; place(); showAir(); },
    setSpread(k) { spreadScale = k; moving = true; place(); },
    onLight(f) { listener = f; update.lit = lightOn(); },
    /** Everything solid in the assembled head as one geometry, for the filled cut faces. */
    solid() {
      const key = n + '/' + (pose.open ? 1 : 0) + (pose.sinks ? 1 : 0) + (pose.mount && !pose.open ? 1 : 0); if (solids.has(key)) return solids.get(key);
      const g = lib.join(parts.filter(p => p.m.visible && !p.glassy && !p.u.mat.startsWith('print')).map(p => p.u.geo)); solids.set(key, g); return g;
    },
    /** Box of what is visible, in three.js coordinates. */
    box() { const b = new T.Box3(), t = new T.Box3(); root.updateMatrixWorld(true); for (const p of parts) if (p.m.visible) { t.copy(p.u.geo.boundingBox).applyMatrix4(p.m.matrixWorld); b.union(t); } return b; },
    dispose() { clear(); disposeHead(air.mesh); },
  };
}

function lutTexture() {
  const a = new Uint8Array(1024); for (let i = 0; i < 256; i++) { const c = turbo(i / 255); a.set([255 * c[0], 255 * c[1], 255 * c[2], 255], 4 * i); }
  const t = new T.DataTexture(a, 256, 1, T.RGBAFormat); t.minFilter = t.magFilter = T.LinearFilter; t.needsUpdate = true; return t;
}

/** Colour of the solved temperature at every pixel, taken at the assembled position, so parts keep their colour when they move apart. */
function heatMaterial(uniforms, part, {L: HEAD_L, tilt: angle}) {
  const tilt = angle * Math.PI / 180;
  return new T.ShaderMaterial({
    uniforms: {...uniforms, part: {value: part}}, side: T.DoubleSide, clipping: true, toneMapped: false,
    vertexShader: /* glsl */`
      #include <clipping_planes_pars_vertex>
      varying vec3 vHead, vNor, vSee;
      void main() {
        vHead = position; vNor = normalMatrix * normal;
        #include <begin_vertex>
        #include <project_vertex>
        #include <clipping_planes_vertex>
        vSee = mvPosition.xyz;
      }`,
    fragmentShader: /* glsl */`
      #include <clipping_planes_pars_fragment>
      uniform highp sampler3D body; uniform sampler2D glass, lut;
      uniform vec3 bodySize; uniform vec4 bodyRange, glassLo, glassHi, glassK; uniform vec2 glassSize;
      uniform vec3 body0; uniform float bodySym, kCar, glassW0, base, leg, fBody, fGlass, tBoard, tChip, lo, hi; uniform int part;
      varying vec3 vHead, vNor, vSee;
      void main() {
        #include <clipping_planes_fragment>
        float t = tChip;
        if (part == 6) t = tBoard;
        else if (part < 2) {
          vec3 q = (vec3(bodySym > .5 ? abs(vHead.x) : vHead.x, part == 1 && bodySym > .5 ? min(abs(vHead.y), 46.5) : abs(vHead.y), vHead.z) - body0) / bodySize;
          vec2 v = texture(body, q).rg;
          t = base + fBody * (part == 0 ? kCar * mix(bodyRange.x, bodyRange.y, v.r) : mix(bodyRange.z, bodyRange.w, v.g));
        } else if (part < 6) {
          float y = abs(vHead.y), u = y * ${Math.cos(tilt).toFixed(6)} - vHead.z * ${Math.sin(tilt).toFixed(6)}, w = ${HEAD_L.toFixed(3)} - (y * ${Math.sin(tilt).toFixed(6)} + vHead.z * ${Math.cos(tilt).toFixed(6)});
          vec4 v = mix(glassLo, glassHi, texture(glass, vec2(abs(u), w - glassW0) / glassSize)) * glassK;
          t = leg + fGlass * (part == 2 ? v.r : part == 3 ? v.g : part == 4 ? v.b : v.a);
        }
        vec3 c = pow(texture(lut, vec2(clamp((t - lo) / max(1e-3, hi - lo), 0., 1.) * .99609 + .00195, .5)).rgb, vec3(2.2));
        vec3 n = normalize(gl_FrontFacing ? vNor : -vNor), l = normalize(vec3(.18, .42, 1.));
        float d = .40 + .60 * max(0., dot(n, l)), s = pow(max(0., dot(reflect(-l, n), normalize(-vSee))), 26.);
        gl_FragColor = vec4(c * d + vec3(.10) * s, 1.);
        #include <colorspace_fragment>
      }`,
  });
}

/** Warm air between the upright fins: soft streaks that rise and fade. Explanation only, the speed is not calculated. */
function createAir() {
  const per = 5, chans = 19, count = chans * per * 2, geo = new T.InstancedBufferGeometry().copy(new T.PlaneGeometry(1, 1, 1, 8));
  const pos = new Float32Array(count * 4), rnd = (() => { let a = 7; return () => (a = a * 16807 % 2147483647) / 2147483647; })();
  for (let i = 0; i < count; i++) { const side = i < count / 2 ? 1 : -1, c = Math.floor((i % (count / 2)) / per); pos.set([-90 + 10 * c + (rnd() - .5) * 3, side * (52 + rnd() * 23), rnd(), .75 + rnd() * .5], 4 * i); }
  geo.setAttribute('seed', new T.InstancedBufferAttribute(pos, 4)); geo.instanceCount = count;
  const u = {time: {value: 0}, warm: {value: 1}, clipX: {value: 1e4}};
  const mat = new T.ShaderMaterial({uniforms: u, transparent: true, depthWrite: false, blending: T.AdditiveBlending, side: T.DoubleSide, toneMapped: false,
    vertexShader: /* glsl */`
      attribute vec4 seed; uniform float time, clipX; varying float vA, vY; varying vec2 vUv;
      void main() {
        float p = fract(seed.z + time * .16 * seed.w), z = mix(14., 246., p), len = 30.;
        vUv = uv; vY = clamp((z - 32.) / 150., 0., 1.);
        vA = smoothstep(0., .14, p) * (1. - smoothstep(.72, 1., p)) * step(seed.x, clipX);
        vec4 c = modelViewMatrix * vec4(seed.x + sin(z * .05 + seed.z * 20.) * mix(.2, 3., smoothstep(182., 246., z)), seed.y, z + (uv.y - .5) * len, 1.);
        c.x += (uv.x - .5) * 2.1; gl_Position = projectionMatrix * c;
      }`,
    fragmentShader: /* glsl */`
      uniform float warm; varying float vA, vY; varying vec2 vUv;
      void main() {
        float a = vA * (1. - pow(abs(vUv.x * 2. - 1.), 2.)) * smoothstep(0., .6, vUv.y) * (1. - smoothstep(.8, 1., vUv.y));
        vec3 c = mix(vec3(.30, .55, 1.), vec3(1., .52, .20), vY);
        gl_FragColor = vec4(c, a * .62 * warm);
      }`});
  const mesh = new T.Mesh(geo, mat); mesh.name = 'Warm_air'; mesh.frustumCulled = false; mesh.renderOrder = 9; mesh.visible = false; mesh.userData.ownGeometry = mesh.userData.ownMaterial = true;
  return {mesh, wanted: true, set warm(v) { u.warm.value = v; }, set clipX(v) { u.clipX.value = v; }, step(dt) { u.time.value += Math.min(dt, .05); }};
}

/** Air of the head with fans: in through the grilles at +X, warm out at -X, both beside the belt. The way is right, the speed is not to scale. */
function createFanAir() {
  const count = 170, geo = new T.InstancedBufferGeometry().copy(new T.PlaneGeometry(1, 1, 1, 8)), pos = new Float32Array(count * 4), rnd = (() => { let a = 11; return () => (a = a * 16807 % 2147483647) / 2147483647; })();
  for (let i = 0; i < count; i++) pos.set([(i % 2 ? 1 : -1) * 57.17, rnd() - .5, rnd() - .5, rnd()], 4 * i);
  geo.setAttribute('seed', new T.InstancedBufferAttribute(pos, 4)); geo.instanceCount = count;
  const u = {time: {value: 0}, warm: {value: 1}, clipX: {value: 1e4}};
  const mat = new T.ShaderMaterial({uniforms: u, transparent: true, depthWrite: false, blending: T.AdditiveBlending, side: T.DoubleSide, toneMapped: false,
    vertexShader: /* glsl */`
      attribute vec4 seed; uniform float time, clipX; varying float vA, vWarm; varying vec2 vUv;
      void main() {
        float p = fract(seed.w + time * .2), x = mix(205., -235., p), k = 1. + max(0., x - 100.) * .020 + max(0., -96. - x) * .006;
        vUv = uv; vWarm = smoothstep(70., -70., x);
        vA = smoothstep(0., .14, p) * (1. - smoothstep(.80, 1., p)) * step(x, clipX);
        vec4 c = modelViewMatrix * vec4(x + (uv.y - .5) * 30., seed.x + seed.y * 32. * k, 65. + seed.z * 50. * k, 1.);
        vec2 d = normalize((modelViewMatrix * vec4(1., 0., 0., 0.)).xy + vec2(1e-5));
        c.xy += vec2(-d.y, d.x) * (uv.x - .5) * 2.1; gl_Position = projectionMatrix * c;
      }`,
    fragmentShader: /* glsl */`
      uniform float warm; varying float vA, vWarm; varying vec2 vUv;
      void main() {
        float a = vA * (1. - pow(abs(vUv.x * 2. - 1.), 2.)) * smoothstep(0., .4, vUv.y) * (1. - smoothstep(.6, 1., vUv.y));
        gl_FragColor = vec4(mix(vec3(.30, .55, 1.), vec3(1., .52, .20), vWarm), a * .7 * warm);
      }`});
  const mesh = new T.Mesh(geo, mat); mesh.name = 'Cooling_air'; mesh.frustumCulled = false; mesh.renderOrder = 9; mesh.visible = false; mesh.userData.ownGeometry = mesh.userData.ownMaterial = true;
  return {mesh, wanted: true, set warm(v) { u.warm.value = v; }, set clipX(v) { u.clipX.value = v; }, step(dt) { u.time.value += Math.min(dt, .05); }};
}

/** The cut face of the open head with the solved temperatures, drawn with the same routine as the 2D section. */
function createHeatCap() {
  const W = 172, Z0 = 2, Z1 = 186, px = 7, canvas = document.createElement('canvas'); canvas.width = W * px; canvas.height = (Z1 - Z0) * px;
  const tex = new T.CanvasTexture(canvas); tex.colorSpace = T.SRGBColorSpace; tex.anisotropy = 4;
  const mesh = new T.Mesh(new T.PlaneGeometry(W, Z1 - Z0), new T.MeshBasicMaterial({map: tex, transparent: true, alphaTest: .5, toneMapped: false, side: T.DoubleSide}));
  mesh.name = 'Heat_section'; mesh.visible = false; mesh.renderOrder = 3; mesh.quaternion.setFromAxisAngle(new T.Vector3(1, 1, 1).normalize(), 2 * Math.PI / 3);      // picture right = Y, up = Z, facing +X
  mesh.userData.ownGeometry = mesh.userData.ownMaterial = true;
  return {mesh, paint(H, s, lo, hi, {x, glass}) {
    const c = canvas.getContext('2d'); c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, canvas.width, canvas.height); c.setTransform(px, 0, 0, px, W / 2 * px, Z1 * px);
    const r = ((x + 85) % 10 + 10) % 10;                // fins every 10 mm: does the cut go through one?
    sectionAcross(c, H, s, lo, hi, {x, line: .22, fins: Math.min(r, 10 - r) < 1.4, glass, edge: 'rgba(6,8,12,.7)', neutral: '#4a515f'});
    tex.needsUpdate = true; mesh.position.set(x + .03, 0, (Z0 + Z1) / 2); mesh.visible = true;
  }};
}
