/**
 * Draws a studio scene (look.js) in two ways.
 *
 * Live: the camera or a part moves. Everything is drawn once per picture, as sharp as the graphics chip manages at 60 pictures a second.
 *
 * At rest: what stands still is drawn a few dozen times, each time with the key light, the sky and the pixel grid moved a little. The
 * mean of these pictures has soft shadows, dark corners and clean edges like a photograph. It is kept, and from then on only the
 * things that move (belt, screen, light) are drawn on top of it. That costs a fraction of a live picture.
 *
 * Every mesh belongs to a group, taken from userData.stage of the mesh or of an object above it:
 *   (none)    stands still. Opaque or clear is found out from its material.
 *   'moving'  opaque and changes all the time (flour, screen, rollers). userData.hole: a geometry that covers it in all its positions
 *   'glow'    see-through and changes all the time (rays, light sheets, streaks)
 *   'ground'  the bench: gets its shadows from a plane light and throws none
 * Call touch() when something that stands still has changed, touch(true) when a shape has changed or moved (shadows).
 *
 * setHigh() hands the picture over to High Rendering (high.js): the same steps, but drawn into its sheets, with a mirror image of the bench first,
 * clear parts after everything they bend, and a last pass.
 * setTracer() lets a path tracer (studio/tracer.js) take over as soon as the view rests: the drawn picture stays until the traced one is better.
 * dissolve() has to be called before a change that cannot move by itself (another head, a part that goes away): the old picture fades over the new one.
 */
import * as T from 'three';
import {U, morphGLSL, createShade, shadeMaterial, hard, cutSettings, cutVertexPars, cutVertex} from './look.js';
import {createCorners} from './corners.js';
import {stopwatch} from './studio/gpu.js';

const SOLID = 0, CLEAR = 1, MOVING = 2, GLOW = 3, HOLE = 4, CUT = 5, GROUND = 6, HAZE = 7;
const bit = (...l) => l.reduce((m, k) => m | 1 << k, 0), ALL = bit(SOLID, CLEAR, MOVING, GLOW, CUT, GROUND, HAZE), STILL = bit(SOLID, CLEAR, CUT, GROUND);
/** Directions spread evenly over the whole sky, however many are taken. */
const skyAt = i => { const z = 1 - 2 * ((i * .7548776662 + .5) % 1), a = 2 * Math.PI * ((i * .5698402910 + .5) % 1), r = Math.sqrt(1 - z * z); return new T.Vector3(r * Math.cos(a), r * Math.sin(a), z); };
/** The same for a flat surface: only from above, and more of them where the light counts most. */
const domeAt = i => { const u = (i * .7548776662 + .5) % 1, a = 2 * Math.PI * ((i * .5698402910 + .5) % 1), r = Math.sqrt(u); return new T.Vector3(r * Math.cos(a), r * Math.sin(a), Math.sqrt(1 - u) + .02).normalize(); };
const halton = (i, b) => { let f = 1, r = 0; for (i++; i > 0; i = Math.floor(i / b)) { f /= b; r += f * (i % b); } return r; };

/** Picture that is written as it will be seen: same programs as for the screen, no second set of shaders. */
function sheet(depth = true, texture = false) {
  const t = new T.WebGLRenderTarget(4, 4, {depthBuffer: depth, minFilter: T.LinearFilter, magFilter: T.LinearFilter, generateMipmaps: false});
  t.isXRRenderTarget = true; t.texture.colorSpace = T.SRGBColorSpace; t.scissorTest = true;
  if (texture) { t.depthTexture = new T.DepthTexture(4, 4, T.UnsignedIntType); t.depthTexture.minFilter = t.depthTexture.magFilter = T.NearestFilter; }
  return t;
}
const float = (format, depth) => { const t = new T.WebGLRenderTarget(4, 4, {type: T.HalfFloatType, format, depthBuffer: depth, minFilter: T.LinearFilter, magFilter: T.LinearFilter, generateMipmaps: false}); t.scissorTest = true; return t; };

/** One triangle over the whole picture. */
const triangle = new T.BufferGeometry(); triangle.setAttribute('position', new T.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
export function createPass(fragmentShader, uniforms, options = {}) {
  const material = new T.ShaderMaterial({uniforms, fragmentShader, vertexShader: 'varying vec2 vUv; void main() { vUv = position.xy * .5 + .5; gl_Position = vec4(position.xy, 0., 1.); }', depthTest: false, depthWrite: false, toneMapped: false, blending: T.NoBlending, ...options});
  const mesh = new T.Mesh(triangle, material), scene = new T.Scene(), camera = new T.Camera(); mesh.frustumCulled = false; scene.add(mesh);
  return {uniforms: material.uniforms, material, draw(renderer) { renderer.render(scene, camera); }, dispose() { material.dispose(); }};
}

/**
 * Light on a flat surface (the flour, the bench) from everything that stands around it. Kept as a picture of the surface, so it is
 * right for every camera and costs one look-up. z: height, box: [x0, y0, x1, y1] in world units, frame: world axes of the plane.
 */
export function createPlaneLight({box, z, size, up = 'z', blur = 0}) {
  const make = () => float(T.RGBAFormat, false), sheets = [make(), make()]; for (const s of sheets) { s.setSize(...size); s.scissorTest = false; }
  const u = {uPlane: {value: sheets[0].texture}, uPlaneBox: {value: new T.Vector4(...box)}, uPlaneOn: {value: 0}};
  return {sheets, uniforms: u, box, z, up, blur, front: 0,
    glsl: /* glsl */`uniform sampler2D uPlane; uniform vec4 uPlaneBox; uniform float uPlaneOn;
      /** x: share of the sky that is seen, y: share of the key light. p: place on the plane. */
      vec2 planeLight(vec2 p) { vec4 m = texture2D(uPlane, (p - uPlaneBox.xy) / (uPlaneBox.zw - uPlaneBox.xy)); return mix(vec2(1.), vec2(m.r / max(m.g, .001), m.b / max(m.a, .001)), uPlaneOn); }`,
    dispose() { for (const s of sheets) s.dispose(); }};
}

export function createStage({renderer, scene, camera, up = 'z', sun, planes = [], ground = [], maxPixels = 3.6e6, live = {}, onRatio = () => {}}) {
  // Programs are built in the background. three.js waits for all of them and gives up when one of the parts was thrown away meanwhile (a quick change of the view): here that part is simply no longer waited for.
  renderer.compileAsync = (room, view, target = null) => { const left = renderer.compile(room, view, target); return new Promise(done => { const look = () => { for (const m of left) { const p = renderer.properties.get(m).currentProgram; if (!p || p.isReady()) left.delete(m); } if (left.size) setTimeout(look, 10); else done(room); }; look(); }); };
  const gl = renderer.getContext(), able = Boolean(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));
  let PASSES = 44, SKIES = 72, SUNS = 44, high = null, tracer = null, quality = {passes: 0, lens: null, exact: false}, screen = null;
  const zUp = up === 'z', WARM = 6, SHOW = 5, wide = Math.min(4096, renderer.capabilities.maxTextureSize) >= 2048 ? 2048 : 1024;
  renderer.shadowMap.enabled = false; renderer.toneMapping = T.CustomToneMapping; scene.background = null;

  /* ---------------- shadows of the key light and of the sky */
  const key = createShade(wide), soft = createShade(wide * .75), dome = createShade(1024, true), shades = [shadeMaterial(), shadeMaterial()], deepShades = [shadeMaterial(true), shadeMaterial(true)];
  const middle = new T.Vector3(), box = new T.Box3(), size3 = new T.Vector3(), dir = new T.Vector3(), side = new T.Vector3(), over = new T.Vector3();
  let radius = 1, reach = 1, keyOld = true; tune.n = 0;
  const whole = {middle, radius: 1}, seenArea = {middle: new T.Vector3(), radius: 1};
  const dye = new T.Color(), sky = i => { const v = skyAt(i); return zUp ? v : v.set(v.x, v.z, -v.y); };
  /** Draws the groups in mask as they are. A cut by the chip is only on while the cut parts are drawn. */
  function groups(mask, view = camera) {
    const own = view.layers.mask;
    if (!cutting || !hard.on || !(mask & bit(CUT))) { view.layers.mask = mask; renderer.render(scene, view); view.layers.mask = own; return; }
    const auto = renderer.autoClear, first = mask & bit(SOLID, GROUND, MOVING, HOLE), last = mask & bit(CLEAR, GLOW, HAZE);
    view.layers.mask = first; renderer.render(scene, view); renderer.autoClear = false;
    gl.enable(hard.PLANE); view.layers.mask = bit(CUT); renderer.render(scene, view); gl.disable(hard.PLANE);
    if (last) { view.layers.mask = last; renderer.render(scene, view); } renderer.autoClear = auto; view.layers.mask = own;
  }
  /** Draws the scene with one material for all, for depths and hidden corners. */
  function plain(view, target, pair, clear) {
    const back = scene.overrideMaterial, mask = view.layers.mask, auto = renderer.autoClear; renderer.setRenderTarget(target); renderer.autoClear = false; if (clear) renderer.clear();
    view.layers.mask = bit(SOLID); scene.overrideMaterial = pair[0]; renderer.render(scene, view);
    if (cutting) { view.layers.mask = bit(CUT); scene.overrideMaterial = pair[1]; pair[1].clippingPlanes = cutting; if (hard.on) gl.enable(hard.PLANE); renderer.render(scene, view); if (hard.on) gl.disable(hard.PLANE); }
    view.layers.mask = mask; scene.overrideMaterial = back; renderer.autoClear = auto;
  }
  function shade(map, direction, area = whole) { map.aim(direction, area.middle, area.radius, reach + area.middle.distanceTo(middle)); const a = renderer.getClearAlpha(); if (map === dome) { renderer.getClearColor(dye); renderer.setClearColor(0xffffff, 1); } plain(map.camera, map.target, map === dome ? deepShades : shades, true); if (map === dome) renderer.setClearColor(dye, a); }
  /** taps: 7 for a soft edge in one picture, 1 when many pictures with a moved light are averaged anyway. */
  function useSun(map, softness, taps = 7) { U.uSunMap.value = map.depth; U.uSunMatrix.value.copy(map.matrix); U.uSunSoft.value.set(softness / (2 * map.radius), 1.1 * 2 * map.radius / map.size, taps); }
  /**
   * The part of the scene that is in the picture, as a ball: shadows for a close-up get all pixels of their map for what can be seen.
   * Things beside it need no place in the map, a shadow only comes from what lies in the direction of the light.
   */
  function look() {
    const p = [], corner = k => new T.Vector3(k & 1 ? box.max.x : box.min.x, k & 2 ? box.max.y : box.min.y, k & 4 ? box.max.z : box.min.z); view.setFromProjectionMatrix(over4.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    for (const f of [[0, 1, 3, 2], [4, 5, 7, 6], [0, 1, 5, 4], [2, 3, 7, 6], [0, 2, 6, 4], [1, 3, 7, 5]]) {
      let q = f.map(corner);
      for (const plane of view.planes.slice(0, 4)) { const out = []; for (let i = 0; i < q.length; i++) { const a = q[i], b = q[(i + 1) % q.length], u = plane.distanceToPoint(a), v = plane.distanceToPoint(b); if (u >= 0) out.push(a); if (u < 0 !== v < 0) out.push(a.clone().lerp(b, u / (u - v))); } q = out; }
      p.push(...q);
    }
    if (box.containsPoint(camera.position)) p.push(camera.position.clone()); if (p.length < 3) { seenArea.middle.copy(middle); seenArea.radius = radius; return; }
    part.setFromPoints(p); part.getCenter(seenArea.middle); let far = 0; for (const v of p) far = Math.max(far, v.distanceTo(seenArea.middle)); if (far > radius) { seenArea.middle.copy(middle); far = radius; } seenArea.radius = far * 1.04;
  }
  const view = new T.Frustum(), over4 = new T.Matrix4(), part = new T.Box3();
  /** Direction of the key light, moved inside its soft box. The first pictures stay near the middle: the shadows grow soft, they do not jump. */
  function sunAt(i, n) { const r = sun.spread * Math.sqrt((i + .5) / n), a = i * 2.399963229728653; return dir.copy(sun.dir).addScaledVector(side, r * Math.cos(a)).addScaledVector(over, r * Math.sin(a)).normalize(); }
  function setSun(d) { sun.dir.copy(d).normalize(); side.crossVectors(sun.dir, zUp ? new T.Vector3(0, 0, 1) : new T.Vector3(0, 1, 0)); if (side.lengthSq() < 1e-4) side.set(1, 0, 0); side.normalize(); over.crossVectors(side, sun.dir); U.uSunDir.value.copy(sun.dir); }
  setSun(sun.dir); U.uSunColor.value.copy(sun.color);

  /* ---------------- hidden corners, measured on screen */
  const seen = {uDome: {value: dome.depth}, uDomeMatrix: {value: dome.matrix}, uDomeDir: {value: new T.Vector3()}, uDomeSoft: {value: 0}, uMorph: U.uMorph, uMm: U.uMm};
  const corner = () => new T.ShaderMaterial({...cutSettings(), uniforms: seen, side: T.DoubleSide, clipping: true, toneMapped: false, blending: T.CustomBlending, blendSrc: T.OneFactor, blendDst: T.OneFactor, transparent: false,
    vertexShader: `#include <common>\n#include <morphtarget_pars_vertex>\n#include <clipping_planes_pars_vertex>\n${cutVertexPars}\n${morphGLSL}\nuniform float uMm; varying vec3 vWorld, vNor;
      void main() {
        #include <beginnormal_vertex>
        #include <morphnormal_vertex>
        #include <begin_vertex>
        #include <morphtarget_vertex>
        transformed = moved(transformed);
        #if NUM_CLIPPING_PLANES > 0
          transformed -= normalize(objectNormal) * .012 / uMm;
        #endif
        #ifdef USE_INSTANCING
          transformed = (instanceMatrix * vec4(transformed, 1.)).xyz; objectNormal = mat3(instanceMatrix) * objectNormal;
        #endif
        vec4 world = modelMatrix * vec4(transformed, 1.); vWorld = world.xyz; vNor = mat3(modelMatrix) * objectNormal;
        vec4 mvPosition = viewMatrix * world; gl_Position = projectionMatrix * mvPosition;
        #include <clipping_planes_vertex>
        ${cutVertex}
      }`,
    fragmentShader: `#include <common>\n#include <clipping_planes_pars_fragment>
      uniform highp sampler2DShadow uDome; uniform mat4 uDomeMatrix; uniform vec3 uDomeDir; uniform float uDomeSoft; varying vec3 vWorld, vNor;
      void main() {
        vec3 p = vWorld, n = dot(vNor, vNor) > .01 ? normalize(vNor) : normalize(cross(dFdx(vWorld), dFdy(vWorld))); if (!gl_FrontFacing) n = -n;
        #if NUM_CLIPPING_PLANES > 0
          vec4 cut = clippingPlanes[0];
          #ifndef HARD_CUT
            if (dot(vClipPosition, cut.xyz) > cut.w) discard;
          #endif
          if (!gl_FrontFacing) { n = inverseTransformDirection(-cut.xyz, viewMatrix); p = cameraPosition + (vWorld - cameraPosition) * (cut.w / dot(vClipPosition, cut.xyz)); }
        #endif
        float w = dot(n, uDomeDir); if (w <= 0.) { gl_FragColor = vec4(0.); return; }
        vec3 c = (uDomeMatrix * vec4(p + n * uDomeSoft, 1.)).xyz; float v = c.x < 0. || c.y < 0. || c.x > 1. || c.y > 1. ? 1. : texture(uDome, c);
        gl_FragColor = vec4(v * w, w, 0., 1.);
      }`});
  const corners = [corner(), corner()], share = createPass('varying vec2 vUv; uniform sampler2D t; void main() { vec2 m = texture2D(t, vUv).rg; gl_FragColor = vec4(m.g > 0. ? m.r / m.g : 1.); }', {t: {value: null}});
  /**
   * The same for the flat surfaces. How far the edge of a shadow is spread follows the distance of the part that throws it, and the gap between two
   * directions of the sky: with 80 of them the shadows of tall parts melt into one soft shadow instead of a fan of single ones.
   */
  const flat = createPass(/* glsl */`varying vec2 vUv; uniform vec4 box; uniform float z, zUp, part; uniform highp sampler2DShadow map; uniform sampler2D far; uniform mat4 matrix; uniform vec3 way; uniform float lift, spread, wide, reach;
    void main() { vec2 q = mix(box.xy, box.zw, vUv); vec3 p = zUp > .5 ? vec3(q, z) : vec3(q.x, z, -q.y); float w = zUp > .5 ? way.z : way.y; if (w <= 0.) discard;
      vec3 c = (matrix * vec4(p + way * lift, 1.)).xyz; float v = 0., s = spread, turn = 6.2831853 * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))));
      if (wide > 0.) { float sum = 0., n = 0.; for (int i = 0; i < 10; i++) { float r = sqrt((float(i) + .5) / 10.) * reach, a = float(i) * 2.399963 + turn, d = texture2D(far, c.xy + r * vec2(cos(a), sin(a))).r; if (d < c.z - .002) { sum += d; n++; } } s = n > 0. ? clamp((c.z - sum / n) * wide, spread, reach) : spread; }
      for (int i = 0; i < 16; i++) { float r = sqrt((float(i) + .5) / 16.) * s, a = float(i) * 2.399963 + turn; v += texture(map, vec3(c.xy + r * vec2(cos(a), sin(a)), c.z - s * .10)); }
      v = c.x < 0. || c.y < 0. || c.x > 1. || c.y > 1. ? 1. : v / 16.;
      gl_FragColor = part < .5 ? vec4(v, 1., 0., 0.) : vec4(0., 0., v, 1.); }`,
    {box: {value: new T.Vector4()}, z: {value: 0}, zUp: {value: zUp ? 1 : 0}, part: {value: 0}, map: {value: null}, far: {value: null}, matrix: {value: null}, way: {value: new T.Vector3()}, lift: {value: 0}, spread: {value: 0}, wide: {value: 0}, reach: {value: 0}},
    {blending: T.CustomBlending, blendSrc: T.OneFactor, blendDst: T.OneFactor, blendSrcAlpha: T.OneFactor, blendDstAlpha: T.OneFactor});
  /** n: how many directions the sky is made of. to: 'work' for a new picture of the light, 'front' for the one that is shown. */
  function lightPlanes(map, way, part, n = DOME, to = 'work') {
    const u = flat.uniforms, auto = renderer.autoClear, sky = part === 0, span = 2 * map.radius; renderer.autoClear = false; u.map.value = map.depth; u.far.value = map.target.texture; u.matrix.value = map.matrix; u.way.value.copy(way); u.part.value = part; u.lift.value = 2.2 * map.radius / map.size * 2;
    // half the angle between two neighbouring directions, as a share of the distance; distances run from 0 to 1 over 2 x reach
    u.wide.value = sky ? .80 * Math.sqrt(2 / n) * 2 * map.reach / span : 0; u.reach.value = sky ? .30 * Math.min(1, 6 / Math.sqrt(n)) * radius / span : 0;
    for (const p of planes) { u.spread.value = (p.blur ?? 0) * (sky ? 1.4 : 1) / span; u.box.value.set(...p.box); u.z.value = p.z; renderer.setRenderTarget(p.sheets[p[to]]); flat.draw(renderer); }
    renderer.autoClear = auto;
  }
  const clearSheet = t => { const a = renderer.getClearAlpha(); renderer.getClearColor(dye); renderer.setRenderTarget(t); renderer.setClearColor(0, 0); renderer.clear(); renderer.setClearColor(dye, a); };
  /** Shadows on the flat surfaces after a change of shape. They do not depend on the camera, so the work goes on while it moves. */
  let job = null, late = 0, turnAt = 0, following = false;
  const DOME = 96, points = createCorners(renderer, createPass);
  const lift = v => zUp ? v : v.set(v.x, v.z, -v.y);
  function restartPlanes() { for (const p of planes) { p.work = 1 - p.front; clearSheet(p.sheets[p.work]); } job = {sky: 0, sun: 0, low: 0}; renderer.setRenderTarget(null); }
  /** Every fourth direction first: after a quarter of the work the shadows are right, if a little coarse. */
  const quarter = DOME / 4, inTurn = i => i % quarter * 4 + Math.floor(i / quarter), LOW = 28;
  function workPlanes(n) {
    for (; job && n > 0; n--) {
      if (job.sky === 0) points.begin(standing);               // not before things have come to rest
      if (job.sky < DOME) { const way = lift(domeAt(inTurn(job.sky))), up = zUp ? way.z : way.y; shade(dome, way); lightPlanes(dome, way, 0, job.sky < quarter ? quarter : DOME); points.add(dome, way, 1 / (DOME * Math.max(.06, up))); job.sky++; }
      else if (job.low < LOW) { const way = sky(job.low * 2 + 1), up = zUp ? way.z : way.y; if (up > 0) { if (zUp) way.z = -way.z; else way.y = -way.y; } shade(dome, way); points.add(dome, way, 2 / LOW); if (++job.low === LOW) points.end(); }      // undersides see the bench
      if (job.sun < SUNS) { shade(soft, sunAt(job.sun, SUNS)); lightPlanes(soft, dir, 1); job.sun++; }
      if (job.sky === quarter && !following) showPlanes();
      if (job.sky >= DOME && job.low >= LOW && job.sun >= SUNS) { job = null; following = false; showPlanes(); }
    }
  }
  /**
   * While parts move, the shadows on bench and flour follow them: what was there fades within a few pictures and new directions are added all the
   * time. Without that the flour would stay black where a head has just gone away.
   */
  const fadeOut = createPass('uniform float keep; void main() { gl_FragColor = vec4(keep); }', {keep: {value: .8}}, {blending: T.CustomBlending, blendSrc: T.ZeroFactor, blendDst: T.SrcAlphaFactor, blendSrcAlpha: T.ZeroFactor, blendDstAlpha: T.SrcAlphaFactor});
  function followPlanes(dt) {
    if (!planes.length) return; following = true; const n = pace < .012 ? 6 : pace < .019 ? 3 : pace < .032 ? 2 : 1, auto = renderer.autoClear; renderer.autoClear = false; fadeOut.uniforms.keep.value = Math.exp(-Math.max(.008, Math.min(.06, dt)) / .16);
    for (const p of planes) { renderer.setRenderTarget(p.sheets[p.front]); fadeOut.draw(renderer); p.uniforms.uPlaneOn.value = 1; } renderer.autoClear = auto;
    for (let i = 0; i < n; i++) { const way = lift(domeAt(turnAt++ % 512)); shade(dome, way); lightPlanes(dome, way, 0, 20, 'front'); } lightPlanes(key, sun.dir, 1, 1, 'front');
  }
  function showPlanes() { for (const p of planes) { p.front = p.work; p.uniforms.uPlane.value = p.sheets[p.front].texture; p.uniforms.uPlaneOn.value = 1; } }

  /* ---------------- sheets of the picture at rest */
  let behind = sheet(true, true), one = sheet();
  const mean = float(T.RGBAFormat, false), sums = float(T.RGFormat, true), ao = sheetR();
  function sheetR() { const t = new T.WebGLRenderTarget(4, 4, {format: T.RedFormat, depthBuffer: false, minFilter: T.LinearFilter, magFilter: T.LinearFilter, generateMipmaps: false}); t.scissorTest = true; return t; }
  const add = createPass('varying vec2 vUv; uniform sampler2D t; uniform float top; void main() { vec4 c = texture2D(t, vUv); gl_FragColor = vec4(min(c.rgb, vec3(top)), c.a); }', {t: {value: one.texture}, top: {value: 1e3}},
    {blending: T.CustomBlending, blendSrc: T.ConstantAlphaFactor, blendDst: T.OneMinusConstantAlphaFactor, blendSrcAlpha: T.ConstantAlphaFactor, blendDstAlpha: T.OneMinusConstantAlphaFactor});
  const copy = createPass('varying vec2 vUv; uniform sampler2D t; void main() { gl_FragColor = vec4(texture2D(t, vUv).rgb, 1.); }', {t: {value: behind.texture}});
  /** A traced picture that was worked out smaller or larger than the screen: smooth curves through its points (Catmull-Rom), never brighter or darker than the four next to it. */
  const larger = `varying vec2 vUv; uniform sampler2D t; uniform vec2 size;
    void main() {
      vec2 p = vUv * size, c = floor(p - .5) + .5, f = p - c, w0 = f * (-.5 + f * (1. - .5 * f)), w1 = 1. + f * f * (-2.5 + 1.5 * f), w2 = f * (.5 + f * (2. - 1.5 * f)), w3 = f * f * (-.5 + .5 * f), w12 = w1 + w2, a = (c - 1.) / size, d = (c + 2.) / size, m = (c + w2 / w12) / size;
      vec4 s = texture2D(t, m) * w12.x * w12.y + texture2D(t, vec2(m.x, a.y)) * w12.x * w0.y + texture2D(t, vec2(a.x, m.y)) * w0.x * w12.y + texture2D(t, vec2(d.x, m.y)) * w3.x * w12.y + texture2D(t, vec2(m.x, d.y)) * w12.x * w3.y; s /= w12.x * w12.y + w12.x * w0.y + w0.x * w12.y + w3.x * w12.y + w12.x * w3.y;
      vec4 q0 = texture2D(t, c / size), q1 = texture2D(t, (c + vec2(1., 0.)) / size), q2 = texture2D(t, (c + vec2(0., 1.)) / size), q3 = texture2D(t, (c + 1.) / size); gl_FragColor = clamp(s, min(min(q0, q1), min(q2, q3)), max(max(q0, q1), max(q2, q3)));
    }`, growing = {t: {value: null}, size: {value: new T.Vector2(1, 1)}}, grow = createPass(larger, growing, {transparent: true, blending: T.CustomBlending, blendSrc: T.OneFactor, blendDst: T.OneMinusSrcAlphaFactor, blendEquation: T.AddEquation});
  const collectRays = createPass(larger, growing, {blending: T.CustomBlending, blendSrc: T.ConstantAlphaFactor, blendDst: T.OneMinusConstantAlphaFactor, blendSrcAlpha: T.ConstantAlphaFactor, blendDstAlpha: T.OneMinusConstantAlphaFactor});
  const lay = createPass('varying vec2 vUv; uniform sampler2D t; uniform float dither; void main() { vec4 c = texture2D(t, vUv); c.rgb += dither * (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))) - .5) / 255.; gl_FragColor = c; }', {t: {value: mean.texture}, dither: {value: 1}},
    {blending: T.CustomBlending, blendSrc: T.OneFactor, blendDst: T.OneMinusSrcAlphaFactor, blendSrcAlpha: T.OneFactor, blendDstAlpha: T.OneMinusSrcAlphaFactor});
  const deep = createPass('varying vec2 vUv; uniform highp sampler2D t; void main() { gl_FragDepth = texture2D(t, vUv).r; gl_FragColor = vec4(0.); }', {t: {value: behind.depthTexture}}, {depthTest: true, depthWrite: true, colorWrite: false, depthFunc: T.LessEqualDepth});
  const mist = float(T.RGBAFormat, true); mist.isXRRenderTarget = mist.isMist = true; mist.texture.colorSpace = T.SRGBColorSpace;      // same programs as for the screen
  /** Lays the soft light over the picture. Of the four nearest points those at the same distance count, so it ends exactly at the edges of parts. */
  const veil = createPass(/* glsl */`varying vec2 vUv; uniform sampler2D t; uniform highp sampler2D d; uniform vec2 size, lens;
    float way(vec2 q) { return lens.x * lens.y / (lens.y - texture2D(d, q).r * (lens.y - lens.x)); }
    void main() {
      vec2 p = vUv * size - .5, f = fract(p), c = floor(p) + .5; float z = way(vUv), sum = 0.; vec4 s = vec4(0.);
      for (int i = 0; i < 4; i++) { vec2 o = vec2(i & 1, i >> 1), q = (c + o) / size, b = mix(1. - f, f, o); float k = (b.x * b.y + .002) / (.004 + abs(way(q) - z) / z); s += texture2D(t, q) * k; sum += k; }
      gl_FragColor = s / sum;
    }`, {t: {value: mist.texture}, d: {value: null}, size: {value: new T.Vector2(1, 1)}, lens: {value: new T.Vector2(1, 2)}},
    {blending: T.CustomBlending, blendSrc: T.OneFactor, blendDst: T.OneMinusSrcAlphaFactor, blendSrcAlpha: T.OneFactor, blendDstAlpha: T.OneMinusSrcAlphaFactor});
  /** The picture as it was before a change, laid over the new one with less and less weight. */
  const before = sheet(), veil2 = createPass('varying vec2 vUv; uniform sampler2D t; uniform float share; uniform vec2 part; void main() { gl_FragColor = vec4(texture2D(t, vUv * part).rgb, share); }', {t: {value: before.texture}, share: {value: 0}, part: {value: new T.Vector2(1, 1)}},
    {blending: T.CustomBlending, blendSrc: T.SrcAlphaFactor, blendDst: T.OneMinusSrcAlphaFactor, blendSrcAlpha: T.ZeroFactor, blendDstAlpha: T.OneFactor});
  let fade = 0, fadeTime = .35, drawn = false;
  const mixer = createPass('varying vec2 vUv; uniform sampler2D t, n; uniform float share; void main() { gl_FragColor = mix(texture2D(t, vUv), texture2D(n, vUv), share); }', {t: {value: null}, n: {value: null}, share: {value: 0}}), blended = float(T.RGBAFormat, false);
  const punch = new T.ShaderMaterial({vertexShader: 'void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }', fragmentShader: 'void main() { gl_FragColor = vec4(0.); }', side: T.DoubleSide, blending: T.NoBlending, toneMapped: false});

  /* ---------------- when the graphics driver stumbles */
  /** Everything that was drawn into pictures is gone after a restart of the graphics chip: work it out again. */
  function renew() { for (const p of planes) p.uniforms.uPlaneOn.value = 0; job = null; keyOld = shapeNew = true; sorted = false; restart(); }
  let tries = 0;
  /** Now and then a driver fails to build a program although nothing is wrong with it. One more try then, instead of a hole in the picture. */
  renderer.debug.onShaderError = (g, program, vertex, fragment) => {
    if (g.isContextLost()) return;
    const why = [g.getProgramInfoLog(program), g.getShaderInfoLog(vertex), g.getShaderInfoLog(fragment)].filter(Boolean).join(' ').trim();
    if (!why && tries++ < 4) { setTimeout(() => { scene.traverse(o => { for (const m of [o.material ?? []].flat()) m.dispose(); }); for (const m of [...shades, ...deepShades, ...corners, punch, ...[share, flat, add, copy, lay, deep, fadeOut, veil2, mixer].map(q => q.material)]) m.dispose(); renew(); }, 60); return; }
    console.error('KinoCam: a shader could not be built. ' + why.slice(0, 900));
  };

  /* ---------------- groups */
  let cutting = null, anyMoving = false, anyGlow = false, anyHaze = false, anyClear = false, sorted = false, regroup = false, standing = [];
  const holes = new Map();
  function sort() {
    sorted = true; cutting = null; anyMoving = anyGlow = anyHaze = anyClear = false; standing = []; box.makeEmpty(); const t = new T.Box3();
    (function walk(o, group, shown) {
      group = o.userData.stage ?? group; shown = shown && o.visible;
      if ((o.isMesh || o.isLine || o.isPoints) && !o.userData.welded && !o.userData.isHole) {
        const m = Array.isArray(o.material) ? o.material[0] : o.material, cut = m.clippingPlanes?.length && !m.transparent && (m.isMeshStandardMaterial || m.clipping);
        const l = group === 'moving' ? MOVING : group === 'glow' ? GLOW : group === 'haze' ? HAZE : group === 'ground' ? GROUND : m.transparent ? CLEAR : cut ? CUT : SOLID;
        o.layers.set(l);
        if (shown) {
          if (l === CUT) cutting = m.clippingPlanes; if (l === GLOW) anyGlow = true; if (l === HAZE) anyHaze = true; if (l === CLEAR) anyClear = true;
          if (l === MOVING) { anyMoving = true; if (!holes.has(o) && o.userData.hole !== null) { const h = new T.Mesh(o.userData.hole ?? o.geometry, punch); h.userData.isHole = true; h.layers.set(HOLE); h.frustumCulled = false; h.renderOrder = -1; o.add(h); holes.set(o, h); } }
          if (l === SOLID || l === CUT) { standing.push(o); if (!o.geometry.boundingBox) o.geometry.computeBoundingBox(); if (!o.userData.boundless) box.union(t.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld)); }
        }
      }
      for (const c of [...o.children]) walk(c, group, shown);
    })(scene, undefined, true);
    if (!box.isEmpty()) { box.getCenter(middle); radius = whole.radius = box.getSize(size3).length() * .5; reach = radius * 1.05; }
  }

  /* ---------------- sizes */
  let sharp = 1, pin = 0, W = 4, H = 4, left = 0, ratio = 1, best = 1, liveRatio = 1, w = 4, h = 4, shapeNew = true;
  /** fixed: exactly this many pixels per point, for pictures of a given size. */
  function resize(width, height, inset = 0, fixed = 0) {
    W = width; H = height; const dpr = Math.min(window.devicePixelRatio || 1, 2); best = fixed || Math.max(.5, Math.min(dpr * sharp, Math.sqrt(maxPixels * (sharp > 1 || high ? 4 : 1) * Math.max(1, sharp * sharp) / Math.max(1, W * H)), renderer.capabilities.maxTextureSize / Math.max(W, H)));
    liveRatio = Math.min(best, Math.max(live.min ?? .8, liveRatio === 1 ? Math.min(best, Math.sqrt((live.pixels ?? 1.5e6) / (W * H))) : liveRatio));
    w = Math.round(W * best); h = Math.round(H * best); for (const s of [behind, one, mean, sums, ao, before, blended]) s.setSize(w, h); fade = 0; traced = null; mist.setSize(Math.ceil(w / 2), Math.ceil(h / 2)); veil.uniforms.size.value.set(mist.width, mist.height); U.uAoInfo.value.set(1 / w, 1 / h, 0, 0); high?.resize(w, h); setInset(inset); setRatio(fixed || (high ? best : liveRatio)); restart();
  }
  function setInset(px) { left = px; for (const s of [behind, one, mean, sums, ao, before, blended]) s.scissor.set(Math.floor(px * best), 0, w, h); mist.scissor.set(Math.floor(px * best / 2), 0, w, h); restart(); }
  function setRatio(r) { if (Math.abs(r - ratio) > .001 || renderer.getPixelRatio() !== r) { ratio = r; renderer.setPixelRatio(r); onRatio(r); } }

  /* ---------------- one picture */
  const last = {view: new T.Matrix4(), lens: new T.Matrix4()}, P = new T.Matrix4();
  let moves = 0, tracing = false, calm = 0, passes = 0, skies = 0, waves = 1, hold = false, pace = 0, slow = 0, dull = 0, topUntil = 0, top = Infinity;
  /** Starts the picture at rest over again. */
  function restart() { passes = skies = 0; calm = 0; }
  function touch(shape = false) { restart(); sorted = false; if (shape) { shapeNew = true; keyOld = true; } }
  /** The controls work the camera out again for every picture, with rounding errors in the last digits: that is not a movement. */
  function differs(a, b, far) { for (let i = 0; i < 16; i++) if (Math.abs(a.elements[i] - b.elements[i]) > (i > 11 ? 2e-7 * far : 3e-7)) return true; return false; }
  function moved() { const far = Math.max(radius, camera.position.distanceTo(middle)); if (!differs(last.view, camera.matrixWorld, far) && !differs(last.lens, camera.projectionMatrix, 1)) return false; last.view.copy(camera.matrixWorld); last.lens.copy(camera.projectionMatrix); return true; }

  function drawLive() {
    if (!sorted) sort();
    if (keyOld) { keyOld = false; shade(key, sun.dir); }
    useSun(key, sun.blur); U.uAoInfo.value.z = 0; haveRays = false; if (calm < 1) raysNow = 0;
    if (!high) { renderer.setRenderTarget(screen); groups(ALL); return; }
    high.prepare(camera, Math.min(1, liveRatio / best)); mirror(); mirrorFor = 'live'; const j = screen ? null : high.jitter(); if (j) nudge(j[0], j[1]);
    const o = !screen && tracer?.ready && !taking && takenAt === shapeAt && !moves && tracer.options(); liveTrace = Boolean(o && o.live && !o.off && !tooSlow);
    if (liveTrace) {                                         // rays instead of the drawn parts: what moves by itself, and the light in the air, is still drawn
      if (j) settle(); const k = LIVE[traceStep], tw = Math.max(64, Math.round(w * k)), th = Math.max(64, Math.round(h * k)); if (tracer.size[0] !== tw || tracer.size[1] !== th) tracer.resize(tw, th, true); const rays = tracer.live(camera, {plane: o.plane, lens: null, bounces: Math.min(o.bounces, 5)}, Math.floor(left * best * tw / w));
      const auto = renderer.autoClear; blank(high.sheet); renderer.autoClear = false; groups(bit(SOLID, CUT, GROUND, MOVING)); grow.uniforms.t.value = rays; grow.uniforms.size.value.set(tw, th); grow.draw(renderer); keepRays(); renderer.setRenderTarget(high.sheet); if (anyGlow || anyHaze) groups(bit(GLOW, HAZE)); renderer.autoClear = auto; high.finish(j ? high.calm(camera) : high.sheet, screen); return;      // every ray meets its point at another place: averaged over some pictures that makes smooth edges
    }
    bend(high.sheet, bit(SOLID, CUT, GROUND, MOVING)); if (j) settle(); high.finish(j ? high.calm(camera) : high.sheet, screen);
  }
  /** Clears a sheet to nothing: no colour, not covered. */
  function blank(target, colour = true) { const a = renderer.getClearAlpha(); renderer.getClearColor(dye); renderer.setClearColor(0, 0); renderer.setRenderTarget(target); renderer.clear(colour, true, false); renderer.setClearColor(dye, a); }
  let mirrorFor = '';
  /** High Rendering: the machine as the bench sees it. */
  function mirror() { if (!planes.length || !high.above(camera)) return; const eye2 = high.reflect(camera), auto = renderer.autoClear; blank(high.mirror); renderer.autoClear = false; high.simple(() => groups(bit(SOLID, CUT, MOVING), eye2)); renderer.autoClear = auto; }
  /** High Rendering: everything solid, then the clear parts with that picture behind them, then the light. */
  function bend(target, solid, glow = true) {
    const auto = renderer.autoClear; blank(target); renderer.autoClear = false; groups(solid);
    if (anyClear) { if (target.samples > 0) U.hBehind.value = target.texture; else { high.copy(target, high.aux); U.hBehind.value = high.aux.texture; } renderer.setRenderTarget(target); groups(bit(CLEAR)); }
    if (glow && (anyGlow || anyHaze)) groups(bit(GLOW, HAZE)); renderer.autoClear = auto;
  }
  /** Moves the pixel grid by a part of a pixel, and with a lens the eye to another place on it: what is in focus stays where it is. */
  const eyeHome = new T.Matrix4(), eyeBack = new T.Matrix4(), step3 = new T.Vector3();
  function nudge(x, y, i = -1) {
    P.copy(camera.projectionMatrix); const e = camera.projectionMatrix.elements; e[8] += 2 * x / w; e[9] += 2 * y / h; const l = i >= 0 ? quality.lens?.(sharpAt) : null; shifted = Boolean(l); if (!l) return;
    const r = l.radius * Math.sqrt(halton(i, 5)), a = 2 * Math.PI * halton(i, 7), dx = r * Math.cos(a), dy = r * Math.sin(a); eyeHome.copy(camera.matrixWorld); eyeBack.copy(camera.matrixWorldInverse); step3.set(dx, dy, 0).applyMatrix4(camera.matrixWorld); camera.matrixWorld.setPosition(step3); camera.matrixWorldInverse.copy(camera.matrixWorld).invert(); camera.matrixWorldAutoUpdate = false; e[8] -= dx * e[0] / l.focus; e[9] -= dy * e[5] / l.focus;
  }
  /** The lens finds what stands in the middle of the view: the scene is measured there once when the view comes to rest. Its distance is known a picture or two later. */
  const probe = new T.WebGLRenderTarget(24, 24, {type: T.FloatType, minFilter: T.NearestFilter, magFilter: T.NearestFilter, generateMipmaps: false}), pupil = new T.Camera(), dye2 = new T.Color(); let sharpAt = null, aiming = 0; pupil.matrixAutoUpdate = pupil.matrixWorldAutoUpdate = false;
  function aimLens() {
    const id = ++aiming, m = camera.projectionMatrix.elements, e = pupil.projectionMatrix.copy(camera.projectionMatrix).elements, sy = .07, sx = sy * h / w, cx = -m[8], cy = -m[9]; for (let c = 0; c < 16; c += 4) { e[c] = (e[c] - cx * e[c + 3]) / sx; e[c + 1] = (e[c + 1] - cy * e[c + 3]) / sy; }
    pupil.projectionMatrixInverse.copy(pupil.projectionMatrix).invert(); pupil.matrixWorld.copy(camera.matrixWorld); pupil.matrixWorldInverse.copy(camera.matrixWorldInverse); const a = renderer.getClearAlpha(); renderer.getClearColor(dye2); renderer.setClearColor(0xffffff, 1); plain(pupil, probe, deepShades, true); renderer.setClearColor(dye2, a);
    const px = new Float32Array(4 * 576), job = renderer.readRenderTargetPixelsAsync(probe, 0, 0, 24, 24, px), p10 = m[10], p14 = m[14]; renderer.setRenderTarget(null);
    job.then(() => { if (id !== aiming) return; const all = []; for (let i = 0; i < px.length; i += 4) if (px[i] < .99999) all.push(p14 / (px[i] * 2 - 1 + p10)); all.sort((x, y) => x - y); sharpAt = all.length > 90 ? all[Math.floor(all.length * .35)] : null; aiming = 0; }, () => { aiming = 0; });
  }
  let shifted = false;
  function settle() { camera.projectionMatrix.copy(P); if (shifted) { camera.matrixWorld.copy(eyeHome); camera.matrixWorldInverse.copy(eyeBack); camera.matrixWorldAutoUpdate = true; shifted = false; } }
  function still(target, mask) { renderer.setRenderTarget(target); groups(mask); }
  function skyPass(i, turn = i) {
    if (i === 0) { clearSheet(sums); look(); }
    const way = sky(turn), group = i >> 3; shade(dome, way, seenArea);
    nudge(halton(group, 2) - .5, halton(group, 3) - .5);       // every eighth direction another place in the pixel, or single dots stay on edges
    if (i % 8 === 0) { renderer.setRenderTarget(sums); renderer.clear(false, true, false); corners.forEach(m => { m.colorWrite = false; m.depthWrite = true; }); plain(camera, sums, corners, false); corners.forEach(m => { m.colorWrite = true; m.depthWrite = false; }); }
    seen.uDomeDir.value.copy(way); seen.uDomeSoft.value = 1.5 * 2 * dome.radius / dome.size;
    plain(camera, sums, corners, false); settle();
    if (i === SKIES - 1 || i % 8 === 7 || turn !== i) { share.uniforms.t.value = sums.texture; renderer.setRenderTarget(ao); share.draw(renderer); }
  }
  /** n: how many pictures there will be. With few of them every shadow gets its own soft edge. */
  function picturePass(i, n = PASSES) {      // n below 20: a quick picture for a report
    shade(soft, sunAt(i, n), seenArea); useSun(soft, sun.blur * (n < 20 ? .9 : .55), n < 20 ? 7 : 1);
    U.uAo.value = ao.texture; U.uAoInfo.value.set(1 / w, 1 / h, n < 20 ? 1 : Math.min(1, i / 9), 0);
    if (high) {
      high.prepare(camera, 1, i); if (i === 0 || mirrorFor !== 'still') { useSun(key, sun.blur); mirror(); mirrorFor = 'still'; useSun(soft, sun.blur * .55, 1); }
      if (i === 0) bend(behind, bit(SOLID, CUT, GROUND), false);
      nudge(halton(i, 2) - .5, halton(i, 3) - .5, i); U.hEyeMatrix.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); bend(one, bit(SOLID, CUT, GROUND, HOLE), false); settle();
    } else {
      if (i === 0) still(behind, STILL);
      nudge(halton(i, 2) - .5, halton(i, 3) - .5, i); still(one, STILL | bit(HOLE)); settle();
    }
    add.material.blendAlpha = 2 / (i + 2);                 // later pictures count more: they know the dark corners better
    const auto = renderer.autoClear; renderer.autoClear = false; renderer.setRenderTarget(mean); add.draw(renderer); renderer.autoClear = auto;
  }
  function drawKept() {
    const auto = renderer.autoClear; if (high) { high.prepare(camera, 1); blank(high.rest); } renderer.setRenderTarget(high ? high.rest : screen); renderer.autoClear = false; renderer.clear(false, true, false);
    lay.uniforms.t.value = traced ? blended.texture : mean.texture;
    if (anyMoving) { copy.draw(renderer); useSun(key, sun.blur); camera.layers.mask = bit(MOVING); renderer.render(scene, camera); lay.draw(renderer); }
    else { lay.material.blending = T.NoBlending; lay.draw(renderer); lay.material.blending = T.CustomBlending; }
    if (anyHaze) {                                           // soft light at half the size: a quarter of the work, and nothing in it is sharp enough to miss the rest
      blank(mist); deep.draw(renderer); camera.layers.mask = bit(HAZE); renderer.render(scene, camera);
      renderer.setRenderTarget(high ? high.rest : screen); veil.uniforms.d.value = behind.depthTexture; veil.uniforms.lens.value.set(camera.near, camera.far); veil.draw(renderer);
    }
    if (anyGlow) { deep.draw(renderer); camera.layers.mask = bit(GLOW); renderer.render(scene, camera); }
    renderer.autoClear = auto; if (high) high.finish(high.rest, screen);
  }
  /* ---------------- the ray tracer takes over while the view rests */
  let traced = null, shapeAt = 0, takenAt = -1, taking = false, share2 = 0, rate = 6e-4, row = 0, cleanAt = -1, cleaned = null, watch = null, lastMs = 0, lastDone = 0, real = 0, liveTrace = false, traceStep = 3, slowRay = .022, tooSlow = false, pinned = false; const LIVE = [1.5, 1.25, 1, .75, .5, .35];      // rays per point of the screen and direction while something moves: more than one smooths the edges
  /** t: a tracer of studio/tracer.js with {options()}: {samples, bounces, budget, clean, plane, still, lens}, or null. */
  function setTracer(t, options) { if (tracer && tracer !== t) tracer.dispose(); tracer = t; tooSlow = false; tracer && (tracer.options = options); traced = null; takenAt = -1; row = 0; share2 = 0; watch ??= t ? stopwatch(renderer) : null; restart(); }
  /** Work of one picture on the traced one, in bands from the top to the bottom, never longer than the budget. Returns true while there is something to do. */
  function traceSome(dt) {
    if (!tracer) return false; const o = tracer.options(); if (o.off) { traced = null; return false; }
    if (takenAt !== shapeAt) { if (!taking && !job) { taking = true; const at = shapeAt; tracer.take(scene, {still: o.still}).then(ok => { taking = false; if (ok) { takenAt = at; row = 0; } }, e => { taking = false; takenAt = at; console.error('KinoCam: ray tracing could not be prepared', e); }); } return true; }
    if (!tracer.ready || taking) return true; if (raysNow) { raysNow = 0; haveRays = true; } const tw = Math.max(64, Math.round(w * (o.scale ?? 1))), th = Math.max(64, Math.round(h * (o.scale ?? 1))); tracer.resize(tw, th); if (tracer.samples >= o.samples) { return share2 < 1; }
    if (tracer.samples === 0 && row === 0) { lastDone = 0; real = 0; camera.updateMatrixWorld(); tracer.prepare(camera, {plane: o.plane, lens: quality.lens?.(sharpAt) ?? null, bounces: o.bounces}); cleanAt = -1; share2 = 0; }
    watch.poll(); const x0 = Math.min(tw - 1, Math.floor(left * best * tw / w)), wide = tw - x0; let spent = 0;
    while (spent < o.budget && tracer.samples < o.samples) {
      const rowsNow = Math.max(8, Math.min(th - row, tracer.band, Math.floor((o.budget - spent) / Math.max(1e-7, rate * wide)))), points = rowsNow * wide; watch.start(ms => { rate += (Math.max(1e-7, ms / points) - rate) * .25; lastMs = ms; });
      tracer.step([x0, th - row - rowsNow, wide, rowsNow]); watch.stop(); if (!watch.able) rate = Math.max(1e-7, rate * (dt > .024 ? 1.12 : dt < .018 ? .93 : 1)); row += rowsNow; spent += Math.max(rate * points, .2); if (row >= th) { row = 0; tracer.finish(); const t = performance.now(); if (lastDone && t - lastDone < 60000) real += (t - lastDone - real) * (real ? .2 : 1); lastDone = t; }
    }
    return true;
  }
  /**
   * The last pictures that were traced live, after the camera has come to rest: their mean has smooth edges. The still picture grows out of it, so nothing
   * flickers when the camera stops.
   */
  let raysNow = 0, haveRays = false; const lastRays = float(T.RGBAFormat, false); lastRays.scissorTest = false;
  function keepRays() {
    if (calm < 1) return; if (lastRays.width !== w || lastRays.height !== h) { lastRays.setSize(w, h); raysNow = 0; }
    raysNow++; collectRays.material.blendAlpha = 1 / raysNow; renderer.setRenderTarget(lastRays); collectRays.draw(renderer);
  }
  /** The traced picture comes in softly over the drawn one, as soon as it is the better of the two. */
  function blendTraced(dt) {
    if (!high) { traced = null; return; } const o = tracer?.options(), n = tracer?.samples ?? 0, from = haveRays ? 0 : o?.live && o.clean ? 1 : Math.min(o?.clean ? 6 : 24, o?.samples ?? 1); if (!tracer?.ready || o.off || takenAt !== shapeAt || n < from) { traced = null; return; }
    share2 = haveRays ? Math.max(0, Math.min(1, (n - 8) / 24)) : o.live ? 1 : Math.min(1, share2 + dt / .8); if (n && o.clean && n < 1200) { if (cleanAt < 0 || n >= cleanAt * 1.25 || n === o.samples && cleanAt !== n) { cleaned = tracer.clean(o.clean, Math.min(tracer.size[0] - 1, Math.floor(left * best * tracer.size[0] / w))); cleanAt = n; } } else cleaned = null;
    const k = share2 * share2 * (3 - 2 * share2); mixer.uniforms.t.value = haveRays ? lastRays.texture : mean.texture; mixer.uniforms.n.value = n ? cleaned ?? tracer.mean : lastRays.texture; mixer.uniforms.share.value = k; const auto = renderer.autoClear; renderer.autoClear = false; renderer.setRenderTarget(blended); mixer.draw(renderer); renderer.autoClear = auto; traced = true; if (haveRays && n >= 32) haveRays = false;
  }
  /**
   * High Rendering (an object of high.js) or null for the standard picture. The sheets of the still picture change their kind: full range of light
   * for the one, ready colours for the other.
   */
  function setHigh(h) {
    if (h === high) return; for (const t of [behind, one]) t.dispose(); high = h;
    if (h) { behind = float(T.RGBAFormat, true); behind.depthTexture = new T.DepthTexture(4, 4, T.UnsignedIntType); behind.depthTexture.minFilter = behind.depthTexture.magFilter = T.NearestFilter; one = float(T.RGBAFormat, true); } else { behind = sheet(true, true); one = sheet(); }
    add.uniforms.t.value = one.texture; copy.uniforms.t.value = behind.texture; deep.uniforms.t.value = behind.depthTexture; lay.uniforms.dither.value = h ? 0 : 1; add.uniforms.top.value = h ? 4 : 1e3;
    setPasses(); job = null; shapeNew = true; if (W > 4) resize(W, H, left); restart();
  }

  function setPasses() { PASSES = quality.passes || (high?.PASSES ?? 44); SKIES = Math.max(high?.SKIES ?? 72, Math.min(256, Math.round(PASSES * 1.4))); }
  /** Keeps the picture that is on the screen now, for a soft change. seconds: how long the old one fades over the new one. */
  function dissolve(seconds = .35) {
    if (!drawn || W < 8 || calmDown.matches || document.hidden || hold) return; const was = calm; screen = before; const mask = renderer.getScissorTest(); renderer.setScissorTest(false);
    try { scene.updateMatrixWorld(); camera.updateMatrixWorld(); if (passes >= SHOW && was >= WARM) { drawKept(); veil2.uniforms.part.value.set(1, 1); } else { drawLive(); veil2.uniforms.part.value.set(1, 1); } camera.layers.mask = ALL; fade = 1; fadeTime = seconds; } finally { screen = null; renderer.setRenderTarget(null); renderer.setScissorTest(mask); }
  }
  /** The old picture on top, less from picture to picture. */
  function layBefore(dt) { if (fade <= 0) return; fade = Math.max(0, fade - Math.min(dt, .05) / fadeTime); const auto = renderer.autoClear; renderer.autoClear = false; renderer.setRenderTarget(null); veil2.uniforms.share.value = fade * fade * (3 - 2 * fade); veil2.draw(renderer); renderer.autoClear = auto; }
  const calmDown = matchMedia('(prefers-reduced-motion: reduce)');

  return {
    dissolve, setTracer, get tracer() { return tracer; },
    /** The ray tracer has to look at the parts again, although no shape has changed. */
    retake() { takenAt = -1; traced = null; row = 0; tracer?.restart(); restart(); },
    /** passes: pictures of the still image (0: as many as this kind of picture needs), lens: () => {radius, focus} in units of the scene or null. */
    setQuality(q) { Object.assign(quality, q); setPasses(); restart(); },
    /** For the menu: what the ray tracer is doing. */
    /** For tests: traces moving pictures at this step of LIVE, whatever it takes. */
    pinLive(step) { pinned = step !== null; tooSlow = false; if (pinned) traceStep = step; },
    traceInfo: () => tracer ? {ready: tracer.ready, taking, samples: tracer.samples, goal: tracer.options().samples, rate, size: tracer.size, triangles: tracer.info.triangles, msPerSample: real || rate * tracer.size[0] * tracer.size[1], shown: Boolean(traced), row, live: liveTrace, tooSlow, liveScale: LIVE[traceStep], liveMs: 1000 * slowRay} : null,
    /** The key light comes from another direction from now on. */
    setSun(d) { setSun(d); touch(true); },
    renew, setHigh, get high() { return high; },
    /** The view is hidden: gives the memory of its pictures back. They are made anew when it is drawn again. */
    sleep() { for (const t of [behind, one, mean, sums, ao, mist, before, blended, lastRays, key.target, soft.target, dome.target]) t.dispose(); high?.sleep(); keyOld = true; drawn = false; fade = 0; traced = null; restart(); },
    /** Builds the programs of the stage in the background, so nothing stutters when the first picture comes to rest. */
    warm() {
      const box = new T.BoxGeometry(1e-6, 1e-6, 1e-6), jobs = [], back = renderer.getRenderTarget(), one1 = (target, ...materials) => { const room = new T.Scene(); for (const m of materials) { const q = new T.Mesh(m.depthTest === false || m === deep.material ? triangle : box, m); q.frustumCulled = false; room.add(q); } renderer.setRenderTarget(target); jobs.push(renderer.compileAsync(room, camera)); };
      one1(null, copy.material, lay.material, deep.material, veil.material, veil2.material); one1(one, punch); one1(mean, add.material, collectRays.material); one1(sums, corners[0]); one1(ao, share.material); one1(key.target, shades[0]); one1(dome.target, deepShades[0]); if (planes.length) one1(planes[0].sheets[0], flat.material, fadeOut.material);
      renderer.setRenderTarget(back); return Promise.all(jobs).catch(() => {});
    },
    /** More or fewer points than the screen has: 2 draws four for every one that is seen. */
    setSharp(k) { if (k === sharp) return; sharp = k; if (W > 4) { resize(W, H, left); } },
    resize, setInset, touch, sort, restart, key,
    /** New see-through things were added (rays, streaks): they get their place, the picture at rest stays. */
    regroup() { regroup = true; }, get ratio() { return ratio; }, get able() { return able; },
    /** 0 to 1: how far the picture at rest is. */
    get done() { return Math.min(1, (passes + skies) / (PASSES + SKIES)); },
    get kept() { return passes >= SHOW; },
    /** true while there is still something to improve or something moves by itself. */
    get busy() { return !hold && able && (passes < PASSES || !!job || fade > 0 || tracing); },
    info: () => ({high: !!high, passes, skies, ratio, liveRatio, best, w, h, waves, radius: +radius.toFixed(3), cutting: !!cutting, anyMoving, anyGlow, pace, sharpAt}),
    /** Shadows on bench and flour before the first picture is shown. */
    prime(n = 16) {
      if (!able) return; sort(); restartPlanes();                // a first quick version, the good one follows by itself
      for (let i = 0; i < n; i++) { const way = lift(domeAt(i)); shade(dome, way); lightPlanes(dome, way, 0, n); if (i < 8) { shade(soft, sunAt(i, 8)); lightPlanes(soft, dir, 1); } }
      showPlanes(); restartPlanes(); shapeNew = false;
    },
    /** The rest of that light, in small pieces while the page still shows that it is loading. most: longest time in ms. */
    async settle(most = 2600) { const t0 = performance.now(); let t = t0; while (job && performance.now() - t0 < most) { workPlanes(2); if (performance.now() - t > 14) { await new Promise(r => setTimeout(r, 0)); t = performance.now(); } } },
    /**
     * Draws one picture. dt: seconds since the last one, steady: false while something that stands still at other times is moving
     * (a drawer slides, the camera flies). Returns true when the picture at rest was used.
     */
    draw(dt, steady = true) {
      if (dt > 0 && dt < .25) pace += (dt - pace) * .12;
      scene.updateMatrixWorld(); camera.updateMatrixWorld(); scene.matrixWorldAutoUpdate = false;      // once per picture is enough for all its passes
      try { const r = this.compose(dt, steady); layBefore(dt); drawn = true; return r; } finally { scene.matrixWorldAutoUpdate = true; }
    },
    compose(dt, steady) {
      if (regroup) { regroup = false; sort(); }
      if (moved() || !steady) { if (!steady) sorted = false; restart(); } else calm++;
      const changed = shapeNew; if (shapeNew && able) { shapeNew = false; shapeAt++; if (!sorted) sort(); if (dt > 0 && drawn) moves = Math.min(4, moves + 1); if (moves < 2) { restartPlanes(); following = drawn; } else job = null; }
      if (hold || !able || calm < WARM) {                    // live
        if (!high) setRatio(liveRatio); tracing = false; traced = null;
        if (able && !hold && (moves > 1 || following)) { if (!sorted) sort(); if (keyOld) { keyOld = false; shade(key, sun.dir); } followPlanes(dt); if (!changed) { moves = Math.max(0, moves - .5); if (moves < 1 && !job) { moves = 0; restartPlanes(); } else if (job && (pace < .0195 || ++late % 3 === 0)) workPlanes(1); } }
        else if (job && steady && (pace < .0195 || ++late % 3 === 0)) workPlanes(1); drawLive(); tune(dt); return false;
      }
      if (moves > 0) { moves = 0; if (!job) restartPlanes(); } if (following && job) { if (keyOld) { keyOld = false; shade(key, sun.dir); } followPlanes(dt); }
      if (!sorted) sort();
      // the first pictures of the still are made while the live ones are still on screen
      if (calm === WARM) { waves = Math.max(1, Math.min(waves, 3)); if (quality.lens) aimLens(); }
      tracing = false; const own = high && tracer && !tracer.options().off && passes >= Math.min(PASSES, tracer.options().live ? SHOW : 14);      // a drawn picture first, then the traced one gets all the time
      if (own && !job) tracing = traceSome(dt);
      if (passes >= SHOW) blendTraced(dt);
      for (let k = 0; k < Math.round(waves) && !(own && !job); k++) {
        if (skies < SKIES) skyPass(skies++);
        if (skies < SKIES && passes >= SHOW) skyPass(skies++);
        if (job) { workPlanes(1); }      // the bench is part of the still picture: its shadows come first
        else if (skies > 7 && passes < PASSES && !aiming) picturePass(passes++);
      }
      if (passes < SHOW || raysNow && !traced) { drawLive(); camera.layers.mask = ALL; return false; }      // a view that was traced while it moved goes on like that until the still one has begun
      setRatio(best); drawKept(); high?.forget(); camera.layers.mask = ALL;
      if (passes < PASSES && dt > 0) { slow += ((dt * 1000) - slow) * .3; waves = slow < 13 ? Math.min(high ? 20 : 8, waves * 1.25) : slow > 27 ? Math.max(1, waves * .8) : waves; }
      return true;
    },
    /** Everything at once, for pictures of a report: a third of the work of the picture on screen, printed small it looks the same. */
    perfect() { const lens = quality.lens; quality.lens = null; scene.updateMatrixWorld(); camera.updateMatrixWorld(); setRatio(best); if (!sorted) sort(); if (keyOld) { keyOld = false; shade(key, sun.dir); } if (shapeNew) { shapeNew = false; restartPlanes(); } for (let i = 0; job && i < 32; i++) { const way = lift(domeAt(i)); shade(dome, way); lightPlanes(dome, way, 0, 32); if (i < 14) { shade(soft, sunAt(i, 14)); lightPlanes(soft, dir, 1); } } if (job) { job = null; showPlanes(); } restart(); for (let i = 0; i < 24; i++) skyPass(i, i * 3); for (let i = 0; i < 14; i++) picturePass(i, 14); skies = SKIES; passes = PASSES; calm = WARM; traced = null; drawKept(); camera.layers.mask = ALL; quality.lens = lens; },
    set hold(v) { hold = v; restart(); }, get hold() { return hold; },
    /** Fixed sharpness while something moves, in pixels per point (0: as sharp as the graphics chip manages). */
    set pin(v) { pin = v; if (v) liveRatio = Math.min(best, v); restart(); }, get pin() { return pin; },
    dispose() { probe.dispose(); points.dispose(); tracer?.dispose(); watch?.dispose(); for (const o of [key, soft, dome, behind, one, mean, sums, ao, mist, before, blended, lastRays, veil, veil2, mixer, fadeOut, share, flat, add, copy, lay, grow, deep, punch, ...shades, ...deepShades, ...corners, ...planes]) o.dispose(); for (const h of holes.values()) h.removeFromParent(); },
  };

  /** Live pictures: as many pixels as the chip draws at 60 a second. */
  function tune(dt) {
    if (liveTrace && pinned) return;
    if (liveTrace && dt > 0 && dt < .5) { slowRay += (dt - slowRay) * .15; if (slowRay > .062 && traceStep === LIVE.length - 1) { tooSlow = true; return; } if (slowRay > .034 && traceStep < LIVE.length - 1) { traceStep++; slowRay = .022; } else if (slowRay < .0125 && traceStep > 0) { traceStep--; slowRay = .022; } return; }
    if (pin || dt <= 0 || dt > .15) return; dull += Math.min(.08, dt); if (++tune.n < 24) return;
    const mid = dull / tune.n, now = performance.now(); let next = liveRatio;
    if (mid > .0205) { next = Math.max(high ? .5 : live.min ?? .8, liveRatio * Math.max(.75, Math.min(.95, Math.sqrt(.0175 / mid)))); top = liveRatio * .97; topUntil = now + 30000; }
    else if (mid < .0176) { if (now > topUntil) top = Infinity; next = Math.min(best, top, liveRatio * 1.07); }
    if (Math.abs(next - liveRatio) > .015) liveRatio = next; dull = 0; tune.n = 0;
  }
}
