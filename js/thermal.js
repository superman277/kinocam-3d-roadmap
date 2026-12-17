/**
 * KinoCam illuminator heat propagation. No DOM; depends only on holder.js.
 *
 * Transient conduction through the cross-section of one LED head (Y across
 * the line, Z up), which is uniform along the 60-64 mm line, solved on a
 * Cartesian grid of 0.5 mm (Standard) or 0.25 mm (Fine) cells over one half
 * (row A; row B is its mirror image). The real geometry of the chosen holder
 * (holder.js) is rasterised: Al-core MCPCB, thermal pad (an interface
 * resistance, corrected for the staircase of the inclined board), the
 * half-block, the slot wall, fins and coolant channel. Cross-cut plates and
 * pins are homogenised by their solid fraction along the line; plates along
 * the line are resolved plate by plate. Faces lose heat by natural
 * convection (Bar-Cohen & Rohsenow channels, laminar plates) and radiation,
 * by forced convection at the fans' operating point, or to the coolant
 * (Gnielinski) whose temperature follows the remote radiator.
 * Backward Euler with a banded Cholesky factor, reused between steps; the
 * temperature dependence of the film coefficients is carried explicitly.
 *
 *   const model = buildThermalModel(preset.thermal_model, formById('mono_xcut'), {res: .5});
 *   const steady = steadyThermal(model, {heatW: 12, cooling: 'passive', ambientC: 25});
 *   const run = await simulateThermalAsync(model, {heatW: 12, cooling: 'fan'}, p => {...});
 *   run.sample(t_s) -> {field, tmax, tj, tsink, tw}
 */
import {BOARD, HOLDER, FAN, WATER, holderSection, pointInPolygon, rowCoords, formById} from './holder.js';

export const AL6061 = Object.freeze({k: 167, rho: 2700, c: 896});
export const AL6063 = Object.freeze({k: 201, rho: 2700, c: 900});
export const MCPCB = Object.freeze({k: 138, rho: 2690, c: 910});   // 1.6 mm Al-core board
import {HEAD_W, LEDS_PER_BAR, sourceFor, wallPlugEfficiency, uvPoint} from './led_sources.js';
export {wallPlugEfficiency};
export const NICHIA = sourceFor('nichia_20w');
export const RESOLUTIONS = Object.freeze({standard: .5, fine: .25});
const SIGMA = 5.670374e-8;
const R_TIM = 1.0e-4;     // m^2 K/W, 0.3 mm silicone pad (3 W/m K)
const R_DIEL = 3.4e-5;    // m^2 K/W, 75 um MCPCB dielectric (2.2 W/m K) under each LED
const LED_PAD_M2 = 3.5e-3 * 3.5e-3;
const CU_SPREAD_MM = 0.70; // 2 oz Cu (70 um) lateral spreading over 75 um dielectric, bounded to package cell
const EMISSIVITY = 0.85;  // black anodised
const AIR = Object.freeze({mu: 1.85e-5, rho: 1.16, nu: 1.6e-5, k: .0263, pr: .71});
const H2O = Object.freeze({mu: 7.97e-4, rho: 996, k: .615, cp: 4180, pr: 5.4});
const LEDS_PER_ROW = LEDS_PER_BAR;

const EMPTY = 0, BODY = 1, PCB = 2, FIN = 3, PIN = 4, FLUID = 5;
const AIRKIND = {open: 0, channel: 1, slot: 2, cavity: 3};

/** Wall-plug efficiency of the Nichia NVSU233B rows vs electrical power per head. */

/** Heat (W) per row and per LED for a given electrical power per head (both rows). */
export function ledHeat(powerW, rows = 2, ledsPerRow = LEDS_PER_ROW) {
  const heat = powerW * (1 - wallPlugEfficiency(powerW));
  return {heatW: heat, rowW: heat / rows, ledW: heat / rows / ledsPerRow, opticalW: powerW - heat};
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
// Natural-convection factor of each fin type relative to vertical plate channels.
const FORM_FACTOR = {xcut: 1, long: .8, pin: 1.15};

/** Coolant side of the drilled channel (per head). */
export function waterLoop(model) {
  const d = (model.form.channel?.d ?? WATER.channel_d_mm) * 1e-3;
  const Q = WATER.flow_lpm / 60000;                       // m^3/s
  const V = Q / (Math.PI * d * d / 4);
  const re = H2O.rho * V * d / H2O.mu;
  const f = (.79 * Math.log(re) - 1.64) ** -2;
  const gn = re > 2300 ? (f / 8) * (re - 1000) * H2O.pr / (1 + 12.7 * Math.sqrt(f / 8) * (H2O.pr ** (2 / 3) - 1)) : 0;
  const nu = Math.max(4.36, gn);
  const h = nu * H2O.k / d;
  const lengthM = 2 * (model.L + 2 * HOLDER.END) * 1e-3 + 2.2;   // both halves, U-bend and 2 x 1.1 m of hose
  const dp = (re > 2300 ? f : 64 / re) * lengthM / d * H2O.rho * V * V / 2 + 6 * H2O.rho * V * V / 2;
  return {Q, V, re, h, nu, dp, mdotCp: Q * H2O.rho * H2O.cp, R_rad: WATER.radiator_RK_W, C: WATER.loop_C_JK,
    pump_w: WATER.pump_w, fan_w: WATER.fan_w};
}

/**
 * Operating point of the row's fans pulling air through the fins: fan curve
 * dp = p_max (1 - Q/Q_max) against laminar channel friction plus inlet, turn
 * and outlet losses (K = 1.5).
 */
export function fanOperatingPoint(model) {
  const g = model.finFlow;
  if (!g) return null;
  const n = FAN.per_row, qMax = FAN.q_max_m3s * n, pMax = FAN.p_max_pa;
  const area = g.area, H = g.H, dh = g.dh;
  const friction = g.type === 'pin' ? 32 : 12;
  const s = g.type === 'pin' ? dh : g.gap;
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
 * Grid model of one half of a head. tm: preset.thermal_model (mm, row frame),
 * form: holder.js entry, res: cell size in mm.
 */
export function buildThermalModel(tm, form = formById('mono_xcut'), {res = RESOLUTIONS.standard} = {}) {
  const sec = holderSection(form, tm);
  const {regions, channel, bounds} = sec;
  const L = (form.L || HOLDER.L) * 1e-3;                  // m, along the line
  const y0 = Math.max(0, bounds.y0 - 1.5 * res), y1 = bounds.y1 + 1.5 * res;
  const z0 = bounds.z0 - 1.5 * res, z1 = bounds.z1 + 1.5 * res;
  const nx = Math.ceil((y1 - y0) / res), nz = Math.ceil((z1 - z0) / res), N = nx * nz;
  const kind = new Uint8Array(N), phi = new Float32Array(N), air = new Uint8Array(N);
  const finOf = new Array(N).fill(null);
  const yc = i => y0 + (i + .5) * res, zc = j => z0 + (j + .5) * res;
  const finBox = regions.filter(r => r.kind === 'fin' || r.kind === 'pin' || r.plate);
  let fy0 = Infinity, fy1 = -Infinity, fz0 = Infinity, fz1 = -Infinity;
  for (const r of finBox) for (const [y, z] of r.pts) { fy0 = Math.min(fy0, y); fy1 = Math.max(fy1, y); fz0 = Math.min(fz0, z); fz1 = Math.max(fz1, z); }
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const n = j * nx + i, y = yc(i), z = zc(j);
    if (channel && (y - channel.y) ** 2 + (z - channel.z) ** 2 <= channel.r ** 2) { kind[n] = FLUID; continue; }
    for (const r of regions) {
      if (!pointInPolygon(y, z, r.pts)) continue;
      if (r.kind === 'pcb') { kind[n] = PCB; phi[n] = 1; }
      else if (r.kind === 'body') { kind[n] = BODY; phi[n] = 1; }
      else if (r.kind === 'fin') { kind[n] = FIN; phi[n] = r.fin.phi; finOf[n] = r; }
      else if (r.kind === 'pin') { kind[n] = PIN; phi[n] = r.phiX; finOf[n] = r; }
      break;
    }
    if (kind[n] !== EMPTY) continue;
    // Air: where does a face that touches this cell lose its heat?
    const [u, w] = rowCoords(tm, y, z);
    if (form.kind === 'mono' && y < HOLDER.SLOT / 2) air[n] = AIRKIND.slot;
    else if (w > BOARD.w[0] - .01 && u > -9 && u < 9 && z < tm.F1[1] + 6) air[n] = AIRKIND.cavity;   // reflector cavity
    else if (y >= fy0 && y <= fy1 && z >= fz0 && z <= fz1) air[n] = AIRKIND.channel;
    else air[n] = AIRKIND.open;
  }
  const solid = n => kind[n] !== EMPTY && kind[n] !== FLUID;
  const mat = n => kind[n] === PCB ? MCPCB : form.kind === 'row' ? AL6063 : AL6061;
  const d = res * 1e-3;                                    // cell size, m
  const C = new Float64Array(N), Gy = new Float64Array(N), Gz = new Float64Array(N);
  const A = {open: new Float64Array(N), channel: new Float64Array(N), slot: new Float64Array(N),
    cavity: new Float64Array(N), water: new Float64Array(N)};
  const ay = Math.abs(tm.a[0]), az = Math.abs(tm.a[1]);
  const fins = finBox.find(r => r.fin)?.fin || sec.fin;
  // Conductance across a face of length d (per unit length along the line), times L.
  function faceG(n, m, horizontal) {
    const kn = mat(n).k * phi[n], km = mat(m).k * phi[m];
    if (kn <= 0 || km <= 0) return 0;
    let r = .5 / kn + .5 / km;                             // two half cells, square cells: d/(k d)
    if ((kind[n] === PCB) !== (kind[m] === PCB)) {
      // Thermal pad between board and holder. The rasterised interface is a
      // staircase; project each face onto the board plane (|n . a|).
      const proj = horizontal ? ay : az;
      r += R_TIM / (d * Math.max(.05, proj));
    }
    return L / r;
  }
  const add = (key, n, area) => { A[key][n] += area * L; };
  const airKey = m => m < 0 ? 'open' : kind[m] === FLUID ? 'water' :
    ['open', 'channel', 'slot', 'cavity'][air[m]];
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const n = j * nx + i;
    if (!solid(n)) continue;
    const m0 = mat(n);
    C[n] = m0.rho * m0.c * phi[n] * d * d * L;
    const nb = [[i + 1 < nx ? n + 1 : -1, true], [i > 0 ? n - 1 : -1, true],
      [j + 1 < nz ? n + nx : -1, false], [j > 0 ? n - nx : -1, false]];
    if (i + 1 < nx && solid(n + 1)) Gy[n] = faceG(n, n + 1, true);
    if (j + 1 < nz && solid(n + nx)) Gz[n] = faceG(n, n + nx, false);
    const k = kind[n];
    for (const [m, horizontal] of nb) {
      if (m >= 0 && solid(m)) {
        // Channel floor: a body face under a cross-cut fin field is open between the plates.
        if (k === BODY && kind[m] === FIN) add('channel', n, d * (1 - phi[m]));
        if (k === BODY && kind[m] === PIN) add('channel', n, d * (1 - phi[m]));
        continue;
      }
      const key = airKey(m);
      if (key === 'water') { add('water', n, d * Math.PI / 4); continue; }   // staircase of a circle
      if (k === PIN && horizontal) continue;             // pin flanks are counted below
      const share = k === FIN || k === PIN ? phi[n] : 1;   // only the plate edges are solid
      add(key, n, d * share);
    }
    if (k === FIN) add('channel', n, 2 * d * d / (finOf[n].fin.pitch * 1e-3));      // both faces of the plates
    if (k === PIN) add('channel', n, Math.PI * d * d / (finOf[n].fin.pitchX * 1e-3)); // pin flanks
  }
  // End plates and bridge of the integrated holder: their heat capacity and
  // surface join the half-block cells they are bolted to.
  let plateVol = 0, plateArea = 0;
  if (form.kind === 'mono') {
    const e = sec.extent, hRear = e.zTop - 12, w = 2 * e.yOut;
    const rear = w * hRear * HOLDER.END, front = w * (e.zTop - (e.zSlot + 1)) * HOLDER.END;
    plateVol = (rear + front) / 2 * 1e-9;                        // per half, m^3
    plateArea = (2 * (w * hRear + w * (e.zTop - e.zSlot - 1)) * .5 + 2 * (hRear + e.zTop - e.zSlot) * HOLDER.END) / 2 * 1e-6;
    const bodyCells = [];
    for (let n = 0; n < N; n++) if (kind[n] === BODY) bodyCells.push(n);
    for (const n of bodyCells) {
      C[n] += AL6061.rho * AL6061.c * plateVol / bodyCells.length;
      A.open[n] += .6 * plateArea / bodyCells.length;           // partly shadowed by the fins
    }
  }
  // LED heat enters the board cells right under the 3.5 mm packages.
  const src = new Float64Array(N);
  let covered = 0;
  const band = Math.max(res * 1.05, .6);
  for (let n = 0; n < N; n++) {
    if (kind[n] !== PCB) continue;
    const [u, w] = rowCoords(tm, yc(n % nx), zc(Math.floor(n / nx)));
    if (w < BOARD.w[1] - band) continue;
    const ov = Math.max(0, Math.min(u + res / 2, BOARD.led[1]) - Math.max(u - res / 2, BOARD.led[0]));
    src[n] = ov; covered += ov;
  }
  for (let n = 0; n < N; n++) src[n] /= covered || 1;
  const solidIdx = [];
  for (let n = 0; n < N; n++) if (solid(n)) solidIdx.push(n);
  // Nearest solid cell of every cell (for texture dilation and sampling).
  const nearest = new Int32Array(N).fill(-1), queue = new Int32Array(N);
  let qh = 0, qt = 0;
  for (const n of solidIdx) { nearest[n] = n; queue[qt++] = n; }
  while (qh < qt) {
    const n = queue[qh++], i = n % nx;
    for (const m of [i + 1 < nx ? n + 1 : -1, i > 0 ? n - 1 : -1, n + nx < N ? n + nx : -1, n - nx]) {
      if (m < 0 || nearest[m] >= 0) continue;
      nearest[m] = nearest[n]; queue[qt++] = m;
    }
  }
  // Fin-field flow passage for the fans (m).
  let finFlow = null;
  if (fins) {
    const hM = fins.h * 1e-3, width = (form.kind === 'row' ? BOARD.u[1] - BOARD.u[0] : (sec.extent.yOut - sec.extent.ySlot - HOLDER.WALL)) * 1e-3;
    // Integrated cross-cut and pin holders: fans on the outer fin face, the
    // flow crosses the fin field (length = its width, area = fin height x
    // line length). Comb and pure extrusion: hood on top, flow along the fins.
    const side = form.kind === 'mono' && fins.type !== 'long';
    if (fins.type === 'xcut') finFlow = side
      ? {type: 'xcut', H: width, gap: fins.gap * 1e-3, dh: 2 * fins.gap * 1e-3, area: hM * L * (1 - fins.phi)}
      : {type: 'xcut', H: hM, gap: fins.gap * 1e-3, dh: 2 * fins.gap * 1e-3, area: width * L * (1 - fins.phi)};
    else if (fins.type === 'long') finFlow = {type: 'long', H: hM, gap: fins.gap * 1e-3, dh: 2 * fins.gap * 1e-3, area: fins.n * fins.gap * 1e-3 * L};
    else {
      const cell = fins.pitchX * fins.pitchY, pin = Math.PI * fins.d ** 2 / 4;
      const dh = 4 * (cell - pin) / (Math.PI * fins.d) * 1e-3;
      finFlow = side ? {type: 'pin', H: width, gap: fins.gap * 1e-3, dh, area: hM * L * (1 - fins.d / fins.pitchX)}
        : {type: 'pin', H: hM, gap: fins.gap * 1e-3, dh, area: width * L * (1 - fins.d / fins.pitchY)};
    }
  }
  const sum = arr => { let s = 0; for (const v of arr) s += v; return s; };
  let alC = 0, alV = 0;
  for (const n of solidIdx) if (kind[n] !== PCB) { alC += C[n]; alV += phi[n] * d * d * L; }
  alV += form.kind === 'mono' ? plateVol : 0;
  const wetted = sum(A.open) + sum(A.channel) + sum(A.slot) + sum(A.cavity);
  const env = form.kind === 'mono'
    ? ((form.L || HOLDER.L) + 2 * HOLDER.END) * 2 * sec.extent.yOut * (bounds.z1 - sec.extent.zFace)
    : (form.L || 64) * 2 * ((BOARD.u[1] - BOARD.u[0]) * (form.base.t + form.fin.h));
  return {
    tm, form, section: sec, res, nx, nz, N, y0, z0, L, kind, phi, C, Gy, Gz, A, src, solidIdx, nearest, finFlow,
    fin: fins, isSolid: solid,
    area_m2: wetted * 2, mass_kg: alV * 2 * 2700, volume_cm3: env / 1000,
    heat_capacity_JK: sum(C) * 2, cells: solidIdx.length * 2,
  };
}

// Banded SPD matrix with half-bandwidth b = nx, stored row-wise A[i][0..b] = A(i, i..i+b).
function choleskyBand(diag, offY, offZ, nx, N) {
  const b = nx, w = b + 1, L = new Float64Array(N * w);
  for (let i = 0; i < N; i++) {
    L[i * w] = diag[i];
    if ((i % nx) < nx - 1 && i + 1 < N) L[i * w + 1] = -offY[i];
    if (i + nx < N) L[i * w + b] = -offZ[i];
  }
  for (let i = 0; i < N; i++) {
    const ri = i * w;
    let dsum = L[ri];
    const k0 = Math.max(0, i - b);
    for (let k = k0; k < i; k++) { const u = L[k * w + (i - k)]; if (u) dsum -= u * u; }
    const dd = Math.sqrt(dsum);
    L[ri] = dd;
    const jmax = Math.min(N - 1, i + b);
    for (let j = i + 1; j <= jmax; j++) {
      let s = L[ri + (j - i)];
      const kk = Math.max(0, j - b);
      for (let k = kk; k < i; k++) {
        const a = L[k * w + (i - k)];
        if (a) s -= a * L[k * w + (j - k)];
      }
      L[ri + (j - i)] = s / dd;
    }
  }
  return L;
}
function solveBand(L, rhs, nx, N, out) {
  const b = nx, w = b + 1;
  for (let i = 0; i < N; i++) {
    let s = rhs[i];
    for (let k = Math.max(0, i - b); k < i; k++) s -= L[k * w + (i - k)] * out[k];
    out[i] = s / L[i * w];
  }
  for (let i = N - 1; i >= 0; i--) {
    let s = out[i];
    const jmax = Math.min(N - 1, i + b);
    for (let j = i + 1; j <= jmax; j++) s -= L[i * w + (j - i)] * out[j];
    out[i] = s / L[i * w];
  }
  return out;
}

function setup(model, {uvSource = null, powerW = HEAD_W, heatW = null, electricalW = null, cooling = 'passive', ambientC = 25} = {}) {
  const {N, src, A, fin, form, solidIdx} = model;
  const Ta = ambientC + 273.15;
  const led = sourceFor(uvSource);
  const variable = !!led.vf;
  const elecW = electricalW ?? (variable ? powerW : heatW != null ? heatW / (1 - wallPlugEfficiency(powerW)) : powerW);
  let rowW = variable ? uvPoint(uvSource, elecW).heatW / 2 : heatW != null ? heatW / 2 : ledHeat(elecW).rowW;
  const padArea = led.padDims
    ? Math.min(3.5, led.padDims[0] + 2 * CU_SPREAD_MM) * Math.min(3.5, led.padDims[1] + 2 * CU_SPREAD_MM) * 1e-6
    : led.pad ? led.pad * 1e-6 : LED_PAD_M2;
  // Package rise uses electrical input per LED. The dielectric carries net heat.
  const ledElecW = elecW / (2 * LEDS_PER_ROW);
  const Q = new Float64Array(N);
  for (let n = 0; n < N; n++) Q[n] = rowW * src[n];
  const water = cooling === 'water' && form.channel ? waterLoop(model) : null;
  const fan = cooling === 'fan' && model.finFlow ? fanOperatingPoint(model) : null;
  const H = fin ? fin.h * 1e-3 : .02, gap = Math.max(.2e-3, (fin?.gap ?? 4) * 1e-3);
  const formFactor = (FORM_FACTOR[fin?.type] ?? 1) * (form.kind === 'row' ? .9 : 1);
  function coefficients(T) {
    let s = 0;
    for (const n of solidIdx) s += T[n];
    const Tm = s / solidIdx.length + 273.15, dT = Math.max(0, Tm - Ta), Tf = (Tm + Ta) / 2;
    const view = gap / (gap + H);
    const rad = hRadiation(Tm, Ta);
    const ch = fan ? fan.h + hRadiation(Tm, Ta, view) : formFactor * hChannel(dT, gap, H, Tf) + hRadiation(Tm, Ta, view);
    const open = hOpen(dT, .035) + rad;
    const out = fan ? Math.max(open, 18 + rad) : open;
    const h = {channel: ch, open: out, slot: .7 * open, cavity: .5 * (open - rad) + .2 * rad, water: water ? water.h : 0};
    const Ha = new Float64Array(N), Hw = new Float64Array(N);
    for (const n of solidIdx) {
      Ha[n] = h.channel * A.channel[n] + h.open * A.open[n] + h.slot * A.slot[n] + h.cavity * A.cavity[n];
      Hw[n] = h.water * A.water[n];
    }
    return {Ha, Hw, h};
  }
  function factor(Ha, Hw, capacity) {
    const {nx, C, Gy, Gz, isSolid} = model;
    const diag = new Float64Array(N);
    for (let n = 0; n < N; n++) {
      if (!isSolid(n)) { diag[n] = 1; continue; }
      let dd = Ha[n] + Hw[n] + capacity * C[n];
      if (n % nx > 0) dd += Gy[n - 1];
      if (n % nx < nx - 1) dd += Gy[n];
      if (n >= nx) dd += Gz[n - nx];
      if (n + nx < N) dd += Gz[n];
      diag[n] = dd;
    }
    return choleskyBand(diag, Gy, Gz, nx, N);
  }
  const boardT = field => {           // board temperature under the LED, deg C
    let s = 0, w = 0;
    for (let n = 0; n < N; n++) if (src[n]) { s += field[n] * src[n]; w += src[n]; }
    return s / w;
  };
  const solderT = field => boardT(field) + rowW / LEDS_PER_ROW * R_DIEL / padArea;
  const tjOf = field => solderT(field) + ledElecW * led.rth_js;
  function refreshHeat(field) {
    if (!variable) return;
    const board = boardT(field);
    for (let i=0; i<3; i++) {
      const ts = board + rowW / LEDS_PER_ROW * R_DIEL / padArea;
      rowW = uvPoint(uvSource, elecW, ts).heatW / 2;
    }
    for (let n=0; n<N; n++) Q[n] = rowW * src[n];
  }
  const meanOf = (field, pred) => {
    let s = 0, k = 0;
    for (const n of solidIdx) if (pred(n)) { s += field[n]; k++; }
    return k ? s / k : ambientC;
  };
  const tSink = field => meanOf(field, n => model.kind[n] === FIN || model.kind[n] === PIN) || meanOf(field, n => model.kind[n] === BODY);
  const tBase = field => meanOf(field, n => model.kind[n] === BODY);
  const waterHeat = (field, Hw, Tw) => { let q = 0; for (const n of solidIdx) if (Hw[n]) q += Hw[n] * (field[n] - Tw); return q; };
  return {Q, refreshHeat, solderT, get rowW(){return rowW;}, get ledW(){return rowW/LEDS_PER_ROW;}, fan, water, coefficients, factor, tjOf, boardT, tSink, tBase, waterHeat, ambientC};
}

/**
 * Steady state (fixed point on the film coefficients and, with water, on the
 * coolant temperature). opts.hint: a coarser steady result to start from.
 */
export function steadyThermal(model, opts = {}) {
  const {N, solidIdx, isSolid, nx} = model;
  const s = setup(model, opts);
  const Ta = s.ambientC;
  let field = new Float64Array(N).fill(opts.hint?.tSinkGuess ?? Ta);
  if (opts.hint?.tSinkGuess) for (let n = 0; n < N; n++) if (!isSolid(n)) field[n] = Ta;
  let coeff = s.coefficients(field), base = coeff, Lf = s.factor(coeff.Ha, coeff.Hw, 0);
  let Tw = Ta;
  const rhs = new Float64Array(N), next = new Float64Array(N);
  for (let it = 0; it < 40; it++) {
    s.refreshHeat(field);
    coeff = s.coefficients(field);
    // Refactor only when the air film moved by more than 20 %.
    if (Math.abs(coeff.h.channel - base.h.channel) > .2 * base.h.channel || Math.abs(coeff.h.open - base.h.open) > .2 * base.h.open) {
      base = coeff; Lf = s.factor(coeff.Ha, coeff.Hw, 0);
    }
    for (let n = 0; n < N; n++) {
      if (!isSolid(n)) { rhs[n] = Ta; continue; }
      rhs[n] = s.Q[n] + base.Ha[n] * Ta + base.Hw[n] * Tw + (base.Ha[n] - coeff.Ha[n]) * (field[n] - Ta);
    }
    solveBand(Lf, rhs, nx, N, next);
    let change = 0;
    for (const n of solidIdx) change = Math.max(change, Math.abs(next[n] - field[n]));
    field.set(next);
    if (s.water) {
      // Both heads share the loop; the coolant settles where the radiator
      // rejects what the channels take in (+ half the rise along the channel).
      const qHead = 2 * s.waterHeat(field, base.Hw, Tw);
      const TwNew = Ta + s.water.R_rad * 2 * qHead + qHead / s.water.mdotCp / 2;
      change = Math.max(change, Math.abs(TwNew - Tw));
      Tw = TwNew;
    }
    if (change < .005) break;
  }
  let tmax = -Infinity;
  for (const n of solidIdx) tmax = Math.max(tmax, field[n]);
  s.refreshHeat(field);
  const heatW = s.rowW * 2;
  const tB = s.tBase(field), tF = s.tSink(field), tj = s.tjOf(field);
  const rSink = (tB - Ta) / Math.max(1e-6, heatW);
  return {
    field: Float32Array.from(field), tmax, tj, solderC: s.solderT(field), tBase: tB, tFins: tF, tWater: s.water ? Tw : null, heatW, ledW: s.ledW,
    h: coeff.h, fan: s.fan, water: s.water, rSink, rJA: (tj - Ta) / Math.max(1e-6, heatW),
    finEfficiency: (tF - Ta) / Math.max(1e-6, tB - Ta),
    t95Estimate: 3 * rSink * model.heat_capacity_JK, tSinkGuess: tB,
  };
}

/**
 * Transient from a uniform ambient start, integrated in time slices so the
 * page stays responsive. Resolves with the run; onProgress(fraction, run).
 */
export function simulateThermalAsync(model, opts = {}, onProgress = null, {sliceMs = 14, signal = null} = {}) {
  const fine = model.res < .4;
  const {tEnd = 3600} = opts;
  const dt1 = fine ? 2 : 1, dt2 = fine ? 10 : 5, saveEvery = opts.saveEvery ?? (fine ? 10 : 5);
  const {N, C, solidIdx, isSolid, nx} = model;
  const s = setup(model, opts);
  const Ta = s.ambientC;
  const steady = steadyThermal(model, {...opts, hint: opts.hint});
  // The film coefficients of the hot steady state are implicit; the smaller
  // ones of the warm-up enter explicitly (they only add a positive source).
  const ref = s.coefficients(steady.field);
  const factors = new Map();
  const factorFor = h => {
    if (!factors.has(h)) factors.set(h, s.factor(ref.Ha, ref.Hw, 1 / h));
    return factors.get(h);
  };
  const frames = [], times = [], tmax = [], tj = [], tsink = [], tw = [];
  let T = new Float64Array(N).fill(Ta), Tw = Ta, t = 0, coeff = s.coefficients(T), lastCoeff = 0, lastHeat = -Infinity;
  const rhs = new Float64Array(N), x = new Float64Array(N);
  const save = time => {
    const f = new Float32Array(solidIdx.length);
    let m = -Infinity;
    for (let k = 0; k < solidIdx.length; k++) { const v = T[solidIdx[k]]; f[k] = v; if (v > m) m = v; }
    frames.push(f); times.push(time); tmax.push(m); tj.push(s.tjOf(T)); tsink.push(s.tSink(T)); tw.push(Tw);
  };
  save(0);
  const run = {
    model, ceiling: sourceFor(opts.uvSource).tj_max, cooling: opts.cooling || 'passive', ambientC: Ta, saveEvery, times, frames, tmax, tj, tsink, tw,
    steady: steady.field, steadyMax: steady.tmax, steadyTj: steady.tj, steadyInfo: steady, t95: null,
    ledW: steady.ledW, rowW: steady.heatW / 2, heatW: steady.heatW, h: steady.h, fan: s.fan, water: s.water, done: false, progress: 0,
    /** Linear interpolation between saved frames (clamped to what is solved). */
    sample(time) {
      const last = times[times.length - 1];
      const xs = Math.max(0, Math.min(last, time)) / saveEvery;
      const i = Math.min(frames.length - 2, Math.floor(xs)), f = frames.length < 2 ? 0 : xs - i;
      const a = frames[Math.max(0, i)], b = frames[Math.max(0, Math.min(frames.length - 1, i + 1))];
      const out = this._scratch ??= new Float32Array(N).fill(Ta);
      for (let k = 0; k < solidIdx.length; k++) out[solidIdx[k]] = a[k] + (b[k] - a[k]) * f;
      const lerp = arr => arr[Math.max(0, i)] + ((arr[Math.min(arr.length - 1, i + 1)] ?? arr[i]) - arr[Math.max(0, i)]) * f;
      return {field: out, tmax: lerp(tmax), tj: lerp(tj), tsink: lerp(tsink), tw: lerp(tw)};
    },
  };
  return new Promise((resolve, reject) => {
    function slice() {
      if (signal?.aborted) { reject(new DOMException('aborted', 'AbortError')); return; }
      const until = performance.now() + sliceMs;
      while (t < tEnd - 1e-9 && performance.now() < until) {
        const h = t < 60 ? dt1 : dt2;
        if (t - lastHeat >= (t < 120 ? 5 : 20)) { s.refreshHeat(T); lastHeat = t; }
        if (t - lastCoeff >= (t < 120 ? 10 : 40)) { coeff = s.coefficients(T); lastCoeff = t; }
        const Lf = factorFor(h);
        for (let n = 0; n < N; n++) {
          if (!isSolid(n)) { rhs[n] = Ta; continue; }
          rhs[n] = C[n] / h * T[n] + s.Q[n] + ref.Ha[n] * Ta + ref.Hw[n] * Tw + (ref.Ha[n] - coeff.Ha[n]) * (T[n] - Ta);
        }
        solveBand(Lf, rhs, nx, N, x);
        T.set(x);
        if (s.water) {
          const qHead = s.waterHeat(T, ref.Hw, Tw);
          // Lumped coolant loop: both heads in, radiator out.
          Tw += h * (2 * 2 * qHead - (Tw - Ta) / s.water.R_rad) / s.water.C;
        }
        t = Math.round((t + h) * 1e6) / 1e6;
        if (Math.abs(t / saveEvery - Math.round(t / saveEvery)) < 1e-6) save(t);
      }
      run.progress = Math.min(1, t / tEnd);
      onProgress?.(run.progress, run);
      if (t < tEnd - 1e-9) { setTimeout(slice, 0); return; }
      const rise = s.boardT(steady.field) - Ta;
      const tmp = new Float64Array(N);
      for (let i = 0; i < frames.length; i++) {
        for (let k = 0; k < solidIdx.length; k++) tmp[solidIdx[k]] = frames[i][k];
        if (s.boardT(tmp) - Ta >= .95 * rise) { run.t95 = times[i]; break; }
      }
      run.done = true;
      resolve(run);
    }
    setTimeout(slice, 0);
  });
}

/**
 * Temperature at a point (Y, Z) of the head, mm (|Y| by symmetry); cells
 * outside the solid take their nearest solid neighbour.
 */
export function makeFieldSampler(model) {
  const {nx, nz, y0, z0, res, nearest} = model;
  return function sample(field, y, z) {
    const fi = Math.max(0, Math.min(nx - 1.001, (Math.abs(y) - y0) / res - .5));
    const fj = Math.max(0, Math.min(nz - 1.001, (z - z0) / res - .5));
    const i = Math.floor(fi), j = Math.floor(fj), gy = fi - i, gz = fj - j;
    const v = (ii, jj) => { const n = nearest[jj * nx + ii]; return n >= 0 ? field[n] : field[0]; };
    return (v(i, j) * (1 - gy) + v(i + 1, j) * gy) * (1 - gz) + (v(i, j + 1) * (1 - gy) + v(i + 1, j + 1) * gy) * gz;
  };
}

/** Keep absolute temperatures comparable across holders. In gradient mode,
 * fit the palette tightly to the active cool-to-hot spread across the head
 * (with a 2 °C minimum span and a small cool-side margin, never below ambient). */
export function thermalRange(run, sample, mode) {
  const base = run.ambientC, ceiling = run.ceiling ?? NICHIA.tj_max;
  if (mode !== 'gradient') return [base, ceiling];
  const hot = Math.max(sample.tj, sample.tmax);
  let cold = Math.min(sample.tj, sample.tmax);
  for (const n of run.model.solidIdx) cold = Math.min(cold, sample.field[n]);
  const spread = Math.max(0, hot - cold);
  const pad = spread < 2 ? (2 - spread) * 0.5 : 0.06 * spread;
  const lo = Math.max(base, cold - pad);
  const hi = Math.max(hot, lo + Math.max(2, spread + pad));
  return [lo, hi];
}

/** Turbo (Mikhailov 2019) with blue ambient and a bright red hot end. */
export function turbo(t) {
  // Expand the warm colours so the upper third (a uniformly hot holder
  // on the wide gradient scale) reads orange-red through bright red.
  t = Math.max(.08, Math.min(1, t));
  if (t > .45) t = t < .70 ? .45 + 1.6 * (t - .45) : .85 + .5 * (t - .70);
  const r = .13572138 + t * (4.6153926 + t * (-42.66032258 + t * (132.13108234 + t * (-152.94239396 + t * 59.28637943))));
  const g = .09140261 + t * (2.19418839 + t * (4.84296658 + t * (-14.18503333 + t * (4.27729857 + t * 2.82956604))));
  const b = .1066733 + t * (12.64194608 + t * (-60.58204836 + t * (110.36276771 + t * (-89.90310912 + t * 27.34824973))));
  const a = Math.min(1, Math.max(0, (t - .83) / .12));
  return [Math.max(0, Math.min(1, r + a * (.98 - r))),
          Math.max(0, Math.min(1, g + a * (.135 - g))),
          Math.max(0, Math.min(1, b + a * (.075 - b)))];
}
