/**
 * Optical filters of the KinoCam illuminators and cameras (estimates).
 *
 * Excitation filter for the UV head. Its job is to cut the LED's visible tail
 * (400-650 nm), which would otherwise add to the much weaker flour
 * fluorescence the VIS camera sees. Three kinds can be compared:
 *  - dielectric band-pass (default: 365 nm centre, 40 nm FWHM, 80 % at 0 deg),
 *  - dielectric short-pass (edge 405 nm at 0 deg),
 *  - absorptive coloured glass (UG-type), no band shift with angle.
 * An interference coating shifts its spectrum to shorter wavelengths with the
 * angle of incidence (AOI): lambda(theta) = lambda0 * sqrt(1 - (sin theta / n_eff)^2).
 * The LED (NVSU233B, 365 nm, ~9 nm FWHM) is Lambertian, so a filter right on
 * the LEDs sees every angle up to 90 deg. Transmission per ray integrates the
 * LED spectrum through the filter at that ray's own AOI. The value entered
 * as "T at 0 deg" is the datasheet transmission at 365 nm, normal incidence.
 */
export const FILTER_TYPES = Object.freeze({
  bandpass: 'Dielectric band-pass',
  shortpass: 'Dielectric short-pass',
  glass: 'Coloured glass (absorptive, UG-type)',
});
const DEFAULT_SPEC = Object.freeze({type: 'bandpass', t0: .80, cwl: 365, fwhm: 40, spEdge: 405, edge: 1.6, nEff: 1.85, glassN: 1.52});
export const NIR_LONGPASS = Object.freeze({
  edge: 700, label: '700 nm long-pass in front of the NIR objective (M27 × 0.5 filter thread)',
});
const LED = {peak: 365, fwhm: 9};

let spec = {...DEFAULT_SPEC};
const tables = new Map();

export const getFilterSpec = () => ({...spec});
export const specKey = (s = spec) => [s.type, s.t0, s.cwl, s.fwhm, s.spEdge, s.nEff].join('|');
/** Change the filter (partial spec); returns the new spec. */
export function setFilterSpec(patch = {}) {
  const next = {...spec, ...patch};
  next.t0 = Math.min(1, Math.max(.01, Number(next.t0) || DEFAULT_SPEC.t0));
  next.fwhm = Math.min(120, Math.max(5, Number(next.fwhm) || DEFAULT_SPEC.fwhm));
  next.cwl = Math.min(400, Math.max(330, Number(next.cwl) || DEFAULT_SPEC.cwl));
  next.spEdge = Math.min(450, Math.max(375, Number(next.spEdge) || DEFAULT_SPEC.spEdge));
  if (!FILTER_TYPES[next.type]) next.type = DEFAULT_SPEC.type;
  spec = next;
  return getFilterSpec();
}
export function filterLabel(s = spec) {
  const t = `${Math.round(100 * s.t0)} % at 365 nm, 0°`;
  if (s.type === 'shortpass') return `${s.spEdge} nm short-pass, dielectric · ${t}`;
  if (s.type === 'glass') return `UG-type coloured glass, absorptive · ${t}`;
  return `${s.cwl} nm band-pass, ${s.fwhm} nm FWHM, dielectric · ${t}`;
}

/** Shape of the filter at wavelength l (nm) for AOI theta (rad), before scaling to t0. */
function shape(l, theta, s) {
  if (s.type === 'glass') {
    // Absorptive: no shift. Longer path in the glass at an angle (Beer-Lambert).
    const sg = Math.sin(Math.min(Math.PI / 2, Math.abs(theta))) / s.glassN;
    return Math.pow(s.t0, 1 / Math.sqrt(1 - sg * sg) - 1);   // relative to 0 deg
  }
  const si = Math.sin(Math.min(Math.PI / 2, Math.abs(theta))) / s.nEff;
  const k = Math.sqrt(1 - si * si);                            // blue shift factor
  if (s.type === 'shortpass') return 1 / (1 + Math.exp((l - s.spEdge * k) / s.edge));
  const lo = (s.cwl - s.fwhm / 2) * k, hi = (s.cwl + s.fwhm / 2) * k;
  return 1 / ((1 + Math.exp(-(l - lo) / s.edge)) * (1 + Math.exp(-(hi - l) / s.edge)));
}
function ledAverage(theta, s) {
  const sig = LED.fwhm / 2.3548;
  let num = 0, den = 0;
  for (let l = LED.peak - 4 * sig; l <= LED.peak + 4 * sig; l += .25) {
    const sp = Math.exp(-.5 * ((l - LED.peak) / sig) ** 2);
    num += sp * shape(l, theta, s); den += sp;
  }
  return num / den;
}
/** Transmission of the LED spectrum at AOI theta (rad); exactly t0 at 0 deg. */
export function filterT(theta, s = spec) {
  return Math.min(1, s.t0 * ledAverage(theta, s) / Math.max(1e-9, ledAverage(0, s)));
}
/** Tabulated for speed (0..90 deg, 0.5 deg steps), one table per spec. */
function tableFor(s = spec) {
  const key = specKey(s);
  if (!tables.has(key)) tables.set(key, Float32Array.from({length: 181}, (_, i) => filterT(i * .5 * Math.PI / 180, s)));
  return tables.get(key);
}
export const bandpassTable = (deg, s = spec) => tableFor(s)[Math.max(0, Math.min(180, Math.round(Math.abs(deg) * 2)))];

/** Half-transmission acceptance angle (deg). */
export function acceptanceDeg(s = spec) {
  const t = tableFor(s);
  for (let i = 0; i < t.length; i++) if (t[i] < t[0] / 2) return i * .5;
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
  const [ay, az] = tm.a;                   // row A axis (Y, Z), row B is mirrored in Y
  const table = tableFor(s);
  return path => {
    if (path.length < 6) return 1;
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
    return table[Math.max(0, Math.min(180, Math.round(Math.acos(Math.max(-1, Math.min(1, c))) * 360 / Math.PI)))];
  };
}

/** Mean transmission over a set of paths (the line hits) for a placement. */
export function meanTransmission(paths, placement, tm, s = spec) {
  const f = rayTransmission(placement, tm, s);
  let sum = 0;
  for (const p of paths) sum += f(p);
  return paths.length ? sum / paths.length : 1;
}

/** The three filter kinds, same t0, for a side-by-side comparison. */
export function alternatives(s = spec) {
  return [{...s, type: 'bandpass'}, {...s, type: 'shortpass'}, {...s, type: 'glass'}];
}
