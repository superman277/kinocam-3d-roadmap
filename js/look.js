/**
 * The studio: one look for the machine view and for the light heads.
 *
 * Every MeshStandardMaterial of the page is drawn with the shader below instead of the general one of three.js. It knows exactly
 * what this studio needs, so it is shorter, faster and compiled once for nearly all parts:
 *   - light of a photo studio: soft boxes, strips and a bench, worked out once as a small cube map (createStudioLight)
 *   - one key light with soft shadows (createSun), all other light comes from the studio
 *   - hidden corners stay dark: stored per vertex (attribute "fx", tools/bake_look.mjs) or measured on screen (stage.js)
 *   - finishes: blasted, brushed, moulded. The grain lives in mm on the part and fades out before it could shimmer
 *   - cut parts show a hatched face in the colour of their own metal (clippingPlanes)
 *
 * World units: U.uMm is the number of mm in one unit (1000 in the machine view, 1 for the heads). U.uFrame turns world directions into
 * studio directions (Z up).
 */
import * as T from 'three';

const V3 = (x, y, z) => new T.Vector3(x, y, z);

/** Shared by all materials of the page. */
export const U = {
  uEnv: {value: null}, uSH: {value: Array.from({length: 9}, () => V3(0, 0, 0))}, uFrame: {value: new T.Matrix3()}, uRoom: {value: new T.Vector4(0, 0, 0, 0)}, uEnvGain: {value: 1},
  uSunDir: {value: V3(.4, -.3, .86)}, uSunColor: {value: new T.Color(1, 1, 1)}, uSunMap: {value: null}, uSunMatrix: {value: new T.Matrix4()}, uSunSoft: {value: new T.Vector3(0, 0, 1)},
  uAo: {value: null}, uAoInfo: {value: new T.Vector4(1, 1, 0, 0)},
  uWipeWay: {value: V3(0, 0, 1)}, uGrain: {value: null}, uMm: {value: 1000}, uMorph: {value: new T.Vector2(0, 0)}, uCaps: {value: Array.from({length: 24}, () => new T.Color(.52, .55, .58))},
};
const capsUsed = [new T.Color(.52, .55, .58)];
/** Number of a cut colour in the shared list, for welded parts (weld.js). */
export function capNumber(colour) {
  if (!colour) return 0; let best = 0, off = Infinity; capsUsed.forEach((c, i) => { const d = Math.abs(c.r - colour.r) + Math.abs(c.g - colour.g) + Math.abs(c.b - colour.b); if (d < off) { off = d; best = i; } });
  if (off > .015 && capsUsed.length < U.uCaps.value.length) { best = capsUsed.push(colour.clone()) - 1; U.uCaps.value[best].copy(colour); }
  return best;
}
const LODS = 5;                                             // roughness 1 sits in this mip of the cube map

/* ------------------------------------------------------------------ studio light */
/** Soft boxes around the machine. c: middle in m, u and v: half sides, l: brightness, edge: softness of the border. */
const BOXES = [
  {c: [1.15, -1.55, 2.25], u: [.95, .62, 0], v: [-.42, .64, .62], l: [10.5, 9.9, 9.0], edge: .35},        // key, in front at the right, large and warm
  {c: [-2.05, .75, 1.32], u: [.35, 1.75, 0], v: [.16, -.03, .34], l: [9.2, 10.4, 12.2], edge: .45},       // long cool strip behind: the bright edges
  {c: [.95, 2.45, 1.15], u: [.95, -.36, 0], v: [.04, .10, .72], l: [4.6, 4.9, 5.4], edge: .6},            // from the right
  {c: [-.35, -2.6, .95], u: [.85, -.12, 0], v: [0, .12, .60], l: [2.6, 3.0, 3.8], edge: .6},              // from the left, weak and cool
  {c: [0, 0, 3.0], u: [1.5, 0, 0], v: [0, 1.7, 0], l: [1.35, 1.4, 1.5], edge: .8},                         // ceiling
  {c: [2.7, .35, .35], u: [-.3, 1.35, 0], v: [.05, 0, .5], l: [2.7, 2.7, 2.8], edge: .9},                // white card in front: life for upright faces
  {c: [1.35, .85, -.75], u: [.9, .2, 0], v: [-.25, 1.05, 0], l: [1.9, 1.88, 1.85], edge: .95},              // the same on the bench
];
const SKY = [.052, .058, .070], HORIZON = [.120, .130, .150], BENCH = [.050, .053, .060], KEY = {dir: [.62, -.60, 1.22], colour: [1.30, 1.26, 1.20], spread: .135};
const tube = (y, l = 7.4) => ({c: [.1, y, 2.7], u: [2.2, 0, 0], v: [0, .09, 0], l: [l, l * 1.03, l * 1.02], edge: .15});
/**
 * Ways to light the machine, for High Rendering. boxes: soft lights at their place in the room (m). sky, horizon, bench: light of the room itself. sun: the key light
 * that throws the clearest shadow. back: colours of the backdrop. The first one is the light of the standard picture.
 */
export const LIGHTINGS = {
  studio: {label: 'Studio', boxes: BOXES, sky: SKY, horizon: HORIZON, bench: BENCH, sun: KEY},
  soft: {label: 'Soft box', boxes: [{c: [.2, -.2, 2.5], u: [2.1, 0, 0], v: [0, 2.1, 0], l: [4.3, 4.35, 4.5], edge: .5}, {c: [2.5, -.4, .9], u: [0, 1.6, 0], v: [0, 0, .8], l: [1.7, 1.72, 1.8], edge: .9}, {c: [-2.4, .9, 1.1], u: [0, 1.5, 0], v: [0, 0, .7], l: [1.9, 2., 2.2], edge: .9}], sky: [.16, .165, .18], horizon: [.24, .25, .27], bench: [.10, .104, .11], sun: {dir: [.25, -.25, 1.4], colour: [.42, .42, .43], spread: .42}, back: {deep: [.020, .022, .026], glow: [.090, .096, .108]}},
  contrast: {label: 'High contrast', boxes: [{c: [1.05, -1.75, 1.95], u: [.62, .42, 0], v: [-.22, .36, .40], l: [19, 17.8, 16], edge: .25}, {c: [-2.2, .95, 1.25], u: [.25, 1.55, 0], v: [.08, 0, .20], l: [20, 23, 28], edge: .3}, {c: [.4, 2.6, .8], u: [.6, -.15, 0], v: [0, .05, .3], l: [7, 5.6, 4.2], edge: .5}], sky: [.012, .014, .018], horizon: [.030, .033, .040], bench: [.018, .019, .022], sun: {dir: [.72, -.95, .95], colour: [1.75, 1.66, 1.52], spread: .055}, back: {deep: [.0035, .0042, .0060], glow: [.020, .024, .032]}},
  daylight: {label: 'Daylight', boxes: [{c: [-.6, -2.9, 1.7], u: [1.5, 0, 0], v: [0, .35, 1.0], l: [5.2, 6.1, 7.6], edge: .4}, {c: [1.9, -2.3, 1.7], u: [.7, .5, 0], v: [0, .3, 1.0], l: [4.4, 5.2, 6.4], edge: .4}], sky: [.17, .22, .30], horizon: [.30, .33, .36], bench: [.12, .115, .105], sun: {dir: [.75, -1.15, 1.15], colour: [2.55, 2.28, 1.88], spread: .020}, back: {deep: [.045, .056, .074], glow: [.16, .185, .22]}},
  workshop: {label: 'Workshop', boxes: [tube(-1.9), tube(-1.1), tube(-.3), tube(.5), tube(1.3), tube(2.1), {c: [2.6, 0, .9], u: [0, 2, 0], v: [0, 0, .8], l: [.8, .8, .82], edge: .9}], sky: [.13, .135, .14], horizon: [.17, .175, .18], bench: [.075, .077, .080], sun: {dir: [.12, -.10, 1.4], colour: [.60, .62, .62], spread: .30}, back: {deep: [.018, .020, .022], glow: [.060, .064, .069]}},
  dark: {label: 'Dark room', boxes: [{c: [-2.1, .8, 1.3], u: [.3, 1.6, 0], v: [.1, 0, .22], l: [.55, .66, .86], edge: .4}, {c: [1.6, -1.8, 2.0], u: [.6, .4, 0], v: [-.2, .4, .4], l: [.34, .36, .42], edge: .5}], sky: [.0035, .0040, .0052], horizon: [.0075, .0085, .0110], bench: [.0040, .0043, .0050], sun: {dir: [.62, -.60, 1.22], colour: [.050, .052, .060], spread: .16}, back: {deep: [.0010, .0012, .0017], glow: [.0060, .0070, .0095]}},
};
let lit = LIGHTINGS.studio;
/** power: brightness of all lamps, turn: degrees around the machine, warmth: -1 cool to 1 warm, hard: 0 soft to 1 sharp shadows. Returns {key} for the store of finished cubes. */
export function chooseLight(name = 'studio', {power = 1, turn = 0, warmth = 0, hard = .5} = {}) {
  const base = LIGHTINGS[name] ?? LIGHTINGS.studio; if (base === LIGHTINGS.studio && power === 1 && !turn && !warmth && hard === .5) { lit = base; return lit; }
  const a = turn * Math.PI / 180, C = Math.cos(a), S = Math.sin(a), spin = v => [v[0] * C - v[1] * S, v[0] * S + v[1] * C, v[2]], tone = [1 + .22 * warmth, 1 + .02 * warmth, 1 - .26 * warmth], dye = (c, k = power) => c.map((v, i) => v * k * tone[i]), room = .35 + .65 * power, size = 2 ** (1 - 2 * hard);
  lit = {...base, boxes: base.boxes.map(b => ({...b, c: spin(b.c), u: spin(b.u), v: spin(b.v), l: dye(b.l)})), sky: dye(base.sky, room), horizon: dye(base.horizon, room), bench: dye(base.bench, room), sun: {dir: spin(base.sun.dir), colour: dye(base.sun.colour), spread: Math.min(.6, base.sun.spread * size)}, sign: [name, power, turn, warmth].join()}; return lit;
}
/** Goes back to a light that was chosen before, without working anything out. */
chooseLight.use = l => { lit = l ?? LIGHTINGS.studio; };
/** The light that is chosen now: {sun, back, ...} in directions of the studio (Z up). */
export const currentLight = () => lit;
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
function radiance(d) {
  const up = smooth(-.05, .55, d[2]), low = smooth(.02, -.45, d[2]), out = [0, 1, 2].map(k => (lit.horizon[k] + (lit.sky[k] - lit.horizon[k]) * up) * (1 - low) + lit.bench[k] * low);
  for (const b of lit.boxes) {
    const n = cross(b.u, b.v), t = dot(b.c, n) / dot(d, n); if (!(t > 0)) continue;
    const p = d.map((v, i) => v * t - b.c[i]), x = Math.abs(dot(p, b.u) / dot(b.u, b.u)), y = Math.abs(dot(p, b.v) / dot(b.v, b.v)); if (x > 1 || y > 1) continue;
    const m = (1 - smooth(1 - b.edge, 1, x)) * (1 - smooth(1 - b.edge, 1, y)) * (1 - .28 * (x * x + y * y)); for (let k = 0; k < 3; k++) out[k] += b.l[k] * m;
  }
  return out;
}
/** Light that a matt surface gets from every side, as nine numbers per colour. */
function harmonics() {
  const N = 1400, c = Array.from({length: 9}, () => [0, 0, 0]);
  for (let i = 0; i < N; i++) {
    const z = 1 - 2 * (i + .5) / N, r = Math.sqrt(1 - z * z), a = i * 2.399963229728653, x = r * Math.cos(a), y = r * Math.sin(a), L = radiance([x, y, z]);
    const Y = [.282095, .488603 * y, .488603 * z, .488603 * x, 1.092548 * x * y, 1.092548 * y * z, .315392 * (3 * z * z - 1), 1.092548 * x * z, .546274 * (x * x - y * y)];
    for (let k = 0; k < 9; k++) for (let j = 0; j < 3; j++) c[k][j] += L[j] * Y[k] * 4 * Math.PI / N;
  }
  const w = [.282095, .488603 * 2 / 3, .488603 * 2 / 3, .488603 * 2 / 3, 1.092548 / 4, 1.092548 / 4, .315392 / 4, 1.092548 / 4, .546274 / 4];
  return c.map((v, k) => V3(...v.map(t => t * w[k])));
}
/**
 * The studio as a cube map, sharper for polished and softer for rough surfaces. The light is a formula, so nothing is downloaded. It is worked
 * out here and not on the graphics chip: that needs no extra shader, takes 0.1 to 0.2 s once, and survives a restart of the chip.
 */
function studioCube(size, effort) {
  const {sky: SKY, horizon: HORIZON, bench: BENCH} = lit, B = lit.boxes.map(b => { const n = cross(b.u, b.v), uu = dot(b.u, b.u), vv = dot(b.v, b.v); return [...n, dot(b.c, n), b.u[0] / uu, b.u[1] / uu, b.u[2] / uu, dot(b.c, b.u) / uu, b.v[0] / vv, b.v[1] / vv, b.v[2] / vv, dot(b.c, b.v) / vv, 1 - b.edge, 1 / b.edge, ...b.l]; });
  const flat = new Float64Array(B.flat()), W = B[0].length, NB = B.length; let r = 0, g = 0, b = 0;
  const light = (x, y, z, k) => {                            // radiance() without a single object
    let up = (z + .05) / .6; up = up < 0 ? 0 : up > 1 ? 1 : up; up = up * up * (3 - 2 * up); let low = (z - .02) / -.47; low = low < 0 ? 0 : low > 1 ? 1 : low; low = low * low * (3 - 2 * low); const keep = 1 - low;
    let R = (HORIZON[0] + (SKY[0] - HORIZON[0]) * up) * keep + BENCH[0] * low, G = (HORIZON[1] + (SKY[1] - HORIZON[1]) * up) * keep + BENCH[1] * low, L = (HORIZON[2] + (SKY[2] - HORIZON[2]) * up) * keep + BENCH[2] * low;
    for (let i = 0, o = 0; i < NB; i++, o += W) {
      const t = flat[o + 3] / (x * flat[o] + y * flat[o + 1] + z * flat[o + 2]); if (!(t > 0)) continue;
      let p = (x * flat[o + 4] + y * flat[o + 5] + z * flat[o + 6]) * t - flat[o + 7]; if (p < 0) p = -p; if (p > 1) continue; let q = (x * flat[o + 8] + y * flat[o + 9] + z * flat[o + 10]) * t - flat[o + 11]; if (q < 0) q = -q; if (q > 1) continue;
      let e = (p - flat[o + 12]) * flat[o + 13], f = (q - flat[o + 12]) * flat[o + 13]; e = e < 0 ? 0 : e; f = f < 0 ? 0 : f; const m = (1 - e * e * (3 - 2 * e)) * (1 - f * f * (3 - 2 * f)) * (1 - .28 * (p * p + q * q)); R += flat[o + 14] * m; G += flat[o + 15] * m; L += flat[o + 16] * m;
    }
    r += R * k; g += G * k; b += L * k;
  };
  const half = T.DataUtils.toHalfFloat, out = [];           // small levels are cheap: they get more samples. With too few the lamps leave streaks on satin surfaces such as the bench
  for (let m = 0, n = size; n >= 1; m++, n >>= 1) {
    const rough = Math.min(1, m / LODS), a = rough ** 4, N = m ? Math.round([0, 16, 128, 128, 140, 140, 140, 140, 140, 140][m] * effort) : 0, S = [];
    for (let i = 0, w = 0; i < N; i++) { const u = (i + .5) / N, c2 = (1 - u) / (1 + (a - 1) * u), c = Math.sqrt(c2), s = Math.sqrt(1 - c2), ph = i * 2.399963, lz = 2 * c2 - 1; if (lz > 0) { S.push([2 * c * s * Math.cos(ph), 2 * c * s * Math.sin(ph), lz]); } }
    const sum = S.reduce((v, q) => v + q[2], 0), T3 = new Float64Array(S.flat()), faces = [];
    for (let f = 0; f < 6; f++) {
      const px = new Uint16Array(4 * n * n), one = half(1);
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
        const X = 2 * (i + .5) / n - 1, Y = 2 * (j + .5) / n - 1; let x = f === 0 ? 1 : f === 1 ? -1 : f === 5 ? -X : f > 1 ? X : 0, y = f === 2 ? 1 : f === 3 ? -1 : -Y, z = f === 0 ? -X : f === 1 ? X : f === 2 ? Y : f === 3 ? -Y : f === 4 ? 1 : -1; const l = 1 / Math.hypot(x, y, z); x *= l; y *= l; z *= l; r = g = b = 0;
        if (!N) light(x, y, z, 1);
        else {                                               // rough: the light from all directions the surface scatters into one
          const s = z >= 0 ? 1 : -1, h = -1 / (s + z), k = x * y * h, tx = 1 + s * x * x * h, ty = s * k, tz = -s * x, bx = k, by = s + y * y * h, bz = -y;
          for (let q = 0; q < T3.length; q += 3) { const u = T3[q], v = T3[q + 1], w = T3[q + 2]; light(tx * u + bx * v + x * w, ty * u + by * v + y * w, tz * u + bz * v + z * w, w / sum); }
        }
        const o = 4 * (j * n + i); px[o] = half(r); px[o + 1] = half(g); px[o + 2] = half(b); px[o + 3] = one;
      }
      faces.push({data: px, width: n, height: n});
    }
    out.push(faces);
  }
  return out;
}
/** effort: more samples for the soft reflections. Returns {texture, dispose}. */
export function createStudioLight(renderer, {size = 128, effort = 1} = {}) {
  const key = 'KinoCamStudio' + size + 'x' + effort + (lit.sign ?? (lit === LIGHTINGS.studio ? '' : lit.label)); let store = window; try { if (window.top.location.origin === location.origin) store = window.top; } catch {}      // the light heads run in a frame of the page: one result for both
  if (lit !== LIGHTINGS.studio) for (const k of Object.keys(store)) if (/^KinoCamStudio.*,/.test(k) && k !== key) delete store[k];      // of the many a slider passes only the last is kept
  const levels = store[key] ??= studioCube(size, effort), sheet = f => new T.DataTexture(f.data, f.width, f.height, T.RGBAFormat, T.HalfFloatType);
  const texture = new T.CubeTexture(levels[0].map(sheet)); Object.assign(texture, {format: T.RGBAFormat, type: T.HalfFloatType, colorSpace: T.NoColorSpace, minFilter: T.LinearMipmapLinearFilter, magFilter: T.LinearFilter, generateMipmaps: false, flipY: false, mipmaps: levels.slice(1).map(m => ({image: m.map(f => ({image: f}))}))}); texture.needsUpdate = true;
  U.uEnv.value = texture; U.uSH.value = harmonics();
  return {texture, dispose: () => texture.dispose()};
}

/** The lamps of the studio as they stand in the room, in units of the scene, for the ray tracer. */
export function studioLamps() {
  const turn = new T.Matrix4().setFromMatrix3(U.uFrame.value).transpose(), m = 1000 / U.uMm.value, middle = new T.Vector3(U.uRoom.value.x, U.uRoom.value.y, U.uRoom.value.z), g = U.uEnvGain.value, way = (a, k = m) => V3(...a).multiplyScalar(k).applyMatrix4(turn), light = a => a.map(v => v * g);
  return {sky: light(lit.sky), horizon: light(lit.horizon), bench: light(lit.bench), sunSpread: lit.sun.spread, boxes: lit.boxes.map(b => ({at: way(b.c).add(middle), u: way(b.u), v: way(b.v), edge: b.edge, colour: new T.Color(...light(b.l))}))};
}

/* ------------------------------------------------------------------ surface grain */
/** Tile of 256 x 256: RG slope of a blasted surface, B brushing marks along x, A soft stains. The mean of every channel is one half. */
function createGrain() {
  const N = 256, rnd = (() => { let a = 48271; return () => (a = a * 48271 % 2147483647) / 2147483647; })(), at = (x, y) => ((y + N) % N) * N + (x + N) % N;
  const noise = cells => { const g = Float32Array.from({length: cells * cells}, rnd), k = cells / N; return (x, y) => { const X = x * k, Y = y * k, i = X | 0, j = Y | 0, f = X - i, h = Y - j, u = f * f * (3 - 2 * f), v = h * h * (3 - 2 * h), q = (a, b) => g[(b % cells) * cells + a % cells]; return (q(i, j) * (1 - u) + q(i + 1, j) * u) * (1 - v) + (q(i, j + 1) * (1 - u) + q(i + 1, j + 1) * u) * v; }; };
  const n1 = noise(128), n2 = noise(64), n3 = noise(16), n4 = noise(8), n5 = noise(4), H = new Float32Array(N * N), S = new Float32Array(N * N), M = new Float32Array(N * N), line = Float32Array.from({length: N}, rnd);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const o = y * N + x; H[o] = .55 * n1(x, y) + .45 * n2(x, y); M[o] = .5 * n3(x, y) + .3 * n4(x, y) + .2 * n5(x, y); }
  const streak = noise(32); for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) S[y * N + x] = .62 * line[y] + .38 * (line[(y + 1) % N] * .5 + .5 * streak(x, (y * 7) % N));
  const px = new Uint8Array(4 * N * N), mean = a => a.reduce((s, v) => s + v, 0) / a.length, mS = mean(S), mM = mean(M), b = v => Math.max(0, Math.min(255, Math.round(255 * (.5 + v))));
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const o = y * N + x; px.set([b((H[at(x + 1, y)] - H[at(x - 1, y)]) * 1.15), b((H[at(x, y + 1)] - H[at(x, y - 1)]) * 1.15), b((S[o] - mS) * .95), b((M[o] - mM) * 1.5)], 4 * o); }
  const t = new T.DataTexture(px, N, N); t.wrapS = t.wrapT = T.RepeatWrapping; t.generateMipmaps = true; t.minFilter = T.LinearMipmapLinearFilter; t.magFilter = T.LinearFilter; t.anisotropy = 4; t.needsUpdate = true; return t;
}

/* ------------------------------------------------------------------ the shader */
/** Position with the two travels of the rig (camera height, belt width). Meshes without the attribute stay as they are. */
export const morphGLSL = /* glsl */`
  attribute vec4 travel; uniform vec2 uMorph;
  vec3 moved(vec3 p) { return p + travel.xyz * (travel.w < .5 ? uMorph.x : travel.w > 1.5 ? uMorph.y : 0.); }`;
/**
 * What High Rendering (high.js) adds to the shaders. It is empty until somebody asks for it, so the standard picture does not even carry the
 * text. on: programs that are built from now on get the additions. key: a new one for every set of additions.
 */
export const extra = {on: false, key: '', pars: '', env: '', light: '', glass: '', out: '', bench: '', flour: '', grain: '', table: '', over: ''};
/** Puts the additions into a shader at its marks. */
export const withExtra = text => extra.on ? '#define HIGH\n' + text.replace(/\/\*HIGH_([A-Z]+)\*\//g, (_, k) => extra[k.toLowerCase()] ?? '') : text;
/** The same for a shader of its own: heat, light map, rays. */
export function highAware(material, name) { material.onBeforeCompile = shader => { shader.fragmentShader = withExtra(shader.fragmentShader); if (extra.on) Object.assign(shader.uniforms, U); }; material.customProgramCacheKey = () => name + (extra.on ? extra.key : ''); return material; }
/**
 * Cuts are made by the graphics chip where it can (WEBGL_clip_cull_distance): it then skips what is hidden behind nearer parts before it works
 * out any colour. The stage switches it on around the cut parts. Elsewhere, and for clear parts, pixels are thrown away one by one.
 */
export const hard = {on: false, PLANE: 0x3000};
/** Settings for an own shader with cut (heat, depth maps), after installLook(). */
export const cutSettings = () => hard.on ? {defines: {HARD_CUT: 1}, extensions: {clipCullDistance: true}} : {};
export const cutVertexPars = /* glsl */`
  #if NUM_CLIPPING_PLANES > 0 && defined(HARD_CUT)
    uniform vec4 clippingPlanes[NUM_CLIPPING_PLANES]; out highp float gl_ClipDistance[1];
  #endif`;
export const cutVertex = /* glsl */`
  #if NUM_CLIPPING_PLANES > 0 && defined(HARD_CUT)
    gl_ClipDistance[0] = clippingPlanes[0].w - dot(vClipPosition, clippingPlanes[0].xyz);
  #endif`;
/** For shadows: a part is drawn a hair smaller, so the inside of one part wins against the part that touches it. */
const shrinkGLSL = /* glsl */`
  #if NUM_CLIPPING_PLANES > 0
    transformed -= normalize(objectNormal) * .012 / uMm;
  #endif`;

/**
 * The inside of one part has to win against the outside of the part that touches it, or cut faces flicker. So surfaces that face away from
 * the eye move 0.012 mm into their part. Surfaces that face the eye stay where they are and cover them: no gap can open at an edge.
 */
export const insideGLSL = mm => /* glsl */`
    #if NUM_CLIPPING_PLANES > 0
      if (dot(vNor, world.xyz - cameraPosition) > 0.) world.xyz -= normalize(vNor) * .012 / ${mm};
    #endif`;

const VERTEX = /* glsl */`
  #define STUDIO
  #include <common>
  #include <uv_pars_vertex>
  #include <color_pars_vertex>
  #include <morphtarget_pars_vertex>
  #include <clipping_planes_pars_vertex>
  ${cutVertexPars}
  ${morphGLSL}
  uniform float uMm;
  attribute vec4 fx;                                        // x: hidden from the light around (0 open, 1 closed), y: number of the part, z: finish
  attribute vec4 mr;                                        // welded parts: metalness, roughness, glow; w = 1 without the attribute
  varying vec3 vWorld, vNor, vObj, vObjN; varying vec4 vFx, vMr;
  void main() {
    #include <uv_vertex>
    #include <color_vertex>
    #include <beginnormal_vertex>
    #include <morphnormal_vertex>
    #include <begin_vertex>
    #include <morphtarget_vertex>
    transformed = moved(transformed);
    #ifdef USE_INSTANCING
      transformed = (instanceMatrix * vec4(transformed, 1.)).xyz; objectNormal = mat3(instanceMatrix) * objectNormal;
    #endif
    vec4 world = modelMatrix * vec4(transformed, 1.);
    vNor = mat3(modelMatrix) * objectNormal;${insideGLSL('uMm')}
    vWorld = world.xyz; vObj = position; vObjN = objectNormal; vFx = fx; vMr = mr;
    vec4 mvPosition = viewMatrix * world;
    gl_Position = projectionMatrix * mvPosition;
    #include <clipping_planes_vertex>
    ${cutVertex}
  }`;

/** Light of the studio and of the key light, for shaders that are not standard materials (flour, floor). */
export const lightGLSL = /* glsl */`
  uniform samplerCube uEnv; uniform vec3 uSH[9]; uniform mat3 uFrame; uniform vec4 uRoom; uniform float uEnvGain, uMm;
  uniform vec3 uSunDir, uSunColor, uSunSoft; uniform highp sampler2DShadow uSunMap; uniform mat4 uSunMatrix;
  vec3 skyLight(vec3 n) { n = uFrame * n; return max(vec3(0.), uSH[0] + uSH[1] * n.y + uSH[2] * n.z + uSH[3] * n.x + uSH[4] * (n.x * n.y) + uSH[5] * (n.y * n.z) + uSH[6] * (3. * n.z * n.z - 1.) + uSH[7] * (n.x * n.z) + uSH[8] * (n.x * n.x - n.y * n.y)) * uEnvGain; }
  // the studio is a room and not the sky: a mirror image moves along a flat face
  vec3 mirrored(vec3 r, vec3 p, float rough) { return textureLod(uEnv, uFrame * (r + (p - uRoom.xyz) * uRoom.w), rough * ${LODS}.).rgb * uEnvGain; }
  float sunLight(vec3 p, vec3 n) {
    vec3 c = (uSunMatrix * vec4(p + n * uSunSoft.y, 1.)).xyz;
    if (c.x < 0. || c.y < 0. || c.x > 1. || c.y > 1.) return 1.;
    float r = uSunSoft.x, s = texture(uSunMap, c); if (uSunSoft.z < 2.) return s;
    s += texture(uSunMap, c + vec3(-.94, -.40, 0.) * r) + texture(uSunMap, c + vec3(.95, -.77, 0.) * r) + texture(uSunMap, c + vec3(-.09, .93, 0.) * r) + texture(uSunMap, c + vec3(.34, .29, 0.) * r * 1.6) + texture(uSunMap, c + vec3(-.91, .46, 0.) * r * 1.2) + texture(uSunMap, c + vec3(-.24, -.95, 0.) * r * 1.3);
    return s / 7.;
  }
  vec3 mirrorShare(vec3 f0, float rough, float nv) {
    vec4 r = rough * vec4(-1., -.0275, -.572, .022) + vec4(1., .0425, 1.04, -.04); vec2 ab = vec2(-1.04, 1.04) * (min(r.x * r.x, exp2(-9.28 * nv)) * r.x + r.y) + r.zw;
    return f0 * ab.x + ab.y;
  }`;

const FRAGMENT = /* glsl */`
  #define STUDIO
  uniform vec3 diffuse, emissive; uniform float roughness, metalness, opacity;
  #include <common>
  #include <color_pars_fragment>
  #include <uv_pars_fragment>
  #include <map_pars_fragment>
  #include <emissivemap_pars_fragment>
  #include <clipping_planes_pars_fragment>
  ${lightGLSL}
  uniform sampler2D uGrain, uAo; uniform vec4 uAoInfo, uFinish; uniform vec3 uCap, uCaps[24]; uniform float uCoat, uPart;
  /*HIGH_PARS*/
  #ifdef WIPE
    uniform vec4 uWipe; uniform vec3 uWipeTint, uWipeWay;
  #endif
  varying vec3 vWorld, vNor, vObj, vObjN; varying vec4 vFx, vMr;
  float ggx(float nh, float a) { float d = nh * nh * (a - 1.) + 1.; return a / (d * d); }
  void main() {
    vec4 diffuseColor = vec4(diffuse, opacity);
    vec3 P = vWorld; bool cap = false;
    #if NUM_CLIPPING_PLANES > 0
      vec4 cut = clippingPlanes[0];
      #ifndef HARD_CUT
        if (dot(vClipPosition, cut.xyz) > cut.w) discard;
      #endif
      cap = !gl_FrontFacing;
    #endif
    #ifdef WIPE
      if (dot(vWorld, uWipeWay) > uWipe.x) discard;
    #endif
    #include <map_fragment>
    float metal = metalness, rough = roughness, glow = 0.; vec4 fin = uFinish;
    #ifdef USE_COLOR
      if (vMr.w < .5) { diffuseColor.rgb = vColor.rgb * vColor.rgb; metal = vMr.x; rough = vMr.y; glow = vMr.z; int k = int(vFx.z * 255. + .5); fin = k == 1 ? vec4(.55, 0., .13, 1.) : k == 2 ? vec4(.12, .55, .055, 2.) : k == 3 ? vec4(.35, .24, .075, 3.) : k == 4 ? vec4(.5, 0., .08, 4.) : vec4(0.); }
      else diffuseColor.rgb *= vColor.rgb;
    #endif
    #ifdef FLAT_SHADED
      vec3 N = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
    #else
      vec3 N = normalize(vNor);
      #ifdef DOUBLE_SIDED
        if (!gl_FrontFacing) N = -N;
      #endif
    #endif
    vec3 toEye = cameraPosition - vWorld; float hidden = vFx.x;
    #if NUM_CLIPPING_PLANES > 0
      if (cap) {                                            // looking into a cut part: this is its cut face, in the plane of the cut
        N = inverseTransformDirection(-cut.xyz, viewMatrix);
        P = cameraPosition - toEye * (cut.w / dot(vClipPosition, cut.xyz)); toEye = cameraPosition - P;
        vec3 t = normalize(cross(N, abs(N.z) < .8 ? vec3(0., 0., 1.) : vec3(1., 0., 0.))), b = cross(N, t);
        vec2 q = vec2(dot(P, t), dot(P, b)) * uMm; float id = floor(vFx.y * 255. + .5) + uPart, way = mod(id, 2.) < .5 ? 1. : -1., step1 = 1.5 + .45 * mod(id, 4.);
        float s = (q.x * way + q.y) * .7071 / step1, w = fwidth(s), h = abs(fract(s) - .5) * 2., ink = smoothstep(1. - .20 - w * 1.6, 1. - .20 + w * 1.6, h) * (1. - smoothstep(.35, .9, w));
        vec3 metalCut = uCap;
        #ifdef USE_COLOR
          if (vMr.w < .5) metalCut = uCaps[int(vFx.w * 255. + .5)];
        #endif
        diffuseColor.rgb = metalCut * (1. - .40 * ink); metal = 0.; rough = .62; fin = vec4(0.); hidden = 0.; glow = 0.;
      }
    #endif
    vec3 V = normalize(toEye);
    float hill = 1.;
    #ifdef HIGH                                              // surfaces of studio/textures.js, in true size on the part
      if (fin.w > .5 && uTexOn > .5) {
        int slot = fin.w > 3.5 ? 2 : fin.w > 1.5 && fin.w < 2.5 ? 1 : 0; vec4 X = uTex[slot]; vec3 o = abs(vObjN), m = vObj * (uMm * X.x), tx, ty; vec2 uv; if (o.z >= o.x && o.z >= o.y) { uv = m.xy; tx = modelMatrix[0].xyz; ty = modelMatrix[1].xyz; } else if (o.x > o.y) { uv = m.zy; tx = modelMatrix[2].xyz; ty = modelMatrix[1].xyz; } else { uv = m.xz; tx = modelMatrix[0].xyz; ty = modelMatrix[2].xyz; }
        vec4 a = texture(uTexA, vec3(uv, float(slot))), b = texture(uTexB, vec3(uv, float(slot))); vec2 g = (a.xy * 2. - 1.) * X.y * uRelief;
        N = normalize(N + normalize(tx) * g.x + normalize(ty) * g.y); rough = clamp((rough + X.z) * (1. + (a.z - .5) * 1.5), .035, 1.); metal = clamp(metal + X.w, 0., 1.); diffuseColor.rgb = min(diffuseColor.rgb * uTint[slot] * b.rgb * 2., vec3(.95)); hill = 1. + (a.w - .5) * .7; fin = vec4(0.);
      }
    #endif
    if (fin.x + fin.y > 0.) {                                // finish of the metal, measured in mm on the part
      vec3 o = abs(vObjN), m = vObj * (uMm * fin.z); vec2 uv = o.z > o.x && o.z > o.y ? m.xy : o.x > o.y ? m.zy : m.xz;
      vec4 g = texture2D(uGrain, uv) - .5, l = texture2D(uGrain, uv * .083 + .31) - .5;
      vec3 t = normalize(cross(N, abs(N.z) < .8 ? vec3(0., 0., 1.) : vec3(1., 0., 0.)));
      N = normalize(N + (t * g.x + cross(N, t) * g.y) * fin.x * .42);
      rough = clamp(rough * (1. + fin.y * g.z * .9 + .16 * l.w * min(1., fin.x + fin.y * 1.6)), .04, 1.);
      diffuseColor.rgb *= 1. + .20 * fin.y * g.z + .07 * l.w * min(1., fin.x + fin.y);
    }
    float nv = clamp(dot(N, V), .02, 1.); vec3 base = diffuseColor.rgb, f0 = mix(vec3(.04), base, metal), matt = base * (1. - metal);
    float ao = (1. - hidden) * min(hill, 1.); ao = mix(ao, texture2D(uAo, gl_FragCoord.xy * uAoInfo.xy).r, cap ? 0. : uAoInfo.z);
    vec3 aoTint = max(vec3(ao), ((ao * (2.0404 * base - .3324) + (-4.7951 * base + .6417)) * ao + (2.7552 * base + .6903)) * ao);   // light bounces out of bright corners
    vec3 R = reflect(-V, N); R = mix(R, N, rough * rough * .6);
    float aoMirror = clamp(pow(nv + ao, exp2(-16. * rough - 1.)) - 1. + ao, 0., 1.);
    vec3 share = mirrorShare(f0, rough, nv), env = mirrored(R, P, rough);
    /*HIGH_ENV*/
    vec3 light = matt * skyLight(N) * aoTint + env * share * (1. + f0 * (1. / max(share.r / max(f0.r, .04), .35) - 1.) * .35) * aoMirror;
    /*HIGH_LIGHT*/
    float nl = dot(N, uSunDir);
    if (nl > 0.) {
      float sun = sunLight(P, N) * min(1., nl * 6.);
      vec3 H = normalize(uSunDir + V); float a = rough * rough, a2 = max(a * a, .0016) + .012, nh = max(0., dot(N, H)), vh = max(0., dot(V, H));   // .012: the key is a soft box, not a point
      float vis = .5 / mix(2. * nl * nv, nl + nv, a); vec3 F = f0 + (1. - f0) * exp2((-5.55473 * vh - 6.98316) * vh);
      light += uSunColor * (nl * sun) * (matt * (1. - F * .6) + F * min(9., ggx(nh, a2) * vis));
      if (uCoat > 0.) light += uSunColor * (nl * sun * uCoat * min(9., ggx(nh, .02) * vis) * (.04 + .96 * exp2((-5.55473 * vh - 6.98316) * vh)));
    }
    if (uCoat > 0.) { float fc = .04 + .96 * pow(1. - nv, 5.); light = light * (1. - fc * uCoat) + mirrored(reflect(-V, N), P, .12) * (fc * uCoat * aoMirror); }
    light += emissive + base * glow * 2.2;
    #ifdef USE_EMISSIVEMAP
      light += texture2D(emissiveMap, vEmissiveMapUv).rgb * emissive;
    #endif
    #ifdef WIPE
      light += uWipeTint * uWipe.y * (1. - smoothstep(0., uWipe.z, uWipe.x - dot(vWorld, uWipeWay)));
    #endif
    #ifdef OPAQUE
      diffuseColor.a = 1.;
    #endif
    #ifdef GLASS                                             // clear parts: little own colour, bright rims, mirror image of the studio
      float rim = pow(1. - nv, 3.), fg = .04 + .96 * pow(1. - nv, 5.); vec3 shine = mirrored(reflect(-V, N), P, .04) * fg * ao;
      vec3 through = mirrored(refract(-V, N, .68), P, .10) * base;      // what the glass bends into view: lights and dark of the studio
      float body = clamp(opacity + (1. - opacity) * rim * .62, 0., 1.);
      light = (base * (skyLight(N) * .45 + .06) + through * .42 + emissive) * body + shine;
      if (nl > 0.) { vec3 H = normalize(uSunDir + V); light += uSunColor * min(6., ggx(max(0., dot(N, H)), .0025)) * .03 * sunLight(P, N); }
      diffuseColor.a = clamp(body + max(max(shine.r, shine.g), shine.b) * .5, 0., 1.);
      if (cap) { light = uCap * (.55 + .45 * diffuseColor.g) * skyLight(N) * 1.5; diffuseColor.a = .62; }
      light /= max(diffuseColor.a, 1e-3);
      /*HIGH_GLASS*/
    #endif
    gl_FragColor = vec4(light, diffuseColor.a);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #ifdef TONE_MAPPING                                      // no bands in soft shades
      gl_FragColor.rgb += (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))) - .5) / 255.;
    #endif
  }`;

const NOTHING = {uFinish: {value: new T.Vector4(0, 0, 0, 0)}, uGlass: {value: new T.Vector4(0, 0, 0, 0)}, uCap: {value: new T.Color(.52, .55, .58)}, uCoat: {value: 0}, uPart: {value: 0}};
/** Adds the studio to a shader of the page: the shared uniforms and the material's own finish. */
export function connect(shader, material) {
  Object.assign(shader.uniforms, U);
  const own = material?.userData?.look; for (const k in NOTHING) shader.uniforms[k] = own?.[k] ?? NOTHING[k];
  if (material?.userData?.wipe) Object.assign(shader.uniforms, material.userData.wipe);
  return shader;
}
/** All standard materials of three.js are drawn with the studio shader from here on, also those that come out of a model file. */
export function installLook(renderer) {
  hard.on = Boolean(renderer?.extensions.has('WEBGL_clip_cull_distance')); if (hard.on) T.MeshStandardMaterial.prototype.extensions = {clipCullDistance: true};
  T.ShaderChunk.tonemapping_pars_fragment = T.ShaderChunk.tonemapping_pars_fragment.replace('vec3 CustomToneMapping( vec3 color ) { return color; }', TONE);
  T.MeshStandardMaterial.prototype.onBeforeCompile = function (shader) { const h = hard.on && !this.transparent ? '#define HARD_CUT\n' : ''; shader.vertexShader = h + VERTEX; shader.fragmentShader = h + withExtra(FRAGMENT); connect(shader, this); };
  T.MeshStandardMaterial.prototype.customProgramCacheKey = () => 'studio' + (extra.on ? extra.key : '');
  const copy = T.MeshStandardMaterial.prototype.copy;       // three.js copies userData as text: the finish has to come along as it is
  T.MeshStandardMaterial.prototype.copy = function (source) { copy.call(this, source); if (source.userData.look) this.userData.look = source.userData.look; return this; };
  U.uGrain.value ??= createGrain();
}
/** Print of a photograph: neutral colours, a soft shoulder for lights, a little more depth in the shadows. */
export const TONE = /* glsl */`vec3 CustomToneMapping( vec3 color ) {
  color *= toneMappingExposure;
  float x = min(color.r, min(color.g, color.b)), offset = x < .08 ? x - 6.25 * x * x : .04; color -= offset * .82;
  float peak = max(color.r, max(color.g, color.b)); const float start = .70;
  if (peak > start) { float d = 1. - start, top = 1. - d * d / (peak + d - start); color *= top / peak; color = mix(color, vec3(top), 1. - 1. / (.17 * (peak - top) + 1.)); }
  return clamp(color, 0., 1.);
}`;

/**
 * Finish of a material. grain: blasted or anodised (0 to 1), brushed: turned or drawn metal, size: grain per mm, coat: varnish,
 * cap: colour of a cut through the part, part: number of the part (direction and spacing of the hatching). glass: thickness in mm, radius if it
 * is a round rod, colour depth; for High Rendering. kind: 4 for the belt; the others follow from grain and brushed.
 */
export function finish(material, {grain = 0, brushed = 0, size = .13, coat = 0, cap = null, part = 0, glass = null, kind = 0} = {}) {
  const l = material.userData.look ??= {};
  if (glass) l.uGlass = {value: new T.Vector4(...glass, 0)};
  l.uFinish = {value: new T.Vector4(grain, brushed, size, kind || (brushed > .4 ? 2 : brushed > .1 ? 3 : grain > .1 ? 1 : 0))}; l.uCoat = {value: coat}; l.uPart = {value: part}; if (cap !== null) l.uCap = {value: new T.Color(cap)};
  return material;
}

/* ------------------------------------------------------------------ key light */
/** Depth of everything that throws a shadow, seen from the key light. deep: also written as a number that can be read. */
export function shadeMaterial(deep = false) {
  return new T.ShaderMaterial({
    ...cutSettings(), side: T.DoubleSide, colorWrite: deep, clipping: true, toneMapped: false, polygonOffset: true, polygonOffsetFactor: 1.6, polygonOffsetUnits: 3, uniforms: {uMorph: U.uMorph, uMm: U.uMm, uTop: {value: 1e3}, uWipeWay: U.uWipeWay},
    vertexShader: `#include <common>\n#include <morphtarget_pars_vertex>\n#include <clipping_planes_pars_vertex>\n${cutVertexPars}\n${morphGLSL}\nuniform float uMm; uniform vec3 uWipeWay; varying float vHigh;
      void main() {
        #include <beginnormal_vertex>
        #include <begin_vertex>
        #include <morphtarget_vertex>
        transformed = moved(transformed);
        ${shrinkGLSL}
        #ifdef USE_INSTANCING
          transformed = (instanceMatrix * vec4(transformed, 1.)).xyz;
        #endif
        vec4 world = modelMatrix * vec4(transformed, 1.); vHigh = dot(world.xyz, uWipeWay);
        vec4 mvPosition = viewMatrix * world; gl_Position = projectionMatrix * mvPosition;
        #include <clipping_planes_vertex>
        ${cutVertex}
      }`,
    fragmentShader: 'uniform float uTop; varying float vHigh;\n#include <clipping_planes_pars_fragment>\nvoid main() {\n#ifndef HARD_CUT\n#include <clipping_planes_fragment>\n#endif\nif (vHigh > uTop) discard; gl_FragColor = vec4(gl_FragCoord.z); }',
  });
}
/** Map of the distances from a light that shines in one direction. size in pixels. deep: with the distances as numbers in target.texture (1 where nothing is). */
export function createShade(size, deep = false) {
  const target = new T.WebGLRenderTarget(size, size, {format: T.RedFormat, type: deep ? T.HalfFloatType : T.UnsignedByteType, minFilter: T.NearestFilter, magFilter: T.NearestFilter, generateMipmaps: false});
  const depth = target.depthTexture = new T.DepthTexture(size, size, T.UnsignedShortType); depth.compareFunction = T.LessEqualCompare; depth.minFilter = depth.magFilter = T.LinearFilter;
  const camera = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1), matrix = new T.Matrix4(), half = new T.Matrix4().set(.5, 0, 0, .5, 0, .5, 0, .5, 0, 0, .5, .5, 0, 0, 0, 1);
  return {
    target, depth, camera, matrix, size,
    /** Looks along -dir at a ball around a point. reach: how far things stand in front of and behind the point. */
    aim(dir, middle, radius, reach) {
      camera.up.set(0, 0, 1); if (Math.abs(dir.z) > .99) camera.up.set(0, 1, 0);
      camera.position.copy(middle).addScaledVector(dir, reach); camera.lookAt(middle);
      camera.left = camera.bottom = -radius; camera.right = camera.top = radius; camera.near = 0; camera.far = 2 * reach; camera.updateProjectionMatrix(); camera.updateMatrixWorld();
      // steps of whole pixels: the edge of a shadow does not crawl when the middle moves
      const texel = 2 * radius / size, o = middle.clone().applyMatrix4(camera.matrixWorldInverse), dx = (Math.round(o.x / texel) * texel - o.x), dy = (Math.round(o.y / texel) * texel - o.y); camera.translateX(-dx); camera.translateY(-dy); camera.updateMatrixWorld();
      matrix.multiplyMatrices(half, camera.projectionMatrix).multiply(camera.matrixWorldInverse);
      this.radius = radius; this.reach = reach; return this;
    },
    dispose() { depth.dispose(); target.dispose(); },
  };
}
