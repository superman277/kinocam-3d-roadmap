/**
 * UV line head (quartz rod, ZWB2 filter, cylinder lens): Monte Carlo ray trace of one bar. No DOM.
 * Bar frame as in optics_core.js: x along the line, u across the bar, w along the light, w = 0 at the LED emitter.
 *
 * LED -> quartz rod Ø10 -> ZWB2 filter 2 mm -> plano-convex cylinder lens (flat side to the filter) -> flour.
 * The black rails cut the light at their true edges. The two polished end plates at |x| = 25.25 mm send light
 * back into the line; they reach down to 4.2 mm above the flour. Only the direct path counts, light that is
 * reflected back at a glass surface is lost. Same rules as the design calculation (26.9 % with 8 LEDs, 26.7 % for the other three heads).
 *
 * At the NIR station (cfg.led 'nir') the same head carries 980 nm LEDs: no filter in the drawer, and quartz and N-BK7 bend the light less.
 */
export const HEAD = Object.freeze({
  L: 45.25, tilt: 31, nLedMax: 8,
  rod: {R: 5, wc: 6.15, len: 50, n: 1.4746},
  filter: {w0: 22.05, t: 2, width: 12, len: 50, n: 1.565, T: .75},      // T over the LED spectrum, outside reflections included
  lens: {w0: 24.15, ct: 3.6, et: 1.5, R: 10.34, width: 12.5, n: 1.5363, alpha: .0015},
  mirrorX: 25.25, mirrorR: .85, mirrorZ: 4.2,
  channel: 5.4, channelEnd: 21.65, hook: [3.6, 2.75], filterClear: 5.9, lensClear: 5.6, nose: 28.1,
  chip: 1.1, glow: 2.5, chipShare: .75,
  clear: {camera: .42, metal: 3.99, glass: 13.52},                      // mm: more than the camera opening asks for, lowest metal, lowest glass
});
/** The head with fans: 1 mm more room for the camera on each side, so a steeper angle, slimmer rails, and filter and lens 1 mm further from the rod. */
export const HEAD_FAN = Object.freeze({...HEAD, L: 46.3, tilt: 32.5, channelEnd: 22.65, nose: 28.2,
  filter: {...HEAD.filter, w0: 23.05}, lens: {...HEAD.lens, w0: 25.15}, clear: {camera: 1.44, metal: 4.02, glass: 13.18}});
/** By optic of the design. The head without fan and the water-cooled one have the light parts, the angle and the camera gap of the head with fans. */
export const HEADS = {rodlens: HEAD, rodfan: HEAD_FAN, rodbox: HEAD_FAN, rodwater: HEAD_FAN};
/** Heads with the same light path share the stored ray traces. The NIR head has its own. */
export const sameLight = (optic, led) => led !== 'nir' && (optic === 'rodbox' || optic === 'rodwater') ? 'rodfan' : optic;
/** A head at 980 nm. The seat of the filter is empty, which counts as air. A plain chip of 1 mm stands for the LED that has not been chosen yet. */
const atNir = H => ({...H, rod: {...H.rod, n: 1.4507}, filter: {...H.filter, n: 1}, lens: {...H.lens, n: 1.5078, alpha: 0}, chip: 1, glow: 1, chipShare: 1});
/** Folder in bar/assets with the 3D model and the heat of a head. */
export const HEAD_ASSETS = {rodlens: 'uvhead', rodfan: 'uvhead-fan', rodbox: 'uvhead-box', rodwater: 'uvhead-water'};
const F = HEAD.filter, face = 1 - ((F.n - 1) / (F.n + 1)) ** 2;
export const filterAlpha = (T = F.T) => -Math.log(T / face ** 2) / F.t;

function mulberry32(a) {
  return () => {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

/** Unpolarised refraction at a surface with the normal (0, nu, nw). Returns the transmission, or -1 for total reflection. */
function refract(r, nu, nw, n1, n2) {
  let c = r.du * nu + r.dw * nw;
  if (c > 0) { nu = -nu; nw = -nw; c = -c; }
  const ci = -c, eta = n1 / n2, s2 = eta * eta * (1 - ci * ci);
  if (s2 >= 1) return -1;
  const ct = Math.sqrt(1 - s2), k = eta * ci - ct;
  const rs = ((n1 * ci - n2 * ct) / (n1 * ci + n2 * ct)) ** 2, rp = ((n1 * ct - n2 * ci) / (n1 * ct + n2 * ci)) ** 2;
  r.dx *= eta; r.du = eta * r.du + k * nu; r.dw = eta * r.dw + k * nw;
  const m = Math.hypot(r.dx, r.du, r.dw); r.dx /= m; r.du /= m; r.dw /= m;
  return 1 - (rs + rp) / 2;
}

export function traceHead(cfg, {nRays = 1000000, seed = 1, keepPaths = 300, xBin = .5, yBin = .25, xHalf = 32, yHalf = 12, onProgress = null} = {}) {
  const nir = cfg.led === 'nir', own = HEADS[cfg.head] ?? HEAD, H = nir ? atNir(own) : own, rnd = mulberry32(seed), {nLed} = cfg, hF = cfg.hFlour ?? 0, alpha = nir ? 0 : filterAlpha(cfg.filterT ?? H.filter.T);
  const t = H.tilt * Math.PI / 180, st = Math.sin(t), ct = Math.cos(t), L = H.L, X = H.mirrorX;
  const nx = Math.round(2 * xHalf / xBin), ny = Math.round(2 * yHalf / yBin), map = new Float64Array(nx * ny);
  const fx = .5, fu = .5, nfx = Math.round(2 * X / fx), nfu = 32, filtMap = new Float64Array(nfx * nfu);
  const loss = {board: 0, walls: 0, apertures: 0, edges: 0, fresnel: 0, tir: 0, endMirrors: 0, escaped: 0}, absorbed = {rod: 0, filter: 0, lens: 0};
  const paths = [], pitch = 2 * X / nLed, r = {x: 0, u: 0, w: 0, dx: 0, du: 0, dw: 1};
  let flour = 0;
  for (let i = 0; i < nRays; i++) {
    if (onProgress && (i & 65535) === 0) onProgress(i / nRays);
    const led = Math.floor(rnd() * nLed), size = rnd() < H.chipShare ? H.chip : H.glow;
    r.x = (led - (nLed - 1) / 2) * pitch + (rnd() - .5) * size; r.u = (rnd() - .5) * size; r.w = 0;
    const s2 = rnd(), s = Math.sqrt(s2), ph = 2 * Math.PI * rnd();
    r.dx = s * Math.cos(ph); r.du = s * Math.sin(ph); r.dw = Math.sqrt(1 - s2);
    let wt = 1, status = 'lost';
    const path = i < keepPaths ? [[r.x, r.u, r.w]] : null, x0 = r.x;
    const note = () => { if (path) path.push([r.x, r.u, r.w]); };
    /** Straight flight over the length d, folded at the polished end plates. glass: inside a glass part with polished ends. */
    const fly = (d, glass = false, keep = () => true) => {
      for (let n = 0; n < 12; n++) {
        const te = r.dx > 1e-12 ? (X - r.x) / r.dx : r.dx < -1e-12 ? (-X - r.x) / r.dx : Infinity;
        if (te >= d || !keep(te)) break;
        r.x += te * r.dx; r.u += te * r.du; r.w += te * r.dw; d -= te; note();
        const R = glass && Math.abs(r.dx) < .74 ? 1 : H.mirrorR;
        loss.endMirrors += wt * (1 - R); wt *= R; r.dx = -r.dx;
      }
      r.x += d * r.dx; r.u += d * r.du; r.w += d * r.dw;
    };
    const pass = T => { loss.fresnel += wt * (1 - T); wt *= T; };
    const soak = (key, a, d) => { const e = wt * (1 - Math.exp(-a * d)); absorbed[key] += e; wt -= e; return e; };
    trace: {
      // ---- quartz rod
      const {R, wc, n: nr} = H.rod;
      let A = r.du * r.du + r.dw * r.dw, B = r.u * r.du + (r.w - wc) * r.dw, C = r.u * r.u + (r.w - wc) ** 2 - R * R, D = B * B - A * C;
      if (D <= 0) { loss.walls += wt; break trace; }
      fly((-B - Math.sqrt(D)) / A);
      if (Math.abs(r.u) > H.hook[0] || r.w > H.hook[1]) { note(); loss.walls += wt; break trace; }
      note(); pass(refract(r, r.u / R, (r.w - wc) / R, 1, nr));
      fly(-2 * (r.u * r.du + (r.w - wc) * r.dw) / (r.du * r.du + r.dw * r.dw)); note();          // rod ends counted like the mirror, on the safe side
      let T = refract(r, r.u / R, (r.w - wc) / R, nr, 1);
      if (T < 0) { loss.tir += wt; break trace; }
      pass(T);
      if (r.dw < 1e-3) { loss.board += wt; break trace; }
      // ---- channel between the rails, filter
      const uf = r.u + (H.channelEnd - r.w) / r.dw * r.du;
      if (Math.abs(uf) >= H.channel) { fly((Math.sign(r.du) * H.channel - r.u) / r.du); note(); loss.walls += wt; break trace; }
      fly((H.filter.w0 - r.w) / r.dw); note();
      pass(refract(r, 0, 1, 1, H.filter.n));
      const dg = H.filter.t / r.dw, xm = r.x + dg / 2 * r.dx, um = r.u + dg / 2 * r.du, e = soak('filter', alpha, dg);
      const xq = Math.abs(xm) > X ? Math.sign(xm) * 2 * X - xm : xm;
      filtMap[Math.min(nfu - 1, Math.max(0, Math.floor((um + nfu * fu / 2) / fu))) * nfx + Math.min(nfx - 1, Math.max(0, Math.floor((xq + X) / fx)))] += e;
      fly(dg, !nir); note();
      T = refract(r, 0, 1, H.filter.n, 1); if (T < 0) { loss.tir += wt; break trace; }
      pass(T);
      if (Math.abs(r.u) >= H.filterClear) { loss.edges += wt; break trace; }
      // ---- cylinder lens, flat side first
      const G = H.lens, c = G.w0 + G.ct - G.R;
      fly((G.w0 - r.w) / r.dw); note(); pass(refract(r, 0, 1, 1, G.n));
      A = r.du * r.du + r.dw * r.dw; B = r.u * r.du + (r.w - c) * r.dw; C = r.u * r.u + (r.w - c) ** 2 - G.R * G.R;
      const dl = (-B + Math.sqrt(Math.max(0, B * B - A * C))) / A;
      soak('lens', G.alpha, dl); fly(dl, true); note();
      if (Math.abs(r.u) >= H.lensClear) { loss.edges += wt; break trace; }
      T = refract(r, r.u / G.R, (r.w - c) / G.R, G.n, 1); if (T < 0) { loss.tir += wt; break trace; }
      pass(T);
      if (Math.abs(r.u + (H.nose - r.w) / r.dw * r.du) >= H.lensClear) { loss.apertures += wt; break trace; }
      // ---- down to the flour, between the tips of the end plates
      const dZ = -r.dw * ct - r.du * st, Z = (L - r.w) * ct - r.u * st;
      if (dZ > -1e-6 || Z <= hF) { loss.escaped += wt; break trace; }
      fly((hF - Z) / dZ, false, te => (L - r.w - te * r.dw) * ct - (r.u + te * r.du) * st > H.mirrorZ);
      const Y = (L - r.w) * st + r.u * ct;
      flour += wt; status = 'flour'; note();
      const ix = Math.floor((r.x + xHalf) / xBin), iy = Math.floor((Y + yHalf) / yBin);
      if (ix >= 0 && ix < nx && iy >= 0 && iy < ny) map[iy * nx + ix] += wt;
    }
    if (path) paths.push({pts: path, status, x0});
  }
  for (const k in loss) loss[k] /= nRays;
  for (const k in absorbed) absorbed[k] /= nRays;
  return {nRays, map, nx, ny, xBin, yBin, xHalf, yHalf, flour: flour / nRays, loss, absorbed, filtMap, nfx, nfu, fx, fu, paths, cfg};
}
