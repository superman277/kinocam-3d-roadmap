/**
 * Optical filters of the KinoCam illuminators and cameras (estimates).
 *
 * Excitation filter for the UV head: dielectric (interference) band-pass,
 * 365 nm centre, 40 nm FWHM, ~93 % peak transmission, OD 4 outside the band.
 * Its job is to cut the LED's visible tail (400-650 nm), which would
 * otherwise add to the much weaker flour fluorescence the VIS camera sees.
 * An interference filter shifts its band to shorter wavelengths with the
 * angle of incidence (AOI): lambda(theta) = lambda0 * sqrt(1 - (sin theta / n_eff)^2).
 * The LED (NVSU233B, 365 nm, ~9 nm FWHM) is Lambertian, so a filter right on
 * the LEDs sees every angle up to 90 deg. Transmission per ray integrates the
 * LED spectrum through the shifted band.
 */
export const EXCITATION_BP = Object.freeze({
  cwl: 365, fwhm: 40, tMax: .93, edge: 1.6, nEff: 1.85, od: 4,
  label: '365 nm band-pass, 40 nm FWHM, dielectric (OD 4 at 400-650 nm)',
});
export const NIR_LONGPASS = Object.freeze({
  edge: 700, label: '700 nm long-pass in front of the NIR objective (M27 × 0.5 filter thread)',
});
const LED = {peak: 365, fwhm: 9};

/** Transmission of the LED spectrum through the band-pass at AOI theta (rad). */
export function bandpassT(theta, f = EXCITATION_BP, led = LED) {
  const s = Math.sin(Math.min(Math.PI / 2, Math.abs(theta))) / f.nEff;
  const shift = f.cwl * (Math.sqrt(1 - s * s) - 1);              // nm, negative
  const lo = f.cwl - f.fwhm / 2 + shift, hi = f.cwl + f.fwhm / 2 + shift;
  const sig = led.fwhm / 2.3548;
  let num = 0, den = 0;
  for (let l = led.peak - 4 * sig; l <= led.peak + 4 * sig; l += .25) {
    const sp = Math.exp(-.5 * ((l - led.peak) / sig) ** 2);
    const t = f.tMax / ((1 + Math.exp(-(l - lo) / f.edge)) * (1 + Math.exp(-(hi - l) / f.edge)));
    num += sp * t; den += sp;
  }
  return num / den;
}

// Tabulated for speed (0..90 deg, 0.5 deg steps).
const TABLE = Float32Array.from({length: 181}, (_, i) => bandpassT(i * .5 * Math.PI / 180));
export const bandpassTable = deg => TABLE[Math.max(0, Math.min(180, Math.round(Math.abs(deg) * 2)))];

/** Half-transmission acceptance angle of the band-pass (deg). */
export function acceptanceDeg() {
  const t0 = TABLE[0];
  for (let i = 0; i < TABLE.length; i++) if (TABLE[i] < t0 / 2) return i * .5;
  return 90;
}

/**
 * Per-path transmission. Paths are [X, Y, Z, ...] mm (KinoCam frame), from
 * the LED face to the flour. placement 'led': a cover window parallel to the
 * board, AOI = angle of the first segment to the LED axis. 'exit': a window
 * parallel to the belt above the flour, AOI = angle of the last segment to
 * the vertical.
 */
export function rayTransmission(placement, tm) {
  const [ay, az] = tm.a;                   // row A axis (Y, Z), row B is mirrored in Y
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
    return bandpassTable(Math.acos(Math.max(-1, Math.min(1, c))) * 180 / Math.PI);
  };
}

/** Mean transmission over a set of paths (the hit rays) for a placement. */
export function meanTransmission(paths, placement, tm) {
  const f = rayTransmission(placement, tm);
  let s = 0;
  for (const p of paths) s += f(p);
  return paths.length ? s / paths.length : 1;
}
