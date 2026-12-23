/**
 * Light of the UV line head on the graphics chip: the ray trace of the design (traceHead in bar/js/uvhead_optics.js), one ray per point of a picture,
 * hundreds of thousands at once. A second step throws every ray onto its place in the light map, a third adds up where the light was lost.
 * Same rules, same order, same numbers as the trace on the processor; only the random numbers differ.
 */
import * as T from 'three';
import {sheets, kernel, compile, RANDOM} from './gpu.js';

const num = v => { const s = String(+v); return /[.e]/.test(s) ? s : s + '.'; };
/** H: measures of the head (HEADS in uvhead_optics.js). Light axis w, across the bar u, along the line x, in mm. */
const TRACE = (H, st, ct) => /* glsl */`
  ${RANDOM}
  uniform uvec2 uSeed; uniform int uLeds; uniform float uPitch, uFlour, uAlpha;
  const float X = ${num(H.mirrorX)}, L = ${num(H.L)}, ST = ${num(st)}, CT = ${num(ct)};
  vec3 P, D; float wt, ends;
  /** Straight flight over the length d, folded at the polished end plates. glass: inside a glass part with polished ends. tips: only as far down as the plates reach. */
  void fly(float d, bool glass, bool tips) {
    for (int n = 0; n < 12; n++) {
      float te = D.x > 1e-9 ? (X - P.x) / D.x : D.x < -1e-9 ? (-X - P.x) / D.x : 1e30; if (te >= d) break;
      if (tips && (L - P.z - te * D.z) * CT - (P.y + te * D.y) * ST <= ${num(H.mirrorZ)}) break;
      P += te * D; d -= te; float R = glass && abs(D.x) < .74 ? 1. : ${num(H.mirrorR)}; ends += wt * (1. - R); wt *= R; D.x = -D.x;
    }
    P += d * D;
  }
  /** Unpolarised refraction at a surface with the normal (0, n). Transmission, or -1 for total reflection. */
  float bend(vec2 n, float n1, float n2) {
    float c = dot(D.yz, n); if (c > 0.) { n = -n; c = -c; } float ci = -c, eta = n1 / n2, s2 = eta * eta * (1. - ci * ci); if (s2 >= 1.) return -1.;
    float ct = sqrt(1. - s2), k = eta * ci - ct, rs = (n1 * ci - n2 * ct) / (n1 * ci + n2 * ct), rp = (n1 * ct - n2 * ci) / (n1 * ct + n2 * ci); D = normalize(vec3(eta * D.x, eta * D.yz + k * n)); return 1. - (rs * rs + rp * rp) * .5;
  }
  void main() {
    // o0: place on the flour and weight, o1: place in the filter and what stays there, o2: board, walls, apertures, edges, o3: glass surfaces, total reflection, end plates, escaped, o4: lens, on the line, its square, flour
    o0 = o1 = o2 = o3 = o4 = vec4(0.); seed = uvec4(uvec2(gl_FragCoord.xy), uSeed); vec4 a = rnd4(), b = rnd4(); wt = 1.; ends = 0.; float T, fres = 0.;
    float size = a.y < ${num(H.chipShare)} ? ${num(H.chip)} : ${num(H.glow)}; P = vec3((floor(a.x * float(uLeds)) - float(uLeds - 1) * .5) * uPitch + (a.z - .5) * size, (a.w - .5) * size, 0.);
    float s = sqrt(b.x), ph = 6.28318530718 * b.y; D = vec3(s * cos(ph), s * sin(ph), sqrt(1. - b.x));
    #define END { o3.x = fres; o3.z = ends; return; }
    { // ---- quartz rod
      float A = dot(D.yz, D.yz), B = P.y * D.y + (P.z - ${num(H.rod.wc)}) * D.z, C = P.y * P.y + (P.z - ${num(H.rod.wc)}) * (P.z - ${num(H.rod.wc)}) - ${num(H.rod.R * H.rod.R)}, Q = B * B - A * C;
      if (Q <= 0.) { o2.y = wt; END } fly((-B - sqrt(Q)) / A, false, false);
      if (abs(P.y) > ${num(H.hook[0])} || P.z > ${num(H.hook[1])}) { o2.y = wt; END }
      T = bend(vec2(P.y, P.z - ${num(H.rod.wc)}) / ${num(H.rod.R)}, 1., ${num(H.rod.n)}); fres += wt * (1. - T); wt *= T;
      fly(-2. * (P.y * D.y + (P.z - ${num(H.rod.wc)}) * D.z) / dot(D.yz, D.yz), false, false);
      T = bend(vec2(P.y, P.z - ${num(H.rod.wc)}) / ${num(H.rod.R)}, ${num(H.rod.n)}, 1.); if (T < 0.) { o3.y = wt; END } fres += wt * (1. - T); wt *= T;
      if (D.z < 1e-3) { o2.x = wt; END }
    }
    { // ---- channel between the rails, filter
      if (abs(P.y + (${num(H.channelEnd)} - P.z) / D.z * D.y) >= ${num(H.channel)}) { fly((sign(D.y) * ${num(H.channel)} - P.y) / D.y, false, false); o2.y = wt; END }
      fly((${num(H.filter.w0)} - P.z) / D.z, false, false); T = bend(vec2(0., 1.), 1., ${num(H.filter.n)}); fres += wt * (1. - T); wt *= T;
      float dg = ${num(H.filter.t)} / D.z, xm = P.x + dg * .5 * D.x, um = P.y + dg * .5 * D.y, e = wt * (1. - exp(-uAlpha * dg)); wt -= e; o1 = vec4(abs(xm) > X ? sign(xm) * 2. * X - xm : xm, um, e, 1.);
      fly(dg, true, false); T = bend(vec2(0., 1.), ${num(H.filter.n)}, 1.); if (T < 0.) { o3.y = wt; END } fres += wt * (1. - T); wt *= T;
      if (abs(P.y) >= ${num(H.filterClear)}) { o2.w = wt; END }
    }
    { // ---- cylinder lens, flat side first
      const float c = ${num(H.lens.w0 + H.lens.ct - H.lens.R)}, R = ${num(H.lens.R)};
      fly((${num(H.lens.w0)} - P.z) / D.z, false, false); T = bend(vec2(0., 1.), 1., ${num(H.lens.n)}); fres += wt * (1. - T); wt *= T;
      float A = dot(D.yz, D.yz), B = P.y * D.y + (P.z - c) * D.z, C = P.y * P.y + (P.z - c) * (P.z - c) - R * R, dl = (-B + sqrt(max(0., B * B - A * C))) / A, e = wt * (1. - exp(-${num(H.lens.alpha)} * dl)); wt -= e; o4.x = e;
      fly(dl, true, false); if (abs(P.y) >= ${num(H.lensClear)}) { o2.w = wt; END }
      T = bend(vec2(P.y, P.z - c) / R, ${num(H.lens.n)}, 1.); if (T < 0.) { o3.y = wt; END } fres += wt * (1. - T); wt *= T;
      if (abs(P.y + (${num(H.nose)} - P.z) / D.z * D.y) >= ${num(H.lensClear)}) { o2.z = wt; END }
    }
    // ---- down to the flour, between the tips of the end plates
    float dZ = -D.z * CT - D.y * ST, Z = (L - P.z) * CT - P.y * ST; if (dZ > -1e-6 || Z <= uFlour) { o3.w = wt; END }
    fly((uFlour - Z) / dZ, false, true); float Y = (L - P.z) * ST + P.y * CT; o0 = vec4(P.x, Y, wt, 1.); o4.w = wt; if (abs(P.x) <= 25. && abs(Y) <= 2.) { o4.y = wt; o4.z = wt * wt; } END
  }`;
const ADD = /* glsl */`uniform sampler2D tA, tB, tC; uniform ivec2 uSize; void main() { ivec2 b = ivec2(gl_FragCoord.xy) * 4; o0 = o1 = o2 = vec4(0.); for (int j = 0; j < 4; j++) for (int i = 0; i < 4; i++) { ivec2 p = b + ivec2(i, j); if (p.x < uSize.x && p.y < uSize.y) { o0 += texelFetch(tA, p, 0); o1 += texelFetch(tB, p, 0); o2 += texelFetch(tC, p, 0); } } }`;
const KEEP = /* glsl */`uniform sampler2D tA, tB, tC; void main() { int i = int(gl_FragCoord.x); o0 = i == 0 ? texelFetch(tA, ivec2(0), 0) : i == 1 ? texelFetch(tB, ivec2(0), 0) : texelFetch(tC, ivec2(0), 0); }`;

/** Throws one point per ray onto a map. place: vec3 (0 to 1, 0 to 1, weight) from the ray. */
function thrower(uniforms, place) {
  const material = new T.RawShaderMaterial({glslVersion: T.GLSL3, uniforms, depthTest: false, depthWrite: false, blending: T.CustomBlending, blendEquation: T.AddEquation, blendSrc: T.OneFactor, blendDst: T.OneFactor, blendSrcAlpha: T.OneFactor, blendDstAlpha: T.OneFactor, transparent: true,
    vertexShader: `precision highp float; precision highp int; precision highp sampler2D; uniform sampler2D tRay; uniform int uSide; uniform vec4 uBox; uniform vec2 uCells; flat out float vW; void main() { vec4 r = texelFetch(tRay, ivec2(gl_VertexID % uSide, gl_VertexID / uSide), 0); vec3 q = ${place}; bool on = q.z > 0. && q.x >= 0. && q.x < 1. && q.y >= 0. && q.y < 1.; vW = q.z; gl_PointSize = 1.; gl_Position = on ? vec4((floor(q.xy * uCells) + .5) / uCells * 2. - 1., 0., 1.) : vec4(4., 4., 4., 1.); }`,
    fragmentShader: 'precision highp float; flat in float vW; layout(location = 0) out highp vec4 o; void main() { o = vec4(vW, vW * vW, 1., 0.); }'});
  const points = new T.Points(new T.BufferGeometry(), material), scene = new T.Scene(), camera = new T.Camera(); points.frustumCulled = false; scene.add(points); scene.matrixWorldAutoUpdate = false;
  return {scene, camera, material, run(renderer, target, count) { points.geometry.setDrawRange(0, count); const auto = renderer.autoClear; renderer.autoClear = false; target.viewport.set(0, 0, target.width, target.height); target.scissor.set(0, 0, target.width, target.height); renderer.setRenderTarget(target); renderer.render(scene, camera); renderer.autoClear = auto; }, dispose() { material.dispose(); points.geometry.dispose(); }};
}

/** head: measures of the head, tilt in degrees. bins: {xBin, yBin, xHalf, yHalf} of the light map in mm. */
export function createLightTracer(renderer, H, {xBin = .5, yBin = .25, xHalf = 32, yHalf = 12} = {}) {
  const u = value => ({value}), t = H.tilt * Math.PI / 180, st = Math.sin(t), ct = Math.cos(t), nx = Math.round(2 * xHalf / xBin), ny = Math.round(2 * yHalf / yBin), fx = .5, fu = .5, nfx = Math.round(2 * H.mirrorX / fx), nfu = 32, gl = renderer.getContext(), exact = Boolean(gl.getExtension('EXT_float_blend')), kind = exact ? 'f4' : 'h4';
  const U = {uSeed: u(new T.Vector2()), uLeds: u(8), uPitch: u(6), uFlour: u(0), uAlpha: u(.1)}, S = {tA: u(null), tB: u(null), tC: u(null), uSize: u(new T.Vector2())}, trace = kernel('light rays', TRACE(H, st, ct), U, {outputs: ['o0', 'o1', 'o2', 'o3', 'o4']});
  const add = kernel('light sums', ADD, S, {outputs: ['o0', 'o1', 'o2']}), keep = kernel('light keep', KEEP, S, {blend: {blending: T.CustomBlending, blendEquation: T.AddEquation, blendSrc: T.OneFactor, blendDst: T.OneFactor, blendSrcAlpha: T.OneFactor, blendDstAlpha: T.OneFactor, transparent: true}});
  const land = {tRay: u(null), uSide: u(1), uBox: u(new T.Vector4()), uCells: u(new T.Vector2(nx, ny))}, glass = {tRay: u(null), uSide: u(1), uBox: u(new T.Vector4()), uCells: u(new T.Vector2(nfx, nfu))}, onFlour = thrower(land, 'vec3((r.xy + uBox.xy) / uBox.zw, r.z)'), inFilter = thrower(glass, 'vec3(clamp((r.xy + uBox.xy) / uBox.zw, vec2(0.), vec2(.99999)), r.z)');
  land.uBox.value.set(xHalf, yHalf, 2 * xHalf, 2 * yHalf); glass.uBox.value.set(H.mirrorX, nfu * fu / 2, nfx * fx, nfu * fu);
  const map = sheets(nx, ny, [kind]), filt = sheets(nfx, nfu, [kind]), sums = sheets(3, 1, [kind]); let rays = null, pyramid = [], side = 0, pass = 1, waiting = 0, total = null;
  function size(n) { if (n === side) return; side = n; for (const x of [rays, ...pyramid]) x?.dispose(); rays = sheets(n, n, ['f4', 'f4', 'f4', 'f4', 'f4']); pyramid = []; for (let w = n; w > 1;) { w = Math.ceil(w / 4); pyramid.push(sheets(w, w, ['f4', 'f4', 'f4'])); } }
  function wipe() { const c = new T.Color(), a = renderer.getClearAlpha(); renderer.getClearColor(c); renderer.setClearColor(0, 0); for (const x of [map, filt, sums]) { x.scissor.set(0, 0, x.width, x.height); renderer.setRenderTarget(x); renderer.clear(true, false, false); } renderer.setRenderTarget(null); renderer.setClearColor(c, a); waiting = 0; }
  const read = async x => { const px = kind === 'f4' ? new Float32Array(4 * x.width * x.height) : new Uint16Array(4 * x.width * x.height), job = renderer.readRenderTargetPixelsAsync(x, 0, 0, x.width, x.height, px); return job.then(() => kind === 'f4' ? px : Float32Array.from(px, T.DataUtils.fromHalfFloat)); };
  return {
    get rays() { return total.n; }, get perPass() { return side * side; }, exact,
    async warm() { size(256); renderer.setRenderTarget(rays); await compile(renderer, [trace], rays); await compile(renderer, [add], pyramid[0]); await compile(renderer, [keep], sums); await Promise.all([renderer.compileAsync(onFlour.scene, onFlour.camera), renderer.compileAsync(inFilter.scene, inFilter.camera)]); },
    /** cfg: {nLed, hFlour, alpha}. Everything counted so far is forgotten. */
    begin(cfg, {side: n = 512, seed = Math.random() * 2 ** 31 | 0} = {}) { size(n); U.uLeds.value = cfg.nLed; U.uPitch.value = 2 * H.mirrorX / cfg.nLed; U.uFlour.value = cfg.hFlour ?? 0; U.uAlpha.value = cfg.alpha; U.uSeed.value.set(seed, 0); pass = 1; total = {n: 0, map: new Float64Array(nx * ny), sq: 0, filt: new Float64Array(nfx * nfu), s: new Float64Array(12)}; wipe(); },
    /** Traces so many pictures of rays. */
    step(count) {
      const n = side * side; for (let i = 0; i < count; i++) {
        U.uSeed.value.y = pass++; trace.run(renderer, rays); land.tRay.value = rays.textures[0]; glass.tRay.value = rays.textures[1]; land.uSide.value = glass.uSide.value = side; onFlour.run(renderer, map, n); inFilter.run(renderer, filt, n);
        let from = rays.textures.slice(2), w = side; for (const p of pyramid) { S.tA.value = from[0]; S.tB.value = from[1]; S.tC.value = from[2]; S.uSize.value.set(w, w); add.run(renderer, p); from = p.textures; w = p.width; } S.tA.value = from[0]; S.tB.value = from[1]; S.tC.value = from[2]; keep.run(renderer, sums); waiting += n;
      }
      renderer.setRenderTarget(null);
    },
    /** Brings the counts of the chip to the processor, which adds them with 64 bits. */
    async collect() {
      const n = waiting, jobs = [read(map), read(filt), read(sums)]; wipe(); const [a, b, c] = await Promise.all(jobs); total.n += n; for (let i = 0; i < nx * ny; i++) total.map[i] += a[4 * i]; for (let i = 0; i < nfx * nfu; i++) total.filt[i] += b[4 * i]; for (let i = 0; i < 12; i++) total.s[i] += c[i];
    },
    /** The same answer as traceHead gives, and the statistical error of the share on the line. */
    result(cfg) {
      const n = total.n || 1, s = Array.from(total.s, v => v / n), share = s[9]; let filter = 0; for (const v of total.filt) filter += v;
      return {nRays: n, map: Float32Array.from(total.map), nx, ny, xBin, yBin, xHalf, yHalf, flour: s[11], loss: {board: s[0], walls: s[1], apertures: s[2], edges: s[3], fresnel: s[4], tir: s[5], endMirrors: s[6], escaped: s[7]}, absorbed: {rod: 0, filter: filter / n, lens: s[8]}, filtMap: Float32Array.from(total.filt), nfx, nfu, fx, fu, paths: [], cfg, share, error: Math.sqrt(Math.max(0, s[10] - share * share) / n)};
    },
    dispose() { for (const x of [rays, map, filt, sums, ...pyramid]) x?.dispose(); for (const k of [trace, add, keep, onFlour, inFilter]) k.dispose(); },
  };
}
