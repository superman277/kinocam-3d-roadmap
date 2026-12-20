/**
 * KinoCam UV head (Nichia NVSU233B bars, sealed cartridge + clamp frame).
 *
 * One design state shared by every tab: the Design tab edits it, the Lighting
 * Lab shows its rays and belt map, the Thermal tab its warm-up, the Explode
 * menu its assembly. Calculations run in uv_worker.js (trace + rod_heat.js)
 * with a progress bar and a time estimate; results are cached per design.
 */
import {OPTICS, opticById, headDefaults, prepareHead, envelope, profiles, CLEAR} from './uv_optics.js';
import {buildUvHead, STEPS} from './uv_model.js';

// Tilt, aim and gap from a constrained search on the new head (2^13 → 2^18 rays,
// camera cone clear, metal 3.5 mm and glass 7.5 mm above the mean flour plane).
export const TUNED = {
  rod8: {deg: 37, L: 26.5, g: 2.95}, ellipse: {deg: 33, L: 54.5}, facet8: {deg: 32.5, L: 38.5},
  lj4918: {deg: 36, L: 26.5, g: 7.85}, rod4: {deg: 36.5, L: 26, g: 2.75}, bare: {deg: 36, L: 26.5},
};
// Keys that change the 3D model (the others only change the numbers).
const GEOMETRY = ['optic', 'deg', 'L', 'g', 'b', 'trim', 't', 'face', 'n', 'layout', 'span', 'depth', 'base', 'height', 'fins', 'thick', 'inset'];
const SHARED = ['n', 'I', 'Ta', 't', 'tau', 'layout', 'sink', 'span', 'depth', 'base', 'height', 'fins', 'thick', 'inset', 'R', 'rays', 'rjs', 'rb', 'Rm', 'trim'];
const PER = ['deg', 'L', 'g', 'b'];
const QUICK = 15;
const SINK_AREA_KEYS = ['span', 'depth', 'base', 'height', 'fins', 'thick'];
/** Wetted area of a plate-fin extrusion (mm²): fin faces, fin tips, base between fins, base ends. */
export const sinkArea = s => 2 * s.fins * s.depth * s.height + s.fins * s.thick * s.depth + (s.span - s.fins * s.thick) * s.depth
  + 2 * s.span * (s.base + s.height) * .25;
const fmtS = ms => ms < 950 ? '<1 s' : ms < 60000 ? (ms / 1000).toFixed(ms < 9500 ? 1 : 0) + ' s' : Math.floor(ms / 60000) + ' min ' + Math.round(ms % 60000 / 1000) + ' s';

export function createUvHead({getSceneView, onChange} = {}) {
  const shared = {};
  for (const k of SHARED) shared[k] = headDefaults[k];
  shared.sink = 'cut';
  const per = Object.fromEntries(OPTICS.map(o => [o.id, {...o.p, ...TUNED[o.id]}]));
  const state = {optic: 'rod8', result: null, key: '', busy: false, progress: 0, phase: '', error: '', eta: null,
    started: 0, lastRate: null, explode: 0, heat: false, presets: new Map(), model: null, modelKey: '', sinkOn: true, autoR: true};
  const cache = new Map();
  const listeners = new Set(onChange ? [onChange] : []);
  const emit = what => { for (const f of listeners) try { f(what, api); } catch (e) { console.warn('KinoCam UV head', e); } };

  const params = (optic = state.optic) => ({...shared, ...per[optic], optic});
  const keyOf = p => JSON.stringify(p);
  function prepared(optic = state.optic) {
    try { return prepareHead(params(optic)); } catch { return null; }
  }

  /* ---------------- calculation ---------------- */
  let worker = null, ticket = 0, timer = 0;
  function cancel() { clearTimeout(timer); worker?.terminate(); worker = null; }
  function schedule(delay = 260) {
    cancel();
    const p = params(), key = keyOf(p);
    try { prepareHead(p); } catch (e) {
      state.error = e.message; state.busy = false; emit('error'); renderProgress(); return;
    }
    state.error = '';
    if (cache.has(key)) { accept(cache.get(key), key); return; }
    state.busy = true; state.progress = 0; state.phase = 'Queued'; state.started = performance.now();
    state.eta = estimate(p);
    renderProgress(); emit('busy');
    const my = ++ticket;
    timer = setTimeout(() => {
      worker = new Worker(new URL('./uv_worker.js?v=uv2', import.meta.url), {type: 'module'});
      worker.onmessage = ({data}) => {
        if (my !== ticket) return;
        if (data.progress != null) {
          state.progress = data.progress; state.phase = data.phase;
          const el = data.elapsed;
          // Remaining time: measured pace once 5 % is done, else the last run's pace.
          state.eta = data.progress > .05 ? el * (1 - data.progress) / data.progress : Math.max(0, (estimate(p) ?? 0) - el);
          renderProgress();
          return;
        }
        worker.terminate(); worker = null;
        if (data.error) { state.busy = false; state.error = data.error; renderProgress(); emit('error'); return; }
        const r = data.result;
        state.lastRate = {msPerRay: r.timing.total / (r.timing.rays + r.timing.quick), at: Date.now()};
        cache.set(key, r);
        while (cache.size > 10) cache.delete(cache.keys().next().value);
        accept(r, key);
      };
      worker.onerror = e => { if (my !== ticket) return; state.busy = false; state.error = e.message || 'Calculation worker failed to load.'; renderProgress(); emit('error'); };
      worker.postMessage({id: my, main: p, others: OPTICS.filter(o => o.id !== p.optic).map(o => params(o.id)), quickRays: QUICK});
    }, delay);
  }
  function estimate(p) {
    const rays = 2 ** p.rays + 5 * 2 ** QUICK;
    return state.lastRate ? rays * state.lastRate.msPerRay : rays * .0016 + 900;
  }
  function accept(r, key) {
    state.result = r; state.key = key; state.busy = false; state.progress = 1;
    state.phase = 'Calculated in ' + fmtS(r.timing.total) + ' · ' + r.timing.rays.toLocaleString('en-US') + ' rays';
    state.presets.clear();
    renderProgress();
    if (state.heat) state.model?.heatMode(true, r);
    emit('result');
  }

  /* ---------------- progress bar (every [data-uv-progress]) ---------------- */
  function renderProgress() {
    for (const el of document.querySelectorAll('[data-uv-progress]')) {
      if (!el.firstChild) el.innerHTML = '<div class="uvp__top"><span class="uvp__phase"></span><span class="uvp__eta"></span></div><div class="uvp__track"><i></i></div>';
      el.classList.toggle('is-busy', state.busy);
      el.classList.toggle('is-error', Boolean(state.error));
      el.querySelector('.uvp__phase').textContent = state.error ? '⚠ ' + state.error : state.phase || '';
      el.querySelector('.uvp__eta').textContent = state.error ? '' : state.busy
        ? Math.round(100 * state.progress) + ' %' + (state.eta != null ? ' · ≈ ' + fmtS(state.eta) + ' left' : '') : '';
      el.querySelector('.uvp__track i').style.width = (state.busy ? 100 * state.progress : state.error ? 0 : 100).toFixed(1) + '%';
    }
  }

  /* ---------------- 3D model ---------------- */
  async function install(force = false) {
    const view = getSceneView?.();
    if (!view?.swapLEDBar) return false;
    const d = prepared();
    if (!d) return false;
    const key = keyOf(GEOMETRY.map(k => d[k]));
    const current = view.getLedHardware?.('UV')?.bar;
    if (!force && state.model && current === state.model.root && key === state.modelKey) return true;
    const model = buildUvHead(d);
    state.modelKey = key;
    const ok = await view.swapLEDBar('UV', model.root, {liftMm: 0});
    if (!ok) { model.dispose(); return false; }
    state.model = model;
    model.explode(state.explode);
    model.setSinkVisible(state.sinkOn);
    if (state.heat && state.result) model.heatMode(true, state.result);
    const A = d.deg * Math.PI / 180;
    view.setLedOpticalGeometry?.(d.L * Math.cos(A), d.L * Math.sin(A), true);
    view.invalidate?.();
    emit('model');
    return true;
  }

  let raf = 0;
  function installSoon() {
    if (raf) return;
    raf = requestAnimationFrame(() => { raf = 0; install(); });
  }

  /* ---------------- results for the other tabs ---------------- */
  const steady = r => r.hist.at(-1);
  /** UV emitted by one bar at the steady state (W). */
  const barUv = r => steady(r)[8];
  function metricsFor(r, lab, eta, eta40, beltMm, phi) {
    const w = beltMm <= 45 ? 40 : 50, frac = w === 40 ? eta40 : eta;
    const P = 2 * phi * frac, cm2 = w / 10 * .4;   // pair of bars on w × 4 mm
    const along_y_mm = Array.from({length: 64}, (_, i) => -31.5 + i);
    const along = lab.along.map(v => v * phi / .04);
    const inBelt = along_y_mm.map(y => Math.abs(y) < w / 2);
    const vals = along.filter((_, i) => inBelt[i]);
    const across_x_mm = Array.from({length: 96}, (_, i) => -23.75 + .5 * i);
    const across = (w === 40 ? lab.across40 : lab.across50).map(v => v * phi / (.05 * w / 10));
    const peak = Math.max(...across), above = across.map(v => v >= peak / 2);
    const fw = peak > 0 ? above.filter(Boolean).length * .5 : 0;
    return {P_target_W: P, E_mean_W_cm2: P / cm2, E_peak_W_cm2: 0, eta: frac, U_minmax: Math.min(...vals) / Math.max(1e-12, ...vals),
      fwhm_x_mm: fw, across_x_mm, across_E_W_cm2: across, along_y_mm, along_E_W_cm2: along};
  }
  function emapOf(r, phi) {
    const nx = 120, ny = 128, pair = r.lab.pair, v = new Float32Array(nx * ny);
    let vmax = 0;
    for (let i = 0; i < v.length; i++) { v[i] = pair[i] * phi / .0005; vmax = Math.max(vmax, v[i]); }
    let bin = '';
    for (let i = 0; i < v.length; i++) bin += String.fromCharCode(Math.round(255 * v[i] / Math.max(1e-12, vmax)));
    return {e: {nx, ny, x0: -6, x1: 6, y0: -32, y1: 32, vmax_W_cm2: vmax, data: btoa(bin)}, v};
  }
  /** Peak of a lightly smoothed map inside the target box (W/cm²). */
  function peakIn(v, w) {
    const nx = 120, ny = 128, k = [.25, .5, .25];
    let best = 0;
    for (let i = 1; i < nx - 1; i++) {
      const y = -6 + (i + .5) * .1;
      if (Math.abs(y) > 2) continue;
      for (let j = 1; j < ny - 1; j++) {
        const x = -32 + (j + .5) * .5;
        if (Math.abs(x) > w / 2) continue;
        let s = 0;
        for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) s += k[a + 1] * k[b + 1] * v[(i + a) * ny + j + b];
        best = Math.max(best, s);
      }
    }
    return best;
  }
  function unpack(paths) {
    const uniform = [], extra = [];
    let k = 0;
    for (let i = 0; i < paths.lens.length; i++) {
      const p = paths.data.subarray(k, k + paths.lens[i]);
      k += paths.lens[i];
      const f = paths.fate[i];
      if (f === 3) { p.fate = 0; p.extra = true; extra.push(p); } else { p.fate = f; uniform.push(p); }
    }
    return {uniform, hit: [...uniform.filter(p => p.fate === 0), ...extra], miss: uniform.filter(p => p.fate === 1), lost: uniform.filter(p => p.fate === 2)};
  }
  /** A Lighting Lab preset for an optic of the new head (live numbers). */
  function preset(optic = state.optic) {
    const r = state.result;
    if (!r) return null;
    if (state.presets.has(optic)) return state.presets.get(optic);
    const o = opticById(optic), d = prepared(optic);
    if (!d) return null;
    const main = r.d.optic === optic;
    const q = main ? {eta: r.op.eta, eta40: r.op.eta40, env: r.env, lab: r.lab, u50: r.op.u50} : r.rank.find(x => x.optic === optic);
    if (!q || q.error) return null;
    const lab = main ? r.lab : {along: q.along, across50: q.across50, across40: q.across40};
    const env = main ? r.env : q.env, phi = barUv(r), A = d.deg * Math.PI / 180;
    const m50 = metricsFor(r, lab, q.eta, q.eta40, 50, phi), m40 = metricsFor(r, lab, q.eta, q.eta40, 40, phi);
    let emap = null, raySet = null;
    if (main) {
      const em = emapOf(r, phi);
      emap = em.e;
      m50.E_peak_W_cm2 = peakIn(em.v, 50); m40.E_peak_W_cm2 = peakIn(em.v, 40);
      raySet = unpack(r.paths);
    }
    const p = {
      id: 'uv_' + optic, optic, live: true, main, label: o.label, short: o.short, family: o.kind, tag: o.tag || '',
      summary: o.part, camera_view: 'clear', recommended: optic === 'rod8',
      geometry: {led_window_height_mm: d.L * Math.cos(A), clearance_mm: env.metal, tilt_deg: d.deg, window_to_aim_mm: d.L - d.face,
        row_offset_mm: d.L * Math.sin(A), mount_lift_mm: 0, mirror_trim_z_mm: d.trim, n_leds: 2 * d.n,
        keepout: {camera_clear: env.camera >= CLEAR.camera, min_margin_to_16mm_f4_cone_mm: env.camera, min_z_mm: Math.min(env.metal, env.glass),
          min_margin_to_claude_keepout_mm: env.camera}},
      thermal_model: {F1: [d.L * Math.sin(A), d.L * Math.cos(A)], a: [-Math.sin(A), -Math.cos(A)], t: [Math.cos(A), -Math.sin(A)],
        u: [-13, 13], leds_per_row: d.n, led_pitch_mm: 44 / Math.max(1, d.n - 1), material: '6063-T5 cut extrusion, no holes'},
      metrics_uv_50mm: m50, metrics_uv_40mm: m40, emap, raySet, env,
      powers: {barUv: phi, barEl: steady(r)[7], pairUv: 2 * phi, pairEl: 2 * steady(r)[7], tj: steady(r)[5], glass: steady(r)[3]},
    };
    state.presets.set(optic, p);
    return p;
  }
  function rank(beltMm) {
    if (!state.result) return [];
    return OPTICS.map(o => {
      const p = preset(o.id);
      const m = p && (beltMm <= 45 ? p.metrics_uv_40mm : p.metrics_uv_50mm);
      return {o, p, P: m?.P_target_W || 0, eta: m?.eta || 0, clear: p?.env ? p.env.camera >= CLEAR.camera && p.env.metal >= CLEAR.metal - 1e-6 && p.env.glass >= CLEAR.glass - 1e-6 : false};
    }).sort((a, b) => b.P - a.P);
  }

  /** Thermal tab adapter: warm-up curves (0–60 min), a frame per sample, the steady state. */
  function thermalRun() {
    const r = state.result;
    if (!r) return null;
    const rows = r.hist.slice(0, -1), st = steady(r), Ta = r.d.Ta;
    const idx = rows.map((row, i) => [row[0], i]).filter(([t]) => t <= 3600);
    const hmax = row => Math.max(row[1], row[2], row[3], row[10]);
    const times = idx.map(([t]) => t), frames = idx.map(([, i]) => i);
    const tj = frames.map(i => rows[i][5]), tmax = frames.map(i => hmax(rows[i])), tsink = frames.map(i => rows[i][1]);
    const target = Ta + .95 * (st[5] - Ta);
    const k = tj.findIndex(v => v >= target);
    const sample = t => {
      let j = 0;
      while (j < times.length - 1 && times[j + 1] <= t) j++;
      return {frame: frames[j], tj: tj[j], tmax: tmax[j], t: times[j]};
    };
    return {live: true, times, tj, tmax, tsink, steadyTj: st[5], steadyMax: hmax(st), t95: k >= 0 ? times[k] : null, ambientC: Ta, done: true,
      steadyInfo: {frame: r.hist.length - 1, tj: st[5], tmax: hmax(st), heatW: 2 * st[9], electricalW: 2 * st[7], uvW: 2 * st[8], glass: st[3], sink: st[1], board: st[2]},
      sample, result: r};
  }

  /* ---------------- explode / heat ---------------- */
  function setExplode(p) {
    state.explode = Math.max(0, Math.min(8, p));
    state.model?.explode(state.explode);
    getSceneView?.()?.invalidate?.();
    emit('explode');
  }
  function setHeatMode(on) {
    state.heat = Boolean(on);
    state.model?.heatMode(state.heat, state.result);
    getSceneView?.()?.invalidate?.();
  }
  function paintHeat(frame, lo, hi) {
    if (!state.result || !state.model) return;
    state.model.setHeat(state.result, frame, lo, hi);
    getSceneView?.()?.invalidate?.();
  }

  /* ---------------- edits ---------------- */
  function set(changes, {optic = state.optic, now = false} = {}) {
    let geom = false, sinkDims = false;
    for (const [k, v] of Object.entries(changes)) {
      if (k === 'sink' && profiles[v]) {
        const pr = {...profiles.cut, ...profiles[v]};
        Object.assign(shared, {sink: v, span: pr.span, depth: pr.depth, base: pr.base, height: pr.height, fins: pr.fins, thick: pr.thick, inset: pr.inset, R: pr.R});
        geom = true; continue;
      }
      if (k === 'autoR') { state.autoR = Boolean(v); sinkDims = true; continue; }
      if (PER.includes(k)) per[optic][k] = v; else if (SHARED.includes(k)) shared[k] = v; else continue;
      if (GEOMETRY.includes(k)) geom = true;
      if (SINK_AREA_KEYS.includes(k)) sinkDims = true;
    }
    // GPT's profiles carry a sink-to-air resistance R. Edited dimensions scale it by the wetted area.
    if (sinkDims && state.autoR) {
      const pr = {...profiles.cut, ...profiles[shared.sink]};
      shared.R = +(pr.R * sinkArea(pr) / sinkArea(shared)).toFixed(3);
    }
    if (geom) installSoon();
    schedule(now ? 0 : 320);
    emit('params');
  }
  function select(optic) {
    if (!OPTICS.some(o => o.id === optic) || optic === state.optic) return;
    state.optic = optic;
    install();
    schedule(0);
    emit('optic');
  }
  function resetOptic(optic = state.optic) {
    const o = opticById(optic);
    per[optic] = {...o.p, ...TUNED[optic]};
    install(); schedule(0); emit('params');
  }
  /** Everything back to the shipped head (Ø8 rod, GPT's cut sink and source). */
  function resetAll() {
    for (const k of SHARED) shared[k] = headDefaults[k];
    shared.sink = 'cut';
    for (const o of OPTICS) per[o.id] = {...o.p, ...TUNED[o.id]};
    state.autoR = true;
    state.optic = 'rod8';
    install(); schedule(0); emit('params'); emit('optic');
  }

  const api = {
    OPTICS, STEPS, CLEAR, TUNED, state, shared, per, params, prepared, schedule, install, preset, rank, thermalRun, select, set, resetOptic,
    setExplode, setHeatMode, paintHeat, renderProgress, resetAll,
    envelope: (optic = state.optic) => { const d = prepared(optic); return d ? envelope(d) : null; },
    subscribe(f) { listeners.add(f); return () => listeners.delete(f); },
    setSinkVisible(on) { state.sinkOn = Boolean(on); state.model?.setSinkVisible(state.sinkOn); getSceneView?.()?.invalidate?.(); },
    isInstalled() { const v = getSceneView?.(); return Boolean(state.model && v?.getLedHardware?.('UV')?.bar === state.model.root); },
    exportJson() {
      const r = state.result;
      if (!r) return null;
      return JSON.stringify({params: params(), env: r.env, hist: r.hist, op: r.op, rank: r.rank, timing: r.timing}, null, 1);
    },
  };
  return api;
}
