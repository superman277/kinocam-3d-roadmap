/**
 * KinoCam Thermal tab: LED holder design, cooling and heat propagation.
 *
 * Owns the holder design fitted to both LED heads (shown in every tab), the
 * cooling mode, the solver mesh, the transient solution (solved in time
 * slices, painted progressively), the 2D cross-section map, the warm-up
 * chart, the ranked design list and the comparison of all designs. Uses the
 * optic chosen in the Lighting Lab (its thermal_model and lift) through
 * getOpticsPreset(). Every number is an estimate from a 2D model.
 */
import {buildThermalModel, steadyThermal, simulateThermalAsync, turbo, thermalRange, RESOLUTIONS} from './thermal.js';
import {HEAD_W, LEDS_PER_HEAD, MAX_HEAD_W, uvPoint, sourceFor} from './led_sources.js';
import {FORMS, formById, FAN, WATER} from './holder.js';
import {attachThermalView} from './thermal_view.js';

const TITLES = {run: 'Heat', holder: 'Holder & cooling', compare: 'Compare', dims: 'Dims'};
const COOL_LABEL = {passive: 'passive', fan: 'fans', water: 'water'};
const COOL_COLOR = {passive: '#c9ccd6', fan: '#8fe3ff', water: '#5aa9ff'};
const escHtml = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const fmtClock = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const turboCss = t => { const [r, g, b] = turbo(t); return `rgb(${Math.round(255 * r)},${Math.round(255 * g)},${Math.round(255 * b)})`; };
const heatGradient = 'linear-gradient(90deg,' + Array.from({length: 41}, (_, i) => turboCss(i / 40)).join(',') + ')';

// The new UV head (Nichia NVSU233B, cartridge + clamp frame) is solved by rod_heat.js in uv_worker.js.
const NV_LIMITS = {model: 'NVSU233B', tj_max: 130, tj_rated: 85, rth_js: 5.7, vf: true};

export function createThermalController({getSceneView, getOpticsPreset, getUvSource, jumpCameraPreset, onDesignChange, onPowerChange, uvHead = null}) {
  const $ = id => document.getElementById(id);
  /** UV band on the new head: the run comes from the shared UV head calculation. */
  const live = () => Boolean(uvHead) && state.band === 'uv';
  const state = {
    band: 'uv', powerW: HEAD_W, ambientC: 25, cooling: 'passive', form: 'mono_xcut', res: 'standard',
    scale: 'absolute', t: 0, equilibrium: false, playing: false, speed: 60, last: 0, raf: 0,
    run: null, runKey: '', model: null, modelKey: '', view: null, compare: null, compareKey: '', compareToken: 0,
    simToken: 0, abort: null, active: false, drawer: 'run', collapsed: false, flow: true,
    solveMs: 0, lastPainted: -1,
  };
  const dom = {
    layout: $('thermal-layout'), title: $('th-drawer-title'),
    rail: Array.from(document.querySelectorAll('.rail-btn[data-th-drawer]')),
    panes: Object.fromEntries(Object.keys(TITLES).map(k => [k, $('th-drawer-' + k)])),
    time: $('th-time'), clock: $('th-clock'), play: $('btn-th-play'), power: $('th-power'), powerVal: $('th-power-val'),
    heatVal: $('th-heat-val'), ambient: $('th-ambient'), solveState: $('th-solve-state'), kpis: $('th-kpis'),
    list: $('th-form-list'), formNote: $('th-form-note'), coolNote: $('th-cool-note'), coolFacts: $('th-cool-facts'),
    compare: $('th-compare'), compareBody: $('th-compare-body'), facts: $('th-facts'),
    tmax: $('th-tmax'), tj: $('th-tj'), steady: $('th-steady'), bar: $('th-bar'), barLo: $('th-bar-lo'), barHi: $('th-bar-hi'),
    section: $('th-section'), chart: $('th-chart'), note: $('th-note'), mapSub: $('th-map-sub'), mapWin: $('th-map-window'),
    toolbarTitle: $('th-toolbar-title'), fine: $('th-fine'),
  };

  /* ---------------- context ---------------- */
  const optics = () => getOpticsPreset?.() || null;
  const tmOf = (band = state.band) => {
    const p = optics();
    return (band === 'nir' && p?.nir_thermal_model) || p?.thermal_model || null;
  };
  const liftOf = () => optics()?.geometry?.mount_lift_mm ?? 0;
  const form = () => formById(state.form);
  const channel = () => state.band === 'nir' ? 'NIR' : 'UV';
  const sourceId = (band = state.band) => band === 'uv' ? getUvSource?.() : null;
  const limits = () => live() ? NV_LIMITS : sourceFor(sourceId());
  const tjClass = v => v >= limits().tj_max ? 'is-bad' : v >= limits().tj_rated ? 'is-warn' : 'is-ok';
  const tjColor = v => v >= limits().tj_max ? '#ef4444' : v >= limits().tj_rated ? '#f59e0b' : '#34d399';
  function headHeatW(p = state.powerW, band = state.band) {
    return band === 'nir' ? p * .58 : uvPoint(sourceId(band), p).heatW;
  }

  /** Fit the design to both heads (visible in every tab). */
  function applyDesign() {
    const view = getSceneView?.(), tm = tmOf('uv');
    if (!view?.setHeatsinkDesign || !tm) return false;
    view.setHeatsinkDesign({form: form(), tm, nirTm:tmOf('nir'), cooling: state.cooling, liftMm: liftOf()});
    setFlowVisible(state.flow);
    onDesignChange?.({form: form(), cooling: state.cooling});
    return true;
  }
  function setFlowVisible(on) {
    const view = getSceneView?.();
    if (!view?.scene) return;
    view.scene.traverse(o => { if (/Airflow|Coolant_Flow/.test(o.name)) o.visible = on; });
    view.invalidate?.();
  }

  /* ---------------- drawer ---------------- */
  function setCollapsed(c) {
    state.collapsed = Boolean(c);
    dom.layout?.classList.toggle('is-collapsed', state.collapsed);
    for (const b of dom.rail) {
      const on = !state.collapsed && b.dataset.thDrawer === state.drawer;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-pressed', String(on));
    }
    setTimeout(() => { getSceneView?.()?.resize?.(); drawCompare(); paint(true); }, 220);
  }
  function openDrawer(name) {
    if (!dom.panes[name]) return;
    state.drawer = name;
    dom.title.textContent = TITLES[name];
    for (const [k, p] of Object.entries(dom.panes)) { if (!p) continue; p.hidden = k !== name; p.classList.toggle('is-active', k === name); }
    setCollapsed(false);
    if (name === 'compare') setTimeout(drawCompare, 230);
  }

  /* ---------------- solving ---------------- */
  function ensureModel() {
    const tm = tmOf();
    if (!tm) return null;
    const key = [optics()?.id, sourceId(), state.form, state.res].join('|');
    if (state.modelKey !== key) {
      state.model = buildThermalModel(tm, form(), {res: RESOLUTIONS[state.res]});
      state.modelKey = key;
    }
    return state.model;
  }

  function attachView() {
    state.view?.detach();
    state.view = null;
    if (uvHead) uvHead.setHeatMode(live() && state.active);
    if (live()) return;
    const view = getSceneView?.(), model = ensureModel();
    if (!view || !model || !state.active) return;
    try {
      state.view = attachThermalView(view, channel(), model, liftOf());
    } catch (err) { console.warn('KinoCam: heat view unavailable', err); }
  }

  const runKey = () => live() ? 'uv|' + uvHead.state.key : [state.modelKey, state.band, sourceId(), state.cooling, state.powerW, state.ambientC].join('|');

  let resimTimer = 0;
  /** New transient; the warm-up animation restarts from switch-on. */
  function resimulate(now = false) {
    clearTimeout(resimTimer);
    if (live()) {
      // Warm-up of the new head: already solved with the optics (same calculation).
      state.abort?.abort();
      ++state.simToken;
      state.run = uvHead.thermalRun();
      state.runKey = runKey();
      state.t = 0; state.lastPainted = -1;
      dom.solveState.textContent = state.run ? 'rod_heat · ' + uvHead.state.phase.replace(/^Calculated in /, '') : uvHead.state.busy ? 'calculating…' : '';
      renderKpis(); renderCoolingFacts(); renderList(); renderFacts(); drawCompare(); updateToolbar();
      if (state.run) { paint(true); if (state.active && !state.userPaused) setPlaying(!state.equilibrium); }
      return;
    }
    const go = () => {
      const model = ensureModel();
      if (!model) return;
      state.abort?.abort();
      const ctl = state.abort = new AbortController();
      const token = ++state.simToken;
      const key = runKey();
      state.run = null;
      state.t = 0;
      state.lastPainted = -1;
      state.userPaused = state.equilibrium;
      dom.solveState.textContent = 'solving…';
      renderKpis(); renderCoolingFacts();
      const t0 = performance.now();
      const opts = {uvSource: sourceId(), heatW: headHeatW(), electricalW: state.powerW, cooling: state.cooling, ambientC: state.ambientC, tEnd: 3600};
      if (state.res === 'fine') {
        const coarse = buildThermalModel(tmOf(), form(), {res: RESOLUTIONS.standard});
        opts.hint = steadyThermal(coarse, opts);
      }
      let lastPaint = 0;
      if (state.active) setPlaying(!state.equilibrium);
      simulateThermalAsync(model, opts, (p, run) => {
        if (token !== state.simToken) return;
        const first = !state.run;
        state.run = run;
        state.runKey = key;
        if (first) { renderKpis(); renderCoolingFacts(); }   // the steady state comes first
        dom.solveState.textContent = p < 1 ? `solving ${Math.round(p * 100)} %` : '';
        const now = performance.now();
        if (now - lastPaint > 120 || p >= 1) { lastPaint = now; paint(true); }
      }, {signal: ctl.signal}).then(run => {
        if (token !== state.simToken) return;
        state.solveMs = performance.now() - t0;
        state.run = run;
        dom.solveState.textContent = `solved in ${(state.solveMs / 1000).toFixed(1)} s`;
        renderKpis(); renderCoolingFacts();
        paint(true);
        // Never resume over the user's own pause.
        if (state.active && !state.playing && !state.userPaused && state.t < 3600) setPlaying(true);
      }).catch(err => { if (err?.name !== 'AbortError') console.warn('KinoCam: thermal solve failed', err); });
    };
    if (now) go(); else resimTimer = setTimeout(go, 160);
  }

  /** Steady state of every design (and each of its cooling modes) at 0.5 mm. */
  function ensureComparison(force = false) {
    if (live()) return;
    const p = optics(), tm = tmOf();
    if (!tm) return;
    const key = [p?.id, state.band, sourceId(), state.powerW, state.ambientC].join('|');
    if (!force && state.compareKey === key && state.compare) return;
    state.compareKey = key;
    const token = ++state.compareToken, rows = [];
    const opts = {uvSource: sourceId(), heatW: headHeatW(), electricalW: state.powerW, ambientC: state.ambientC};
    let k = 0;
    const next = () => {
      if (token !== state.compareToken) return;
      if (k >= FORMS.length) { state.compare = rows; renderDesignPanel(); return; }
      const f = FORMS[k++], model = buildThermalModel(tm, f, {res: RESOLUTIONS.standard});
      const res = {};
      for (const c of f.cooling) res[c] = steadyThermal(model, {...opts, cooling: c});
      rows.push({form: f, model, res});
      setTimeout(next, 0);       // one design per task keeps the page responsive
    };
    if (dom.list && !state.compare) dom.list.innerHTML = '<span class="mono-muted">Solving the designs…</span>';
    setTimeout(next, 0);
  }
  const effectiveCooling = f => f.cooling.includes(state.cooling) ? state.cooling : f.cooling[0];
  const selectedRow = () => state.compare?.find(r => r.form.id === state.form) || null;

  /* ---------------- painting ---------------- */
  /** UV head: rod_heat frames on the 3D cells, the bar section and the chart. */
  function paintLive(force) {
    const run = state.run;
    const t = Math.min(state.t, 3600);
    if (!force && Math.abs(t - state.lastPainted) < .25) return;
    state.lastPainted = t;
    const steady = state.equilibrium, s = steady ? run.steadyInfo : run.sample(t);
    const r = run.result, n = r.boxes.length, frame = s.frame, vals = r.values.subarray(frame * n, (frame + 1) * n);
    let lo, hi;
    if (state.scale === 'absolute') { lo = Math.floor(run.ambientC / 5) * 5; hi = NV_LIMITS.tj_max; }
    else { lo = Infinity; hi = -Infinity; for (const v of vals) { lo = Math.min(lo, v); hi = Math.max(hi, v); } hi = Math.max(hi, s.tj, lo + 1); }
    uvHead.paintHeat(frame, lo, hi);
    const row = r.hist[frame];
    $('btn-th-steady').setAttribute('aria-pressed', String(steady));
    dom.time.value = String(Math.round(state.t));
    dom.time.style.setProperty('--fill', (100 * state.t / 3600) + '%');
    dom.clock.textContent = steady ? 'Steady state' : 't = ' + fmtClock(t);
    const cls = v => v >= NV_LIMITS.tj_max ? 'is-bad' : v >= NV_LIMITS.tj_rated ? 'is-warn' : '';
    dom.heatVal.textContent = (2 * row[9]).toFixed(2) + ' W';
    $('th-uv-flux').textContent = (2 * row[8]).toFixed(2) + ' W';
    dom.tmax.textContent = s.tmax.toFixed(1) + ' °C';
    dom.tj.textContent = s.tj.toFixed(1) + ' °C';
    dom.tj.className = cls(s.tj);
    const led = $('th-led-value');
    if (led) {
      led.textContent = dom.tj.textContent;
      led.className = 'lab-kpi__val ' + tjClass(s.tj);
      if ($('th-led-label')) $('th-led-label').textContent = steady ? 'Steady LED' : 'LED now';
    }
    dom.steady.textContent = run.steadyTj.toFixed(1) + ' °C';
    dom.steady.className = cls(run.steadyTj);
    dom.bar.style.background = heatGradient;
    dom.barLo.textContent = lo.toFixed(0) + ' °C';
    dom.barHi.textContent = (state.scale === 'absolute' ? '≥' : '') + hi.toFixed(state.scale === 'absolute' ? 0 : 1) + ' °C';
    dom.mapSub.textContent = steady ? 'Steady state' : `t ${fmtClock(t)}`;
    drawSectionLive(r, vals, s, lo, hi);
    drawChart(run, steady ? null : t, Math.floor(run.ambientC / 5) * 5);
    const st = run.steadyInfo, bad = st.tj >= NV_LIMITS.tj_max, warn = !bad && st.tj >= NV_LIMITS.tj_rated;
    dom.note.className = 'heat-note' + (bad ? ' is-bad' : '');
    dom.note.textContent = `Steady ${st.tj.toFixed(0)} °C junction · window ${st.glass.toFixed(0)} °C · fins ${st.sink.toFixed(0)} °C`
      + (bad ? `· at or above the ${NV_LIMITS.tj_max} °C limit` : warn ? ' · above the 85 °C target' : '');
  }
  /** Section of one bar through the LED nearest the centre (u across, flour below). */
  function drawSectionLive(r, vals, s, lo, hi) {
    const c = dom.section;
    if (!c) return;
    const d = r.d, xs = d.xs.filter(v => v >= -1e-7)[0] ?? 0, rod = d.optic === 'rod8' || d.optic === 'rod4';
    const cells = [];
    r.boxes.forEach(([k, x, u, w, l, b, h], i) => {
      if (k === 5 && !rod) return;
      if (Math.abs(xs - x) <= l / 2 + 1e-9) cells.push([u, w, b, h, vals[i]]);
    });
    if (!cells.length) return;
    let u0 = Infinity, u1 = -Infinity, w0 = Infinity, w1 = -Infinity;
    for (const [u, w, b, h] of cells) { u0 = Math.min(u0, u - b / 2); u1 = Math.max(u1, u + b / 2); w0 = Math.min(w0, w - h / 2); w1 = Math.max(w1, w + h / 2); }
    const rect = c.getBoundingClientRect(), dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = Math.max(160, Math.round(rect.width));
    const resized = dom.mapWin?.classList.contains('is-resized');
    const maxH = resized ? Math.max(90, Math.min(360, Math.round((dom.mapWin.clientHeight - 135) * .46))) : 170;
    const H = Math.max(80, Math.round(Math.min(maxH, (W - 8) * (w1 - w0) / (u1 - u0) + 18)));
    c.style.height = H + 'px';
    if (c.width !== W * dpr || c.height !== H * dpr) { c.width = W * dpr; c.height = H * dpr; }
    const ctx = c.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const sc = Math.min((W - 8) / (u1 - u0), (H - 18) / (w1 - w0)), ox = (W - (u1 - u0) * sc) / 2, oy = 3;
    const px = u => ox + (u - u0) * sc, pw = w => oy + (w - w0) * sc;   // flour (+w) at the bottom
    for (const [u, w, b, h, v] of cells) {
      ctx.fillStyle = turboCss((v - lo) / (hi - lo));
      ctx.fillRect(px(u - b / 2), pw(w - h / 2), Math.max(.6, b * sc + .4), Math.max(.6, h * sc + .4));
    }
    ctx.fillStyle = turboCss((s.tj - lo) / (hi - lo));
    ctx.beginPath(); ctx.arc(px(0), pw(-.6), 3.2, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#17171a'; ctx.lineWidth = .8; ctx.stroke();
    const by = H - 7;
    ctx.font = '10px "JetBrains Mono", Consolas, monospace'; ctx.textBaseline = 'middle';
    ctx.textAlign = 'left'; ctx.fillStyle = 'rgba(125,211,252,.9)';
    ctx.fillText(`section x ${xs.toFixed(1)} mm`, 4, by);
    // Junction label beside the LED dot (outlined so it reads on any colour).
    ctx.textAlign = 'left'; ctx.font = '600 10px "JetBrains Mono", Consolas, monospace';
    ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(14,14,17,.85)';
    ctx.strokeText(`Tj ${s.tj.toFixed(0)} °C`, px(0) + 7, pw(-.6));
    ctx.fillStyle = '#f4f4f6';
    ctx.fillText(`Tj ${s.tj.toFixed(0)} °C`, px(0) + 7, pw(-.6));
    ctx.font = '10px "JetBrains Mono", Consolas, monospace';
    const sb = 10 * sc;
    ctx.strokeStyle = 'rgba(244,244,246,.8)'; ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.moveTo(W - 6 - sb, by); ctx.lineTo(W - 6, by); ctx.stroke();
    ctx.textAlign = 'right'; ctx.fillStyle = 'rgba(244,244,246,.8)';
    ctx.fillText('10 mm', W - 10 - sb, by);
  }

  function paint(force = false) {
    const run = state.run;
    if (!run || !state.active) return;
    if (run.live) { if (live()) paintLive(force); return; }
    const solvedT = run.times[run.times.length - 1];
    const t = Math.min(state.t, solvedT);
    if (!force && Math.abs(t - state.lastPainted) < .25) return;
    state.lastPainted = t;
    const steady = state.equilibrium, s = steady ? run.steadyInfo : run.sample(t);
    const [lo, hi] = thermalRange(run, s, state.scale);
    state.view?.setRange(lo, hi);
    state.view?.update(s.field, s.tj);
    $('btn-th-steady').setAttribute('aria-pressed', String(steady));
    dom.time.value = String(Math.round(state.t));
    dom.time.style.setProperty('--fill', (100 * state.t / 3600) + '%');
    dom.clock.textContent = steady ? 'Steady state' : 't = ' + fmtClock(t) + (state.t > solvedT + 1 ? ' (solving)' : '');
    const cls = v => v >= limits().tj_max ? 'is-bad' : v >= limits().tj_rated ? 'is-warn' : '';
    // At fixed electrical input, lost UV output warms the solder and board.
    const solder = s.tj - state.powerW * limits().rth_js / LEDS_PER_HEAD;
    const heat = limits().vf ? uvPoint(sourceId(),state.powerW,solder).heatW : headHeatW();
    dom.heatVal.textContent = heat.toFixed(2) + ' W';
    $('th-uv-flux').textContent = (state.powerW-heat).toFixed(2) + ' W';
    dom.tmax.textContent = s.tmax.toFixed(1) + ' °C';
    dom.tj.textContent = s.tj.toFixed(1) + ' °C';
    dom.tj.className = cls(s.tj);
    const led = $('th-led-value');
    if (led) {
      led.textContent = dom.tj.textContent;
      led.className = 'lab-kpi__val ' + tjClass(s.tj);
      if ($('th-led-label')) $('th-led-label').textContent = steady ? 'Steady LED' : 'LED now';
    }
    dom.steady.textContent = run.steadyTj.toFixed(1) + ' °C';
    dom.steady.className = cls(run.steadyTj);
    dom.bar.style.background = heatGradient;
    const dec = state.scale === 'gradient' || !Number.isInteger(lo) ? 1 : 0;
    dom.barLo.textContent = lo.toFixed(dec) + ' °C';
    dom.barHi.textContent = (state.scale === 'absolute' ? '≥' : '') + hi.toFixed(dec) + ' °C';
    dom.mapSub.textContent = steady ? 'Steady state' : `t ${fmtClock(t)}`;
    drawSection(run, s, lo, hi);
    drawChart(run, steady ? null : t, Math.floor(run.ambientC / 5) * 5);
    const st = run.steadyInfo, bad = st.tj >= limits().tj_max, warn = !bad && st.tj >= limits().tj_rated;
    dom.note.className = 'heat-note' + (bad ? ' is-bad' : '');
    dom.note.textContent = bad
      ? `Steady estimate ${st.tj.toFixed(0)} °C · at or above ${state.band === 'uv' ? 'UV limit' : 'reference'} (${limits().tj_max} °C)`
      : warn
        ? `Steady estimate ${st.tj.toFixed(0)} °C · above 85 °C target`
        : `Steady estimate ${st.tj.toFixed(0)} °C`;
  }

  /** Solved cross-section (both halves), with the slot, the LEDs and the hot spot. */
  function drawSection(run, s, lo, hi) {
    const c = dom.section, m = run.model;
    if (!c) return;
    const {nx, nz, y0, z0, res, kind} = m;
    const yMax = y0 + nx * res, cols = Math.ceil(2 * yMax / res);
    const img = new ImageData(cols, nz);
    let hot = -Infinity, hotAt = 0;
    for (const n of m.solidIdx) if (s.field[n] > hot) { hot = s.field[n]; hotAt = n; }
    for (let j = 0; j < nz; j++) for (let col = 0; col < cols; col++) {
      const y = Math.abs((col + .5) * res - yMax);
      const i = Math.floor((y - y0) / res);
      const o = ((nz - 1 - j) * cols + col) * 4;
      if (i < 0 || i >= nx) continue;
      const n = j * nx + i, k = kind[n];
      if (k === 5) { img.data.set([40, 110, 220, 255], o); continue; }
      if (k === 0) continue;
      const [r, g, b] = turbo((s.field[n] - lo) / (hi - lo));
      img.data.set([255 * r, 255 * g, 255 * b, 255], o);
    }
    const off = new OffscreenCanvas(cols, nz);
    off.getContext('2d').putImageData(img, 0, 0);
    const rect = c.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = Math.max(160, Math.round(rect.width));
    const resized = dom.mapWin?.classList.contains('is-resized');
    const bodyAvail = resized && dom.mapWin ? Math.max(140, dom.mapWin.clientHeight - 135) : 300;
    const maxSecH = resized ? Math.max(76, Math.min(360, Math.round(bodyAvail * 0.46))) : 150;
    const H = Math.max(68, Math.round(Math.min(W * nz / cols, maxSecH)));
    c.style.height = H + 'px';
    if (c.width !== W * dpr || c.height !== H * dpr) { c.width = W * dpr; c.height = H * dpr; }
    const ctx = c.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    // Keep a margin for the labels so nothing is cropped.
    const pad = 4, scale = Math.min((W - 2 * pad) / cols, (H - 18) / nz);
    const ox = (W - cols * scale) / 2, oy = 4;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(off, ox, oy, cols * scale, nz * scale);
    const px = y => ox + (y + yMax) / res * scale, pz = z => oy + (nz - (z - z0) / res) * scale;
    ctx.font = '10px "JetBrains Mono", Consolas, monospace';
    ctx.textBaseline = 'middle';
    if (m.form.kind === 'mono') {
      ctx.setLineDash([3, 3]); ctx.strokeStyle = 'rgba(125,211,252,.75)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(px(0), oy); ctx.lineTo(px(0), oy + nz * scale); ctx.stroke(); ctx.setLineDash([]);
    }
    const tm = m.tm;
    for (const sgn of [1, -1]) {
      ctx.fillStyle = turboCss((s.tj - lo) / (hi - lo));
      ctx.beginPath(); ctx.arc(px(sgn * tm.F1[0]), pz(tm.F1[1]), 3.2, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#17171a'; ctx.lineWidth = .8; ctx.stroke();
    }
    const hi_ = hotAt % nx, hj = Math.floor(hotAt / nx), hy = y0 + (hi_ + .5) * res, hz = z0 + (hj + .5) * res;
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.arc(px(hy), pz(hz), 4, 0, Math.PI * 2); ctx.stroke();
    // Bottom strip: camera, Tj and the 10 mm scale bar, inside the canvas.
    const by = H - 7;
    ctx.textAlign = 'left'; ctx.fillStyle = 'rgba(125,211,252,.9)';
    if (m.form.kind === 'mono') ctx.fillText('camera slot', 4, by);
    ctx.textAlign = 'center'; ctx.fillStyle = '#f4f4f6';
    ctx.fillText(`Tj ${s.tj.toFixed(0)} °C`, W / 2, by);
    const sb = 10 / res * scale;
    ctx.strokeStyle = 'rgba(244,244,246,.8)'; ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.moveTo(W - 6 - sb, by); ctx.lineTo(W - 6, by); ctx.stroke();
    ctx.textAlign = 'right'; ctx.fillStyle = 'rgba(244,244,246,.8)';
    ctx.fillText('10 mm', W - 10 - sb, by);
  }

  function drawChart(run, t, lo) {
    const c = dom.chart;
    if (!c) return;
    const box = c.parentElement?.classList.contains('th-chart-wrap') ? c.parentElement : c;
    const rect = box.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = Math.max(160, Math.round(rect.width)), H = Math.max(72, Math.round(rect.height));
    if (c.width !== W * dpr || c.height !== H * dpr) { c.width = W * dpr; c.height = H * dpr; }
    const ctx = c.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const padL = 30, padR = 8, padT = 20, padB = 16;
    const peak = Math.max(run.steadyTj, ...run.tj, 60);
    const top = Math.max(peak * 1.06, peak > limits().tj_rated * 0.85 ? limits().tj_max * 1.04 : 0);
    const sx = x => padL + (W - padL - padR) * x / 3600;
    const sy = y => padT + (H - padT - padB) * (1 - (y - lo) / (top - lo));
    ctx.font = '9.5px "JetBrains Mono", Consolas, monospace';
    ctx.fillStyle = '#8b8f9c'; ctx.strokeStyle = 'rgba(255,255,255,.07)'; ctx.lineWidth = 1;
    const step = top - lo > 120 ? 40 : top - lo > 60 ? 20 : 10;
    for (let v = Math.ceil(lo / step) * step; v <= top; v += step) {
      ctx.beginPath(); ctx.moveTo(padL, sy(v)); ctx.lineTo(W - padR, sy(v)); ctx.stroke();
      ctx.textAlign = 'right'; ctx.fillText(v + '°', padL - 4, sy(v) + 3);
    }
    ctx.textAlign = 'center';
    for (const mnt of [0, 15, 30, 45, 60]) ctx.fillText(mnt + (mnt ? '' : ' min'), Math.min(W - 14, Math.max(padL + 12, sx(mnt * 60))), H - 4);
    for (const [limit, col] of [[limits().tj_max, '#ef4444'], [limits().tj_rated, '#f59e0b']]) {
      if (limit > top) continue;
      ctx.setLineDash([4, 3]); ctx.strokeStyle = col; ctx.globalAlpha = .7;
      ctx.beginPath(); ctx.moveTo(padL, sy(limit)); ctx.lineTo(W - padR, sy(limit)); ctx.stroke();
      ctx.setLineDash([]); ctx.globalAlpha = 1;
    }
    const line = (arr, col, width) => {
      ctx.strokeStyle = col; ctx.lineWidth = width; ctx.beginPath();
      arr.forEach((v, i) => { const x = sx(run.times[i]), y = sy(v); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
      ctx.stroke();
    };
    if (run.water) line(run.tw, '#5aa9ff', 1.2);
    line(run.tsink, 'rgba(160,170,190,.75)', 1.2);
    line(run.tmax, '#f4f4f6', 1.4);
    line(run.tj, '#ff7a45', 1.8);
    if (t !== null) {
      ctx.strokeStyle = 'rgba(255,255,255,.55)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(sx(t), padT); ctx.lineTo(sx(t), H - padB); ctx.stroke();
      const s = run.sample(t);
      for (const [v, col] of [[s.tj, '#ff7a45'], [s.tmax, '#f4f4f6']]) {
        ctx.fillStyle = col; ctx.beginPath(); ctx.arc(sx(t), sy(v), 2.4, 0, Math.PI * 2); ctx.fill();
      }
    }
    // Dedicated top legend strip cleanly above padT so long-time curves & limit lines are never covered.
    const items = [['Tj', '#ff7a45'], ['T max', '#f4f4f6'], ['fins', 'rgba(160,170,190,.9)'], ...(run.water ? [['coolant', '#5aa9ff']] : [])];
    const ly = 9.5;
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    let lx = padL;
    for (const [label, col] of items) {
      ctx.strokeStyle = col; ctx.lineWidth = 1.8;
      ctx.beginPath(); ctx.moveTo(lx, ly); ctx.lineTo(lx + 9, ly); ctx.stroke();
      ctx.fillStyle = col;
      ctx.fillText(label, lx + 12, ly + .5);
      lx += 12 + ctx.measureText(label).width + 12;
    }
    ctx.textBaseline = 'alphabetic';
  }

  /* ---------------- panels ---------------- */
  function renderKpis() {
    const run = state.run;
    if (!dom.kpis) return;
    if (!run?.steadyInfo) { dom.kpis.innerHTML = '<span class="mono-muted">Solving this design…</span>'; return; }
    const st = run.steadyInfo, t95 = run.t95, idle = st.heatW < 1e-6;
    dom.kpis.innerHTML = `
      <div class="lab-kpi"><span id="th-led-label" class="lab-kpi__lbl">LED now</span><strong id="th-led-value" class="lab-kpi__val">–</strong></div>
      <div class="lab-kpi"><span class="lab-kpi__lbl">95 % warm-up</span><strong class="lab-kpi__val">${idle ? 'Ambient' : t95 ? fmtClock(t95) + ' min' : run.done === false ? 'solving…' : '> 60 min'}</strong></div>`;
  }

  function renderDesignPanel() { renderList(); renderFacts(); drawCompare(); renderCoolingFacts(); }

  function renderList() {
    const rows = state.compare, el = dom.list;
    if (dom.formNote) dom.formNote.textContent = '';
    if (!el) return;
    if (live()) {
      const sh = uvHead.shared;
      el.innerHTML = `<div class="hs-note">New UV head: sealed LED cartridge (board, ZWB2, optic, snap-on caps, keyed connector) on dowels in two end plates.
        Plain cut extrusion ${sh.span} × ${sh.depth} × ${sh.base + sh.height} mm with no holes, pressed by 2 captive thumbscrews and pressure shoes
        through a 0.2 mm graphite pad. Sizes in the Design tab; assembly in Explode.</div>`;
      return;
    }
    if (!rows) { el.innerHTML = '<span class="mono-muted">Solving…</span>'; return; }
    const pick = r => r.res[effectiveCooling(r.form)];
    const sorted = rows.slice().sort((a, b) => pick(a).tj - pick(b).tj);
    const conductance = st => st.heatW > 1e-6 && st.rSink > 0 ? 1 / st.rSink : 0;
    const best = Math.max(...rows.map(r => conductance(pick(r))));
    el.innerHTML = sorted.map(r => {
      const st = pick(r), active = r.form.id === state.form, c = effectiveCooling(r.form);
      const pct = best ? Math.max(3, 100 * conductance(st) / best) : 0;
      const name = r.form.short.replace(/^Integrated /, '').replace('Water-cooled holder', 'Cold plate')
        .replace('Drawn comb (per row)', 'Comb per row').replace(/^./, c => c.toUpperCase());
      const tag = r.form.id === 'mono_xcut' ? '<span class="study-tag study-tag--win">Default</span>' : '';
      return `<button type="button" role="option" aria-selected="${active}" class="study-bar-row ${active ? 'is-active' : ''}"
          data-pick-form="${r.form.id}" style="--hs-col:${tjColor(st.tj)}" title="${escHtml(r.form.label)} · ${COOL_LABEL[c]} · R ${st.rSink.toFixed(2)} K/W">
        <span class="study-bar-top">
          <span class="study-bar-title"><span class="study-bar-name">${escHtml(name)}</span>${tag}</span>
          <span class="study-bar-val ${tjClass(st.tj)}">${st.tj.toFixed(0)} °C <small>${COOL_LABEL[c]}</small></span>
        </span>
        <span class="study-bar-track"><span class="study-bar-fill" style="width:${pct.toFixed(1)}%"></span></span>
      </button>`;
    }).join('');
  }

  function renderCoolingFacts() {
    const run = state.run;
    if (live()) {
      for (const b of document.querySelectorAll('[data-th-cooling]')) {
        const on = b.dataset.thCooling === 'passive';
        b.classList.toggle('is-active', on); b.setAttribute('aria-pressed', String(on));
        b.disabled = !on;
        b.title = on ? 'Natural convection and radiation from the fins' : 'Not modelled for the new UV head (passive fins only)';
      }
      if ($('th-flow-row')) $('th-flow-row').hidden = true;
      if (!dom.coolFacts) return;
      const st = run?.steadyInfo, r = run?.result;
      dom.coolFacts.innerHTML = !st ? '<span>Calculating…</span><strong></strong>'
        : `<span>Heat retained (pair)</span><strong>${st.heatW.toFixed(1)} W</strong>
          <span>Electrical · UV emitted (pair)</span><strong>${st.electricalW.toFixed(1)} W · ${st.uvW.toFixed(2)} W</strong>
          <span>Fins · board · window</span><strong>${st.sink.toFixed(1)} · ${st.board.toFixed(1)} · ${st.glass.toFixed(1)} °C</strong>
          <span>Solver</span><strong>${r.info.nodes.toLocaleString('en-US')} cells · energy error ${(1000 * r.info.energyError).toFixed(2)} mW</strong>`;
      return;
    }
    for (const b of document.querySelectorAll('[data-th-cooling]')) { b.disabled = false; b.title = b.dataset.coolTitle || b.title; }
    for (const b of document.querySelectorAll('[data-th-cooling]')) {
      const on = b.dataset.thCooling === state.cooling;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-pressed', String(on));
    }
    const flowRow = $('th-flow-row');
    if (flowRow) flowRow.hidden = state.cooling === 'passive';
    if (dom.coolNote) dom.coolNote.textContent = '';
    if (!dom.coolFacts) return;
    const st = run?.steadyInfo;
    if (!st) { dom.coolFacts.innerHTML = '<span>Solving…</span><strong></strong>'; return; }
    let html = `<span>Heat into the head</span><strong>${st.heatW.toFixed(1)} W (${(st.heatW / 2).toFixed(1)} W per row)</strong>
      <span>h fins / open faces</span><strong>${st.h.channel.toFixed(1)} / ${st.h.open.toFixed(1)} W/m²K</strong>`;
    if (state.cooling === 'fan' && st.fan) {
      const fo = st.fan;
      html += `<span>Fans</span><strong>${FAN.per_row * 2} × ${FAN.size_mm} mm per head · ${(fo.power_w * 2).toFixed(1)} W</strong>
        <span>Airflow per side</span><strong>${(fo.Q * 60000).toFixed(0)} L/min · ${(fo.Q * 3600).toFixed(1)} m³/h</strong>
        <span>Between the fins</span><strong>${fo.V.toFixed(2)} m/s · Δp ${fo.dp.toFixed(1)} Pa · Re ${fo.re.toFixed(0)}</strong>`;
    }
    if (state.cooling === 'water' && st.water) {
      const w = st.water;
      html += `<span>Coolant</span><strong>${WATER.flow_lpm} L/min · ${w.V.toFixed(2)} m/s · Re ${w.re.toFixed(0)}</strong>
        <span>h in the channel</span><strong>${w.h.toFixed(0)} W/m²K</strong>
        <span>Coolant temperature</span><strong>${st.tWater.toFixed(1)} °C (+${(st.tWater - state.ambientC).toFixed(1)} K)</strong>
        <span>Loop Δp · pump · cooler fan</span><strong>${(w.dp / 1000).toFixed(1)} kPa · ${w.pump_w} W · ${w.fan_w} W</strong>`;
    }
    dom.coolFacts.innerHTML = html;
  }

  function renderFacts() {
    const row = selectedRow();
    if (!dom.facts) return;
    if (live()) { dom.facts.innerHTML = '<span>Compare</span><strong>NIR head designs (switch to NIR)</strong>'; return; }
    if (!row) { dom.facts.innerHTML = ''; return; }
    const c = effectiveCooling(row.form), st = row.res[c], m = row.model;
    const G = st.heatW > 1e-6 && st.rSink > 0 ? 1 / st.rSink : 0;
    dom.facts.innerHTML = `
      <span>Selected · ${escHtml(row.form.short)} · ${COOL_LABEL[c]}</span><strong class="${tjClass(st.tj)}">${st.tj.toFixed(0)} °C</strong>
      <span>Conductance per 100 g of aluminium</span><strong>${G ? (G / (m.mass_kg * 1000) * 100).toFixed(2) + ' W/K' : '—'}</strong>
      <span>Conductance per 100 cm³ of envelope</span><strong>${G ? (G / m.volume_cm3 * 100).toFixed(2) + ' W/K' : '—'}</strong>
      ${limits().vf ? `<span>UV output at steady state</span><strong>${(state.powerW - st.heatW).toFixed(2)} W</strong>` : state.band === 'uv' ? `<span>UV flux at steady T<sub>j</sub> (−0.28 %/K vs 25 °C)</span><strong>${(100 * -0.0028 * (st.tj - 25)).toFixed(0)} %</strong>`
        : '<span>NIR flux vs T<sub>j</sub></span><strong>no data</strong>'}`;
  }

  /** Grouped horizontal bars: steady Tj per design and cooling, sorted by the best mode. */
  function drawCompare() {
    const c = dom.compare, rows = state.compare;
    if (live() && c) { c.style.height = '0px'; if (dom.compareBody) dom.compareBody.innerHTML = ''; return; }
    if (!c || !rows) return;
    const rect = c.getBoundingClientRect();
    if (rect.width < 10) return;
    const order = rows.slice().sort((a, b) => Math.min(...Object.values(a.res).map(v => v.tj)) - Math.min(...Object.values(b.res).map(v => v.tj)));
    const barH = 7, gap = 3, groupGap = 10, labelH = 13;
    const H = 10 + order.reduce((s, r) => s + labelH + Object.keys(r.res).length * (barH + gap) + groupGap, 0) + 14;
    const dpr = Math.min(2, window.devicePixelRatio || 1), W = Math.round(rect.width);
    c.style.height = H + 'px';
    c.width = W * dpr; c.height = H * dpr;
    const ctx = c.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const x0 = 8, x1 = W - 46, t0 = state.ambientC, t1 = Math.max(140, ...rows.flatMap(r => Object.values(r.res).map(v => v.tj))) + 5;
    const sx = v => x0 + (x1 - x0) * (v - t0) / (t1 - t0);
    for (const [limit, col] of [[limits().tj_rated, '#f59e0b'], [limits().tj_max, '#ef4444']]) {
      ctx.setLineDash([3, 3]); ctx.strokeStyle = col; ctx.globalAlpha = .6;
      ctx.beginPath(); ctx.moveTo(sx(limit), 4); ctx.lineTo(sx(limit), H - 14); ctx.stroke();
      ctx.setLineDash([]); ctx.globalAlpha = 1;
      ctx.fillStyle = col; ctx.font = '9.5px "JetBrains Mono", Consolas, monospace'; ctx.textAlign = 'center';
      ctx.fillText(limit + '°', sx(limit), H - 4);
    }
    let y = 10;
    for (const r of order) {
      const sel = r.form.id === state.form;
      ctx.font = (sel ? '600 ' : '') + '11px "Inter","Segoe UI",sans-serif';
      ctx.fillStyle = sel ? '#f4f4f6' : '#a6aab6'; ctx.textAlign = 'left';
      ctx.fillText(r.form.short + (sel ? '  ◂ selected' : ''), x0, y + 9);
      y += labelH;
      for (const [k, v] of Object.entries(r.res)) {
        ctx.fillStyle = 'rgba(255,255,255,.05)'; ctx.fillRect(x0, y, x1 - x0, barH);
        ctx.fillStyle = COOL_COLOR[k]; ctx.globalAlpha = sel ? 1 : .72;
        ctx.fillRect(x0, y, Math.max(2, sx(v.tj) - x0), barH);
        ctx.globalAlpha = 1;
        ctx.font = '10px "JetBrains Mono", Consolas, monospace'; ctx.textAlign = 'left';
        ctx.fillStyle = tjColor(v.tj);
        ctx.fillText(v.tj.toFixed(0) + ' °C', Math.min(x1 + 4, sx(v.tj) + 4), y + barH - .5);
        y += barH + gap;
      }
      y += groupGap;
    }
    if (dom.compareBody) dom.compareBody.innerHTML = order.map(r => {
      const st = r.res[effectiveCooling(r.form)];
      return `<tr class="${r.form.id === state.form ? 'is-active' : ''}"><td>${escHtml(r.form.short.replace('Integrated ', ''))}</td><td class="num">${(r.model.mass_kg * 1000).toFixed(0)}</td>
        <td class="num">${(r.model.area_m2 * 1e4).toFixed(0)}</td><td class="num">${r.model.volume_cm3.toFixed(0)}</td><td class="num">${st.rSink.toFixed(2)}</td></tr>`;
    }).join('');
  }

  function updateToolbar() {
    $('th-source').hidden = state.band === 'nir';
    renderPowerControl();
    for (const el of document.querySelectorAll('#th-drawer-run [data-uv-only]')) el.hidden = !live();
    if (live()) {
      document.querySelector('.th-compare-intro').textContent = '85 °C target · 130 °C limit';
      if (dom.toolbarTitle) dom.toolbarTitle.textContent = `Nichia head · cartridge + clamp · ${Math.round(1000 * uvHead.shared.I)} mA`;
      return;
    }
    document.querySelector('.th-compare-intro').textContent = '85 °C target · ' + limits().tj_max + (state.band === 'uv' ? ' °C limit' : ' °C reference');
    if (dom.toolbarTitle) dom.toolbarTitle.textContent = `${form().short} · ${COOL_LABEL[state.cooling]} · ${state.powerW} W · ${state.band === 'nir' ? 'NIR' : limits().model} head`;
  }

  /* ---------------- actions ---------------- */
  function refreshAll({design = true} = {}) {
    if (design && state.view) { state.view.detach(); state.view = null; }
    if (design) applyDesign();
    updateToolbar();
    renderCoolingFacts(); renderList(); renderFacts(); drawCompare();
    if (state.active) { attachView(); resimulate(true); }
  }
  function selectForm(id) {
    const f = formById(id);
    state.form = f.id;
    if (!f.cooling.includes(state.cooling)) state.cooling = f.cooling[0];
    refreshAll();
  }
  function setCooling(mode) {
    state.cooling = mode;
    const f = form();
    if (mode === 'water' && !f.cooling.includes('water')) state.form = 'water';
    else if (mode !== 'water' && !f.cooling.includes(mode)) state.form = 'mono_xcut';
    refreshAll();
  }
  /** The slider drives watts per head (NIR) or the current per LED (new UV head). */
  function renderPowerControl() {
    const L = live(), sh = uvHead?.shared;
    if ($('th-power-label')) $('th-power-label').textContent = L ? 'Drive current per LED' : 'Power per head';
    if ($('th-power-scale')) $('th-power-scale').innerHTML = L ? '<span>100 mA</span><span>NVSU233B</span><span>1000 mA</span>' : '<span>0 W</span><span>2 T-Lights per head</span><span>80 W</span>';
    if ($('th-driver-lbl')) $('th-driver-lbl').textContent = L ? 'Electrical per bar' : 'Per bar (1 T-Light, 2 channels)';
    if (dom.fine) dom.fine.disabled = L;
    if (L) {
      const mA = Math.round(1000 * sh.I), st = state.run?.steadyInfo;
      Object.assign(dom.power, {min: '100', max: '1000', step: '10'});
      dom.power.value = String(mA);
      dom.power.style.setProperty('--fill', (100 * (mA - 100) / 900) + '%');
      dom.powerVal.textContent = mA + ' mA';
      dom.power.setAttribute('aria-valuetext', mA + ' milliamps per LED');
      $('th-driver-val').textContent = st ? (st.electricalW / 2).toFixed(1) + ' W · ' + sh.n + ' LEDs' : '…';
      $('th-led-w').textContent = st ? (st.electricalW / 2 / sh.n).toFixed(2) + ' W' : '…';
      if (dom.ambient) dom.ambient.value = String(sh.Ta);
    } else {
      Object.assign(dom.power, {min: '0', max: String(MAX_HEAD_W), step: '1'});
      dom.power.value = String(state.powerW);
      dom.power.style.setProperty('--fill', (100 * state.powerW / MAX_HEAD_W) + '%');
      dom.powerVal.textContent = state.powerW + ' W';
      if (dom.ambient) dom.ambient.value = String(state.ambientC);
    }
  }
  function setPower(w, rerun = true) {
    if (live()) { renderPowerControl(); return; }
    state.powerW = Math.max(0, Math.min(MAX_HEAD_W, Math.round(w)));
    dom.power.value = String(state.powerW);
    dom.power.style.setProperty('--fill', (100 * state.powerW / MAX_HEAD_W) + '%');
    dom.powerVal.textContent = `${state.powerW} W`;
    // One T-Light per bar, 2 channels each: per bar = power / 2, per channel = power / 4.
    $('th-driver-val').textContent = `${state.powerW / 2} W · 2 × ${state.powerW / 4} W`;
    $('th-led-w').textContent = (state.powerW / LEDS_PER_HEAD).toFixed(2) + ' W';
    dom.power.setAttribute('aria-valuetext', state.powerW+' watts per head, '+state.powerW/2+' watts per bar, '+state.powerW/4+' watts per T-Light channel');
    dom.heatVal.textContent = headHeatW().toFixed(2) + ' W';
    $('th-uv-flux').textContent = (state.powerW - headHeatW()).toFixed(2) + ' W';
    updateToolbar();
    onPowerChange?.(state.powerW);
    if (rerun) { resimulate(); clearTimeout(cmpTimer); cmpTimer = setTimeout(() => ensureComparison(), 180); }
  }
  let cmpTimer = 0;
  function heatLoop(now) {
    state.raf = 0;                      // this frame has fired
    if (!state.playing || !state.active) return;
    const dt = state.last ? Math.min(.1, (now - state.last) / 1000) : 0;
    state.last = now;
    const solved = state.run ? state.run.times[state.run.times.length - 1] : 0;
    // Play up to what is solved; the solver runs well ahead of the playback.
    state.t = Math.min(3600, state.t + dt * state.speed, Math.max(solved, state.t));
    paint();
    if (state.t >= 3600) { setPlaying(false); return; }
    state.raf = requestAnimationFrame(heatLoop);
  }
  function setPlaying(on) {
    state.playing = Boolean(on) && state.active;
    if (state.playing) state.equilibrium = false;
    dom.play.textContent = state.playing ? '❚❚ Pause' : '▶ Play';
    if (state.playing && state.t >= 3600) state.t = 0;
    if (state.playing && !state.raf) { state.last = 0; state.raf = requestAnimationFrame(heatLoop); }
  }

  function wire() {
    for (const b of dom.rail) b.addEventListener('click', () => {
      const k = b.dataset.thDrawer;
      if (!state.collapsed && state.drawer === k) setCollapsed(true); else openDrawer(k);
    });
    $('btn-th-drawer-close')?.addEventListener('click', () => setCollapsed(true));
    $('btn-th-rail-collapse')?.addEventListener('click', () => setCollapsed(!state.collapsed));
    $('btn-th-map-min')?.addEventListener('click', () => {
      const btn = $('btn-th-map-min');
      const min = dom.mapWin.classList.toggle('is-min');
      btn.textContent = min ? '+' : '–';
      btn.setAttribute('aria-label', min ? 'Restore thermal window' : 'Minimise thermal window');
      btn.title = min ? 'Restore' : 'Minimise';
      if (!min) setTimeout(() => paint(true), 30);
    });
    for (const b of document.querySelectorAll('[data-th-band]')) b.addEventListener('click', () => {
      state.band = b.dataset.thBand === 'nir' ? 'nir' : 'uv';
      for (const x of document.querySelectorAll('[data-th-band]')) {
        const on = x.dataset.thBand === state.band;
        x.classList.toggle('is-active', on); x.setAttribute('aria-pressed', String(on));
      }
      // Fly to the head being solved.
      getSceneView?.()?.setFocusBand?.(state.band);
      jumpCameraPreset?.('led');
      $('btn-th-closeup')?.classList.add('is-active'); $('btn-th-overview')?.classList.remove('is-active');
      setPower(state.powerW, false);
      refreshAll({design: false});
      ensureComparison();
    });
    dom.time.addEventListener('input', () => { state.equilibrium = false; state.t = Number(dom.time.value); state.userPaused = true; setPlaying(false); paint(true); });
    dom.play.addEventListener('click', () => { state.userPaused = state.playing; setPlaying(!state.playing); });
    $('btn-th-reset').addEventListener('click', () => { state.equilibrium = false; state.t = 0; paint(true); });
    $('btn-th-steady').addEventListener('click', () => {
      state.equilibrium = !state.equilibrium;
      state.userPaused = true;
      setPlaying(false);
      paint(true);
    });
    for (const b of document.querySelectorAll('[data-th-speed]')) b.addEventListener('click', () => {
      state.speed = Number(b.dataset.thSpeed);
      for (const x of document.querySelectorAll('[data-th-speed]')) {
        x.classList.toggle('is-active', x === b);
        x.setAttribute('aria-pressed', String(x === b));
      }
    });
    dom.power.addEventListener('input', () => {
      if (live()) {
        const mA = Number(dom.power.value);
        dom.powerVal.textContent = mA + ' mA';
        dom.power.style.setProperty('--fill', (100 * (mA - 100) / 900) + '%');
        uvHead.set({I: mA / 1000});
        return;
      }
      setPower(Number(dom.power.value));
    });
    dom.ambient.addEventListener('change', () => {
      // Empty or invalid input keeps the last valid value (it never becomes 5 °C).
      const raw = dom.ambient.value.trim(), v = dom.ambient.valueAsNumber;
      if (!raw || !Number.isFinite(v)) {
        dom.ambient.value = String(state.ambientC);
        dom.ambient.title = 'Ambient 5–50 °C';
        return;
      }
      if (live()) { const Ta = Math.max(5, Math.min(50, v)); dom.ambient.value = String(Ta); uvHead.set({Ta}, {now: true}); return; }
      state.ambientC = Math.max(5, Math.min(50, v));
      dom.ambient.value = String(state.ambientC);
      resimulate(); ensureComparison();
    });
    for (const b of document.querySelectorAll('[data-th-scale]')) b.addEventListener('click', () => {
      state.scale = b.dataset.thScale;
      for (const x of document.querySelectorAll('[data-th-scale]')) {
        x.classList.toggle('is-active', x === b);
        x.setAttribute('aria-pressed', String(x === b));
      }
      paint(true);
    });
    dom.fine?.addEventListener('change', () => {
      state.res = dom.fine.checked ? 'fine' : 'standard';
      refreshAll({design: false});
    });
    dom.list?.addEventListener('click', e => { const b = e.target.closest('[data-pick-form]'); if (b) selectForm(b.dataset.pickForm); });
    for (const b of document.querySelectorAll('[data-th-cooling]')) b.addEventListener('click', () => setCooling(b.dataset.thCooling));
    $('th-flow')?.addEventListener('change', e => { state.flow = e.target.checked; setFlowVisible(state.flow); });
    $('btn-th-closeup')?.addEventListener('click', () => {
      jumpCameraPreset?.('led');
      $('btn-th-closeup').classList.add('is-active'); $('btn-th-overview').classList.remove('is-active');
    });
    $('btn-th-overview')?.addEventListener('click', () => {
      jumpCameraPreset?.('isometric');
      $('btn-th-overview').classList.add('is-active'); $('btn-th-closeup').classList.remove('is-active');
    });
    window.addEventListener('resize', () => { if (state.active) { drawCompare(); paint(true); } });
  }

  wire();
  for (const b of document.querySelectorAll('[data-th-cooling]')) b.dataset.coolTitle = b.title;
  uvHead?.subscribe(what => {
    if (!live()) return;
    if (what === 'result') resimulate(true);
    else if (what === 'busy') { dom.solveState.textContent = 'calculating…'; renderPowerControl(); }
    else if (what === 'params') renderPowerControl();
    else if (what === 'model' && state.active) uvHead.setHeatMode(true);
  });
  return {
    state,
    leaveAdvanced() { if (state.drawer === 'compare' || state.drawer === 'dims') openDrawer('run'); },
    /** First fit once the scene and the optics profiles are ready. */
    onSceneReady(powerW) {
      if (Number.isFinite(powerW)) setPower(Math.min(MAX_HEAD_W, powerW), false);
      applyDesign();
      updateToolbar();
      ensureComparison();
    },
    beforeUvChange() {
      if (state.band !== 'uv') return;
      state.view?.detach();
      state.view = null;
      state.abort?.abort();
      clearTimeout(resimTimer);
      ++state.simToken;
      state.run = null;
      state.compare = null;
      state.runKey = '';
    },
    onUvChange() {
      applyDesign();
      if (state.band !== 'uv') return;
      updateToolbar();
      if (state.active) { attachView(); resimulate(true); }
      ensureComparison(true);
    },
    /** The Lighting Lab swapped the optic: refit (new boards, new lift). */
    onOpticsChanged() {
      state.modelKey = '';
      applyDesign();
      ensureComparison(true);
      if (state.active) { attachView(); resimulate(true); }
    },
    onEnter() {
      state.active = true;
      updateToolbar();
      getSceneView?.()?.setFocusBand?.(state.band);
      applyDesign();
      attachView();
      ensureComparison();
      renderCoolingFacts(); renderList();
      if (!state.run || state.runKey !== runKey()) resimulate(true);
      else { paint(true); setPlaying(!state.userPaused && state.t < 3600); }
      setTimeout(() => { drawCompare(); paint(true); }, 260);
    },
    onLeave() {
      state.active = false;
      setPlaying(false);
      state.view?.detach();
      state.view = null;
      uvHead?.setHeatMode(false);
    },
    onHighResChanged() {
      setFlowVisible(state.flow);
      if (state.active) {
        attachView();
        paint(true);
      }
    },
    onWindowResize() {
      if (state.active && !dom.mapWin?.classList.contains('is-min')) paint(true);
    },
    getDesign: () => ({form: form(), cooling: state.cooling, tm: tmOf('uv'), nirTm: tmOf('nir'), liftMm: liftOf()}),
    /** Data for the estimate report: all designs and the current run. */
    async getReportData() {
      const tmByBand = {uv:tmOf('uv'), nir:tmOf('nir')};
      if (!tmByBand.uv) return null;
      const out = {powerW: state.powerW, ambientC: state.ambientC, designs: []};
      for (const band of ['uv', 'nir']) {
        const opts = {uvSource: sourceId(band), heatW: headHeatW(state.powerW, band), electricalW: state.powerW, ambientC: state.ambientC};
        for (const f of FORMS) {
          const model = buildThermalModel(tmByBand[band], f, {res: RESOLUTIONS.standard});
          for (const c of f.cooling) {
            const st = steadyThermal(model, {...opts, cooling: c});
            out.designs.push({band, form: f, cooling: c, tj: st.tj, tmax: st.tmax, rSink: st.rSink, rJA: st.rJA, heatW: st.heatW,
              mass_g: model.mass_kg * 1000, area_cm2: model.area_m2 * 1e4, volume_cm3: model.volume_cm3, tWater: st.tWater,
              fan: st.fan, water: st.water, t95: st.t95Estimate});
          }
          await new Promise(r => setTimeout(r, 0));
        }
      }
      out.current = {form: form(), cooling: state.cooling, band: state.band, run: state.run ? {steadyTj: state.run.steadyTj, steadyMax: state.run.steadyMax, t95: state.run.t95} : null};
      return out;
    },
  };
}
