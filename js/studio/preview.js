/**
 * Small pictures for the Studio menu, made by the same path tracer as the big ones: a ball on the bench for every surface and every light, and a
 * still life with all chosen surfaces together.
 */
import * as T from 'three';
import {U, chooseLight, currentLight, finish, TONE} from '../look.js';
import {createTracer} from './tracer.js';
import {createSurfaces, SURFACES} from './textures.js';
import {kernel, sheets} from './gpu.js';

const mat = (color, metalness, roughness, f = {}) => finish(new T.MeshStandardMaterial({color, metalness, roughness}), f), glass = (color, thick) => { const m = new T.MeshStandardMaterial({color, transparent: true, opacity: .3, roughness: .05}); m.defines = {...m.defines, GLASS: 1}; return finish(m, {glass: thick}); };
const HOUSING = () => mat(0x4d525a, .52, .37, {grain: .35, brushed: .24, size: .075}), METAL = () => mat(0xd2d4d6, 1, .33, {brushed: .55, size: .055}), BELT = () => mat(0x1d2024, 0, .62, {grain: .5, size: .08, kind: 4});
const put = (g, m, x, y, z) => { const o = new T.Mesh(g, m); o.position.set(x, y, z); return o; };

/** A ball and a block of one material. */
function ballScene(material, r = 21) {
  const s = new T.Scene(), b = put(new T.SphereGeometry(r, 96, 60), material, 0, 0, r); s.add(b); return s;
}
/** Flour as a small heap with a wavy top, on a strip of belt. */
function flourGeometry(w, l) {
  const g = new T.PlaneGeometry(w, l, 60, 90), p = g.attributes.position; for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), e = Math.min(1, (w / 2 - Math.abs(x)) / 2.4), f = Math.min(1, (l / 2 - Math.abs(y)) / 2.4); p.setZ(i, 3.4 * Math.sqrt(Math.max(0, Math.min(e, f))) + .55 * Math.sin(y * .33 + x * .05) + .35 * Math.sin(y * .71 - x * .12) + .25 * Math.sin(x * .55 + y * .09)); } g.computeVertexNormals(); return g;
}
function lifeScene() {
  const s = new T.Scene(), h = HOUSING(), m = METAL(), dark = mat(0x26282d, .3, .32, {});
  s.add(put(new T.BoxGeometry(30, 150, 5), BELT(), 6, 0, 13), put(new T.BoxGeometry(5, 170, 13), m, 25, 0, 11), put(new T.BoxGeometry(5, 170, 13), m, -13, 0, 11)); const f = put(flourGeometry(26, 146), new T.MeshStandardMaterial({color: 0xffffff, name: 'Flour'}), 6, 0, 15.6); f.material.color.setRGB(.74, .70, .63); s.add(f);
  const body = new T.Group(); body.add(put(new T.BoxGeometry(26, 34, 8), h, 0, 0, 0)); for (let i = 0; i < 7; i++) body.add(put(new T.BoxGeometry(26, 1.8, 24), h, 0, -15.6 + 5.2 * i, 16)); body.position.set(6, 34, 34); s.add(body);
  const rod = put(new T.CylinderGeometry(5, 5, 34, 48), glass(0xe2f2ff, [10, 5, .8]), 6, -30, 22); rod.rotation.z = Math.PI / 2; s.add(rod); const plate = put(new T.BoxGeometry(30, 14, 2), glass(0x3a17a8, [2, 0, 1.1]), 6, -48, 21.6); s.add(plate);
  s.add(put(new T.SphereGeometry(10.5, 64, 40), m, 45, -22, 10.5), put(new T.CylinderGeometry(9, 9, 20, 56).rotateX(Math.PI / 2), h, 47, 16, 10), put(new T.CylinderGeometry(3, 3, 26, 32).rotateX(Math.PI / 2), dark, 47, 16, 14)); return s;
}

/** renderer: of the machine view. Its own lamps and surfaces are put back after every picture. */
export function createPreview(renderer) {
  let surfaces = null, tracer = null, life = null, out = null, ready = null, line = Promise.resolve(), stopped = false, liveKey = '', liveJob = 0;
  const camera = new T.PerspectiveCamera(20, 1, 1, 4000), bench = {normal: new T.Vector3(0, 0, 1), level: 0, colour: new T.Color(.040, .044, .051), middle: new T.Vector3(), reach: 700}, backdrop = {deep: new T.Color(.0105, .0125, .0165), glow: new T.Color(.044, .050, .061), at: new T.Vector3(0, .12, 1.05), aspect: 1};
  const show = kernel('preview', `uniform sampler2D t; uniform float expo; const float toneMappingExposure = 1.; ${TONE} void main() { vec3 c = CustomToneMapping(max(texelFetch(t, ivec2(gl_FragCoord.xy), 0).rgb, vec3(0.)) * expo); c = mix(c * 12.92, 1.055 * pow(max(c, vec3(1e-5)), vec3(1. / 2.4)) - .055, step(.0031308, c)); o0 = vec4(c, 1.); }`, {t: {value: null}, expo: {value: 1}});
  /** In the dark room only the machine itself shines: here a line of ultraviolet light beside the ball. */
  let glowing = false; const LINE = [{at: new T.Vector3(-34, -14, 9), u: new T.Vector3(8, 26, 0), w: new T.Vector3(0, 0, 2.2), colour: new T.Color(.42, .30, 1).multiplyScalar(46)}, {at: new T.Vector3(34, 26, 9), u: new T.Vector3(-6, 22, 0), w: new T.Vector3(0, 0, -1.8), colour: new T.Color(1, .26, .12).multiplyScalar(22)}];
  const rest = () => new Promise(r => setTimeout(r, 0));
  /** Everything the tracer reads from the shared studio is set for the time of a step and put back at once: the big view goes on in between. */
  function inside(work, light) {
    const was = {mm: U.uMm.value, dir: U.uSunDir.value.clone(), colour: U.uSunColor.value.clone(), frame: U.uFrame.value.clone(), room: U.uRoom.value.clone()}, target = renderer.getRenderTarget(), scissor = renderer.getScissorTest(); renderer.setScissorTest(false);
    U.uFrame.value.identity(); U.uRoom.value.set(0, 0, 20, 0); U.uMm.value = 1; U.uSunDir.value.set(...light.sun.dir).normalize(); U.uSunColor.value.setRGB(...light.sun.colour);
    try { return work(); } finally { U.uFrame.value.copy(was.frame); U.uRoom.value.copy(was.room); U.uMm.value = was.mm; U.uSunDir.value.copy(was.dir); U.uSunColor.value.copy(was.colour); renderer.setRenderTarget(target); renderer.setScissorTest(scissor); }
  }
  async function start() { surfaces = createSurfaces(renderer); tracer = createTracer({renderer, surfaces, areas: () => glowing ? LINE : [], floor: () => bench, backdrop: () => backdrop}); await tracer.warm(); }
  /** One picture. chosen: surfaces, lamps: name or settings of the light, aim: [from, to, angle]. Calls each(canvas, samples) now and then. */
  async function picture(scene, {chosen, light, size: [w, h], samples, aim, each, sharp = 512, alive = () => true, exposure = 0}) {
    await (ready ??= start()); if (stopped || !alive()) return null; const other = chooseNow(light); inside(() => { surfaces.set(chosen, sharp); }, other); scene.updateMatrixWorld(true); if (!await tracer.take(scene) || !alive()) return null;
    camera.aspect = w / h; camera.fov = aim[2]; camera.up.set(0, 0, 1); camera.position.set(...aim[0]); camera.lookAt(...aim[1]); camera.updateProjectionMatrix(); camera.updateMatrixWorld(true); backdrop.aspect = w / h; const b = other.back; if (b) { backdrop.deep.setRGB(...b.deep); backdrop.glow.setRGB(...b.glow); } else { backdrop.deep.setRGB(.0105, .0125, .0165); backdrop.glow.setRGB(.044, .050, .061); }
    if (out?.width !== w || out?.height !== h) { out?.dispose(); out = sheets(w, h, ['b4']); } tracer.resize(w, h); tracer.restart(); const px = new Uint8Array(4 * w * h), c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'), im = g.createImageData(w, h); let next = 4;
    for (let i = 0; i < samples; i++) {
      if (stopped || !alive()) return null; withLight(other, () => { if (i === 0) tracer.prepare(camera, {bounces: 6}); tracer.step(null); tracer.finish(); });
      if (i + 1 >= next || i === samples - 1) { next = Math.ceil(next * 1.8); withLight(other, () => { show.uniforms.t.value = tracer.clean(1); show.uniforms.expo.value = 2 ** exposure; show.run(renderer, out); renderer.readRenderTargetPixels(out, 0, 0, w, h, px); }); for (let y = 0; y < h; y++) im.data.set(px.subarray(4 * w * (h - 1 - y), 4 * w * (h - y)), 4 * w * y); g.putImageData(im, 0, 0); each?.(c, i + 1, samples); await rest(); }
    }
    return c;
  }
  function chooseNow(light) { const big = currentLight(), l = chooseLight(light.light, {power: light.lightPower, turn: light.lightTurn, warmth: light.warmth, hard: light.hard}); chooseLight.use(big); return l; }
  /** The lamps of the tracer come from the light that is chosen now: choose it for this step, and the one of the big view again afterwards. */
  const withLight = (l, work) => { const big = currentLight(); chooseLight.use(l); try { return inside(work, l); } finally { chooseLight.use(big); } };
  const queue = job => line = line.then(() => stopped ? null : job().catch(e => { console.error('KinoCam: preview', e); return null; }));
  const near = (k, z = 18.5) => [[62 * k, -92 * k, 58 * k], [0, 0, z * k], 24], me = {
    /** Ball with one surface. Calls done(url). */
    surface(slot, name, size, done) {
      return queue(async () => { const m = slot === 'housing' ? HOUSING() : slot === 'metal' ? METAL() : slot === 'belt' ? BELT() : mat(0xffffff, 0, .95, {}), s = slot === 'bench' ? ballScene(mat(0xb9bfc7, 1, .22, {})) : slot === 'flour' ? new T.Scene() : ballScene(m, slot === 'belt' ? 7 : 10); if (slot === 'flour') { const f = put(flourGeometry(90, 90), new T.MeshStandardMaterial({name: 'Flour'}), 0, 0, 0); s.add(f); }
        const c = await picture(s, {chosen: {[slot]: name}, light: {light: 'studio', lightPower: 1, lightTurn: 0, warmth: 0, hard: .5}, size: [size, size], samples: 48, sharp: 512, aim: slot === 'flour' ? [[17, -25, 17], [0, 0, 2.6], 26] : slot === 'bench' ? [[120, -190, 120], [0, 20, 6], 24] : near(slot === 'belt' ? .36 : .50)}); if (c) done(c.toDataURL('image/jpeg', .88)); });
    },
    light(name, size, done) { return queue(async () => { glowing = name === 'dark'; const c = await picture(ballScene(mat(0xaeb4bc, .55, .30, {grain: .4, size: .12})), {chosen: {}, light: {light: name, lightPower: 1, lightTurn: 0, warmth: 0, hard: .5}, size: [Math.round(size * 1.35), size], samples: 64, aim: [[70, -104, 56], [0, 0, 16], 27]}); glowing = false; if (c) done(c.toDataURL('image/jpeg', .88)); }); },
    /** Still life with the settings of the menu. each: shows the picture while it gets better. A newer call stops an older one. */
    life(settings, size, each, samples = 220) { const mine = ++liveJob; return queue(async () => { if (mine !== liveJob) return; life ??= lifeScene(); await picture(life, {chosen: settings, light: settings, size, samples, sharp: 1024, each, exposure: settings.exposure, alive: () => mine === liveJob, aim: [[176, -196, 112], [14, 2, 19], 25]}); }); },
    pause() { liveJob++; },
    dispose() { stopped = true; liveJob++; tracer?.dispose(); surfaces?.dispose(); out?.dispose(); show.dispose(); },
  };
  return me;
}
export {SURFACES};
