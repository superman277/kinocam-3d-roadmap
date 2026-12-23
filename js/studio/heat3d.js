/**
 * Heat in three dimensions, worked out on the graphics chip.
 *
 * Finite volumes on a regular grid. Every cell gives heat to its six neighbours, to the air, and stores some. One step in time is solved implicitly
 * (backward Euler), so it is stable however long the step is. The linear system is solved with conjugate gradients in the form of Chronopoulos and
 * Gear, one sum over all cells per round, preconditioned with the diagonal. All numbers have 32 bits. Temperatures are K above the room.
 * The grids come from heat_grid.js.
 */
import * as T from 'three';
import {sheets, table, kernel, compile} from './gpu.js';

const ATLAS = /* glsl */`
  uniform ivec3 uN; uniform int uAcross;
  ivec3 cellOf(ivec2 p) { ivec2 t = p / uN.xy; return ivec3(p - t * uN.xy, t.y * uAcross + t.x); }
  ivec2 placeOf(ivec3 c) { return c.xy + ivec2(c.z % uAcross, c.z / uAcross) * uN.xy; }`;
/** Everything that leaves a cell per K: to its neighbours, into its own mass per step of time, to the two films. */
const OWN = /* glsl */`
  uniform sampler2D tG, tS; uniform vec4 uFilm; uniform float uPerStep;
  void main() { ivec2 p = ivec2(gl_FragCoord.xy); vec4 g = texelFetch(tG, p, 0), s = texelFetch(tS, p, 0); float d = g.w + s.z * uPerStep + s.x * uFilm.x + s.y * uFilm.y; o0 = vec4(d, g.w > 0. ? 1. / d : 0., 0., 0.); }`;
const APPLY = /* glsl */`
  uniform sampler2D tX, tG, tD; ${ATLAS}
  float u(ivec2 p) { return texelFetch(tX, p, 0).y * texelFetch(tD, p, 0).y; }
  void main() {
    ivec2 p = ivec2(gl_FragCoord.xy); ivec3 c = cellOf(p); vec4 g = texelFetch(tG, p, 0); if (g.w <= 0.) { o0 = vec4(0.); return; }
    vec2 d = texelFetch(tD, p, 0).xy; float me = texelFetch(tX, p, 0).y * d.y, w = d.x * me, k; ivec2 q;
    if (g.x > 0.) w -= g.x * u(p + ivec2(1, 0)); if (g.y > 0.) w -= g.y * u(p + ivec2(0, 1)); if (g.z > 0.) w -= g.z * u(placeOf(c + ivec3(0, 0, 1)));
    if (c.x > 0) { q = p - ivec2(1, 0); k = texelFetch(tG, q, 0).x; if (k > 0.) w -= k * u(q); } if (c.y > 0) { q = p - ivec2(0, 1); k = texelFetch(tG, q, 0).y; if (k > 0.) w -= k * u(q); } if (c.z > 0) { q = placeOf(c - ivec3(0, 0, 1)); k = texelFetch(tG, q, 0).z; if (k > 0.) w -= k * u(q); }
    o0 = vec4(me, w, 0., 0.);
  }`;
/** What is missing at the start of a step: sources, what the cell gives away, and what its warmth gives back. x stays the first guess. */
const BEGIN = /* glsl */`
  uniform sampler2D tX, tQ, tG, tS; uniform vec4 uFilm; uniform vec3 uAir; uniform vec2 uPower; uniform float uPerStep, uShift; ${ATLAS}
  float x(ivec3 c) { return texelFetch(tX, placeOf(c), 0).x; }
  void main() {
    ivec2 p = ivec2(gl_FragCoord.xy); ivec3 c = cellOf(p); vec4 g = texelFetch(tG, p, 0), s = texelFetch(tS, p, 0); if (g.w <= 0.) { o0 = vec4(0.); return; }
    float me = texelFetch(tX, p, 0).x, now = me + uShift, r = dot(texelFetch(tQ, p, 0).xy, uPower) - s.z * uPerStep * uShift - s.x * uFilm.x * (now - uAir.x - uAir.z * ((float(c.x) + .5) / float(uN.x) - .5)) - s.y * uFilm.y * (now - uAir.y); ivec3 q;
    if (g.x > 0.) r += g.x * (x(c + ivec3(1, 0, 0)) - me); if (g.y > 0.) r += g.y * (x(c + ivec3(0, 1, 0)) - me); if (g.z > 0.) r += g.z * (x(c + ivec3(0, 0, 1)) - me);
    if (c.x > 0) { q = c - ivec3(1, 0, 0); float k = texelFetch(tG, placeOf(q), 0).x; if (k > 0.) r += k * (x(q) - me); } if (c.y > 0) { q = c - ivec3(0, 1, 0); float k = texelFetch(tG, placeOf(q), 0).y; if (k > 0.) r += k * (x(q) - me); } if (c.z > 0) { q = c - ivec3(0, 0, 1); float k = texelFetch(tG, placeOf(q), 0).z; if (k > 0.) r += k * (x(q) - me); }
    o0 = vec4(now, r, 0., 0.);                               // x, what is missing, direction, its image
  }`;
const UPDATE = /* glsl */`
  uniform sampler2D tX, tU, tK; void main() { ivec2 p = ivec2(gl_FragCoord.xy); vec4 v = texelFetch(tX, p, 0); vec2 u = texelFetch(tU, p, 0).xy; vec4 k = texelFetch(tK, ivec2(0), 0); float d = u.x + k.z * v.z, s = u.y + k.z * v.w; o0 = vec4(v.x + k.y * d, v.y - k.y * s, d, s); }`;
/** Two sums over all cells at once, 4 x 4 cells at a time. */
const FIRST = /* glsl */`uniform sampler2D tX, tU; uniform ivec2 uSize; void main() { ivec2 b = ivec2(gl_FragCoord.xy) * 4; vec2 s = vec2(0.); for (int j = 0; j < 4; j++) for (int i = 0; i < 4; i++) { ivec2 p = b + ivec2(i, j); if (p.x >= uSize.x || p.y >= uSize.y) continue; float r = texelFetch(tX, p, 0).y; vec2 u = texelFetch(tU, p, 0).xy; s += vec2(r * u.x, u.y * u.x); } o0 = vec4(s, 0., 0.); }`;
const SUM = /* glsl */`uniform sampler2D tU; uniform ivec2 uSize; void main() { ivec2 b = ivec2(gl_FragCoord.xy) * 4; vec4 s = vec4(0.); for (int j = 0; j < 4; j++) for (int i = 0; i < 4; i++) { ivec2 p = b + ivec2(i, j); if (p.x < uSize.x && p.y < uSize.y) s += texelFetch(tU, p, 0); } o0 = s; }`;
/** gamma, step, turn. */
const STEP = /* glsl */`uniform sampler2D tU, tK; uniform int uFirst; void main() { vec2 s = texelFetch(tU, ivec2(0), 0).xy; vec4 k = texelFetch(tK, ivec2(0), 0); if (s.x <= 1e-30) { o0 = vec4(s.x, 0., 0., 1.); return; } if (uFirst == 1) { o0 = vec4(s.x, s.x / s.y, 0., 0.); return; } float turn = s.x / k.x, a = s.x / (s.y - turn * s.x / k.y); o0 = vec4(s.x, a, turn, 0.); }`;
/** Means that are asked for: a cell counts with the weight in one of four channels. */
const MEASURE = /* glsl */`uniform sampler2D tX, tW; uniform ivec2 uSize; void main() { ivec2 b = ivec2(gl_FragCoord.xy) * 4; vec4 s = vec4(0.); for (int j = 0; j < 4; j++) for (int i = 0; i < 4; i++) { ivec2 p = b + ivec2(i, j); if (p.x < uSize.x && p.y < uSize.y) s += texelFetch(tX, p, 0).x * texelFetch(tW, p, 0); } o0 = s; }`;

/** The same amount more in every cell. */
const SHIFT = /* glsl */`uniform sampler2D tX, tG; uniform float uShift; void main() { ivec2 p = ivec2(gl_FragCoord.xy); o0 = vec4(texelFetch(tG, p, 0).w > 0. ? texelFetch(tX, p, 0).x + uShift : 0., 0., 0., 0.); }`;
/** Without films and masses only the neighbours count: pressure in moving air (air3d.js). */
const BARE = /* glsl */`uniform sampler2D tG; void main() { float g = texelFetch(tG, ivec2(gl_FragCoord.xy), 0).w; o0 = vec4(g, g > 0. ? 1. / g : 0., 0., 0.); }`;
/** Only the temperatures, four in one point, for reading them back. */
const PACK = /* glsl */`uniform sampler2D tX; float x(ivec2 p) { return p.x < textureSize(tX, 0).x ? texelFetch(tX, p, 0).x : 0.; } void main() { ivec2 p = ivec2(gl_FragCoord.xy) * ivec2(4, 1); o0 = vec4(x(p), x(p + ivec2(1, 0)), x(p + ivec2(2, 0)), x(p + ivec2(3, 0))); }`;
/** Temperature times film area of both classes, and times heat capacity: what leaves, and what is stored. */
const FLOWS = /* glsl */`uniform sampler2D tX, tS; uniform ivec2 uSize; void main() { ivec2 b = ivec2(gl_FragCoord.xy) * 4; vec4 s = vec4(0.); for (int j = 0; j < 4; j++) for (int i = 0; i < 4; i++) { ivec2 p = b + ivec2(i, j); if (p.x < uSize.x && p.y < uSize.y) s += texelFetch(tX, p, 0).x * vec4(texelFetch(tS, p, 0).xyz, 0.); } o0 = s; }`;

/**
 * model: {n: [nx, ny, nz], G: Float32Array(4 N), S, Q, W}  G: conductances and their sum, S: film areas 1 and 2 (m2), capacity (J/K), Q: shares of two powers,
 * W: weights of four means.
 */
export function createSolver(renderer) {
  const u = v => ({value: v}), U = {uN: u(new T.Vector3()), uAcross: u(1), tG: u(null), tS: u(null), tQ: u(null), tW: u(null), tX: u(null), tU: u(null), tK: u(null), tD: u(null), uFilm: u(new T.Vector4()), uAir: u(new T.Vector3()), uPower: u(new T.Vector2()), uPerStep: u(0), uShift: u(0), uSize: u(new T.Vector2()), uFirst: u(0)};
  const pick = text => Object.fromEntries(Object.entries(U).filter(([k]) => new RegExp('\\b' + k + '\\b').test(text))), make = (n, t) => kernel('heat ' + n, t, pick(t));
  const K = {own: make('own', OWN), apply: make('apply', APPLY), begin: make('begin', BEGIN), update: make('update', UPDATE), first: make('first', FIRST), sum: make('sum', SUM), step: make('step', STEP), measure: make('measure', MEASURE), flows: make('flows', FLOWS), pack: make('pack', PACK), shift: make('shift', SHIFT), bare: make('bare', BARE)};
  let M = null, rounds = 0;
  function free() { if (!M) return; for (const t of [M.G, M.S, M.Q, M.W, M.D, ...M.X, M.U, ...M.K, ...M.pyramid, M.P]) t?.dispose(); M = null; }
  const use = X => { U.uN.value.set(...M.n); U.uAcross.value = M.at.across; U.tG.value = M.G; U.tS.value = M.S; U.tQ.value = M.Q; U.tW.value = M.W; U.tD.value = M.D.texture; U.tX.value = X; U.uSize.value.set(M.at.w, M.at.h); };
  function total(first) {                                    // sums through ever smaller pictures
    first.run(renderer, M.pyramid[0]); for (let i = 1; i < M.pyramid.length; i++) { U.tU.value = M.pyramid[i - 1].texture; U.uSize.value.set(M.pyramid[i - 1].width, M.pyramid[i - 1].height); K.sum.run(renderer, M.pyramid[i]); } U.uSize.value.set(M.at.w, M.at.h); return M.pyramid.at(-1);
  }
  const me = {
    get cells() { return M ? M.cells : 0; }, get rounds() { return rounds; }, get model() { return M; },
    warm: () => compile(renderer, Object.values(K)),
    load(model) {
      free(); const {n, at} = model, tex = a => { const t = table(a, at.w, at.h); t.onUpdate = () => { t.image.data = null; }; return t; }, pyramid = []; let w = at.w, h = at.h; do { w = Math.ceil(w / 4); h = Math.ceil(h / 4); pyramid.push(sheets(w, h, ['f4'])); } while (w > 1 || h > 1);
      M = {n, at, cells: model.cells, G: tex(model.G), S: model.S && tex(model.S), Q: model.Q && tex(model.Q), W: model.W && tex(model.W), D: sheets(at.w, at.h, ['f2']), X: [sheets(at.w, at.h, ['f4']), sheets(at.w, at.h, ['f4'])], U: sheets(at.w, at.h, ['f4']), K: [sheets(1, 1, ['f4']), sheets(1, 1, ['f4'])], pyramid, front: 0}; const c = new T.Color(), a = renderer.getClearAlpha(); renderer.getClearColor(c); renderer.setClearColor(0, 0); for (const t of M.X) { renderer.setRenderTarget(t); renderer.clear(); } renderer.setRenderTarget(null); renderer.setClearColor(c, a);
    },
    /** The current answer in its first channel, and the conductances. */
    get texture() { return M.X[M.front].texture; }, get conductances() { return M.G; },
    /** For other equations of the same kind: write(target) puts the first guess into x and what is missing into y. bare: once after load(). */
    bare() { use(M.X[M.front].texture); K.bare.run(renderer, M.D); }, beginWith(write) { write(M.X[1 - M.front]); M.front = 1 - M.front; M.fresh = true; },
    /** Prepares one step of dt seconds (Infinity: the final state). film: W/m2K of the two films, air: K above the room of their air, the third is how much the first one gains from one end to the other. power: W of the two sources. shift: K that the whole part will gain, as a better first guess. */
    begin({dt = Infinity, film, air = [0, 0, 0], power, shift = 0}) { U.uShift.value = shift; U.uFilm.value.set(film[0], film[1], 0, 0); U.uAir.value.set(air[0], air[1], air[2] ?? 0); U.uPower.value.set(...power); U.uPerStep.value = Number.isFinite(dt) ? 1 / dt : 0; use(M.X[M.front].texture); K.own.run(renderer, M.D); K.begin.run(renderer, M.X[1 - M.front]); M.front = 1 - M.front; M.fresh = true; },
    /** Lifts all temperatures by the same amount: closes the balance of a part that conducts well. */
    lift(k) { U.uShift.value = k; use(M.X[M.front].texture); K.shift.run(renderer, M.X[1 - M.front]); M.front = 1 - M.front; },
    /** So many rounds of conjugate gradients. */
    iterate(count) {
      for (let i = 0; i < count; i++) { use(M.X[M.front].texture); K.apply.run(renderer, M.U); U.tU.value = M.U.texture; const s = total(K.first); U.tU.value = s.texture; U.tK.value = M.K[0].texture; U.uFirst.value = M.fresh ? 1 : 0; M.fresh = false; K.step.run(renderer, M.K[1]); M.K.reverse(); U.tK.value = M.K[0].texture; U.tU.value = M.U.texture; use(M.X[M.front].texture); K.update.run(renderer, M.X[1 - M.front]); M.front = 1 - M.front; rounds++; }
    },
    /** What is still missing, as the root of the weighted sum. */
    async rest() { const px = new Float32Array(4), job = renderer.readRenderTargetPixelsAsync(M.K[0], 0, 0, 1, 1, px); renderer.setRenderTarget(null); await job; return Math.sqrt(Math.max(0, px[0])); },
    /** The four weighted sums of the temperatures. */
    async measure() { use(M.X[M.front].texture); const t = total(K.measure), px = new Float32Array(4); const job = renderer.readRenderTargetPixelsAsync(t, 0, 0, 1, 1, px); renderer.setRenderTarget(null); await job; return [...px]; },
    /** Temperature summed over the films (K m2, two classes) and over the heat capacity (J). */
    async flows() { use(M.X[M.front].texture); const t = total(K.flows), px = new Float32Array(4); const job = renderer.readRenderTargetPixelsAsync(t, 0, 0, 1, 1, px); renderer.setRenderTarget(null); await job; return [...px]; },
    /** The same temperature everywhere as a first guess. */
    start(value) { const c = new T.Color(), a = renderer.getClearAlpha(); renderer.getClearColor(c); for (const x of M.X) { x.scissor.set(0, 0, x.width, x.height); renderer.setRenderTarget(x); renderer.getContext().clearBufferfv(renderer.getContext().COLOR, 0, [value, 0, 0, 0]); } renderer.setRenderTarget(null); renderer.setClearColor(c, a); },
    /** All temperatures in the order of the flat picture, rows of whole fours. */
    async read() { use(M.X[M.front].texture); const w = Math.ceil(M.at.w / 4); M.P ??= sheets(w, M.at.h, ['f4']); K.pack.run(renderer, M.P); const px = new Float32Array(4 * w * M.at.h), job = renderer.readRenderTargetPixelsAsync(M.P, 0, 0, w, M.at.h, px); renderer.setRenderTarget(null); await job; return px; },
    free, dispose() { free(); for (const k of Object.values(K)) k.dispose(); },
  };
  return me;
}
