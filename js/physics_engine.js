/**
 * KinoCam push-broom engine. No I/O, DOM, timers or dependencies.
 * Inputs and readouts use mm, mm/s, ms and fps. Pass REAL seconds to advanceSim.
 *
 *   const sim = new ConveyorSimulation({speed_mm_s: 30, exp_ms: 10, phase: 2});
 *   const state = sim.advanceSim(1 / 60);
 *   sim.setParams({height_mm: 283, belt_width_mm: 50});
 *   sim.fitRulerToDy(); sim.setAnimated(false);
 *
 * snapshot() includes computeMetrics(), current exposure, finalized slices
 * (oldest first), and viewer (Daheng schematic coordinates, suffix _w).
 * Use y0_mm..y1_mm along +Y from each station. Divide mm by 1000 for Three.js.
 * The schematic has minimum visible widths and an anti-aliasing speed cap.
 * shutter_open and sweep_w match the display. exposure_open and sweep_mm
 * describe the live exposure even when the preview holds the shutter open.
 * Its high-rate preview repeats strips. Physical pitch and UV timing always
 * come from the line period, never from that visual repetition.
 * Locked constants are checked against config/optics_spec.json by test_physics.py.
 */
export const SLOWMO = 0.20;
export const RULER_PRESETS_MM = Object.freeze([2, 5, 20, 50, 200, 500]);
export const BELT_WIDTHS_MM = Object.freeze([40, 50]);
export const OPTICS = Object.freeze({
  slit_length_mm: 3, slit_width_mm: 0.050, focal_length_mm: 16,
  f_number: 4, grating_diameter_mm: 5, min_height_mm: 200, max_height_mm: 400,
});
export const DEFAULTS = Object.freeze({
  speed_mm_s: 30, exp_ms: 10, cam_max_fps: 100, height_mm: 230,
  belt_width_mm: 40, ruler_mm: 20, phase: 1,
});
export const UV_CHANNELS = Object.freeze([
  { wavelength_nm: 365, color: '#7C3AED' },
  { wavelength_nm: 375, color: '#8B5CF6' },
  { wavelength_nm: 385, color: '#6366F1' },
  { wavelength_nm: 395, color: '#4F46E5' },
].map(Object.freeze));
export const NIR_NM = 980;
export const SLIDERS = Object.freeze({
  speed_mm_s: Object.freeze([0.5, 2000]),
  exp_ms: Object.freeze([0.05, 500]),
});
export const SLIDER_STEPS = 1000;
const LENGTH = 11.4, ACTIVE = 9.6, RADIUS = 0.34, RIB = 0.95;
const END = LENGTH / 2 - 0.06, HISTORY = 28;

// The relay images the long axis of the entrance slit onto the spatial columns.
// These six *operating crops* are manufacturer calculator results (2026-12-16):
// USB 3.0, packed 12-bit, 960 columns, no binning, auto depth, 50 µs exposure.
// The row count along dispersion must be confirmed by spectral calibration.
export const SLIT_PITCH_UM = 2 / (16 / 25);
export const LINE_PX = Math.round(3 * 1000 / SLIT_PITCH_UM);
export const CROP_FPS = Object.freeze({512:137.31, 768:137.31, 1024:114.14, 1080:108.79, 1536:78.72, 2048:60.08});
export const DEFAULT_ROWS = 1080;
export function acquisition(expMs, rows = DEFAULT_ROWS, userCap = 0) {
  const readout = CROP_FPS[rows];
  if (!readout || !(expMs > 0) || !Number.isFinite(expMs)) throw new RangeError('Invalid acquisition settings');
  // Overlapped exposures. The observed exposure overhead is about 0.50 ms.
  // Keep the calculator's rounded results at the checked exposure settings.
  const reference = {10:95.23, 20:48.79, 50:19.81, 100:9.95};
  const ceiling = Math.min(readout, reference[expMs] ?? 1000 / (expMs + .5));
  return {spectral_rows:+rows, readout_fps:readout, crop_fps:ceiling,
    cam_max_fps:Math.min(ceiling, userCap > 0 ? userCap : Infinity)};
}
const clamp = (x, lo, hi) => Math.min(hi, Math.max(x, lo));
function finite(x, name) {
  if (!Number.isFinite(x)) throw new TypeError(name + ' must be a finite number');
  return x;
}

// Logarithmic slider helpers use the calculator's 1000 steps and ties-to-even.
export function toSlider(value, lo, hi) {
  const x = SLIDER_STEPS * Math.log(clamp(value, lo, hi) / lo) / Math.log(hi / lo);
  const a = Math.floor(x);
  return x - a === 0.5 ? a + (a % 2) : Math.round(x);
}
export function fromSlider(pos, lo, hi) {
  return lo * (hi / lo) ** (pos / SLIDER_STEPS);
}

/** Physical ruler span. The fitted 1/2/5 decade may be outside the preset list. */
export function fitRulerToDy(dy_mm) {
  const target = Math.max(5 * finite(dy_mm, 'dy_mm'), 2);
  const mag = 10 ** Math.floor(Math.log10(target));
  return [1, 2, 5, 10].find(m => m * mag >= target) * mag;
}

export function rulerTicks(ruler_mm) {
  if (finite(ruler_mm, 'ruler_mm') <= 0) throw new RangeError('Expected positive ruler');
  const mag = 10 ** Math.floor(Math.log10(ruler_mm / 8));
  const step = [1, 2, 2.5, 5, 10].find(m => ruler_mm / (m * mag) <= 8) * mag;
  const start = Math.ceil(-ruler_mm / 2 / step) * step;
  const count = Math.floor((ruler_mm / 2 - start) / step + 1e-9) + 1;
  return Array.from({length: count}, (_, i) => start + i * step);
}

/** Lowest gantry height (mm) whose slit footprint covers the whole belt width. */
export function heightForFullWidth(belt_width_mm) {
  const o = OPTICS;
  const exact = o.focal_length_mm * (1 + belt_width_mm / o.slit_length_mm);
  return Math.min(o.max_height_mm, Math.max(o.min_height_mm, Math.ceil(exact)));
}

export function projectSlit(height_mm = DEFAULTS.height_mm, belt_width_mm = DEFAULTS.belt_width_mm) {
  const o = OPTICS;
  if (finite(height_mm, 'height_mm') < o.min_height_mm || height_mm > o.max_height_mm)
    throw new RangeError('height_mm outside gantry travel');
  if (!BELT_WIDTHS_MM.includes(belt_width_mm)) throw new RangeError('Unsupported belt width');
  const demagnification = (height_mm - o.focal_length_mm) / o.focal_length_mm;
  const fov_x_mm = o.slit_length_mm * demagnification;
  const dy_slit_mm = o.slit_width_mm * demagnification;
  const belt_coverage_ratio = fov_x_mm / belt_width_mm;
  const cone_half_angle_rad = Math.atan(1 / (2 * o.f_number));
  return {
    height_mm, belt_width_mm, demagnification, fov_x_mm, dy_slit_mm,
    belt_coverage_ratio, belt_coverage_pct: 100 * belt_coverage_ratio,
    x_min_mm: -fov_x_mm / 2, x_max_mm: fov_x_mm / 2,
    entrance_pupil_diameter_mm: o.focal_length_mm / o.f_number,
    cone_half_angle_rad, cone_half_angle_deg: cone_half_angle_rad * 180 / Math.PI,
  };
}

function params(values, base = DEFAULTS) {
  const p = {};
  for (const key of Object.keys(DEFAULTS)) {
    p[key] = finite(values[key] ?? base[key], key);
  }
  p.speed_mm_s = Math.max(0.01, p.speed_mm_s);
  p.exp_ms = Math.max(0.01, p.exp_ms);
  p.cam_max_fps = Math.max(0, p.cam_max_fps);
  if (p.ruler_mm <= 0 || Math.abs(p.ruler_mm - base.ruler_mm) <= 1e-6) p.ruler_mm = base.ruler_mm;
  if (p.phase !== 1 && p.phase !== 2) throw new RangeError('phase must be 1 or 2');
  return p;
}

export function computeMetrics(values = {}) {
  const p = params(values);
  const projection = projectSlit(p.height_mm, p.belt_width_mm);
  const t_exp_s = p.exp_ms / 1000;
  const dy_mm = p.speed_mm_s * t_exp_s;
  const req_fps = 1000 / p.exp_ms;
  const limited = p.cam_max_fps > 0 && req_fps > p.cam_max_fps * 1.02;
  const period_s = p.cam_max_fps > 0 ? Math.max(t_exp_s, 1 / p.cam_max_fps) : t_exp_s;
  const step_mm = p.speed_mm_s * period_s;
  return {
    ...p, ...projection, t_exp_s, dy_mm, dy_eff_mm: projection.dy_slit_mm + dy_mm,
    req_fps, limited, period_s, step_mm, gap_mm: Math.max(0, step_mm - dy_mm),
    dx_mm: projection.fov_x_mm / LINE_PX, slit_dx_um: SLIT_PITCH_UM, spatial_px: LINE_PX,
    unsampled_mm: Math.max(0, step_mm - dy_mm - projection.dy_slit_mm),
    high_fps: SLOWMO / Math.max(period_s, 1e-6) > 10,
    cycle_pitch_mm: p.phase === 2 ? UV_CHANNELS.length * step_mm : null,
    inter_wavelength_shift_mm: p.phase === 2 ? step_mm : null,
    nir_nm: NIR_NM,
  };
}

/** Index zero is the first open VIS exposure. Negative indices seed preceding scans. */
export function uvForFrame(frame_index, phase = 1) {
  const n = UV_CHANNELS.length;
  const index = phase === 2 ? ((frame_index % n) + n) % n : 0;
  return { frame_index, uv_index: index, ...UV_CHANNELS[index] };
}

function gaps(slices, start, limit, tolerance, y0, y1) {
  const intervals = [];
  if (!limit) return intervals;
  for (const s of slices) {
    if (s[y0] > start + tolerance) intervals.push({[y0]: start, [y1]: s[y0], color: '#FF5F5F'});
    start = Math.max(start, s[y1]);
  }
  return intervals;
}

// Geometry from ConveyorSchematic3D.paintEvent. The preview coalesces fast
// exposures and omits sub-pixel gaps even if the physical gap is nonzero.
function schematic(m, sim, slices, exposureOpen) {
  const wu = ACTIVE / Math.max(m.ruler_mm, 0.1);
  const belt_wu = sim.belt_mm * wu;
  const shutter_open = m.high_fps || exposureOpen;
  const dy_w = clamp(m.dy_mm * wu, 0.05, LENGTH * 0.48);
  const pitch = m.limited ? m.speed_mm_s / m.cam_max_fps : m.dy_mm;
  const step_w = clamp(pitch * wu, dy_w, LENGTH * 0.65);
  const elapsed = (sim.belt_mm - sim.exp_lead_mm) * wu;
  const active = !shutter_open ? 0 : m.high_fps ? dy_w : clamp(elapsed, 0, dy_w);
  const sweep_w = shutter_open ? Math.max(0.04, active) : 0;
  const drawn = [];
  function draw(y0, y1, tag) {
    if (y1 <= 0 || y0 >= END) return;
    drawn.push({ ...tag, y0_w: Math.max(0, y0), y1_w: Math.min(END, y1),
      fade: Math.max(0.24, 1 - Math.max(0, y0) / END * 0.70) });
  }
  if (m.high_fps) {
    const offset = belt_wu % Math.max(step_w, 0.06);
    const latest = sim.frame_index - (exposureOpen ? 1 : 0);
    for (let k = 0; k < 14; k++) {
      const y = offset + k * step_w;
      if (y >= END) break;
      draw(y, y + dy_w, uvForFrame(latest - k, m.phase));
    }
  } else {
    for (const s of slices) draw(s.y0_mm * wu, s.y1_mm * wu, s);
    drawn.sort((a, b) => a.y0_w - b.y0_w);
  }
  return {
    wu_per_mm: wu, belt_wu, dy_w, step_w, shutter_open, sweep_w,
    rib_offset_w: belt_wu % RIB, chevron_offset_w: belt_wu % 2.28,
    spoke_rad: -sim.roller_rad, ticks_mm: rulerTicks(Math.max(m.ruler_mm, 0.1)),
    slices: drawn, gaps: gaps(drawn, active, m.limited, 0.03, 'y0_w', 'y1_w'),
  };
}

export class ConveyorSimulation {
  static SLOWMO = SLOWMO;

  constructor(options = {}) {
    this.animated = true;
    // The WebGL view retains two history windows. The reference schematic
    // and external users keep the original 28-slice window.
    this.windows = options.extendedHistory ? 2 : 1;
    this.acquisition = options.usb ? acquisition(options.exp_ms ?? DEFAULTS.exp_ms, options.spectral_rows) : null;
    this.metrics = Object.freeze({...computeMetrics({...options, ...this.acquisition}), ...this.acquisition});
    this.reset();
  }

  reset() {
    this.belt_mm = this.roller_rad = this.cycle_t = this.exp_lead_mm = 0;
    this.frame_index = 0;
    this._slices = [];
    this._fast = [];
    this._fastLead = this._fastTime = 0;
    if (!this.metrics.high_fps) this._seed();
  }

  setAnimated(on) { this.animated = Boolean(on); }
  get active_uv_nm() { return uvForFrame(this.frame_index, this.metrics.phase).wavelength_nm; }

  _slice(lead_mm, trail_mm, index) {
    return { lead_mm, trail_mm, ...uvForFrame(index, this.metrics.phase) };
  }

  _seed() {
    const {dy_mm, step_mm, ruler_mm} = this.metrics;
    this._slices = [];
    if (step_mm <= 1e-6 || dy_mm <= 1e-6) return;
    for (let k = 1; k * step_mm < ruler_mm * 0.62 * this.windows && k <= 12 * this.windows; k++) {
      const trail = this.exp_lead_mm - (k * step_mm - dy_mm);
      this._slices.push(this._slice(trail - dy_mm, trail, this.frame_index - k));
    }
    this._slices.reverse();
  }

  /** Partial live edits preserve belt travel. Switching phase starts at 365 nm. */
  setParams(patch) {
    const prev = this.metrics;
    const p = params(patch, prev);
    if (this.acquisition) {
      this.acquisition = acquisition(p.exp_ms, patch.spectral_rows ?? prev.spectral_rows,
        patch.requested_fps ?? prev.requested_fps ?? 0);
      this.acquisition.requested_fps = patch.requested_fps ?? prev.requested_fps ?? 0;
      p.cam_max_fps = this.acquisition.cam_max_fps;
    }
    const m = Object.freeze({...computeMetrics(p), ...this.acquisition});
    this.metrics = m;
    const {period_s, t_exp_s, speed_mm_s, dy_mm, high_fps} = m;
    if (prev.phase !== m.phase) {
      this.frame_index = this.cycle_t = this._fastTime = 0;
      this.exp_lead_mm = this._fastLead = this.belt_mm;
      this._fast = [];
      this._slices = [];
      if (!high_fps) this._seed();
    } else if (m.ruler_mm !== prev.ruler_mm || (prev.high_fps && !high_fps) ||
               (!high_fps && !this._slices.length && this.belt_mm === 0)) {
      this.cycle_t = Math.min(this.cycle_t, period_s) % Math.max(period_s, 1e-5);
      this.exp_lead_mm = this.belt_mm - speed_mm_s * Math.min(this.cycle_t, t_exp_s);
      if (!high_fps) this._seed();
    } else {
      if (this.cycle_t > period_s) this.cycle_t %= Math.max(period_s, 1e-5);
      this.exp_lead_mm = clamp(this.exp_lead_mm, this.belt_mm - dy_mm, this.belt_mm);
    }
    if (prev.high_fps !== high_fps) this._fast = [];
    if (high_fps && (!prev.high_fps || prev.exp_ms !== m.exp_ms ||
                    prev.cam_max_fps !== m.cam_max_fps || prev.ruler_mm !== m.ruler_mm)) {
      this._fastTime = period_s - this.cycle_t < 1e-14 ? 0 : this.cycle_t;
      this._fastLead = this.belt_mm - speed_mm_s * Math.min(this._fastTime, t_exp_s);
    }
    return m;
  }

  fitRulerToDy() {
    const ruler_mm = fitRulerToDy(this.metrics.dy_mm);
    this.metrics = Object.freeze({...this.metrics, ruler_mm});
    // Changing only the drawing scale must not restart an acquisition.
    if (this.acquisition) return ruler_mm;
    this.exp_lead_mm = this._fastLead = this.belt_mm;
    this.cycle_t = this._fastTime = 0;
    this._fast = [];
    this._seed();
    return ruler_mm;
  }

  // Low-rate branch: close the current strip before traversing the dead time.
  _advanceSlow(dt, d, maxTravel) {
    const {t_exp_s, period_s} = this.metrics;
    let rem = dt, belt = this.belt_mm - d;
    const v = d / Math.max(dt, 1e-9);
    for (let guard = 0; rem > 1e-9 && guard < 12; guard++) {
      const toClose = t_exp_s - this.cycle_t;
      const toEnd = period_s - this.cycle_t;
      if (this.cycle_t < t_exp_s && rem >= toClose) {
        belt += v * toClose;
        if (belt > this.exp_lead_mm + 1e-6)
          this._slices.push(this._slice(this.exp_lead_mm, belt, this.frame_index));
        this.cycle_t = t_exp_s;
        rem -= toClose;
        if (period_s <= t_exp_s + 1e-9) {
          this.cycle_t = 0;
          this.exp_lead_mm = belt;
          this.frame_index++;
        }
      } else if (rem >= toEnd) {
        belt += v * toEnd;
        this.cycle_t = 0;
        this.exp_lead_mm = belt;
        rem -= toEnd;
        this.frame_index++;
      } else {
        this.cycle_t += rem;
        break;
      }
    }
    this._slices = this._slices.filter(s => this.belt_mm - s.trail_mm <= maxTravel).slice(-HISTORY * this.windows);
  }

  // Daheng uses a modulo preview above 10 displayed cycles/s. Keep a separate
  // bounded history of true UV captures, even when one tick skips many lines.
  _advanceFast(dt, d, maxTravel) {
    const {period_s, t_exp_s} = this.metrics;
    const period = Math.max(period_s, 1e-6);
    this.cycle_t = (this.cycle_t + dt) % period;
    // Keep Daheng's raw modulo above for exact display parity. For UV timing,
    // a remainder one rounding error below a boundary belongs to the new line
    // (e.g. 0.03 % 0.01 is almost 0.01 instead of zero).
    const prev = this._fastTime;
    const total = prev + dt;
    const starts = Math.floor((total + 1e-14) / period);
    this._fastTime = Math.max(0, total - starts * period);
    if (t_exp_s < period && Math.abs(this._fastTime - t_exp_s) < 1e-14)
      this._fastTime = t_exp_s;
    const v = dt > 0 ? d / dt : 0;
    const origin = this.belt_mm - d - prev * v;
    const first = prev < t_exp_s ? 0 : 1;
    const last = starts - (this._fastTime < t_exp_s ? 1 : 0);
    for (let k = Math.max(first, last - HISTORY * this.windows + 1); k <= last; k++) {
      const a = k === 0 ? this._fastLead : origin + k * period * v;
      const b = origin + (k * period + t_exp_s) * v;
      if (b > a) this._fast.push(this._slice(a, b, this.frame_index + k));
    }
    if (starts) this._fastLead = this.belt_mm - this._fastTime * v;
    this.frame_index += starts;
    this._fast = this._fast.filter(s => this.belt_mm - s.trail_mm <= maxTravel).slice(-HISTORY * this.windows);
    this.exp_lead_mm = this.belt_mm;
    this._slices = [];
  }

  /** Direct equivalent of advance_sim(dt_real), with pause respected. */
  advanceSim(dt_real, physicalTravel = false) {
    if (!this.animated) return this.snapshot();
    const dt = clamp(finite(dt_real, 'dt_real'), 0, 0.15);
    const m = this.metrics;
    const wu = ACTIVE / Math.max(m.ruler_mm, 1e-6);
    const cap = (0.42 * RIB * 30) / Math.max(wu, 1e-6);
    // Only the schematic has a screen-space rib aliasing limit. In the 3D
    // rig a change of ruler must never change physical displacement.
    const d = Math.min(m.speed_mm_s * SLOWMO, physicalTravel ? Infinity : cap) * dt;
    this.belt_mm += d;
    this.roller_rad = (this.roller_rad + d * wu / RADIUS) % (2 * Math.PI);
    const maxTravel = this.windows * (LENGTH / 2 + 0.5) / Math.max(wu, 1e-6);
    if (m.high_fps) this._advanceFast(dt * SLOWMO, d, maxTravel);
    else this._advanceSlow(dt * SLOWMO, d, maxTravel);
    return this.snapshot();
  }

  // Match the reference timer for the schematic. Real travel uses bounded
  // substeps to preserve distance across slow display frames.
  step(dt_real, physicalTravel = false) {
    if (!physicalTravel) return this.advanceSim(Math.min(.1, dt_real));
    let left = Math.min(1, Math.max(0, dt_real)), out;
    do { const d = Math.min(0.1, left); out = this.advanceSim(d, physicalTravel); left -= d; } while (left > 1e-9);
    return out;
  }

  snapshot() {
    const m = this.metrics;
    const exposure_open = (m.high_fps ? this._fastTime : this.cycle_t) < m.t_exp_s;
    const lead = m.high_fps ? this._fastLead : this.exp_lead_mm;
    const sweep_mm = exposure_open ? clamp(this.belt_mm - lead, 0, m.dy_mm) : 0;
    const slices = (m.high_fps ? this._fast : this._slices).map(s => ({
      ...s, y0_mm: Math.max(0, this.belt_mm - s.trail_mm), y1_mm: this.belt_mm - s.lead_mm,
    }));
    const viewer = schematic(m, this, slices, exposure_open);
    const uv = uvForFrame(this.frame_index, m.phase);
    return {
      ...m, animated: this.animated, belt_mm: this.belt_mm, roller_rad: this.roller_rad,
      cycle_t: this.cycle_t, exp_lead_mm: this.exp_lead_mm, frame_index: this.frame_index,
      active_uv_nm: uv.wavelength_nm, active_uv_color: uv.color, exposure_open,
      shutter_open: viewer.shutter_open, sweep_w: viewer.sweep_w, sweep_mm, slices,
      gaps: gaps(slices.slice().reverse(), sweep_mm, m.limited, 1e-9, 'y0_mm', 'y1_mm'),
      viewer,
    };
  }
}

