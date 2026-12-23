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
 */
import * as T from 'three';
import {U, morphGLSL, createShade, shadeMaterial, hard, cutSettings, cutVertexPars, cutVertex} from './look.js';
import {createCorners} from './corners.js';

const SOLID = 0, CLEAR = 1, MOVING = 2, GLOW = 3, HOLE = 4, CUT = 5, GROUND = 6, HAZE = 7;
const bit = (...l) => l.reduce((m, k) => m | 1 << k, 0), ALL = bit(SOLID, CLEAR, MOVING, GLOW, CUT, GROUND, HAZE), STILL = bit(SOLID, CLEAR, CUT, GROUND);
/** Directions spread evenly over the whole sky, however many are taken. */
const skyAt = i => { const z = 1 - 2 * ((i * .7548776662 + .5) % 1), a = 2 * Math.PI * ((i * .5698402910 + .5) % 1), r = Math.sqrt(1 - z * z); return new T.Vector3(r * Math.cos(a), r * Math.sin(a), z); };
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
  const gl = renderer.getContext(), able = Boolean(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));
  let PASSES = 44, SKIES = 72, high = null;
  const zUp = up === 'z', WARM = 6, SHOW = 5, wide = Math.min(4096, renderer.capabilities.maxTextureSize) >= 2048 ? 2048 : 1024;
  renderer.shadowMap.enabled = false; renderer.toneMapping = T.CustomToneMapping; scene.background = null;

  /* ---------------- shadows of the key light and of the sky */
  const key = createShade(wide), soft = createShade(wide * .75), dome = createShade(1024), shades = [shadeMaterial(), shadeMaterial()], eye = new T.OrthographicCamera();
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
  function shade(map, direction, area = whole) { map.aim(direction, area.middle, area.radius, reach + area.middle.distanceTo(middle)); plain(map.camera, map.target, shades, true); }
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
  /** The same for the flat surfaces. */
  const flat = createPass(/* glsl */`varying vec2 vUv; uniform vec4 box; uniform float z, zUp, part; uniform highp sampler2DShadow map; uniform mat4 matrix; uniform vec3 way; uniform float lift, spread;
    void main() { vec2 q = mix(box.xy, box.zw, vUv); vec3 p = zUp > .5 ? vec3(q, z) : vec3(q.x, z, -q.y); float w = zUp > .5 ? way.z : way.y; if (w <= 0.) discard;
      vec3 c = (matrix * vec4(p + way * lift, 1.)).xyz; float v = 0.;
      for (int i = 0; i < 12; i++) { float r = sqrt((float(i) + .5) / 12.) * spread, a = float(i) * 2.399963; v += texture(map, vec3(c.xy + r * vec2(cos(a), sin(a)), c.z)); }
      v = c.x < 0. || c.y < 0. || c.x > 1. || c.y > 1. ? 1. : v / 12.;
      gl_FragColor = part < .5 ? vec4(v * w, w, 0., 0.) : vec4(0., 0., v, 1.); }`,
    {box: {value: new T.Vector4()}, z: {value: 0}, zUp: {value: zUp ? 1 : 0}, part: {value: 0}, map: {value: null}, matrix: {value: null}, way: {value: new T.Vector3()}, lift: {value: 0}, spread: {value: 0}},
    {blending: T.CustomBlending, blendSrc: T.OneFactor, blendDst: T.OneFactor, blendSrcAlpha: T.OneFactor, blendDstAlpha: T.OneFactor});
  function lightPlanes(map, way, part) {
    const u = flat.uniforms, auto = renderer.autoClear; renderer.autoClear = false; u.map.value = map.depth; u.matrix.value = map.matrix; u.way.value.copy(way); u.part.value = part; u.lift.value = 2.2 * map.radius / map.size * 2;
    for (const p of planes) { u.spread.value = (p.blur ?? 0) / (2 * map.radius); u.box.value.set(...p.box); u.z.value = p.z; renderer.setRenderTarget(p.sheets[p.work]); flat.draw(renderer); }
    renderer.autoClear = auto;
  }
  const clearSheet = t => { const a = renderer.getClearAlpha(); renderer.getClearColor(dye); renderer.setRenderTarget(t); renderer.setClearColor(0, 0); renderer.clear(); renderer.setClearColor(dye, a); };
  /** Shadows on the flat surfaces after a change of shape. They do not depend on the camera, so the work goes on while it moves. */
  let job = null, late = 0;
  const points = createCorners(renderer, createPass);
  function restartPlanes() { for (const p of planes) { p.work = 1 - p.front; clearSheet(p.sheets[p.work]); } job = {sky: 0, sun: 0}; renderer.setRenderTarget(null); }
  /** Every third direction first: after a third of the work the shadows are right, if a little coarse, and can be shown. */
  const third = () => Math.ceil(SKIES / 3), inTurn = i => { const n = third(), row = Math.floor(i / n), at = i % n * 3 + row; return at < SKIES ? at : SKIES - 1; };
  function workPlanes(n) {
    for (; job && n > 0; n--) {
      if (job.sky === 0) points.begin(standing);               // not before things have come to rest
      if (job.sky < SKIES) { const way = sky(inTurn(job.sky)); shade(dome, way); lightPlanes(dome, way, 0); points.add(dome, way); if (++job.sky === SKIES) points.end(); }
      if (job.sun < PASSES) { shade(soft, sunAt(job.sun, PASSES)); lightPlanes(soft, dir, 1); job.sun++; }
      if (job.sky === third()) showPlanes();
      if (job.sky >= SKIES && job.sun >= PASSES) { job = null; showPlanes(); }
    }
  }
  function showPlanes() { for (const p of planes) { p.front = p.work; p.uniforms.uPlane.value = p.sheets[p.front].texture; p.uniforms.uPlaneOn.value = 1; } }

  /* ---------------- sheets of the picture at rest */
  let behind = sheet(true, true), one = sheet();
  const mean = float(T.RGBAFormat, false), sums = float(T.RGFormat, true), ao = sheetR();
  function sheetR() { const t = new T.WebGLRenderTarget(4, 4, {format: T.RedFormat, depthBuffer: false, minFilter: T.LinearFilter, magFilter: T.LinearFilter, generateMipmaps: false}); t.scissorTest = true; return t; }
  const add = createPass('varying vec2 vUv; uniform sampler2D t; uniform float top; void main() { vec4 c = texture2D(t, vUv); gl_FragColor = vec4(min(c.rgb, vec3(top)), c.a); }', {t: {value: one.texture}, top: {value: 1e3}},
    {blending: T.CustomBlending, blendSrc: T.ConstantAlphaFactor, blendDst: T.OneMinusConstantAlphaFactor, blendSrcAlpha: T.ConstantAlphaFactor, blendDstAlpha: T.OneMinusConstantAlphaFactor});
  const copy = createPass('varying vec2 vUv; uniform sampler2D t; void main() { gl_FragColor = vec4(texture2D(t, vUv).rgb, 1.); }', {t: {value: behind.texture}});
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
  const punch = new T.ShaderMaterial({vertexShader: 'void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }', fragmentShader: 'void main() { gl_FragColor = vec4(0.); }', side: T.DoubleSide, blending: T.NoBlending, toneMapped: false});

  /* ---------------- when the graphics driver stumbles */
  /** Everything that was drawn into pictures is gone after a restart of the graphics chip: work it out again. */
  function renew() { for (const p of planes) p.uniforms.uPlaneOn.value = 0; job = null; keyOld = shapeNew = true; sorted = false; restart(); }
  let tries = 0;
  /** Now and then a driver fails to build a program although nothing is wrong with it. One more try then, instead of a hole in the picture. */
  renderer.debug.onShaderError = (g, program, vertex, fragment) => {
    if (g.isContextLost()) return;
    const why = [g.getProgramInfoLog(program), g.getShaderInfoLog(vertex), g.getShaderInfoLog(fragment)].filter(Boolean).join(' ').trim();
    if (!why && tries++ < 4) { setTimeout(() => { scene.traverse(o => { for (const m of [o.material ?? []].flat()) m.dispose(); }); for (const m of [...shades, ...corners, punch, ...[share, flat, add, copy, lay, deep].map(q => q.material)]) m.dispose(); renew(); }, 60); return; }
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
  let pin = 0, W = 4, H = 4, left = 0, ratio = 1, best = 1, liveRatio = 1, w = 4, h = 4, shapeNew = true;
  /** fixed: exactly this many pixels per point, for pictures of a given size. */
  function resize(width, height, inset = 0, fixed = 0) {
    W = width; H = height; const dpr = Math.min(window.devicePixelRatio || 1, 2); best = fixed || Math.max(.75, Math.min(dpr, Math.sqrt(maxPixels / Math.max(1, W * H))));
    liveRatio = Math.min(best, Math.max(live.min ?? .8, liveRatio === 1 ? Math.min(best, Math.sqrt((live.pixels ?? 1.5e6) / (W * H))) : liveRatio));
    w = Math.round(W * best); h = Math.round(H * best); for (const s of [behind, one, mean, sums, ao]) s.setSize(w, h); mist.setSize(Math.ceil(w / 2), Math.ceil(h / 2)); veil.uniforms.size.value.set(mist.width, mist.height); U.uAoInfo.value.set(1 / w, 1 / h, 0, 0); high?.resize(w, h); setInset(inset); setRatio(fixed || (high ? best : liveRatio)); restart();
  }
  function setInset(px) { left = px; for (const s of [behind, one, mean, sums, ao]) s.scissor.set(Math.floor(px * best), 0, w, h); mist.scissor.set(Math.floor(px * best / 2), 0, w, h); restart(); }
  function setRatio(r) { if (Math.abs(r - ratio) > .001 || renderer.getPixelRatio() !== r) { ratio = r; renderer.setPixelRatio(r); onRatio(r); } }

  /* ---------------- one picture */
  const last = {view: new T.Matrix4(), lens: new T.Matrix4()}, P = new T.Matrix4();
  let calm = 0, passes = 0, skies = 0, waves = 1, hold = false, pace = 0, slow = 0, dull = 0, topUntil = 0, top = Infinity;
  /** Starts the picture at rest over again. */
  function restart() { passes = skies = 0; calm = 0; }
  function touch(shape = false) { restart(); sorted = false; if (shape) { shapeNew = true; keyOld = true; } }
  /** The controls work the camera out again for every picture, with rounding errors in the last digits: that is not a movement. */
  function differs(a, b, far) { for (let i = 0; i < 16; i++) if (Math.abs(a.elements[i] - b.elements[i]) > (i > 11 ? 2e-7 * far : 3e-7)) return true; return false; }
  function moved() { const far = Math.max(radius, camera.position.distanceTo(middle)); if (!differs(last.view, camera.matrixWorld, far) && !differs(last.lens, camera.projectionMatrix, 1)) return false; last.view.copy(camera.matrixWorld); last.lens.copy(camera.projectionMatrix); return true; }

  function drawLive() {
    if (!sorted) sort();
    if (keyOld) { keyOld = false; shade(key, sun.dir); }
    useSun(key, sun.blur); U.uAoInfo.value.z = 0;
    if (!high) { renderer.setRenderTarget(null); groups(ALL); return; }
    high.prepare(camera, Math.min(1, liveRatio / best)); mirror(); mirrorFor = 'live';
    bend(high.sheet, bit(SOLID, CUT, GROUND, MOVING)); high.finish();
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
  /** Moves the pixel grid by a part of a pixel. */
  function nudge(x, y) { P.copy(camera.projectionMatrix); const e = camera.projectionMatrix.elements; e[8] += 2 * x / w; e[9] += 2 * y / h; }
  function still(target, mask) { renderer.setRenderTarget(target); groups(mask); }
  function skyPass(i, turn = i) {
    if (i === 0) { clearSheet(sums); look(); }
    const way = sky(turn), group = i >> 3; shade(dome, way, seenArea);
    nudge(halton(group, 2) - .5, halton(group, 3) - .5);       // every eighth direction another place in the pixel, or single dots stay on edges
    if (i % 8 === 0) { renderer.setRenderTarget(sums); renderer.clear(false, true, false); corners.forEach(m => { m.colorWrite = false; m.depthWrite = true; }); plain(camera, sums, corners, false); corners.forEach(m => { m.colorWrite = true; m.depthWrite = false; }); }
    seen.uDomeDir.value.copy(way); seen.uDomeSoft.value = 1.5 * 2 * dome.radius / dome.size;
    plain(camera, sums, corners, false); camera.projectionMatrix.copy(P);
    if (i === SKIES - 1 || i % 8 === 7 || turn !== i) { share.uniforms.t.value = sums.texture; renderer.setRenderTarget(ao); share.draw(renderer); }
  }
  /** n: how many pictures there will be. With few of them every shadow gets its own soft edge. */
  function picturePass(i, n = PASSES) {
    shade(soft, sunAt(i, n), seenArea); useSun(soft, sun.blur * (n < PASSES ? .9 : .55), n < PASSES ? 7 : 1);
    U.uAo.value = ao.texture; U.uAoInfo.value.set(1 / w, 1 / h, n < PASSES ? 1 : Math.min(1, i / 9), 0);
    if (high) {
      high.prepare(camera, 1, i); if (i === 0 || mirrorFor !== 'still') { useSun(key, sun.blur); mirror(); mirrorFor = 'still'; useSun(soft, sun.blur * .55, 1); }
      if (i === 0) bend(behind, bit(SOLID, CUT, GROUND), false);
      nudge(halton(i, 2) - .5, halton(i, 3) - .5); U.hEyeMatrix.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); bend(one, bit(SOLID, CUT, GROUND, HOLE), false); camera.projectionMatrix.copy(P);
    } else {
      if (i === 0) still(behind, STILL);
      nudge(halton(i, 2) - .5, halton(i, 3) - .5); still(one, STILL | bit(HOLE)); camera.projectionMatrix.copy(P);
    }
    add.material.blendAlpha = 2 / (i + 2);                 // later pictures count more: they know the dark corners better
    const auto = renderer.autoClear; renderer.autoClear = false; renderer.setRenderTarget(mean); add.draw(renderer); renderer.autoClear = auto;
  }
  function drawKept() {
    const auto = renderer.autoClear; if (high) { high.prepare(camera, 1); blank(high.rest); } renderer.setRenderTarget(high ? high.rest : null); renderer.autoClear = false; renderer.clear(false, true, false);
    if (anyMoving) { copy.draw(renderer); useSun(key, sun.blur); camera.layers.mask = bit(MOVING); renderer.render(scene, camera); lay.draw(renderer); }
    else { lay.material.blending = T.NoBlending; lay.draw(renderer); lay.material.blending = T.CustomBlending; }
    if (anyHaze) {                                           // soft light at half the size: a quarter of the work, and nothing in it is sharp enough to miss the rest
      blank(mist); deep.draw(renderer); camera.layers.mask = bit(HAZE); renderer.render(scene, camera);
      renderer.setRenderTarget(high ? high.rest : null); veil.uniforms.d.value = behind.depthTexture; veil.uniforms.lens.value.set(camera.near, camera.far); veil.draw(renderer);
    }
    if (anyGlow) { deep.draw(renderer); camera.layers.mask = bit(GLOW); renderer.render(scene, camera); }
    renderer.autoClear = auto; if (high) high.finish(high.rest);
  }
  /**
   * High Rendering (an object of high.js) or null for the standard picture. The sheets of the still picture change their kind: full range of light
   * for the one, ready colours for the other.
   */
  function setHigh(h) {
    if (h === high) return; for (const t of [behind, one]) t.dispose(); high = h;
    if (h) { behind = float(T.RGBAFormat, true); behind.depthTexture = new T.DepthTexture(4, 4, T.UnsignedIntType); behind.depthTexture.minFilter = behind.depthTexture.magFilter = T.NearestFilter; one = float(T.RGBAFormat, true); } else { behind = sheet(true, true); one = sheet(); }
    add.uniforms.t.value = one.texture; copy.uniforms.t.value = behind.texture; deep.uniforms.t.value = behind.depthTexture; lay.uniforms.dither.value = h ? 0 : 1; add.uniforms.top.value = h ? 4 : 1e3;
    PASSES = h?.PASSES ?? 44; SKIES = h?.SKIES ?? 72; job = null; shapeNew = true; if (W > 4) resize(W, H, left); restart();
  }

  return {
    /** The key light comes from another direction from now on. */
    setSun(d) { setSun(d); touch(true); },
    renew, setHigh, get high() { return high; },
    /** The view is hidden: gives the memory of its pictures back. They are made anew when it is drawn again. */
    sleep() { for (const t of [behind, one, mean, sums, ao, mist, key.target, soft.target, dome.target]) t.dispose(); high?.sleep(); keyOld = true; restart(); },
    /** Builds the programs of the stage in the background, so nothing stutters when the first picture comes to rest. */
    warm() {
      const box = new T.BoxGeometry(1e-6, 1e-6, 1e-6), jobs = [], back = renderer.getRenderTarget(), one1 = (target, ...materials) => { const room = new T.Scene(); for (const m of materials) { const q = new T.Mesh(m.depthTest === false || m === deep.material ? triangle : box, m); q.frustumCulled = false; room.add(q); } renderer.setRenderTarget(target); jobs.push(renderer.compileAsync(room, camera)); };
      one1(null, copy.material, lay.material, deep.material, veil.material); one1(one, punch); one1(mean, add.material); one1(sums, corners[0]); one1(ao, share.material); one1(key.target, shades[0]); if (planes.length) one1(planes[0].sheets[0], flat.material);
      renderer.setRenderTarget(back); return Promise.all(jobs).catch(() => {});
    },
    resize, setInset, touch, sort, restart, key,
    /** New see-through things were added (rays, streaks): they get their place, the picture at rest stays. */
    regroup() { regroup = true; }, get ratio() { return ratio; }, get able() { return able; },
    /** 0 to 1: how far the picture at rest is. */
    get done() { return Math.min(1, (passes + skies) / (PASSES + SKIES)); },
    get kept() { return passes >= SHOW; },
    /** true while there is still something to improve or something moves by itself. */
    get busy() { return !hold && able && (passes < PASSES || !!job); },
    info: () => ({high: !!high, passes, skies, ratio, liveRatio, best, w, h, waves, radius: +radius.toFixed(3), cutting: !!cutting, anyMoving, anyGlow}),
    /** Shadows on bench and flour before the first picture is shown. */
    prime(n = 16) {
      if (!able) return; sort(); restartPlanes();                // a first quick version, the good one follows by itself
      for (let i = 0; i < n; i++) { const way = sky(i * 3); shade(dome, way); lightPlanes(dome, way, 0); if (i < 8) { shade(soft, sunAt(i, 8)); lightPlanes(soft, dir, 1); } }
      showPlanes(); restartPlanes(); shapeNew = false;
    },
    /**
     * Draws one picture. dt: seconds since the last one, steady: false while something that stands still at other times is moving
     * (a drawer slides, the camera flies). Returns true when the picture at rest was used.
     */
    draw(dt, steady = true) {
      if (dt > 0 && dt < .25) pace += (dt - pace) * .12;
      scene.updateMatrixWorld(); camera.updateMatrixWorld(); scene.matrixWorldAutoUpdate = false;      // once per picture is enough for all its passes
      try { return this.compose(dt, steady); } finally { scene.matrixWorldAutoUpdate = true; }
    },
    compose(dt, steady) {
      if (regroup) { regroup = false; sort(); }
      if (moved() || !steady) { if (!steady) sorted = false; restart(); } else calm++;
      if (shapeNew && able) { shapeNew = false; if (!sorted) sort(); restartPlanes(); }
      if (hold || !able || calm < WARM) {                    // live
        if (!high) setRatio(liveRatio); if (job && steady && (pace < .0195 || ++late % 3 === 0)) workPlanes(1); drawLive(); tune(dt); return false;
      }
      if (!sorted) sort();
      // the first pictures of the still are made while the live ones are still on screen
      if (calm === WARM) waves = Math.max(1, Math.min(waves, 3));
      for (let k = 0; k < Math.round(waves); k++) {
        if (skies < SKIES) skyPass(skies++);
        if (skies < SKIES && passes >= SHOW) skyPass(skies++);
        if (job) { workPlanes(1); }      // the bench is part of the still picture: its shadows come first
        else if (skies > 7 && passes < PASSES) picturePass(passes++);
      }
      if (passes < SHOW) { drawLive(); camera.layers.mask = ALL; return false; }
      setRatio(best); drawKept(); camera.layers.mask = ALL;
      if (passes < PASSES && dt > 0) { slow += ((dt * 1000) - slow) * .3; waves = slow < 13 ? Math.min(high ? 20 : 8, waves * 1.25) : slow > 27 ? Math.max(1, waves * .8) : waves; }
      return true;
    },
    /** Everything at once, for pictures of a report: a third of the work of the picture on screen, printed small it looks the same. */
    perfect() { scene.updateMatrixWorld(); camera.updateMatrixWorld(); setRatio(best); if (!sorted) sort(); if (keyOld) { keyOld = false; shade(key, sun.dir); } if (shapeNew) { shapeNew = false; restartPlanes(); } for (let i = 0; job && i < 24; i++) { const way = sky(i * 3); shade(dome, way); lightPlanes(dome, way, 0); if (i < 14) { shade(soft, sunAt(i, 14)); lightPlanes(soft, dir, 1); } } if (job) { job = null; showPlanes(); } restart(); for (let i = 0; i < 24; i++) skyPass(i, i * 3); for (let i = 0; i < 14; i++) picturePass(i, 14); skies = SKIES; passes = PASSES; calm = WARM; drawKept(); camera.layers.mask = ALL; },
    set hold(v) { hold = v; restart(); }, get hold() { return hold; },
    /** Fixed sharpness while something moves, in pixels per point (0: as sharp as the graphics chip manages). */
    set pin(v) { pin = v; if (v) liveRatio = Math.min(best, v); restart(); }, get pin() { return pin; },
    dispose() { points.dispose(); for (const o of [key, soft, dome, behind, one, mean, sums, ao, mist, veil, share, flat, add, copy, lay, deep, punch, ...shades, ...corners, ...planes]) o.dispose(); for (const h of holes.values()) h.removeFromParent(); },
  };

  /** Live pictures: as many pixels as the chip draws at 60 a second. */
  function tune(dt) {
    if (pin || dt <= 0 || dt > .15) return; dull += Math.min(.08, dt); if (++tune.n < 24) return;
    const mid = dull / tune.n, now = performance.now(); let next = liveRatio;
    if (mid > .0205) { next = Math.max(high ? .5 : live.min ?? .8, liveRatio * Math.max(.75, Math.min(.95, Math.sqrt(.0175 / mid)))); top = liveRatio * .97; topUntil = now + 30000; }
    else if (mid < .0176) { if (now > topUntil) top = Infinity; next = Math.min(best, top, liveRatio * 1.07); }
    if (Math.abs(next - liveRatio) > .015) liveRatio = next; dull = 0; tune.n = 0;
  }
}
