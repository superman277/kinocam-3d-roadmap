/**
 * KinoCam illuminator heat propagation. No DOM, no dependencies besides the
 * heatsink catalog.
 *
 * Transient conduction through one LED row: Al-core MCPCB, thermal pad, base
 * and fins of the chosen heatsink form (heatsinks.js). Rows are uniform along
 * the 64 mm bar, so the solid is resolved on a 2D grid in the row's optical
 * frame (u across the board, w along the optical axis) for one unit cell along
 * the bar. Fins are represented by their solid fraction in the fin layer
 * (plates across the bar also conduct along u; plates along the bar and pins
 * do not). Cells outside the board or base are masked out. Faces lose heat by
 * natural convection (Bar-Cohen & Rohsenow channels) and radiation, or by
 * forced convection from ducted fans at their fan-curve operating point.
 * Backward Euler, banded Cholesky: unconditionally stable.
 *
 *   const model = buildThermalModel(preset.thermal_model, heatsinkById('pins'));
 *   const run = simulateThermal(model, {heatW: 12, cooling: 'fan', ambientC: 25});
 *   run.sample(t_s) -> {field, tmax, tj, tsink}
 */
import {BOARD_U, FAN, heatsinkById, heatsinkGeometry} from './heatsinks.js';

export const AL6063 = Object.freeze({k: 201, rho: 2700, c: 900});
export const MCPCB = Object.freeze({k: 138, rho: 2690, c: 910});   // 1.6 mm Al-core board
export const NICHIA = Object.freeze({rth_js: 3.9, tj_max: 130, tj_rated: 85});
const SIGMA = 5.670374e-8;
const R_TIM = 1.0e-4;     // m^2 K/W, 0.3 mm silicone pad (3 W/m K)
const R_DIEL = 3.4e-5;    // m^2 K/W, 75 um MCPCB dielectric (2.2 W/m K) under each LED
const LED_PAD_M2 = 3.5e-3 * 3.5e-3;
const EMISSIVITY = 0.85;  // black anodised
const AIR = Object.freeze({mu: 1.85e-5, rho: 1.16, nu: 1.6e-5, k: .0263, pr: .71});

/** Wall-plug efficiency of the Nichia NVSU233B rows vs electrical power per head. */
export function wallPlugEfficiency(powerW) {
  // Operating points from config/led_optics_profiles.json (nichia_20w, nichia_40w).
  const p = Math.max(0, powerW);
  return Math.max(.3, Math.min(.415, .398 + (.381 - .398) * (p - 20) / 20));
}

/** Natural convection between vertical parallel plates (Bar-Cohen & Rohsenow 1984). */
function hChannel(dT, gap, height, Tf) {
  if (dT <= .05) return 1.2;
  const nu = 1.6e-5 * (Tf / 300) ** 1.75, alpha = 2.25e-5 * (Tf / 300) ** 1.75, kAir = .0263 * (Tf / 300) ** .8;
  const ra = 9.81 * (1 / Tf) * dT * gap ** 3 / (nu * alpha);
  const el = ra * gap / height;
  const nuS = (576 / (el * el) + 2.873 / Math.sqrt(el)) ** -.5;
  return nuS * kAir / gap;
}
/** Laminar natural convection on an exposed vertical face. */
function hOpen(dT, length) {
  return dT <= .05 ? 1.5 : 1.42 * (dT / length) ** .25;
}
function hRadiation(Ts, Ta, view = 1) {
  return EMISSIVITY * SIGMA * (Ts * Ts + Ta * Ta) * (Ts + Ta) * view;
}
// Natural-convection factor of each form relative to vertical plate channels.
const FORM_FACTOR = {xcut: 1, long: .8, pin: 1.15};

/** Hydraulic diameter (m) of the passages between the fins. */
function hydraulicDiameter(hs, g) {
  if (hs.type === 'pin') {
    const cell = g.pitchU * g.pitchY, pin = Math.PI * hs.fin.d ** 2 / 4;
    return 4 * (cell - pin) / (Math.PI * hs.fin.d) * 1e-3;
  }
  return 2 * g.gap * 1e-3;
}

/**
 * Operating point of the row's fans pulling air through the fins: fan curve
 * dp = p_max (1 - Q/Q_max) against laminar channel friction plus inlet, turn
 * and outlet losses (K = 1.5).
 */
export function fanOperatingPoint(model) {
  const {hs, g} = model;
  const n = FAN.per_row, qMax = FAN.q_max_m3s * n, pMax = FAN.p_max_pa;
  const area = g.width * g.L * 1e-6 * (1 - g.fill);     // free flow area through the fin field
  const H = hs.fin.h * 1e-3, dh = hydraulicDiameter(hs, g);
  const friction = hs.type === 'pin' ? 32 : 12;
  const s = hs.type === 'pin' ? dh : g.gap * 1e-3;
  const drop = V => friction * AIR.mu * V * H / (s * s) + 1.5 * AIR.rho * V * V / 2;
  let lo = 0, hi = qMax;
  for (let i = 0; i < 60; i++) {
    const q = (lo + hi) / 2;
    if (pMax * (1 - q / qMax) > drop(q / area)) lo = q; else hi = q;
  }
  const Q = lo, V = Q / area, re = V * dh / AIR.nu;
  const gz = dh / H * re * AIR.pr;
  const nuD = 7.54 + .03 * gz / (1 + .016 * gz ** (2 / 3));   // developing laminar duct flow
  return {Q, V, dp: drop(V), re, h: nuD * AIR.k / dh, power_w: FAN.power_w * n};
}

/**
 * Grid for one row. tm comes from preset.thermal_model (mm, optical frame),
 * hs from heatsinks.js. Rows run from the LED face to the fin tips.
 */
export function buildThermalModel(tm, hs = heatsinkById('comb')) {
  const mm = 1e-3, g = heatsinkGeometry(hs);
  const Umin = Math.min(BOARD_U[0], g.b0), Umax = Math.max(BOARD_U[1], g.b1);
  const nu = 40, du = (Umax - Umin) / nu;
  const layers = [];
  const add = (w0, w1, n, kind) => { for (let i = 0; i < n; i++) layers.push({w0: w0 + (w1 - w0) * i / n, w1: w0 + (w1 - w0) * (i + 1) / n, kind}); };
  add(tm.pcb_w[0], g.wBase0, 4, 'pcb');
  add(g.wBase0, g.wBase1, Math.max(6, Math.round(hs.base.t / .5)), 'base');
  add(g.wBase1, g.wTip, Math.min(40, Math.max(20, Math.round(hs.fin.h))), 'fin');
  const nw = layers.length, N = nu * nw;
  const Ly = hs.type === 'long' ? 1 : g.pitchY;         // unit cell length along the bar (mm)
  const cells = g.L / Ly;
  const uc = i => Umin + (i + .5) * du;
  const solid = new Uint8Array(N);
  for (let j = 0; j < nw; j++) for (let i = 0; i < nu; i++) {
    const [a, b] = layers[j].kind === 'pcb' ? BOARD_U : [g.b0, g.b1];
    solid[j * nu + i] = uc(i) >= a - 1e-9 && uc(i) <= b + 1e-9 ? 1 : 0;
  }
  const isSolid = (j, i) => j >= 0 && j < nw && i >= 0 && i < nu && solid[j * nu + i] === 1;
  const phi = layers.map(l => l.kind === 'fin' ? g.fill : 1);
  const mat = layers.map(l => l.kind === 'pcb' ? MCPCB : AL6063);
  const dw = layers.map(l => Math.abs(l.w1 - l.w0));
  const C = new Float64Array(N), Gu = new Float64Array(N), Gw = new Float64Array(N);
  const Ach = new Float64Array(N), Aout = new Float64Array(N), Acav = new Float64Array(N);
  const mm2 = mm * mm;
  const finPairs = hs.type === 'long' ? hs.fin.n : hs.type === 'xcut' ? hs.fin.n : 0;
  const outerShare = finPairs ? 1 / finPairs : 0;     // the two outermost fin faces see open air
  for (let j = 0; j < nw; j++) for (let i = 0; i < nu; i++) {
    const n = j * nu + i;
    if (!solid[n]) continue;
    const kind = layers[j].kind, m = mat[j];
    C[n] = m.rho * m.c * du * dw[j] * Ly * phi[j] * mm ** 3;
    if (isSolid(j, i + 1)) {
      const along = kind === 'fin' ? (hs.type === 'xcut' ? hs.fin.t : 0) : Ly;
      Gu[n] = along ? m.k * dw[j] * along * mm / du : 0;
    }
    if (isSolid(j + 1, i)) {
      const area = du * Ly * Math.min(phi[j], phi[j + 1]) * mm2;
      const contact = kind === 'pcb' && layers[j + 1].kind === 'base' ? R_TIM / area : 0;
      Gw[n] = 1 / (dw[j] * mm / 2 / (m.k * area) + dw[j + 1] * mm / 2 / (mat[j + 1].k * area) + contact);
    }
    const edge = !isSolid(j, i - 1) || !isSolid(j, i + 1);
    if (kind === 'pcb') {
      if (j === 0) Acav[n] += du * Ly * mm2;                       // LED face, inside the reflector
      if (edge) Acav[n] += dw[j] * Ly * mm2;
    } else if (kind === 'base') {
      if (!isSolid(j - 1, i)) Acav[n] += du * Ly * mm2;            // front face beside the board
      if (edge) Aout[n] += dw[j] * Ly * mm2;
      if (layers[j + 1]?.kind === 'fin') Ach[n] += du * Ly * (1 - g.fill) * mm2;   // channel floor
    } else {
      let lateral;
      if (hs.type === 'xcut') lateral = 2 * du * dw[j];
      else if (hs.type === 'long') lateral = 2 * dw[j] * Ly * du / g.pitchU;
      else lateral = Math.PI * hs.fin.d * dw[j] * du / g.pitchU;
      Ach[n] += lateral * (1 - outerShare) * mm2;
      Aout[n] += lateral * outerShare * mm2;
      if (edge && hs.type === 'xcut') Aout[n] += dw[j] * hs.fin.t * mm2;
      if (j === nw - 1) Aout[n] += du * Ly * phi[j] * mm2;          // fin tips
    }
  }
  // LED heat enters the top board row under the 3.5 mm package.
  const src = new Float64Array(nu);
  let covered = 0;
  for (let i = 0; i < nu; i++) {
    const a = Umin + i * du, b = a + du;
    src[i] = solid[i] ? Math.max(0, Math.min(b, 1.75) - Math.max(a, -1.75)) : 0;
    covered += src[i];
  }
  for (let i = 0; i < nu; i++) src[i] /= covered;
  const sum = arr => arr.reduce((s, v) => s + v, 0);
  let alC = 0;
  for (let j = 0; j < nw; j++) if (layers[j].kind !== 'pcb') for (let i = 0; i < nu; i++) alC += C[j * nu + i];
  const area = (sum(Ach) + sum(Aout) + sum(Acav)) * cells * 2;
  const firstFin = layers.findIndex(l => l.kind === 'fin'), lastBase = firstFin - 1;
  return {tm, hs, g, nu, nw, N, du, Umin, Umax, layers, Ly, cells, solid, phi, C, Gu, Gw, Ach, Aout, Acav, src,
    firstFin, lastBase, area_m2: area, mass_kg: alC / AL6063.c * cells * 2,
    heat_capacity_JK: sum(C) * cells * 2,
    volume_cm3: g.width * g.L * (hs.base.t + hs.fin.h) * 2 / 1000};
}

// Banded SPD matrix with half-bandwidth b, stored row-wise A[i][0..b] = A(i, i..i+b).
function choleskyBand(diag, offU, offW, nu, N) {
  const b = nu, L = new Float64Array(N * (b + 1));
  for (let i = 0; i < N; i++) {
    L[i * (b + 1)] = diag[i];
    if ((i % nu) < nu - 1 && i + 1 < N) L[i * (b + 1) + 1] = -offU[i];
    if (i + nu < N) L[i * (b + 1) + b] = -offW[i];
  }
  for (let i = 0; i < N; i++) {
    const ri = i * (b + 1);
    let d = L[ri];
    for (let k = Math.max(0, i - b); k < i; k++) { const u = L[k * (b + 1) + (i - k)]; d -= u * u; }
    d = Math.sqrt(d);
    L[ri] = d;
    for (let j = i + 1; j <= Math.min(N - 1, i + b); j++) {
      let s = L[ri + (j - i)];
      for (let k = Math.max(0, j - b); k < i; k++) s -= L[k * (b + 1) + (i - k)] * L[k * (b + 1) + (j - k)];
      L[ri + (j - i)] = s / d;
    }
  }
  return L;
}
function solveBand(L, rhs, nu, N, out) {
  const b = nu;
  for (let i = 0; i < N; i++) {
    let s = rhs[i];
    for (let k = Math.max(0, i - b); k < i; k++) s -= L[k * (b + 1) + (i - k)] * out[k];
    out[i] = s / L[i * (b + 1)];
  }
  for (let i = N - 1; i >= 0; i--) {
    let s = out[i];
    for (let j = i + 1; j <= Math.min(N - 1, i + b); j++) s -= L[i * (b + 1) + (j - i)] * out[j];
    out[i] = s / L[i * (b + 1)];
  }
  return out;
}

/** Heat (W) per row and per LED for a given electrical power per head (both rows). */
export function ledHeat(powerW, rows = 2, ledsPerRow = 13) {
  const heat = powerW * (1 - wallPlugEfficiency(powerW));
  return {heatW: heat, rowW: heat / rows, ledW: heat / rows / ledsPerRow, opticalW: powerW - heat};
}

function setup(model, {powerW = 20, heatW = null, cooling = 'passive', ambientC = 25} = {}) {
  const {nu, N, C, Gu, Gw, Ach, Aout, Acav, src, tm, hs, g, solid, Ly, cells} = model;
  const Ta = ambientC + 273.15;
  const {rowW, ledW} = heatW != null
    ? {rowW: heatW / 2, ledW: heatW / 2 / tm.leds_per_row}
    : ledHeat(powerW, 2, tm.leds_per_row);
  const qCell = rowW / cells;
  const Q = new Float64Array(N);
  for (let i = 0; i < nu; i++) Q[i] = qCell * src[i];
  const fan = cooling === 'fan' ? fanOperatingPoint(model) : null;
  const H = hs.fin.h * 1e-3, gap = Math.max(.2, g.gap) * 1e-3;
  function coefficients(T) {
    let s = 0, n0 = 0;
    for (let n = 0; n < N; n++) if (solid[n]) { s += T[n]; n0++; }
    const Tm = s / n0 + 273.15, dT = Math.max(0, Tm - Ta), Tf = (Tm + Ta) / 2;
    const view = gap / (gap + H);
    const ch = fan ? fan.h + hRadiation(Tm, Ta, view)
      : FORM_FACTOR[hs.type] * hChannel(dT, gap, H, Tf) + hRadiation(Tm, Ta, view);
    const open = hOpen(dT, .035) + hRadiation(Tm, Ta);
    const out = fan ? Math.max(open, 18 + hRadiation(Tm, Ta)) : open;
    const cav = .5 * open;
    const Hc = new Float64Array(N);
    for (let n = 0; n < N; n++) Hc[n] = ch * Ach[n] + out * Aout[n] + cav * Acav[n];
    return {H: Hc, ch, out};
  }
  function matrix(Hc, capacity) {
    const diag = new Float64Array(N);
    for (let n = 0; n < N; n++) {
      if (!solid[n]) { diag[n] = 1; continue; }
      let d = Hc[n] + capacity * C[n];
      if (n % nu > 0) d += Gu[n - 1];
      if (n % nu < nu - 1) d += Gu[n];
      if (n >= nu) d += Gw[n - nu];
      if (n + nu < N) d += Gw[n];
      diag[n] = d;
    }
    return choleskyBand(diag, Gu, Gw, nu, N);
  }
  const boardT = field => {           // board temperature under the LED, deg C
    let s = 0, w = 0;
    for (let i = 0; i < nu; i++) { s += field[i] * src[i]; w += src[i]; }
    return s / w;
  };
  const tjOf = field => boardT(field) + ledW * (NICHIA.rth_js + R_DIEL / LED_PAD_M2);
  const mean = (field, j0, j1) => {
    let s = 0, n0 = 0;
    for (let j = j0; j <= j1; j++) for (let i = 0; i < nu; i++) if (solid[j * nu + i]) { s += field[j * nu + i]; n0++; }
    return n0 ? s / n0 : ambientC;
  };
  return {Q, rowW, ledW, fan, coefficients, matrix, tjOf, boardT, mean, ambientC};
}

/** Steady state only (fixed point on the film coefficients). */
export function steadyThermal(model, opts = {}) {
  const {nu, N, solid, nw, firstFin, lastBase} = model;
  const s = setup(model, opts);
  let field = new Float64Array(N).fill(s.ambientC), coeff;
  const rhs = new Float64Array(N);
  for (let it = 0; it < 12; it++) {
    coeff = s.coefficients(field);
    const L = s.matrix(coeff.H, 0);
    for (let n = 0; n < N; n++) rhs[n] = solid[n] ? s.Q[n] + coeff.H[n] * s.ambientC : s.ambientC;
    const next = solveBand(L, rhs, nu, N, new Float64Array(N));
    let change = 0;
    for (let n = 0; n < N; n++) change = Math.max(change, Math.abs(next[n] - field[n]));
    field = next;
    if (change < .01) break;
  }
  let tmax = -Infinity;
  for (let n = 0; n < N; n++) if (solid[n]) tmax = Math.max(tmax, field[n]);
  const heatW = s.rowW * 2, Ta = s.ambientC;
  const tBase = s.mean(field, lastBase, lastBase), tFins = s.mean(field, firstFin, nw - 1);
  const tj = s.tjOf(field);
  // Lumped warm-up estimate for comparisons: 95 % after 3 time constants.
  const rSink = (tBase - Ta) / Math.max(1e-6, heatW);
  return {
    field: Float32Array.from(field), tmax, tj, tBase, tFins, heatW, ledW: s.ledW, h: {channel: coeff.ch, open: coeff.out},
    fan: s.fan, rSink, rJA: (tj - Ta) / Math.max(1e-6, heatW),
    finEfficiency: (tFins - Ta) / Math.max(1e-6, tBase - Ta),
    t95Estimate: 3 * rSink * model.heat_capacity_JK,
  };
}

/**
 * Integrate from a uniform ambient start. Returns a history sampled every
 * `saveEvery` s plus the steady state. Fields are deg C on the model grid.
 */
export function simulateThermal(model, opts = {}) {
  const {tEnd = 3600, dt = 1, saveEvery = 5} = opts;
  const {nu, N, C, solid, nw, firstFin} = model;
  const s = setup(model, opts);
  const steady = steadyThermal(model, opts);
  const frames = [], times = [], tmax = [], tj = [], tsink = [];
  let T = new Float64Array(N).fill(s.ambientC), L = null, nextRefresh = 0, coeff;
  const rhs = new Float64Array(N), x = new Float64Array(N);
  const save = (t) => {
    const f = new Float32Array(N);
    let m = -Infinity;
    for (let n = 0; n < N; n++) { f[n] = T[n]; if (solid[n]) m = Math.max(m, T[n]); }
    frames.push(f); times.push(t); tmax.push(m); tj.push(s.tjOf(T));
    tsink.push(s.mean(T, firstFin, nw - 1));
  };
  save(0);
  // dt during the first two minutes (fast spreading), then one saved frame
  // per step. Refactor only when the step or the film coefficients change.
  let t = 0, step = 0, lastCh = 0, lastOut = 0;
  const slow = Math.max(dt, saveEvery);
  while (t < tEnd - 1e-9) {
    const h = t < 120 ? dt : slow;
    if (t >= nextRefresh || h !== step) {
      coeff = s.coefficients(T);
      const moved = Math.abs(coeff.ch - lastCh) > .025 * lastCh || Math.abs(coeff.out - lastOut) > .025 * lastOut;
      if (!L || moved || h !== step) { L = s.matrix(coeff.H, 1 / h); lastCh = coeff.ch; lastOut = coeff.out; }
      step = h;
      nextRefresh = t + (t < 120 ? 10 : 45);
    }
    for (let n = 0; n < N; n++) rhs[n] = solid[n] ? C[n] / step * T[n] + s.Q[n] + coeff.H[n] * s.ambientC : s.ambientC;
    T = Float64Array.from(solveBand(L, rhs, nu, N, x));
    t = Math.round((t + step) * 1e6) / 1e6;
    if (Math.abs(t / saveEvery - Math.round(t / saveEvery)) < 1e-6) save(t);
  }
  const rise = s.boardT(steady.field) - s.ambientC;
  let t95 = null;
  for (let i = 0; i < frames.length; i++) if (s.boardT(frames[i]) - s.ambientC >= .95 * rise) { t95 = times[i]; break; }
  return {
    model, cooling: opts.cooling || 'passive', ambientC: s.ambientC, dt, saveEvery, times, frames, tmax, tj, tsink,
    steady: steady.field, steadyMax: steady.tmax, steadyTj: steady.tj, steadyInfo: steady, t95,
    ledW: s.ledW, rowW: s.rowW, heatW: s.rowW * 2, h: steady.h, fan: s.fan,
    /** Linear interpolation between saved frames. */
    sample(time) {
      const xs = Math.max(0, Math.min(times[times.length - 1], time)) / saveEvery;
      const i = Math.min(frames.length - 2, Math.floor(xs)), f = xs - i;
      const a = frames[i], b = frames[i + 1], out = this._scratch ??= new Float32Array(N);
      for (let n = 0; n < N; n++) out[n] = a[n] + (b[n] - a[n]) * f;
      return {field: out, tmax: tmax[i] + (tmax[i + 1] - tmax[i]) * f, tj: tj[i] + (tj[i + 1] - tj[i]) * f,
        tsink: tsink[i] + (tsink[i + 1] - tsink[i]) * f};
    },
  };
}

/**
 * Temperature at a point of the head, given in the bar's optical frame (mm):
 * x_c across the line (KinoCam Y), z_c up. Both rows share the solution by
 * symmetry. Masked (empty) cells are skipped.
 */
export function makeFieldSampler(model, liftMm = 0) {
  const {tm, nu, nw, du, layers, Umin, solid} = model;
  const F1x = tm.F1[0], F1z = tm.F1[1] - liftMm;
  const [ax, az] = tm.a, [tx, tz] = tm.t;
  const wc = layers.map(l => (l.w0 + l.w1) / 2);
  return function sample(field, xc, zc) {
    const x = Math.abs(xc) - F1x, z = zc - F1z;
    const u = x * tx + z * tz, w = x * ax + z * az;
    const fi = Math.max(0, Math.min(nu - 1.001, (u - Umin) / du - .5));
    let j = 0;
    while (j < nw - 2 && wc[j + 1] > w) j++;
    const fj = Math.max(0, Math.min(1, (wc[j] - w) / (wc[j] - wc[j + 1])));
    const i = Math.floor(fi), g = fi - i;
    let s = 0, ws = 0;
    for (const [jj, ii, wt] of [[j, i, (1 - g) * (1 - fj)], [j, i + 1, g * (1 - fj)], [j + 1, i, (1 - g) * fj], [j + 1, i + 1, g * fj]]) {
      const n = jj * nu + ii;
      if (solid[n]) { s += wt * field[n]; ws += wt; }
    }
    if (ws > 1e-6) return s / ws;
    const ic = Math.round(fi);
    for (let d = 0; d < nw; d++) for (const jj of [j - d, j + 1 + d]) {
      if (jj >= 0 && jj < nw && solid[jj * nu + ic]) return field[jj * nu + ic];
    }
    return field[0];
  };
}

/** Turbo colour map (Mikhailov 2019, polynomial fit), t in 0..1 -> [r, g, b] 0..1. */
export function turbo(t) {
  t = Math.max(0, Math.min(1, t));
  const r = .13572138 + t * (4.6153926 + t * (-42.66032258 + t * (132.13108234 + t * (-152.94239396 + t * 59.28637943))));
  const g = .09140261 + t * (2.19418839 + t * (4.84296658 + t * (-14.18503333 + t * (4.27729857 + t * 2.82956604))));
  const b = .1066733 + t * (12.64194608 + t * (-60.58204836 + t * (110.36276771 + t * (-89.90310912 + t * 27.34824973))));
  return [Math.max(0, Math.min(1, r)), Math.max(0, Math.min(1, g)), Math.max(0, Math.min(1, b))];
}
