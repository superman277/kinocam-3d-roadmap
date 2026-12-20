// UV head optics for the Nichia NVSU233B bars (both bars mirrored, equal power).
// Bar-local mm: x along the row, u across, w along the LED axis towards the flour.
// LED face w = 0, ZWB2 window rear at face - t, front at face. The LED, carrier
// aperture and ZWB2 window are rod_trace.js unchanged (same random sequence,
// same absorption and heat binning). Only the optic after the window differs.
import {profiles, defaults as rodDefaults} from './rod_trace.js';

export {profiles};
const NF = 1.54, NS = 1.4746, RAD = Math.PI / 180;

/** The six optics kept for the new head. Positions are bar-local (mm). */
export const OPTICS = [
  {id: 'rod8', label: 'Ø8 UV fused-silica rod', short: 'Ø8 rod', kind: 'rod', r: 4, tag: 'New',
    part: 'UV fused silica rod Ø8 × 59.5 mm, polished', p: {deg: 35, L: 33, g: 3.2}},
  {id: 'ellipse', label: 'Ellipse, sheet reflector', short: 'Ellipse sheet', kind: 'ellipse', tag: 'Rig',
    part: 'UV aluminium sheet (R 88 %) pressed into an elliptical saddle, flat end mirrors', p: {deg: 35, L: 24.76, b: 0, trim: 3.5}},
  {id: 'facet8', label: '8 flat strips (ellipse chords)', short: '8 flat strips', kind: 'facet', strips: 8,
    part: 'UV aluminium strips on 8 chords of the ellipse per wall', p: {deg: 29.4, L: 21.46, b: 0, trim: 3.5}},
  {id: 'lj4918', label: 'Thorlabs LJ4918-UV cylinder lens', short: 'Cylinder LJ4918', kind: 'lens', R: 4.6, ct: 4.4, hw: 4.5, len: 56,
    part: '4 × Thorlabs LJ4918-UV, UVFS PCX f 10 mm, 9 × 14 mm, AR 245–400 nm', p: {deg: 25.6, L: 23.02, g: 3.2}},
  {id: 'rod4', label: 'Ø4 fused-quartz rod', short: 'Ø4 quartz rod', kind: 'rod', r: 2, tau: .998,
    part: 'McMaster 1357T131 fused quartz rod Ø4, cut to 59.5 mm', p: {deg: 39.5, L: 12, g: 2.75}},
  {id: 'bare', label: 'Bare window (no optic)', short: 'Bare', kind: 'bare', part: 'ZWB2 window only', p: {deg: 35, L: 14}},
];
export const opticById = id => OPTICS.find(o => o.id === id) || OPTICS[0];

/** Shared head defaults (source, window, heatsink) and the per-optic geometry. */
export const headDefaults = {...rodDefaults, optic: 'rod8', trim: 3.5, Rm: .88, b: 0, gp: 3.5};

export function prepareHead(input) {
  const o = opticById(input.optic || headDefaults.optic);
  const d = {...headDefaults, ...o.p, ...input, optic: o.id};
  if (d.span < 96 || d.span > 300) throw Error('Heatsink length 96–300 mm (it passes through both end plates).');
  if (d.depth - d.inset < 12 || d.inset < 12 || d.thick * d.fins >= .9 * d.span) throw Error('Check heatsink depth, inward offset and fins.');
  if ((o.kind === 'rod' || o.kind === 'lens') && d.g - d.face < .09999) throw Error('Allow at least 0.1 mm between optic and window.');
  if (!(d.L > 6 && d.L < 80) || !(d.deg >= 0 && d.deg <= 60)) throw Error('Aim distance 6–80 mm and tilt 0–60°.');
  d.xs = d.layout === 'edge' ? [[-20.5, -14, 14, 20.5], [-22, -15.5, 0, 15.5, 22], [-21, -16, -11, 11, 16, 21], [-22, -17, -12, 0, 12, 17, 22], [-22, -17, -12, -7, 7, 12, 17, 22]][d.n - 4]
    : Array.from({length: d.n}, (_, i) => -22 + i * 44 / (d.n - 1));
  d.geo = geometry(d, o);
  return d;
}

/* ------------------------------------------------------------------ geometry */
// Bodies are convex: an intersection of half-planes {l:[nu,nw,dd]} (nu u + nw w <= dd)
// and discs {c:[cu,cw,r]}. Mirrors are segments or elliptical arcs. Ends are planes |x| = X.
function ellipse(d) {
  const wf = d.t * (1 - 1 / NF);                 // paraxial image of the emitter through the window
  const c = (d.L - wf) / 2, wc = (wf + d.L) / 2, A = 4.45;
  let b = d.b;
  if (!(b > 0)) {                                 // opening = the window's clear aperture
    const x = d.face - wc, k = c * c - x * x - A * A;
    b = Math.sqrt((-k + Math.sqrt(k * k + 4 * A * A * c * c)) / 2);
  }
  const a = Math.hypot(b, c);
  const half = w => b * Math.sqrt(Math.max(0, 1 - ((w - wc) / a) ** 2));
  return {wf, c, wc, a, b, half};
}
/** Cartridge cross-section (u, w): board pocket, chamfered front lip around the window. */
export const CARTRIDGE = [[-13, -3.03], [-13, -.6], [-6.4, 5.2], [6.4, 5.2], [13, -.6], [13, -3.03]];
const camMargin = (d, u, w) => {
  const s = Math.sin(d.deg * RAD), co = Math.cos(d.deg * RAD), Z = (d.L - w) * co - u * s, Y = (d.L - w) * s + u * co;
  return {Y, Z, m: Y - 1.5 - .06 * Z};
};
export function geometry(d, o = opticById(d.optic)) {
  const g = {kind: o.kind, bodies: [], mirrors: [{u0: -12, w0: d.face, u1: 12, w1: d.face, R: 0, X: 40}], arcs: [], ends: [], first: -1, rails: false, metal: [], glass: []};
  const rails = top => {
    g.rails = top;
    for (const s of [-1, 1]) g.mirrors.push({u0: 4.4 * s, w0: d.face, u1: 4.4 * s, w1: top, R: 0, X: 30});
  };
  // Cartridge outline (chamfered front, 24 mm board inside) and heatsink corners, for the clearances.
  // The end plates sit at |x| > 40 mm, beyond the belt and the camera cone.
  g.metal.push(...CARTRIDGE, [-d.inset, -2.98], [d.depth - d.inset, -2.98]);
  if (o.kind === 'rod') {
    const wc = d.g + o.r;
    g.bodies.push({n: NS, tau: o.tau ?? .9999, ar: false, cons: [{c: [0, wc, o.r]}]});
    g.first = 0;
    rails(5.2);
    const ear = wc + o.r + 1.4;
    g.ends.push({X: 24.5, w0: -3, w1: Math.max(12.6, ear), R: 0});
    g.metal.push([-(o.r + 5.5), wc], [o.r + 5.5, wc], [-(o.r + 3.5), ear], [o.r + 3.5, ear]);
    for (let k = 0; k < 16; k++) g.glass.push([o.r * Math.cos(k * Math.PI / 8), wc + o.r * Math.sin(k * Math.PI / 8)]);
    g.rod = {r: o.r, wc};
  } else if (o.kind === 'lens') {
    const wv = d.g + o.ct, cw = wv - o.R;
    g.bodies.push({n: NS, tau: .9999, ar: true, cons: [{l: [0, -1, -d.g]}, {c: [0, cw, o.R]}, {l: [1, 0, o.hw]}, {l: [-1, 0, o.hw]}]});
    g.first = 0;
    rails(Math.min(5.2, d.g));
    g.ends.push({X: o.len / 2, w0: -3, w1: wv + .5, R: 0});
    const et = Math.sqrt(o.R * o.R - o.hw * o.hw) + cw;
    g.metal.push([-(o.hw + 1.5), d.g], [o.hw + 1.5, d.g], [-(o.hw + 1.5), et], [o.hw + 1.5, et]);
    for (let k = 0; k <= 12; k++) { const u = -o.hw + k * 2 * o.hw / 12; g.glass.push([u, cw + Math.sqrt(Math.max(0, o.R * o.R - u * u))]); }
    g.lens = {R: o.R, ct: o.ct, hw: o.hw, wp: d.g, wv, cw, et, len: o.len};
  } else if (o.kind === 'ellipse' || o.kind === 'facet') {
    const e = ellipse(d), wEnd = e.wf + .86 * (d.L - e.wf);
    // Trim each wall at the flour clearance and at the camera keep-out.
    const limit = s => {
      // The sheet and its saddle (1.2 mm behind the mirror face) both stay clear.
      const ok = w => [0, 1.2].every(k => { const q = camMargin(d, s * (e.half(w) + k), w); return q.Z >= d.trim && q.m >= 0; });
      if (!ok(d.face)) return d.face;
      if (ok(wEnd)) return wEnd;
      let lo = d.face, hi = wEnd;
      for (let k = 0; k < 40; k++) { const mid = (lo + hi) / 2; if (ok(mid)) lo = mid; else hi = mid; }
      return lo;
    };
    const lim = {[-1]: limit(-1), [1]: limit(1)};
    g.ell = {...e, wEnd, lim};
    if (o.kind === 'ellipse') {
      for (const s of [-1, 1]) g.arcs.push({s, w0: d.face, w1: lim[s], R: d.Rm, X: 26});
    } else {
      // Chords at equal eccentric-angle steps between the window and the lip.
      for (const s of [-1, 1]) {
        const ang = w => Math.acos(Math.max(-1, Math.min(1, (w - e.wc) / e.a)));
        const t0 = ang(d.face), t1 = ang(lim[s]), pts = [];
        for (let k = 0; k <= o.strips; k++) { const t = t0 + (t1 - t0) * k / o.strips; pts.push([s * e.b * Math.sin(t), e.wc + e.a * Math.cos(t)]); }
        for (let k = 0; k < o.strips; k++) g.mirrors.push({u0: pts[k][0], w0: pts[k][1], u1: pts[k + 1][0], w1: pts[k + 1][1], R: d.Rm, X: 26});
        g.facets = (g.facets || []).concat([pts]);
      }
    }
    g.ends.push({X: 26, w0: d.face, w1: Math.max(lim[-1], lim[1]), R: d.Rm});
    for (const s of [-1, 1]) for (let k = 0; k <= 8; k++) {
      const w = d.face + (lim[s] - d.face) * k / 8;
      g.metal.push([s * (e.half(w) + 1.2), w]);
    }
  } else {
    rails(5.2);
    g.ends.push({X: 30, w0: -3, w1: 5.2, R: 0});
  }
  return g;
}

/** Camera margin and the lowest metal and glass above the mean flour plane (mm). Same rules as the
 *  mounted presets: metal and mirrors 3.5 mm, glass 7.5 mm above the mean plane, camera cone clear. */
export const CLEAR = {metal: 3.5, glass: 7.5, camera: -.02};
export function envelope(d) {
  const g = d.geo || geometry(d);
  const cam = pts => Math.min(...pts.map(([u, w]) => camMargin(d, u, w).m));
  const low = pts => pts.length ? Math.min(...pts.map(([u, w]) => camMargin(d, u, w).Z)) : Infinity;
  const all = g.metal.concat(g.glass), r = {camera: cam(all), metal: low(g.metal), glass: low(g.glass)};
  r.clear = r.camera >= CLEAR.camera && r.metal >= CLEAR.metal - 1e-6 && r.glass >= CLEAR.glass - 1e-6;
  return r;
}

/* ------------------------------------------------------------------ trace */
function fresnel(i, t, r) {
  return 1 - .5 * (((i - r * t) / (i + r * t)) ** 2 + ((t - r * i) / (t + r * i)) ** 2);
}

/**
 * Monte Carlo trace of one bar (the second bar is its mirror image).
 * opts: {paths: rays recorded for the 3D view, extra: extra line hits, progress(f)}.
 * Returns the rod_trace.js fields (for rod_heat.js) plus the Lighting Lab data.
 */
export function traceHead(d, opts = {}) {
  const N = 2 ** d.rays, A = d.deg * RAD, co = Math.cos(A), si = Math.sin(A);
  const z = d.face - d.t, nz = d.t * 2, g = d.geo, flourD = d.L * co - (d.h || 0);
  const heat = new Float64Array(25 * 12 * nz), map = new Float64Array(128 * 96), profile = new Float64Array(50);
  const across = new Float64Array(192);
  // Lighting Lab maps: emap 120 (across -6..6) x 128 (along -32..32); profiles for the reports.
  const emap = new Float64Array(120 * 128), acr = new Float64Array(96), alongW = new Float64Array(64);
  const acr40 = new Float64Array(96);
  const keep = opts.paths || 0, extra = opts.extra || 0, rec = [];
  let extraCount = 0;
  let seed = 2477;
  function rand() { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return ((seed >>> 0) + .5) / 4294967296; }
  let admitted = 0, glass = 0, absorbed = 0, exit = 0, line = 0, short = 0, atRod = 0, mirrorLoss = 0, optic = 0;
  const step = Math.max(1, N >> 6);
  for (let j = 0; j < N; j++) {
    if (opts.progress && j % step === 0) opts.progress(j / N);
    const x0 = d.xs[Math.floor(rand() * d.n)] + rand() - .5, u0 = rand() - .5;
    let b = Math.sqrt(rand()), phi = rand() * 2 * Math.PI, s = Math.sqrt(1 - b * b), a = s * Math.cos(phi), c = s * Math.sin(phi);
    const x1 = x0 + z * a / b, u1 = u0 + z * c / b;
    const uni = j < keep, tentative = !uni && extraCount < extra, record = uni || tentative, pts = record ? [x0, u0, 0] : null;
    const lost = (x, u, w) => { if (uni) { pts.push(x, u, w); rec.push({pts, fate: 2}); } };
    if (Math.abs(x1) > 25 || Math.abs(u1) > 2.75) { lost(x1, u1, z); continue; }
    admitted++;
    let ct = Math.sqrt(1 - (1 - b * b) / (NF * NF)), T = fresnel(b, ct, NF), ax = a / NF, cu = c / NF;
    const length = Math.min(d.t / ct, (25 - Math.sign(ax) * x1) / (Math.abs(ax) + 1e-15), (6 - Math.sign(cu) * u1) / (Math.abs(cu) + 1e-15));
    let q = T;
    for (let k = 0; k < nz; k++) {
      const l0 = k * .5 / ct, l1 = Math.min(length, (k + 1) * .5 / ct);
      if (l0 >= length) break;
      const loss = q - T * d.tau ** l1, mid = (l0 + l1) / 2;
      q -= loss; absorbed += loss;
      const ix = Math.min(24, Math.floor(Math.abs(x1 + ax * mid))), iu = Math.min(5, Math.floor(Math.abs(u1 + cu * mid)));
      heat[(ix * 12 + 6 + iu) * nz + k] += loss * .25 / N; heat[(ix * 12 + 5 - iu) * nz + k] += loss * .25 / N;
    }
    const x2 = x1 + length * ax, u2 = u1 + length * cu;
    if (record) pts.push(x1, u1, z);
    if (length < d.t / ct - 1e-7 || Math.abs(x2) > 24.5 || Math.abs(u2) > 4.4) { lost(x2, u2, z + length * ct); continue; }
    q *= T; glass += q;
    if (record) pts.push(x2, u2, d.face);
    // ---- optic after the window: non-sequential 2D cross-section, x carried along.
    let x = x2, u = u2, w = d.face, inside = -1, fate = 2, ev = 0, first = true;
    for (; ev < 32; ev++) {
      let tb = Infinity, kind = 0, nu = 0, nw = 0, ref = null;
      // Bodies (only the one we are in, else all).
      for (let bi = inside < 0 ? 0 : inside; bi < (inside < 0 ? g.bodies.length : inside + 1); bi++) {
        const body = g.bodies[bi], cons = body.cons;
        for (let ci = 0; ci < cons.length; ci++) {
          const k = cons[ci];
          const cand = [];
          if (k.l) {
            const den = k.l[0] * c + k.l[1] * b;
            if (Math.abs(den) > 1e-12) cand.push((k.l[2] - k.l[0] * u - k.l[1] * w) / den);
          } else {
            const [cu0, cw0, r] = k.c, du = u - cu0, dw = w - cw0;
            const AA = c * c + b * b, BB = 2 * (du * c + dw * b), CC = du * du + dw * dw - r * r, D = BB * BB - 4 * AA * CC;
            if (D > 0 && AA > 1e-18) { const sq = Math.sqrt(D); cand.push((-BB - sq) / (2 * AA), (-BB + sq) / (2 * AA)); }
          }
          for (const t of cand) {
            if (!(t > 1e-7 && t < tb)) continue;
            const pu = u + c * t, pw = w + b * t;
            let ok = true;
            for (let cj = 0; cj < cons.length && ok; cj++) {
              if (cj === ci) continue;
              const m = cons[cj];
              if (m.l) ok = m.l[0] * pu + m.l[1] * pw - m.l[2] <= 1e-7;
              else ok = (pu - m.c[0]) ** 2 + (pw - m.c[1]) ** 2 <= m.c[2] ** 2 + 1e-6;
            }
            if (!ok) continue;
            tb = t; kind = 1; ref = bi;
            if (k.l) { nu = k.l[0]; nw = k.l[1]; } else { nu = (pu - k.c[0]) / k.c[2]; nw = (pw - k.c[1]) / k.c[2]; }
          }
        }
      }
      if (inside < 0) {
        for (const m of g.mirrors) {
          const eu = m.u1 - m.u0, ew = m.w1 - m.w0, den = c * ew - b * eu;
          if (Math.abs(den) < 1e-14) continue;
          const pu = m.u0 - u, pw = m.w0 - w;
          const t = (pu * ew - pw * eu) / den, v = (pu * b - pw * c) / den;
          if (t > 1e-7 && t < tb && v >= 0 && v <= 1 && Math.abs(x + a * t) <= m.X) {
            const len = Math.hypot(eu, ew);
            tb = t; kind = 2; ref = m; nu = -ew / len; nw = eu / len;
          }
        }
        if (g.arcs.length) {
          const e = g.ell, du = u, dw = w - e.wc, ia = 1 / (e.a * e.a), ib = 1 / (e.b * e.b);
          const AA = c * c * ib + b * b * ia, BB = 2 * (du * c * ib + dw * b * ia), CC = du * du * ib + dw * dw * ia - 1, D = BB * BB - 4 * AA * CC;
          if (D > 0 && AA > 1e-18) {
            const sq = Math.sqrt(D);
            for (const t of [(-BB - sq) / (2 * AA), (-BB + sq) / (2 * AA)]) {
              if (!(t > 1e-7 && t < tb)) continue;
              const pu = u + c * t, pw = w + b * t;
              const arc = g.arcs.find(r => Math.sign(pu) === r.s && pw >= r.w0 - 1e-9 && pw <= r.w1);
              if (!arc || Math.abs(x + a * t) > arc.X) continue;
              const gu = pu * ib, gw = (pw - e.wc) * ia, gl = Math.hypot(gu, gw);
              tb = t; kind = 2; ref = arc; nu = gu / gl; nw = gw / gl;
            }
          }
        }
      }
      for (const e of g.ends) {
        if (Math.abs(a) < 1e-12 || Math.abs(x) >= e.X) continue;
        const t = (Math.sign(a) * e.X - x) / a, pw = w + b * t;
        if (t > 1e-7 && t < tb && pw >= e.w0 && pw <= e.w1) { tb = t; kind = 3; ref = e; }
      }
      if (inside < 0) {
        const den = c * si + b * co;
        if (den > 1e-12) {
          const t = (flourD - u * si - w * co) / den;
          if (t > 1e-7 && t < tb) { tb = t; kind = 4; }
        }
      }
      // Rod optics: rays that miss the rod at first go into the optic housing (rod_trace.js).
      if (first && g.first >= 0 && kind !== 1 && kind !== 3 && !(kind === 2 && ref.R === 0)) { kind = 0; tb = 0; }
      first = false;
      if (kind === 0) {                                 // escaped or absorbed by the housing
        if (record && tb > 0 && Number.isFinite(tb)) pts.push(x + a * tb, u + c * tb, w + b * tb);
        break;
      }
      if (inside >= 0) {
        const l = tb, lossFrac = 1 - g.bodies[inside].tau ** l;
        optic += q * lossFrac; q *= 1 - lossFrac;
      }
      x += a * tb; u += c * tb; w += b * tb;
      if (record) pts.push(x, u, w);
      if (kind === 4) { fate = 1; break; }
      if (kind === 3) {
        if (!(ref.R > 0)) break;
        mirrorLoss += q * (1 - ref.R); q *= ref.R; a = -a; continue;
      }
      if (kind === 2) {
        if (!(ref.R > 0)) break;
        mirrorLoss += q * (1 - ref.R); q *= ref.R;
        const dn = c * nu + b * nw; c -= 2 * dn * nu; b -= 2 * dn * nw; continue;
      }
      // Refraction at a glass surface (3D Snell, unpolarized Fresnel or AR coat).
      const body = g.bodies[ref], entering = inside < 0;
      let Nu = nu, Nw = nw;
      let cosi = -(c * Nu + b * Nw);
      if (cosi < 0) { Nu = -Nu; Nw = -Nw; cosi = -cosi; }
      const n1 = entering ? 1 : body.n, n2 = entering ? body.n : 1, eta = n1 / n2;
      const k = 1 - eta * eta * (1 - cosi * cosi);
      if (k < 0) { const dn = c * nu + b * nw; c -= 2 * dn * nu; b -= 2 * dn * nw; continue; }
      const cost = Math.sqrt(k), Tt = body.ar ? .995 : fresnel(cosi, cost, n2 / n1);
      if (entering && ref === g.first) atRod += q;
      q *= Tt;
      const f = eta * cosi - cost;
      a = eta * a; c = eta * c + f * Nu; b = eta * b + f * Nw;
      const nrm = Math.hypot(a, c, b); a /= nrm; c /= nrm; b /= nrm;
      inside = entering ? ref : -1;
    }
    if (fate !== 1) { if (uni) rec.push({pts, fate: 2}); continue; }
    // ---- on the mean flour plane: X along, Y across (this bar at +Y).
    const X = x, Y = (d.L - w) * si + u * co;
    exit += q;
    const inLine = Math.abs(Y) < 2;
    if (Math.abs(X) < 25) {
      if (inLine) { line += q; profile[Math.floor(X + 25)] += q; if (Math.abs(X) < 20) short += q; }
      if (Math.abs(Y) < 12) across[Math.floor(Y * 8 + 96)] += q;
      if (Math.abs(Y) < 24) acr[Math.floor(Y * 2 + 48)] += q;
    }
    if (Math.abs(X) < 20 && Math.abs(Y) < 24) acr40[Math.floor(Y * 2 + 48)] += q;
    if (Math.abs(X) < 32 && Math.abs(Y) < 12) map[Math.floor(2 * X + 64) * 96 + Math.floor(Y * 4 + 48)] += q;
    if (Math.abs(X) < 32 && Math.abs(Y) < 6) emap[Math.floor(Y * 10 + 60) * 128 + Math.floor(X * 2 + 64)] += q;
    if (inLine && Math.abs(X) < 32) alongW[Math.floor(X + 32)] += q;
    if (uni) rec.push({pts, fate: inLine ? 0 : 1});
    else if (tentative && inLine && Math.abs(X) < 32) { rec.push({pts, fate: 0, extra: true}); extraCount++; }
  }
  opts.progress?.(1);
  const im = Array.from({length: 128}, (_, i) => Array.from({length: 96}, (_, j) =>
    (map[i * 96 + j] + map[i * 96 + 95 - j] + map[(127 - i) * 96 + j] + map[(127 - i) * 96 + 95 - j]) / (4 * N)));
  const along = Array.from(profile, (v, j) => (v + profile[49 - j]) / (2 * N));
  const av = Array.from(across, (v, j) => (v + across[191 - j]) / (2 * N)), peak = Math.max(...av);
  const width = peak ? (96 - av.findIndex(v => v >= peak / 2)) / 4 : 0;
  // Pair of bars: add the mirror image across the line, and fold along X (symmetric rows).
  const pair = new Float32Array(120 * 128);
  for (let i = 0; i < 120; i++) for (let k = 0; k < 128; k++)
    pair[i * 128 + k] = (emap[i * 128 + k] + emap[(119 - i) * 128 + k] + emap[i * 128 + 127 - k] + emap[(119 - i) * 128 + 127 - k]) / (2 * N);
  const fold = arr => Array.from(arr, (v, i) => (v + arr[arr.length - 1 - i]) / N);
  return {eta: line / N, eta40: short / N, exit: exit / N, absorb: absorbed / N, admitted: admitted / N,
    glass: glass / N, atRod: atRod / N, mirror: mirrorLoss / N, optic: optic / N, heat, im, along, width,
    u50: Math.min(...along) / Math.max(1e-12, ...along), paths: [],
    lab: {pair, across50: fold(acr), across40: fold(acr40), along: Array.from(alongW, (v, i) => (v + alongW[63 - i]) / N), rec}};
}

/** Recorded paths in the flour frame (mm): X along, Y across, Z up; odd rays on the mirrored bar. */
export function flourPaths(d, rec) {
  const A = d.deg * RAD, co = Math.cos(A), si = Math.sin(A), out = [];
  rec.forEach((r, i) => {
    if (!r.pts) return;
    const s = i & 1 ? -1 : 1, p = r.pts, f = new Float32Array(p.length);
    for (let k = 0; k < p.length; k += 3) {
      const x = p[k], u = p[k + 1], w = p[k + 2];
      f[k] = x; f[k + 1] = s * ((d.L - w) * si + u * co); f[k + 2] = (d.L - w) * co - u * si;
    }
    f.fate = r.fate; if (r.extra) f.extra = true;
    out.push(f);
  });
  return out;
}
