/**
 * Moving air around a light head, in three dimensions on the graphics chip.
 *
 * Incompressible flow with buoyancy on a staggered grid: every cell keeps the speed through its three far faces (m/s), its temperature (K above the
 * room) and how much smoke is in it. One step: the air carries itself on (backwards along its way, second order), warm air is lifted, the fins hold it back
 * and warm it, then the pressure takes out everything that would compress it (conjugate gradients of heat3d.js).
 *
 * The fins are finer than the cells. They count as what they are to the air: 73 % of the way is open, none of it across the fins, laminar friction between
 * walls 7.3 mm apart (12 nu / s2) and heat from both walls (Nu 7.54). Fans are a given flow through their duct.
 *
 * The smooth hood of the head without fan is another case: the thin warm layer on it is finer than the cells. So the heat it gives to the air is taken from
 * the design, spread over its faces as the flow simulation of the design found it, and only the way of the warm air is worked out.
 */
import * as T from 'three';
import {sheets, table, kernel, compile} from './gpu.js';
import {createSolver} from './heat3d.js';
import {lay, HOOD_AIR} from './heat_grid.js';

export const NU = 1.65e-5, OPEN = .73, GAP = 7.3e-3, RHO_C = 1.12 * 1006, AIR_K = .0272;
const FRICTION = 12 * NU / GAP ** 2, WARM = 7.54 * AIR_K / (2 * GAP) * 200 / (RHO_C * OPEN);      // 1/s: how fast the walls stop the air, and how fast they warm it

const GRID = /* glsl */`
  uniform ivec3 uN; uniform int uAcross; uniform vec2 uSheet;
  ivec3 cellOf(ivec2 p) { ivec2 t = p / uN.xy; return ivec3(p - t * uN.xy, t.y * uAcross + t.x); }
  ivec2 placeOf(ivec3 c) { return c.xy + ivec2(c.z % uAcross, c.z / uAcross) * uN.xy; }
  /** Where a place between the cells lies in the flat picture: in the layer below (xy) and above (zw), and how far between them. q in cells, the middle of the first one is at .5. The half keeps 7 / 7 from becoming .9999999. */
  vec4 spot(vec3 q, out float f) { q = clamp(q, vec3(.5), vec3(uN) - .5); float z = q.z - .5, k = min(floor(z), float(uN.z - 2)), a = float(uAcross), r = floor((k + .5) / a), t = floor((k + 1.5) / a); vec2 s = vec2(uN.xy); f = z - k; return vec4((vec2(k - a * r, r) * s + q.xy) / uSheet, (vec2(k + 1. - a * t, t) * s + q.xy) / uSheet); }`;
/** Value of a picture between the cells. One function for every picture: some drivers mix pictures up that are handed to a function. */
export const look = (name, sampler = name) => `vec4 at_${name}(vec3 q) { float f; vec4 s = spot(q, f); return mix(textureLod(${sampler}, s.xy, 0.), textureLod(${sampler}, s.zw, 0.), f); }`;
const SPEED = /* glsl */`
  uniform sampler2D tV; ${look('tV')} vec3 vel(vec3 q) { return vec3(at_tV(q - vec3(.5, 0., 0.)).x, at_tV(q - vec3(0., .5, 0.)).y, at_tV(q - vec3(0., 0., .5)).z); }`;
/** The air carries its own speed along. Then: lift, friction of the fins, fans. k: fin, duct, smoke source, solid. */
const CARRY = /* glsl */`${GRID} ${SPEED}
  uniform sampler2D tG; uniform float uGo;
  float one(vec3 a, vec3 off, int i) { vec3 b = a - uGo * vel(a - .5 * uGo * vel(a)); return at_tV(b - off)[i]; }
  void main() {
    ivec2 p = ivec2(gl_FragCoord.xy); vec4 g = texelFetch(tG, p, 0); vec3 q = vec3(cellOf(p)) + .5, r = vec3(0.), X = vec3(.5, 0., 0.), Y = vec3(0., .5, 0.), Z = vec3(0., 0., .5);
    if (g.x > 0.) r.x = one(q + X, X, 0); if (g.y > 0.) r.y = one(q + Y, Y, 1); if (g.z > 0.) r.z = one(q + Z, Z, 2); o0 = vec4(r, 0.);
  }`;
/** Second look (MacCormack): carries the result back, what does not fit is half the error. Never beyond what was there before. */
const MEND = /* glsl */`${GRID} ${SPEED}
  uniform sampler2D tG, tF, tC, tK; uniform float uGo, uDt, uLift, uDrag, uBlow, uNu; ${look('tF')}
  float one(vec3 a, vec3 off, int i, float was, float f) {
    vec3 b = a - uGo * vel(a - .5 * uGo * vel(a)), n = a + uGo * vel(a + .5 * uGo * vel(a)); float back = at_tF(n - off)[i], v = f + .5 * (was - back);
    vec3 e = clamp(b - off, vec3(.5), vec3(uN) - .5) - .5; ivec3 c = min(ivec3(e), uN - 2); float lo = 1e9, hi = -1e9; for (int k = 0; k < 8; k++) { float s = texelFetch(tV, placeOf(c + ivec3(k & 1, k >> 1 & 1, k >> 2)), 0)[i]; lo = min(lo, s); hi = max(hi, s); } return clamp(v, lo, hi);
  }
  void main() {
    ivec2 p = ivec2(gl_FragCoord.xy), px = p + ivec2(1, 0), py = p + ivec2(0, 1); ivec3 c = cellOf(p); vec4 g = texelFetch(tG, p, 0), k = texelFetch(tK, p, 0), was = texelFetch(tV, p, 0), f = texelFetch(tF, p, 0); vec3 q = vec3(c) + .5, r = vec3(0.), X = vec3(.5, 0., 0.), Y = vec3(0., .5, 0.), Z = vec3(0., 0., .5); ivec2 pz = placeOf(c + ivec3(0, 0, 1));
    if (g.x > 0.) r.x = one(q + X, X, 0, was.x, f.x); if (g.y > 0.) r.y = one(q + Y, Y, 1, was.y, f.y); if (g.z > 0.) r.z = one(q + Z, Z, 2, was.z, f.z);
    if (uNu > 0. && c.x > 0 && c.y > 0 && c.z > 0) { vec3 sum = texelFetch(tV, px, 0).xyz + texelFetch(tV, py, 0).xyz + texelFetch(tV, pz, 0).xyz + texelFetch(tV, p - ivec2(1, 0), 0).xyz + texelFetch(tV, p - ivec2(0, 1), 0).xyz + texelFetch(tV, placeOf(c - ivec3(0, 0, 1)), 0).xyz; r += uNu * (sum - 6. * was.xyz) * step(vec3(1e-6), g.xyz); }
    if (g.z > 0.) r.z += uDt * uLift * .5 * (texelFetch(tC, p, 0).x + texelFetch(tC, pz, 0).x) * (max(k.x, texelFetch(tK, pz, 0).x) > .5 ? ${OPEN.toFixed(2)} : 1.);
    r.y /= 1. + uDrag * max(k.x, texelFetch(tK, py, 0).x); r.z /= 1. + uDrag * max(k.x, texelFetch(tK, pz, 0).x);
    vec3 rim = min(q, vec3(uN) - q); float edge = max(0., 1. - min(rim.x, rim.y) / 7.), low = max(0., 1. - q.z / 5.), lid = max(0., 1. - (float(uN.z) - q.z) / 5.); r *= exp(-uDt * (14. * edge * edge + 10. * low * low + 3. * lid * lid));      // towards the open sides the air calms down, or it would whip itself up there
    if (max(k.y, texelFetch(tK, px, 0).y) > .5) r.x = uBlow; o0 = vec4(r, 0.);
  }`;
/** First guess of the pressure (that of the step before) and what still flows into or out of every cell. */
const LACK = /* glsl */`${GRID}
  uniform sampler2D tV, tG, tX;
  void main() {
    ivec2 p = ivec2(gl_FragCoord.xy); vec4 g = texelFetch(tG, p, 0); if (g.w <= 0.) { o0 = vec4(0.); return; } ivec3 c = cellOf(p); ivec2 ax = p - ivec2(1, 0), ay = p - ivec2(0, 1), az = placeOf(c - ivec3(0, 0, 1)); float me = texelFetch(tX, p, 0).x; vec3 v = texelFetch(tV, p, 0).xyz;
    float r = -(v.x - texelFetch(tV, ax, 0).x + v.y - texelFetch(tV, ay, 0).y + v.z - texelFetch(tV, az, 0).z);
    r += g.x * (texelFetch(tX, p + ivec2(1, 0), 0).x - me) + g.y * (texelFetch(tX, p + ivec2(0, 1), 0).x - me) + g.z * (texelFetch(tX, placeOf(c + ivec3(0, 0, 1)), 0).x - me);
    r += texelFetch(tG, ax, 0).x * (texelFetch(tX, ax, 0).x - me) + texelFetch(tG, ay, 0).y * (texelFetch(tX, ay, 0).x - me) + texelFetch(tG, az, 0).z * (texelFetch(tX, az, 0).x - me); o0 = vec4(me, r, 0., 0.);
  }`;
const PUSH = /* glsl */`${GRID}
  uniform sampler2D tV, tG, tX;
  void main() { ivec2 p = ivec2(gl_FragCoord.xy); vec4 g = texelFetch(tG, p, 0), v = texelFetch(tV, p, 0); float me = texelFetch(tX, p, 0).x; if (g.x > 0.) v.x -= g.x * (texelFetch(tX, p + ivec2(1, 0), 0).x - me); if (g.y > 0.) v.y -= g.y * (texelFetch(tX, p + ivec2(0, 1), 0).x - me); if (g.z > 0.) v.z -= g.z * (texelFetch(tX, placeOf(cellOf(p) + ivec3(0, 0, 1)), 0).x - me); o0 = v; }`;
/**
 * Temperature and smoke go with the air, through the faces of the cells: what one cell loses the next one gets, so no heat is made or lost on the way.
 * Value on a face: upwind with a limiter (van Leer for heat, superbee for smoke). Several short steps for one step of the flow.
 */
const BEAR = /* glsl */`${GRID}
  uniform sampler2D tV, tC, tK, tG; uniform float uGo, uNu;
  vec2 side(vec2 back, vec2 here, vec2 next, float n) { vec2 e = next - here, r = (here - back) / mix(e, vec2(1e-9), lessThan(abs(e), vec2(1e-9))); float a = (r.x + abs(r.x)) / (1. + abs(r.x)), b = max(0., max(min(2. * r.y, 1.), min(r.y, 2.))); return here + .5 * vec2(a, b) * (1. - n) * e; }
  vec2 flux(float u, vec2 a, vec2 b, vec2 c, vec2 d) { return u * (u > 0. ? side(a, b, c, min(1., u * uGo)) : side(d, c, b, min(1., -u * uGo))); }
  vec2 C(ivec3 c) { return texelFetch(tC, placeOf(clamp(c, ivec3(0), uN - 1)), 0).xy; }
  void main() {
    ivec2 p = ivec2(gl_FragCoord.xy); vec4 k = texelFetch(tK, p, 0), me = texelFetch(tC, p, 0); if (k.w != 0.) { o0 = me; return; } ivec3 c = cellOf(p); vec2 h = me.xy, sum = vec2(0.), d = vec2(0.); vec4 g = texelFetch(tG, p, 0); vec3 v = texelFetch(tV, p, 0).xyz;
    for (int a = 0; a < 3; a++) {
      ivec3 e = ivec3(a == 0, a == 1, a == 2); ivec2 q = placeOf(c - e); vec2 m2 = C(c - 2 * e), m1 = texelFetch(tC, q, 0).xy, p1 = C(c + e), p2 = C(c + 2 * e); float hi = a == 0 ? v.x : a == 1 ? v.y : v.z, gh = a == 0 ? g.x : a == 1 ? g.y : g.z; vec3 vl = texelFetch(tV, q, 0).xyz, gl = texelFetch(tG, q, 0).xyz; float lo = a == 0 ? vl.x : a == 1 ? vl.y : vl.z, gw = a == 0 ? gl.x : a == 1 ? gl.y : gl.z;
      sum += flux(hi, m1, h, p1, p2) - flux(lo, m2, m1, h, p1); d += gh * (p1 - h) + gw * (m1 - h);
    }
    o0 = vec4(h + (uNu * vec2(1.35, .4) * d - uGo * sum) / (k.x > .5 ? ${OPEN.toFixed(2)} : 1.), me.z, 0.);
  }`;
/** Heat of the fins and the fans, new smoke, and what a wall shows. */
const SOAK = /* glsl */`${GRID}
  uniform sampler2D tC, tK; uniform float uDt, uFins, uWarm, uWall, uOut, uFade, uSmoke, uTime, uGrain, uRate; uniform vec2 uDuct;
  float hash(vec3 p) { p = fract(p * .3183099 + .1); p *= 17.; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
  float noise(vec3 x) { vec3 i = floor(x), f = fract(x); f = f * f * (3. - 2. * f); return mix(mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y), mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x), mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y), f.z); }
  void main() {
    ivec2 p = ivec2(gl_FragCoord.xy); ivec3 c = cellOf(p); vec4 k = texelFetch(tK, p, 0), v = texelFetch(tC, p, 0); if (k.w < 0.) { o0 = vec4(0.); return; }      // room air comes in from outside
    if (k.w > 0.) { vec2 s = vec2(0.); float n = 0.; for (int i = 0; i < 6; i++) { ivec3 d = c + ivec3(i == 0 ? 1 : i == 1 ? -1 : 0, i == 2 ? 1 : i == 3 ? -1 : 0, i == 4 ? 1 : i == 5 ? -1 : 0); if (any(lessThan(d, ivec3(0))) || any(greaterThanEqual(d, uN))) continue; ivec2 q = placeOf(d); if (texelFetch(tK, q, 0).w == 0.) { s += texelFetch(tC, q, 0).xy; n++; } } o0 = vec4(n > 0. ? s / n : vec2(0.), 0., 0.); return; }
    float took = 0.; if (k.x > .5) { float t = (v.x + uDt * uWarm * uFins) / (1. + uDt * uWarm); took = (t - v.x) / uDt; v.x = t; }
    if (k.y > 0. && k.y < .5) { took = uWall * k.y; v.x += uDt * took; took /= ${OPEN.toFixed(2)}; }      // beside a warm wall
    if (k.y > .5) v.x = max(v.x, uOut * clamp((uDuct.x - float(c.x)) / (uDuct.x - uDuct.y), 0., 1.));
    if (k.z > 0.) { vec3 n = (vec3(c) + .5) * vec3(.16, .16, .10) * uGrain; float w = noise(n + vec3(0., 0., -uTime * 1.1)) * .65 + noise(n * 2.3 + vec3(uTime * .5, 0., -uTime * 1.6)) * .35; v.y += (k.z * smoothstep(.42, .75, w) * uSmoke - v.y * .5) * min(1., uDt * uRate); }
    o0 = vec4(v.x, v.y * uFade, took, 0.);
  }`;
/** How much of the lamp light still reaches a cell through the smoke. */
const SHADE = /* glsl */`${GRID} uniform sampler2D tC; ${look('tC')} uniform vec3 uSun; uniform float uThick;
  void main() { ivec2 p = ivec2(gl_FragCoord.xy); vec3 q = vec3(cellOf(p)) + .5; float s = 0., d = 1.2; for (int i = 0; i < 14; i++) { vec3 b = q + uSun * d; if (any(lessThan(b, vec3(0.))) || any(greaterThan(b, vec3(uN)))) break; vec4 c = at_tC(b); s += c.y * (1.2 + .35 * float(i)); d += 1.2 + .35 * float(i); } o0 = vec4(exp(-s * uThick), 0., 0., 0.); }`;
/** Numbers over all cells: o0: top speed, heat taken from the fins, flow up through the middle of the fins, what is lost or gained. o1: warmest air, heat through the lid, flow through the lid, top speed right above the flour. */
const COUNT = /* glsl */`${GRID} uniform sampler2D tV, tC, tK, tG; uniform ivec2 uSize; uniform float uMid, uLid; uniform vec3 uNear, uFar;
  void main() { ivec2 b = ivec2(gl_FragCoord.xy) * 4; o0 = o1 = vec4(0.); for (int j = 0; j < 4; j++) for (int i = 0; i < 4; i++) { ivec2 p = b + ivec2(i, j); if (p.x >= uSize.x || p.y >= uSize.y) continue; ivec3 c = cellOf(p); vec4 k = texelFetch(tK, p, 0), v = texelFetch(tV, p, 0), s = texelFetch(tC, p, 0); if (k.w != 0.) continue;
    float lack = texelFetch(tG, p, 0).w > 0. ? abs(v.x - texelFetch(tV, p - ivec2(1, 0), 0).x + v.y - texelFetch(tV, p - ivec2(0, 1), 0).y + v.z - texelFetch(tV, placeOf(c - ivec3(0, 0, 1)), 0).z) : 0.;
    o0 = vec4(max(o0.x, length(v.xyz)), o0.y + s.z, o0.z + (k.x > .5 && float(c.z) == uMid ? v.z : 0.), o0.w + lack); o1 = vec4(max(o1.x, s.x), o1.y + (float(c.z) == uLid ? v.z * s.x : 0.), o1.z + (float(c.z) == uLid ? v.z : 0.), all(greaterThanEqual(vec3(c), uNear)) && all(lessThan(vec3(c), uFar)) ? max(o1.w, length(v.xyz)) : o1.w); } }`;
const COUNT2 = /* glsl */`uniform sampler2D tA, tB; uniform ivec2 uSize; void main() { ivec2 b = ivec2(gl_FragCoord.xy) * 4; o0 = o1 = vec4(0.); for (int j = 0; j < 4; j++) for (int i = 0; i < 4; i++) { ivec2 p = b + ivec2(i, j); if (p.x >= uSize.x || p.y >= uSize.y) continue; vec4 u = texelFetch(tA, p, 0), v = texelFetch(tB, p, 0); o0 = vec4(max(o0.x, u.x), o0.yzw + u.yzw); o1 = vec4(max(o1.x, v.x), o1.yz + v.yz, max(o1.w, v.w)); } }`;

/** What stands in the way, by head. Measures in mm in the frame of the head (docs/uv-head*, cad/geom.py). */
function surroundings(geo) {
  if (geo.sink.kind === 'hood') return aroundHood(geo.sink);
  const fan = geo.sink.kind === 'tube', s = geo.sink, y0 = s.y, y1 = s.y + s.h, X = fan ? 57.25 : 57.25, top = fan ? 95 : 133.4, tunnel = fan ? 10.6 : 12.6, from = fan ? 52 : 57;
  const slit = z => z >= from ? tunnel : Math.max(4, tunnel - (from - z) * .33);
  const solid = (x, y, z) => {
    const a = Math.abs(y), b = Math.abs(x); if (z < 0) return b < 36 && z > -42;                       // belt with flour
    if (b < X && z > 8 && z < top && a < (z < 31 ? 38.7 : y0) && (a > slit(z) || b > 52.25)) return true;      // both bars, their covers, the two side plates; the camera looks through the slit between them
    if (!fan) return b < 100 && a > y0 && a < y0 + s.base && z > s.z0 && z < s.z0 + s.len;
    return a > y0 && a < y1 && (x > s.x0 && x < 66 && z > s.z0 && z < s.z0 + s.len || (x > -97 && x <= s.x0 || x >= 66 && x < 101) && z > 35 && z < 95);      // tube, fan and the two boxes with the filter mats
  };
  const fin = (x, y, z) => { const a = Math.abs(y); return !fan && Math.abs(x) < 100 && a > y0 + s.base && a < y1 && z > s.z0 && z < s.z0 + s.len; };
  const duct = (x, y, z) => fan && x > -97 && x < 101 && Math.abs(Math.abs(y) - (y0 + 20)) < 15 && Math.abs(z - 65) < 25;
  const smoke = (x, y, z) => { const a = Math.abs(y); return fan ? (x > 104 && x < 122 && Math.abs(a - (y0 + 20)) < 17 && Math.abs(z - 65) < 26 ? 1 : 0) : Math.abs(x) < 97 && a > y0 + s.base - 2 && a < y1 + 6 && z > s.z0 - 26 && z < s.z0 - 8 ? 1 : 0; };
  return {fan, solid, fin, duct, smoke, box: fan ? [-430, 260, -170, 170, -70, 330] : [-170, 170, -150, 150, -70, 430], mid: s.z0 + s.len / 2, lid: s.z0 + s.len + 60, ends: [101, -97], opening: 30 * 50e-6};
}
/** Head without fan: a smooth box over both bars, open only for the camera. warm: how well the air takes heat from a face of it. */
function aroundHood({y, t, top, x0, x1, xp, z0, zp, open: [ox, oy]}) {
  const wide = y + t, slit = z => z > top - 4 ? oy / 2 : z >= 52 ? 10.6 : Math.max(4, 10.6 - (52 - z) * .33), low = x => x > xp ? z0 : zp;
  const box = (x, y, z) => x > x0 && x < x1 + 3 && Math.abs(y) < wide && z > low(x) && z < top && !(Math.abs(x) < ox / 2 && Math.abs(y) < slit(z));
  return {fan: false, solid: (x, y, z) => z < 0 ? Math.abs(x) < 36 && z > -42 : box(x, y, z), fin: () => false, duct: () => false, smoke: (x, y, z) => x > x0 + 4 && x < x1 - 4 && Math.abs(y) > wide + 1 && Math.abs(y) < wide + 13 && z > low(x) - 22 && z < low(x) - 4 ? 1 : 0,
    warm: (x, y, z, axis, dir) => z < 0 || !box(x, y, z) ? 0 : axis === 1 ? Math.abs(y) < 20 ? HOOD_AIR.slit : HOOD_AIR.side : axis === 2 ? dir > 0 ? HOOD_AIR.roof : HOOD_AIR.under : x > 0 ? HOOD_AIR.face : HOOD_AIR.inner,
    box: [-215, 145, -130, 130, -70, 380], mid: 50, lid: top + 60, ends: [101, -97], opening: 1};
}
/** Heads whose cooler warms the air. The water-cooled one hardly does. */
export const hasAir = geo => Boolean(geo) && geo.sink.kind !== 'water';
export function airSize(geo, h) { const b = surroundings(geo).box; return Math.round((b[1] - b[0]) / h) * Math.round((b[3] - b[2]) / h) * Math.round((b[5] - b[4]) / h); }

/** h: size of a cell in mm. */
export function createAir(renderer, geo, h) {
  const W = surroundings(geo), box = W.box, n = [0, 1, 2].map(i => Math.round((box[2 * i + 1] - box[2 * i]) / h) + 2), origin = [box[0] - h, box[2] - h, box[4] - h], at = lay(n, Math.min(16384, renderer.capabilities.maxTextureSize)), [nx, ny, nz] = n, N = at.w * at.h, G = new Float32Array(4 * N), K = new Float32Array(4 * N), type = new Uint8Array(nx * ny * nz), hm = h * 1e-3;
  K.fill(0); for (let o = 3; o < K.length; o += 4) K[o] = -1; const id = (x, y, z) => (z * ny + y) * nx + x, put = (x, y, z) => 4 * ((Math.floor(z / at.across) * ny + y) * at.w + z % at.across * nx + x), AIR = 0, SOLID = 1, FIN = 2, DUCT = 3, OUT = 4; let cells = 0, fins = 0;
  for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
    const p = [origin[0] + (x + .5) * h, origin[1] + (y + .5) * h, origin[2] + (z + .5) * h], out = !x || !y || !z || x === nx - 1 || y === ny - 1 || z === nz - 1, t = out ? OUT : W.duct(...p) ? DUCT : W.fin(...p) ? FIN : W.solid(...p) ? SOLID : AIR, o = put(x, y, z);
    type[id(x, y, z)] = t; K[o] = t === FIN ? 1 : 0; K[o + 1] = t === DUCT ? 1 : 0; K[o + 2] = t === AIR ? W.smoke(...p) : t === FIN ? .45 : 0; K[o + 3] = t === SOLID ? 1 : t === OUT ? -1 : 0; if (t !== SOLID && t !== OUT) cells++; if (t === FIN) fins++;
  }
  let hot = 0; if (W.warm) for (let z = 1; z < nz - 1; z++) for (let y = 1; y < ny - 1; y++) for (let x = 1; x < nx - 1; x++) {      // cells beside the hood, each with how much of its heat they get
    if (type[id(x, y, z)] !== AIR) continue; let s = 0; for (let a = 0; a < 3; a++) for (const d of [-1, 1]) { const c = [x, y, z]; c[a] += d; if (type[id(...c)] === SOLID) s += W.warm(origin[0] + (c[0] + .5) * h, origin[1] + (c[1] + .5) * h, origin[2] + (c[2] + .5) * h, a, -d); } K[put(x, y, z) + 1] = s / 16; hot += s / 16;
  }
  const open = (a, b, axis) => a === SOLID || b === SOLID || a === DUCT || b === DUCT || a === OUT && b === OUT ? 0 : a === FIN || b === FIN ? axis === 0 ? 0 : OPEN : 1;
  for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) { const t = type[id(x, y, z)], o = put(x, y, z), k = [x + 1 < nx ? open(t, type[id(x + 1, y, z)], 0) : 0, y + 1 < ny ? open(t, type[id(x, y + 1, z)], 1) : 0, z + 1 < nz ? open(t, type[id(x, y, z + 1)], 2) : 0]; for (let a = 0; a < 3; a++) { G[o + a] = k[a]; if (k[a]) { if (t !== OUT) G[o + 3] += k[a]; const u = put(x + (a === 0), y + (a === 1), z + (a === 2)); if (type[id(x + (a === 0), y + (a === 1), z + (a === 2))] !== OUT) G[u + 3] += k[a]; } } }
  const gl = renderer.getContext(), fine = Boolean(gl.getExtension('OES_texture_float_linear')), kind = [fine ? 'f4' : 'h4'], pair = () => [0, 1].map(() => sheets(at.w, at.h, kind, {smooth: true})), press = createSolver(renderer);
  press.load({n, at, G, cells}); press.bare(); const tK = table(K, at.w, at.h), V = pair(), C = pair(), F = sheets(at.w, at.h, kind, {smooth: true}), L = sheets(at.w, at.h, ['h1'], {smooth: true}), pyramid = []; for (let w = at.w, k = at.h; w > 1 || k > 1;) { w = Math.ceil(w / 4); k = Math.ceil(k / 4); pyramid.push(sheets(w, k, ['f4', 'f4'])); }
  const u = value => ({value}), U = {uN: u(new T.Vector3(...n)), uAcross: u(at.across), uSheet: u(new T.Vector2(at.w, at.h)), tV: u(null), tG: u(press.conductances), tK: u(tK), tC: u(null), tF: u(null), tX: u(null), tA: u(null), tB: u(null), uSize: u(new T.Vector2()), uGo: u(0), uDt: u(0), uLift: u(0), uDrag: u(0), uBlow: u(0), uNu: u(0), uFins: u(0), uWarm: u(WARM), uWall: u(0), uOut: u(0), uFade: u(1), uSmoke: u(1), uTime: u(0), uGrain: u(h / 5), uRate: u(W.fan ? 260 : 9), uDuct: u(new T.Vector2(...W.ends.map(x => (x - origin[0]) / h))), uSun: u(new T.Vector3(.3, .2, .9).normalize()), uThick: u(.12 * h / 5), uMid: u(Math.floor((W.mid - origin[2]) / h)), uLid: u(Math.floor((W.lid - origin[2]) / h)), uNear: u(new T.Vector3((-25 - origin[0]) / h, (-70 - origin[1]) / h, Math.round(-origin[2] / h))), uFar: u(new T.Vector3((25 - origin[0]) / h, (70 - origin[1]) / h, Math.round(-origin[2] / h) + Math.max(1, 12 / h)))};
  const pick = t => Object.fromEntries(Object.entries(U).filter(([k]) => new RegExp('\\b' + k + '\\b').test(t))), make = (name, t, o) => kernel('air ' + name, t, pick(t), o), k2 = {outputs: ['o0', 'o1']}, P = {carry: make('carry', CARRY), mend: make('mend', MEND), lack: make('lack', LACK), push: make('push', PUSH), bear: make('bear', BEAR), soak: make('soak', SOAK), shade: make('shade', SHADE), count: make('count', COUNT, k2), count2: make('count2', COUNT2, k2)};
  let time = 0, top = .3, steps = 0, rounds = 14; const set = {fins: 30, room: 25, blow: 0, out: 0, smoke: 1, walls: 0};      // walls: W that the hood gives to the air
  const me = {
    n, h, geo, origin, cells, box, fan: W.fan, get time() { return time; }, get steps() { return steps; }, set, uniforms: U,
    /** Pictures for drawing: temperature and smoke, light in the smoke, speed. */
    get textures() { return {air: C[0].texture, light: L.texture, speed: V[0].texture}; }, grid: GRID,
    async warm() { const t = pyramid[0]; await Promise.all([compile(renderer, [P.carry, P.mend, P.push, P.bear, P.soak], V[0]), compile(renderer, [P.lack], V[0]), compile(renderer, [P.shade], L), compile(renderer, [P.count, P.count2], t), press.warm()]); },
    clear() { const c = new T.Color(), a = renderer.getClearAlpha(); renderer.getClearColor(c); renderer.setClearColor(0, 0); for (const x of [...V, ...C, F, L]) { x.scissor.set(0, 0, x.width, x.height); renderer.setRenderTarget(x); renderer.clear(true, false, false); } renderer.setRenderTarget(null); renderer.setClearColor(c, a); press.start(0); time = 0; steps = 0; top = .3; },
    /** One step of time. Returns its length in s. */
    step() {
      const fast = Math.max(top, set.blow * 1.15, .2), dt = Math.min(.025, 2 * hm / fast), swap = a => a.reverse(), kelvin = set.room + 273.15;
      U.uGo.value = dt / hm; U.uDt.value = dt; U.uLift.value = 9.81 / kelvin; U.uDrag.value = dt * FRICTION; U.uNu.value = Math.min(.12, NU * dt / hm ** 2); U.uFins.value = set.fins; U.uWall.value = hot ? set.walls / (hot * RHO_C * hm ** 3) : 0; U.uOut.value = set.out; U.uBlow.value = -set.blow; U.uFade.value = Math.exp(-dt / 14); U.uSmoke.value = set.smoke; U.uTime.value = time;
      U.tV.value = V[0].texture; U.tC.value = C[0].texture; P.carry.run(renderer, F); U.tF.value = F.texture; P.mend.run(renderer, V[1]); swap(V); U.tV.value = V[0].texture;
      U.tX.value = press.texture; press.beginWith(t => P.lack.run(renderer, t)); press.iterate(rounds); U.tX.value = press.texture; P.push.run(renderer, V[1]); swap(V); U.tV.value = V[0].texture;
      const parts = Math.max(1, Math.ceil(dt * fast * 1.9 / (.6 * hm))), nu = U.uNu.value; U.uGo.value = dt / parts / hm; U.uNu.value = nu / parts; for (let i = 0; i < parts; i++) { P.bear.run(renderer, C[1]); swap(C); U.tC.value = C[0].texture; }
      P.soak.run(renderer, C[1]); swap(C); time += dt; steps++; renderer.setRenderTarget(null); return dt;
    },
    /** Light through the smoke, once per picture. way: to the lamp, in the frame of the head. */
    light(way) { U.uSun.value.copy(way); U.tC.value = C[0].texture; P.shade.run(renderer, L); renderer.setRenderTarget(null); },
    async numbers() {
      U.tV.value = V[0].texture; U.tC.value = C[0].texture; U.uSize.value.set(at.w, at.h); P.count.run(renderer, pyramid[0]); for (let i = 1; i < pyramid.length; i++) { U.tA.value = pyramid[i - 1].textures[0]; U.tB.value = pyramid[i - 1].textures[1]; U.uSize.value.set(pyramid[i - 1].width, pyramid[i - 1].height); P.count2.run(renderer, pyramid[i]); }
      const last = pyramid.at(-1), a = new Float32Array(4), b = new Float32Array(4), jobs = [renderer.readRenderTargetPixelsAsync(last, 0, 0, 1, 1, a, undefined, 0), renderer.readRenderTargetPixelsAsync(last, 0, 0, 1, 1, b, undefined, 1)]; renderer.setRenderTarget(null); await Promise.all(jobs); top = Number.isFinite(a[0]) ? a[0] : top;
      const cell = hm ** 3, face = hm ** 2; return {top: a[0], heat: a[1] * RHO_C * OPEN * cell, lift: a[2] * face * 3600, lost: a[3] / Math.max(1e-6, a[0] * cells) * 100, warmest: b[0], away: b[1] * RHO_C * face, lid: b[2] * face * 3600, flour: b[3], ok: Number.isFinite(a[0]) && a[0] < 60};
    },
    set rounds(v) { rounds = v; }, get rounds() { return rounds; }, blowFor: m3h => m3h / 3600 / W.opening,
    dispose() { for (const x of [...V, ...C, F, L, tK, ...pyramid]) x.dispose(); for (const k of Object.values(P)) k.dispose(); press.dispose(); },
  };
  return me;
}
