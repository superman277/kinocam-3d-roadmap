/**
 * Optical filters of the KinoCam illuminators and cameras (manufacturer curves).
 *
 * UV 365 nm excitation filters suppress the selected UV LED visible tail
 * (400–650 nm) so it does not overwhelm weak flour fluorescence seen by the
 * VIS camera. Catalog entries use digitized manufacturer spectral data:
 *  - Semrock BrightLine FF01-370/36 (hard-sputtered dielectric band-pass, UVFS)
 *  - Thorlabs FBH365-10 (narrow 10 nm hard-coated dielectric band-pass)
 *  - Thorlabs FESH0400 (400 nm hard-coated dielectric short-pass, UVFS)
 *  - SCHOTT UG1, 1 mm uncoated (absorptive coloured glass, zero AOI shift)
 *  - SCHOTT UG11 / Thorlabs FGUV11, 1 mm uncoated (deeper 400 nm cut, zero shift)
 *
 * Interference filters blue-shift with angle of incidence (AOI):
 *   lambda(theta) = lambda0 * sqrt(1 - (sin theta / n_eff)^2)
 * Absorptive SCHOTT glass follows Beer-Lambert path length (1 / cos theta_t)
 * plus exact unpolarised Fresnel interface reflection at both faces.
 *
 * The exact same evalFilterCurve() function drives BOTH the interactive
 * transmission plot AND the Monte Carlo 3D ray weights / 2D irradiance map.
 */

import {sourceFor} from './led_sources.js';
let LED_UV = sourceFor('nichia_20w');
export function setUvSpectrum(id) { LED_UV = sourceFor(id); }
const LED_NIR = Object.freeze({ peak: 980, fwhm: 30 });

/**
 * Interpolate a sorted [wavelength_nm, transmittance] table.
 * Uses linear interpolation in log10(T) when either endpoint is < 0.05 so
 * steep OD4–OD6 blocking edges stay physically smooth in both linear & OD views.
 */
function interpTable(pts, wl) {
  if (wl <= pts[0][0]) return pts[0][1];
  const last = pts.length - 1;
  if (wl >= pts[last][0]) return pts[last][1];
  let lo = 0, hi = last;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (pts[mid][0] <= wl) lo = mid; else hi = mid;
  }
  const [x0, y0] = pts[lo], [x1, y1] = pts[hi];
  const u = (wl - x0) / Math.max(1e-9, x1 - x0);
  if (y0 < 0.05 || y1 < 0.05) {
    const a = Math.max(1e-7, y0), b = Math.max(1e-7, y1);
    return Math.exp(Math.log(a) + u * Math.log(b / a));
  }
  return y0 + u * (y1 - y0);
}

/**
 * Unpolarised two-surface Fresnel transmission + Beer-Lambert path length
 * for uncoated absorptive optical glass of thickness 1 mm given internal
 * transmittance table tau_i(lambda) at normal incidence.
 */
function evalSchottGlass(tauPts, n, wl, thetaRad = 0) {
  const tau0 = Math.max(1e-7, Math.min(0.9999, interpTable(tauPts, wl)));
  const ci = Math.max(0, Math.cos(Math.min(Math.PI / 2, Math.abs(thetaRad))));
  if (ci <= 1e-6) return 0;
  const ct = Math.sqrt(1 - (1 - ci * ci) / (n * n));
  const bulk = Math.exp(Math.log(tau0) / ct);
  const rs = ((ci - n * ct) / (ci + n * ct)) ** 2;
  const rp = ((ct - n * ci) / (ct + n * ci)) ** 2;
  return bulk * ((1 - rs) ** 2 + (1 - rp) ** 2) / 2;
}

/**
 * Dielectric interference filter evaluated via effective-index AOI blue shift
 * lambda_eff = lambda / sqrt(1 - (sin theta / n_eff)^2).
 */
function evalDielectric(pts, nEff, wl, thetaRad = 0) {
  const sinT = Math.sin(Math.min(Math.PI / 2, Math.abs(thetaRad)));
  const ratio = sinT / nEff;
  const k = Math.sqrt(Math.max(0.05, 1 - ratio * ratio));
  // Evaluating shifted passband T(wl, theta) = T0(wl / k)
  // At very grazing incidence (>82 deg), surface Fresnel reflection drops throughput smoothly.
  const grazing = thetaRad > 1.38 ? Math.max(0, Math.cos(thetaRad) / Math.cos(1.38)) : 1;
  return interpTable(pts, wl / k) * grazing;
}

/* --------------------------------------------------------------------------
 * Digitized Manufacturer Spectral Data (300–750 nm UV catalog + NIR FELH0700)
 * -------------------------------------------------------------------------- */

// 1. Semrock BrightLine FF01-370/36-25 (IDEX Health & Science)
// CWL 370 nm, guaranteed BW 36 nm (352–388 nm >90% avg), OD >= 5 (200–340 & 400–950 nm), n_eff ~ 1.90
const SEMROCK_370_36_PTS = [
  [280, 1e-6], [320, 2e-6], [335, 5e-6], [340, 1e-5], [344, 3e-4], [347, 0.008],
  [349, 0.09], [350.5, 0.30], [352, 0.55], [353.5, 0.86], [355, 0.925],
  [360, 0.938], [365, 0.942], [370, 0.940], [375, 0.938], [380, 0.935],
  [385, 0.928], [386.5, 0.85], [388, 0.52], [389.5, 0.14], [391.5, 0.015],
  [394, 0.0012], [396, 1.8e-4], [398, 4e-5], [400, 1e-5], [410, 4e-6],
  [450, 2e-6], [550, 2e-6], [650, 2e-6], [750, 3e-6], [850, 4e-6],
];

// 2. Thorlabs FBH365-10 (Hard-Coated Premium Bandpass, 365 nm CWL, 10 nm FWHM)
// Peak > 90% (~92%), OD > 5 (200–355 & 380–1200 nm), n_eff ~ 1.85
const THORLABS_FBH365_PTS = [
  [280, 1e-6], [340, 2e-6], [350, 4e-6], [355, 1e-5], [357, 4e-4],
  [358.5, 0.04], [360, 0.48], [361.5, 0.87], [363, 0.915], [365, 0.922],
  [367, 0.916], [368.5, 0.86], [370, 0.48], [371.5, 0.045], [373.5, 0.0012],
  [376, 6e-5], [380, 1e-5], [390, 3e-6], [400, 2e-6], [450, 1.5e-6],
  [550, 1.5e-6], [650, 2e-6], [750, 2e-6], [850, 3e-6],
];

// 3. Thorlabs FESH0400 (400 nm Hard-Coated Short-Pass, UVFS)
// Passband 300–394 nm (~90%), 50% edge at 400 nm, OD > 4 from 406–1200 nm, n_eff ~ 1.85
const THORLABS_FESH0400_PTS = [
  [260, 0.02], [280, 0.45], [295, 0.78], [300, 0.85], [310, 0.885],
  [325, 0.905], [345, 0.915], [365, 0.920], [380, 0.918], [390, 0.908],
  [394, 0.885], [397, 0.76], [400, 0.50], [402, 0.14], [404, 0.012],
  [406, 9e-5], [410, 4e-5], [420, 3e-5], [450, 2.5e-5], [550, 2.5e-5],
  [650, 3e-5], [750, 3.5e-5], [850, 4e-5],
];

// 4. SCHOTT UG1, 1 mm internal transmittance tau_i(lambda) from official datasheet (n_i = 1.54 at 365 nm)
const SCHOTT_UG1_TAUI = [
  [280, 0.012], [290, 0.055], [300, 0.155], [310, 0.335], [320, 0.519],
  [330, 0.659], [340, 0.751], [350, 0.807], [360, 0.833], [365, 0.830],
  [370, 0.812], [380, 0.706], [390, 0.438], [400, 0.138], [410, 0.016],
  [420, 8.6e-4], [430, 3.5e-5], [450, 5e-6], [500, 4e-6], [550, 4e-6],
  [600, 4e-6], [650, 5e-6], [660, 7e-6], [680, 4.4e-5], [690, 0.0028],
  [700, 0.028], [710, 0.125], [720, 0.269], [730, 0.382], [750, 0.480],
  [800, 0.340], [850, 0.180],
];

// 5. SCHOTT UG11 / Thorlabs FGUV11, 1 mm internal transmittance tau_i(lambda) from official datasheet (n_i = 1.585 at 365 nm)
const SCHOTT_UG11_TAUI = [
  [270, 0.490], [280, 0.712], [290, 0.822], [300, 0.880], [310, 0.907],
  [320, 0.920], [330, 0.926], [340, 0.921], [350, 0.906], [360, 0.866],
  [365, 0.835], [370, 0.756], [380, 0.482], [390, 0.120], [400, 0.003999],
  [410, 1.047e-5], [420, 1e-5], [450, 1e-5], [500, 1e-5], [550, 1e-5],
  [600, 4e-6], [650, 5e-6], [670, 0.0012], [680, 0.020], [690, 0.102],
  [700, 0.222], [710, 0.275], [720, 0.283], [730, 0.252], [750, 0.155],
  [800, 0.028], [850, 0.004],
];

// NIR camera filter: Thorlabs FELH0700 (700 nm Hard-Coated Long-Pass, M27 x 0.5 / Ø25 mm)
const THORLABS_FELH0700_PTS = [
  [350, 2e-6], [450, 2e-6], [550, 3e-6], [650, 4e-6], [680, 8e-6],
  [690, 1.5e-5], [694, 0.001], [697, 0.04], [700, 0.50], [703, 0.88],
  [708, 0.93], [720, 0.942], [760, 0.950], [850, 0.955], [950, 0.960],
  [980, 0.962], [1050, 0.958], [1150, 0.950],
];

export const MANUFACTURER_FILTERS = Object.freeze({
  semrock_370_36: Object.freeze({
    id: 'semrock_370_36',
    name: 'Semrock FF01-370/36',
    shortName: 'FF01-370/36',
    vendor: 'Semrock (IDEX)',
    partNumber: 'FF01-370/36-25',
    kind: 'Dielectric band-pass',
    mechanism: 'dielectric',
    substrate: 'UV Fused Silica (2.0 mm)',
    passband: '352–388 nm (36 nm min BW)',
    blocking: 'OD ≥ 5 (200–340 & 400–950 nm)',
    nEff: 1.90,
    peakT365: 0.942,
    t400: 1e-5,
    t420: 3e-6,
    redLeak: 'None (OD5 to 950 nm)',
    note: 'Hard-sputtered UVFS band-pass covering 365–385 nm; blue-shifts on oblique rays (n_eff ≈ 1.90).',
    pts: SEMROCK_370_36_PTS,
  }),
  thorlabs_fbh365: Object.freeze({
    id: 'thorlabs_fbh365',
    name: 'Thorlabs FBH365-10',
    shortName: 'FBH365-10',
    vendor: 'Thorlabs',
    partNumber: 'FBH365-10',
    kind: 'Narrow dielectric band-pass',
    mechanism: 'dielectric',
    substrate: 'Hard-coated UVFS (3.5 mm)',
    passband: '360–370 nm (10 nm FWHM)',
    blocking: 'OD > 5 (200–355 & 380–1200 nm)',
    nEff: 1.85,
    peakT365: 0.922,
    t400: 2e-6,
    t420: 1.5e-6,
    redLeak: 'None (OD5 to 1200 nm)',
    note: 'Narrow 10 nm passband maximizes 365 nm selectivity but shifts rapidly off-axis on wide-angle LEDs.',
    pts: THORLABS_FBH365_PTS,
  }),
  thorlabs_fesh0400: Object.freeze({
    id: 'thorlabs_fesh0400',
    name: 'Thorlabs FESH0400',
    shortName: 'FESH0400',
    vendor: 'Thorlabs',
    partNumber: 'FESH0400',
    kind: 'Dielectric short-pass',
    mechanism: 'dielectric',
    substrate: 'UV Fused Silica (2.0 mm)',
    passband: '300–394 nm (400 nm cut-off)',
    blocking: 'OD > 4 (406–1200 nm)',
    nEff: 1.85,
    peakT365: 0.920,
    t400: 0.50,
    t420: 3e-5,
    redLeak: 'None (OD4 to 1200 nm)',
    note: 'Wide angular acceptance for Lambertian LEDs; passes all 4 Phase-2 UV bands (365–395 nm) at 0°.',
    pts: THORLABS_FESH0400_PTS,
  }),
  schott_ug11: Object.freeze({
    id: 'schott_ug11',
    name: 'SCHOTT UG11 · 1 mm',
    shortName: 'SCHOTT UG11',
    vendor: 'SCHOTT / Thorlabs (FGUV11)',
    partNumber: 'UG11 / FGUV11 (1 mm)',
    kind: 'Absorptive UV glass',
    mechanism: 'glass',
    substrate: 'SCHOTT UG11 uncoated (1.0 mm)',
    passband: '280–380 nm (peak 330 nm)',
    blocking: 'OD > 4.5 (410–660 nm)',
    nGlass: 1.585,
    peakT365: 0.752,
    t400: 0.0036,
    t420: 5e-6,
    redLeak: 'NIR leak ~22–28% (700–730 nm)',
    note: 'Zero angle blue-shift (absorptive). Deeper 400 nm cut than UG1; pair with VIS camera blocking above 680 nm.',
    pts: SCHOTT_UG11_TAUI,
  }),
  schott_ug1: Object.freeze({
    id: 'schott_ug1',
    name: 'SCHOTT UG1 · 1 mm',
    shortName: 'SCHOTT UG1',
    vendor: 'SCHOTT',
    partNumber: 'UG1 (1 mm uncoated)',
    kind: 'Absorptive UV glass',
    mechanism: 'glass',
    substrate: 'SCHOTT UG1 uncoated (1.0 mm)',
    passband: '310–390 nm (peak 360 nm)',
    blocking: 'OD > 4.5 (430–675 nm)',
    nGlass: 1.540,
    peakT365: 0.757,
    t400: 0.126,
    t420: 7.8e-4,
    redLeak: 'NIR leak ~27–48% (720–750 nm)',
    note: 'Zero angle blue-shift (absorptive) and higher 385 nm throughput than UG11, with softer 400 nm roll-off.',
    pts: SCHOTT_UG1_TAUI,
  }),
});

export const NIR_LONGPASS = Object.freeze({
  id: 'thorlabs_felh0700',
  name: 'Thorlabs FELH0700',
  vendor: 'Thorlabs',
  partNumber: 'FELH0700 (M27 × 0.5)',
  kind: 'Hard-coated long-pass (camera)',
  mechanism: 'dielectric',
  substrate: 'UV Fused Silica (2.0 mm)',
  edge: 700,
  nEff: 1.85,
  passband: '710–2150 nm (>94% avg)',
  blocking: 'OD > 5 (200–690 nm)',
  label: 'Thorlabs FELH0700 · 700 nm long-pass in front of the NIR objective (M27 × 0.5)',
  note: 'Mounted on the NIR objective thread; no excitation filter is needed on the 980 nm NIR LED head.',
  pts: THORLABS_FELH0700_PTS,
});

export const FILTER_ORDER = Object.freeze([
  'semrock_370_36',
  'thorlabs_fesh0400',
  'thorlabs_fbh365',
  'schott_ug11',
  'schott_ug1',
]);

export const FILTER_TYPES = Object.freeze(
  Object.fromEntries(FILTER_ORDER.map(id => [id, MANUFACTURER_FILTERS[id].name])),
);

// Legacy alias support for older saved state or callers
const LEGACY_MAP = Object.freeze({
  bandpass: 'semrock_370_36',
  shortpass: 'thorlabs_fesh0400',
  glass: 'schott_ug11',
});

function resolveFilterId(type) {
  if (MANUFACTURER_FILTERS[type]) return type;
  if (LEGACY_MAP[type]) return LEGACY_MAP[type];
  return 'semrock_370_36';
}

const DEFAULT_SPEC = Object.freeze({ type: 'semrock_370_36' });
let spec = { ...DEFAULT_SPEC };
const tables = new Map();

export const getFilterSpec = () => ({ ...spec });
export const getFilterMeta = (id = spec.type) => {
  if (id === 'thorlabs_felh0700') return NIR_LONGPASS;
  return MANUFACTURER_FILTERS[resolveFilterId(id)];
};
export const specKey = (s = spec) => resolveFilterId(s?.type) + ':' + LED_UV.model;

/** Change the active catalog filter; returns the new spec. */
export function setFilterSpec(patch = {}) {
  const type = resolveFilterId(patch?.type ?? spec.type);
  spec = { type };
  return getFilterSpec();
}

export function filterLabel(s = spec) {
  const m = getFilterMeta(s?.type);
  return `${m.name} (${m.kind}, ${m.passband})`;
}

/**
 * Evaluate exact transmittance T(lambda, theta) [0..1] from manufacturer data.
 * Used identically by BOTH the interactive plot and the 3D ray integration.
 */
export function evalFilterCurve(wlNm, thetaRad = 0, id = spec.type) {
  const m = getFilterMeta(id);
  if (m.mechanism === 'glass') {
    return evalSchottGlass(m.pts, m.nGlass, wlNm, thetaRad);
  }
  return evalDielectric(m.pts, m.nEff, wlNm, thetaRad);
}

/** Normalized Gaussian LED emission spectrum (peak = 1.0). */
export function ledSpectrum(wlNm, band = 'uv') {
  const src = band === 'nir' ? LED_NIR : LED_UV;
  const sig = src.fwhm / 2.3548;
  return Math.exp(-0.5 * ((wlNm - src.peak) / sig) ** 2);
}

/** Backward-compatible SCHOTT UG11 1 mm transmission helper. */
export function glassTransmission(nm, theta = 0, id = 'schott_ug11') {
  return evalFilterCurve(nm, theta, id);
}

function ledAverage(thetaRad, s) {
  const id = resolveFilterId(s?.type);
  const sig = LED_UV.fwhm / 2.3548;
  let num = 0, den = 0;
  for (let l = LED_UV.peak - 4 * sig; l <= LED_UV.peak + 4 * sig; l += 0.25) {
    const sp = Math.exp(-0.5 * ((l - LED_UV.peak) / sig) ** 2);
    num += sp * evalFilterCurve(l, thetaRad, id);
    den += sp;
  }
  return num / den;
}

/** Mean transmission over the selected LED emission spectrum. */
export function filterT(thetaRad, s = spec) {
  return Math.max(0, Math.min(1, ledAverage(thetaRad, s)));
}

/** Tabulated for speed (0..90 deg, 0.5 deg steps), one table per catalog filter. */
function tableFor(s = spec) {
  const key = specKey(s);
  if (!tables.has(key)) {
    tables.set(key, Float32Array.from({ length: 181 }, (_, i) => filterT(i * 0.5 * Math.PI / 180, s)));
  }
  return tables.get(key);
}

export const bandpassTable = (deg, s = spec) => tableFor(s)[Math.max(0, Math.min(180, Math.round(Math.abs(deg) * 2)))];

/** Half-transmission acceptance angle (deg) over the 365 nm LED spectrum. */
export function acceptanceDeg(s = spec) {
  const t = tableFor(s);
  for (let i = 0; i < t.length; i++) if (t[i] < t[0] / 2) return i * 0.5;
  return 90;
}

/**
 * Per-path transmission. Paths are [X, Y, Z, ...] mm (KinoCam frame), from
 * the LED face to the flour. placement 'led': a cover window parallel to the
 * board, AOI = angle of the first segment to the LED axis. 'exit': a window
 * parallel to the belt above the flour, AOI = angle of the last segment to
 * the vertical.
 */
export function rayTransmission(placement, tm, s = spec) {
  const table = tableFor(s);
  return path => path.length < 6 ? 1 : table[Math.round(2 * incidenceDeg(path, placement, tm))];
}

export function incidenceDeg(path, placement, tm) {
  const [ay, az] = tm.a;
  let dx, dy, dz, ny, nz;
  if (placement === 'exit') {
    const n = path.length;
    dx = path[n - 3] - path[n - 6]; dy = path[n - 2] - path[n - 5]; dz = path[n - 1] - path[n - 4];
    ny = 0; nz = -1;
  } else {
    dx = path[3] - path[0]; dy = path[4] - path[1]; dz = path[5] - path[2];
    ny = path[1] >= 0 ? ay : -ay; nz = az;
  }
  const len = Math.hypot(dx, dy, dz) || 1;
  const c = (dy * ny + dz * nz) / len;
  return Math.acos(Math.max(0, Math.min(1, c))) * 180 / Math.PI;
}

/** Mean transmission over a set of paths (the line hits) for a placement. */
export function meanTransmission(paths, placement, tm, s = spec) {
  const f = rayTransmission(placement, tm, s);
  let sum = 0;
  for (const p of paths) sum += f(p);
  return paths.length ? sum / paths.length : 1;
}

/** All catalog UV excitation filters for side-by-side comparison. */
export function alternatives() {
  return FILTER_ORDER.map(type => ({ type }));
}
