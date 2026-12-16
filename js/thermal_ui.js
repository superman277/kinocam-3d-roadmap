/**
 * KinoCam Thermal tab: LED holder design and heat propagation.
 *
 * Owns the holder design fitted to both LED heads (shown in every tab), the
 * cooling mode, the solver mesh, the transient solution (solved in time
 * slices, painted progressively), the 2D cross-section map, the warm-up
 * chart, the ranked design list, the engineering spec and the comparison of
 * all designs. Uses the optic chosen in the Lighting Lab (its
 * thermal_model and lift) through getOpticsPreset().
 */
import {buildThermalModel, steadyThermal, simulateThermalAsync, wallPlugEfficiency, waterLoop, turbo, NICHIA, RESOLUTIONS} from './thermal.js';
import {FORMS, formById, HOLDER, FAN, WATER, BOARD, holderEnvelope} from './holder.js';
import {attachThermalView} from './thermal_view.js';

const TITLES = {run: 'Heat', holder: 'Holder', cooling: 'Cooling', mesh: 'Mesh', compare: 'Compare', dims: 'Dims'};
const COOL_LABEL = {passive: 'passive', fan: 'fans', water: 'water'};
const escHtml = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const fmtClock = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const tjClass = v => v >= NICHIA.tj_max ? 'is-bad' : v >= NICHIA.tj_rated ? 'is-warn' : 'is-ok';
const tjColor = v => v >= NICHIA.tj_max ? '#ef4444' : v >= NICHIA.tj_rated ? '#f59e0b' : '#34d399';
const turboCss = t => { const [r, g, b] = turbo(t); return `rgb(${Math.round(255 * r)},${Math.round(255 * g)},${Math.round(255 * b)})`; };
const heatGradient = () => 'linear-gradient(90deg,' + Array.from({length: 11}, (_, i) => turboCss(i / 10)).join(',') + ')';

export function createThermalController({getSceneView, getOpticsPreset, jumpCameraPreset, onDesignChange}) {
  const $ = id => document.getElementById(id);
  const state = {
    band: 'uv', powerW: 20, ambientC: 25, cooling: 'passive', form: 'mono_xcut', res: 'standard',
    scale: 'absolute', axis: 'area', t: 0, playing: false, speed: 60, last: 0, raf: 0,
    run: null, runKey: '', model: null, modelKey: '', view: null, compare: null, compareKey: '', compareToken: 0,
    simToken: 0, abort: null, active: false, drawer: 'run', collapsed: false, flow: true, cells: false,
    solveMs: 0, convergence: null, lastPainted: -1,
  };
  const dom = {
    layout: $('thermal-layout'), title: $('th-drawer-title'),
    rail: Array.from(document.querySelectorAll('.rail-btn[data-th-drawer]')),
    panes: Object.fromEntries(Object.keys(TITLES).map(k => [k, $('th-drawer-' + k)])),
    time: $('th-time'), clock: $('th-clock'), play: $('btn-th-play'), power: $('th-power'), powerVal: $('th-power-val'),
    heatVal: $('th-heat-val'), ambient: $('th-ambient'), solveState: $('th-solve-state'), kpis: $('th-kpis'),
    list: $('th-form-list'), spec: $('th-spec'), specSub: $('th-spec-sub'), coolNote: $('th-cool-note'),
    coolFacts: $('th-cool-facts'), meshFacts: $('th-mesh-facts'), scatter: $('th-scatter'), facts: $('th-facts'),
    tmax: $('th-tmax'), tj: $('th-tj'), steady: $('th-steady'), bar: $('th-bar'), barLo: $('th-bar-lo'), barHi: $('th-bar-hi'),
    section: $('th-section'), chart: $('th-chart'), note: $('th-note'), mapSub: $('th-map-sub'), mapWin: $('th-map-window'),
    toolbarTitle: $('th-toolbar-title'),
  };

  /* ---------------- context ---------------- */
  const optics = () => getOpticsPreset?.() || null;
  const tmOf = () => optics()?.thermal_model || null;
  const liftOf = () => optics()?.geometry?.mount_lift_mm ?? 0;
  const form = () => formById(state.form);
  const channel = () => state.band === 'nir' ? 'NIR' : 'UV';
  function headHeatW() {
    const p = state.powerW;
    return state.band === 'nir' ? p * (1 - .42) : p * (1 - wallPlugEfficiency(p));
  }

  /** Fit the design to both heads (visible in every tab). */
  function applyDesign() {
    const view = getSceneView?.(), tm = tmOf();
    if (!view?.setHeatsinkDesign || !tm) return false;
    view.setHeatsinkDesign({form: form(), tm, cooling: state.cooling, liftMm: liftOf()});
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
    setTimeout(() => { getSceneView?.()?.resize?.(); drawScatter(); paint(true); }, 200);
  }
  function openDrawer(name) {
    if (!dom.panes[name]) return;
    state.drawer = name;
    dom.title.textContent = TITLES[name];
    for (const [k, p] of Object.entries(dom.panes)) { p.hidden = k !== name; p.classList.toggle('is-active', k === name); }
    setCollapsed(false);
    if (name === 'compare') setTimeout(drawScatter, 220);
  }

  /* ---------------- solving ---------------- */
  function ensureModel() {
    const tm = tmOf();
    if (!tm) return null;
    const key = [optics()?.id, state.form, state.res].join('|');
    if (state.modelKey !== key) {
      const t0 = performance.now();
      state.model = buildThermalModel(tm, form(), {res: RESOLUTIONS[state.res]});
      state.modelKey = key;
      state.buildMs = performance.now() - t0;
    }
    return state.model;
  }

  function attachView() {
    state.view?.detach();
    state.view = null;
    const view = getSceneView?.(), model = ensureModel();
    if (!view || !model || !state.active) return;
    try {
      state.view = attachThermalView(view, channel(), model, liftOf());
    } catch (err) { console.warn('KinoCam: heat view unavailable', err); }
  }

  function runKey() {
    return [state.modelKey, state.band, state.cooling, state.powerW, state.ambientC].join('|');
  }

  let resimTimer = 0;
  function resimulate(now = false) {
    clearTimeout(resimTimer);
    const go = () => {
      const model = ensureModel();
      if (!model) return;
      state.abort?.abort();
      const ctl = state.abort = new AbortController();
      const token = ++state.simToken;
      const key = runKey();
      state.run = null;
      dom.solveState.textContent = 'solving…';
      const t0 = performance.now();
      const opts = {heatW: headHeatW(), cooling: state.cooling, ambientC: state.ambientC, tEnd: 3600};
      if (state.res === 'fine') {
        // Start the fine solve from the standard one (same holder, 0.5 mm).
        const coarse = buildThermalModel(tmOf(), form(), {res: RESOLUTIONS.standard});
        opts.hint = steadyThermal(coarse, opts);
      }
      let lastPaint = 0;
      simulateThermalAsync(model, opts, (p, run) => {
        if (token !== state.simToken) return;
        state.run = run;
        state.runKey = key;
        dom.solveState.textContent = p < 1 ? `solving ${Math.round(p * 100)} %` : '';
        const now = performance.now();
        if (now - lastPaint > 120 || p >= 1) { lastPaint = now; paint(true); }
      }, {signal: ctl.signal}).then(run => {
        if (token !== state.simToken) return;
        state.solveMs = performance.now() - t0;
        state.run = run;
        dom.solveState.textContent = `solved in ${(state.solveMs / 1000).toFixed(1)} s`;
        renderKpis(); renderCoolingFacts(); renderMeshFacts();
        paint(true);
      }).catch(err => { if (err?.name !== 'AbortError') console.warn('KinoCam: thermal solve failed', err); });
    };
    if (now) go(); else resimTimer = setTimeout(go, 160);
  }

  /** Steady state of every design (and each of its cooling modes) at 0.5 mm. */
  function ensureComparison(force = false) {
    const p = optics(), tm = tmOf();
    if (!tm) return;
    const key = [p?.id, state.band, state.powerW, state.ambientC].join('|');
    if (!force && state.compareKey === key && state.compare) return;
    state.compareKey = key;
    const token = ++state.compareToken, rows = [];
    const opts = {heatW: headHeatW(), ambientC: state.ambientC};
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
  function range(run) {
    const hi = Math.max(run.ambientC + 10, Math.ceil(Math.max(run.steadyMax, ...run.tmax.slice(-1)) / 5) * 5);
    return [Math.floor(run.ambientC / 5) * 5, hi];
  }
  function paint(force = false) {
    const run = state.run;
    if (!run || !state.active) return;
    const solvedT = run.times[run.times.length - 1];
    const t = Math.min(state.t, solvedT);
    if (!force && Math.abs(t - state.lastPainted) < .25) return;
    state.lastPainted = t;
    const s = run.sample(t);
    let [lo, hi] = range(run);
    if (state.scale === 'gradient') {
      let a = Infinity, b = -Infinity;
      for (const n of run.model.solidIdx) { const v = s.field[n]; if (v < a) a = v; if (v > b) b = v; }
      lo = Math.floor(a * 10) / 10; hi = Math.max(lo + .2, Math.ceil(b * 10) / 10);
    }
    state.view?.setRange(lo, hi);
    state.view?.update(s.field);
    dom.time.value = String(Math.round(state.t));
    dom.time.style.setProperty('--fill', (100 * state.t / 3600) + '%');
    dom.clock.textContent = 't = ' + fmtClock(state.t) + (state.t > solvedT + 1 ? ' (solving)' : '');
    const cls = v => v >= NICHIA.tj_max ? 'is-bad' : v >= NICHIA.tj_rated ? 'is-warn' : '';
    dom.tmax.textContent = s.tmax.toFixed(1) + ' °C';
    dom.tj.textContent = s.tj.toFixed(1) + ' °C';
    dom.tj.className = cls(s.tj);
    dom.steady.textContent = run.steadyTj.toFixed(1) + ' °C';
    dom.steady.className = cls(run.steadyTj);
    dom.bar.style.background = heatGradient();
    const dec = hi - lo < 10 ? 1 : 0;
    dom.barLo.textContent = lo.toFixed(dec) + ' °C';
    dom.barHi.textContent = hi.toFixed(dec) + ' °C';
    dom.mapSub.textContent = `${form().short} · ${state.powerW} W · ${COOL_LABEL[state.cooling]} · t ${fmtClock(t)}`;
    drawSection(run, s, lo, hi);
    drawChart(run, t, range(run)[0]);
    const st = run.steadyInfo, bad = st.tj >= NICHIA.tj_max;
    dom.note.className = 'heat-note' + (bad ? ' is-bad' : '');
    dom.note.textContent = `${form().short} · ${headHeatW().toFixed(1)} W of heat into the ${state.band.toUpperCase()} head · ` +
      `${state.cooling === 'water' ? 'coolant at ' + st.tWater.toFixed(1) + ' °C' : state.cooling === 'fan' ? 'extraction fans' : 'natural convection + radiation'}` +
      ` · ambient ${state.ambientC} °C · ${run.model.res} mm cells. ` + (bad ? 'Junction exceeds 130 °C.' : `Junction settles at ${st.tj.toFixed(0)} °C.`);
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
    const W = Math.max(200, Math.round(rect.width));
    const H = Math.round(Math.min(W * nz / cols, 190));
    c.style.height = H + 'px';
    if (c.width !== W * dpr || c.height !== H * dpr) { c.width = W * dpr; c.height = H * dpr; }
    const ctx = c.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const scale = Math.min(W / cols, H / nz), ox = (W - cols * scale) / 2, oy = (H - nz * scale) / 2;
    ctx.imageSmoothingEnabled = !state.cells;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(off, ox, oy, cols * scale, nz * scale);
    const px = y => ox + (y + yMax) / res * scale, pz = z => oy + (nz - (z - z0) / res) * scale;
    if (state.cells && scale >= 3) {
      ctx.strokeStyle = 'rgba(0,0,0,.28)'; ctx.lineWidth = .5;
      ctx.beginPath();
      for (let k = 0; k <= cols; k++) { ctx.moveTo(ox + k * scale, oy); ctx.lineTo(ox + k * scale, oy + nz * scale); }
      for (let k = 0; k <= nz; k++) { ctx.moveTo(ox, oy + k * scale); ctx.lineTo(ox + cols * scale, oy + k * scale); }
      ctx.stroke();
    }
    ctx.font = '10px "JetBrains Mono", Consolas, monospace';
    ctx.textAlign = 'center';
    // Camera line of sight through the slot (Y = 0).
    if (m.form.kind === 'mono') {
      ctx.setLineDash([3, 3]); ctx.strokeStyle = 'rgba(125,211,252,.75)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(px(0), oy); ctx.lineTo(px(0), oy + nz * scale); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(125,211,252,.9)'; ctx.fillText('camera', px(0), oy + 10);
    }
    // LED faces of both rows.
    const tm = m.tm;
    for (const sgn of [1, -1]) {
      const y = sgn * tm.F1[0], z = tm.F1[1];
      ctx.fillStyle = state.band === 'nir' ? '#ff7765' : '#b69cff';
      ctx.beginPath(); ctx.arc(px(y), pz(z), 2.6, 0, Math.PI * 2); ctx.fill();
    }
    ctx.fillStyle = '#f4f4f6';
    ctx.fillText(`Tj ${s.tj.toFixed(0)} °C`, px(tm.F1[0]) + (px(tm.F1[0]) > W - 40 ? -28 : 30), pz(tm.F1[1]) + 12);
    // Hot spot.
    const hi_ = hotAt % nx, hj = Math.floor(hotAt / nx), hy = y0 + (hi_ + .5) * res, hz = z0 + (hj + .5) * res;
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.arc(px(hy), pz(hz), 4, 0, Math.PI * 2); ctx.stroke();
    // 10 mm scale bar.
    const sb = 10 / res * scale;
    ctx.strokeStyle = 'rgba(244,244,246,.8)'; ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.moveTo(W - 8 - sb, H - 8); ctx.lineTo(W - 8, H - 8); ctx.stroke();
    ctx.fillStyle = 'rgba(244,244,246,.8)'; ctx.fillText('10 mm', W - 8 - sb / 2, H - 12);
  }

  function drawChart(run, t, lo) {
    const c = dom.chart;
    if (!c) return;
    const rect = c.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = Math.max(200, Math.round(rect.width)), H = Math.max(90, Math.round(rect.height));
    if (c.width !== W * dpr || c.height !== H * dpr) { c.width = W * dpr; c.height = H * dpr; }
    const ctx = c.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const padL = 34, padR = 8, padT = 8, padB = 18;
    const top = Math.max(run.steadyTj, ...run.tj, 60) * 1.06;
    const T0 = 3600;
    const sx = x => padL + (W - padL - padR) * x / T0;
    const sy = y => padT + (H - padT - padB) * (1 - (y - lo) / (top - lo));
    ctx.font = '10px "JetBrains Mono", Consolas, monospace';
    ctx.fillStyle = '#8b8f9c'; ctx.strokeStyle = 'rgba(255,255,255,.07)'; ctx.lineWidth = 1;
    const step = top - lo > 120 ? 40 : top - lo > 60 ? 20 : 10;
    for (let v = Math.ceil(lo / step) * step; v <= top; v += step) {
      ctx.beginPath(); ctx.moveTo(padL, sy(v)); ctx.lineTo(W - padR, sy(v)); ctx.stroke();
      ctx.textAlign = 'right'; ctx.fillText(v + '°', padL - 4, sy(v) + 3);
    }
    ctx.textAlign = 'center';
    for (const mnt of [0, 15, 30, 45, 60]) ctx.fillText(mnt + ' min', sx(mnt * 60), H - 5);
    for (const [limit, col] of [[NICHIA.tj_max, '#ef4444'], [NICHIA.tj_rated, '#f59e0b']]) {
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
    ctx.strokeStyle = 'rgba(255,255,255,.55)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(sx(t), padT); ctx.lineTo(sx(t), H - padB); ctx.stroke();
    const s = run.sample(t);
    for (const [v, col] of [[s.tj, '#ff7a45'], [s.tmax, '#f4f4f6']]) {
      ctx.fillStyle = col; ctx.beginPath(); ctx.arc(sx(t), sy(v), 2.6, 0, Math.PI * 2); ctx.fill();
    }
    const ly = H - padB - 8;
    ctx.textAlign = 'right';
    let x = W - padR - 4;
    for (const [label, col] of [['fins mean', 'rgba(160,170,190,.9)'], ['T max', '#f4f4f6'], ['Tj', '#ff7a45'], ...(run.water ? [['coolant', '#5aa9ff']] : [])]) {
      ctx.fillStyle = col; ctx.fillText(label, x, ly); x -= ctx.measureText(label).width + 12;
    }
  }

  /* ---------------- panels ---------------- */
  function renderKpis() {
    const run = state.run;
    if (!dom.kpis) return;
    if (!run) { dom.kpis.innerHTML = ''; return; }
    const st = run.steadyInfo, t95 = run.t95;
    dom.kpis.innerHTML = `
      <div class="lab-kpi"><span class="lab-kpi__lbl">Steady T<sub>j</sub></span><strong class="lab-kpi__val ${tjClass(st.tj)}">${st.tj.toFixed(1)} °C</strong></div>
      <div class="lab-kpi"><span class="lab-kpi__lbl">Holder max</span><strong class="lab-kpi__val">${st.tmax.toFixed(1)} °C</strong></div>
      <div class="lab-kpi"><span class="lab-kpi__lbl">R junction→air</span><strong class="lab-kpi__val">${st.rJA.toFixed(2)} K/W</strong></div>
      <div class="lab-kpi"><span class="lab-kpi__lbl">95 % warm-up</span><strong class="lab-kpi__val">${t95 ? fmtClock(t95) + ' min' : '> 60 min'}</strong></div>`;
  }

  function renderDesignPanel() {
    renderList(); renderSpec(); renderFacts(); drawScatter(); renderCoolingFacts(); renderMeshFacts();
  }

  function renderList() {
    const rows = state.compare, el = dom.list;
    if (!el) return;
    if (!rows) { el.innerHTML = '<span class="mono-muted">Solving the designs…</span>'; return; }
    const pick = r => r.res[effectiveCooling(r.form)];
    const sorted = rows.slice().sort((a, b) => pick(a).tj - pick(b).tj);
    const best = Math.max(...rows.map(r => 1 / pick(r).rSink));
    el.innerHTML = sorted.map(r => {
      const st = pick(r), active = r.form.id === state.form, c = effectiveCooling(r.form);
      const pct = Math.max(3, 100 * (1 / st.rSink) / best);
      const tag = r.form.glb ? '<span class="study-tag study-tag--cat">Drawn</span>'
        : c === 'water' ? '<span class="study-tag study-tag--water">Water</span>'
        : r.form.id === 'mono_xcut' ? '<span class="study-tag study-tag--win">Default</span>' : '';
      return `<button type="button" role="option" aria-selected="${active}" class="study-bar-row ${active ? 'is-active' : ''}"
          data-pick-form="${r.form.id}" style="--hs-col:${tjColor(st.tj)}" title="${escHtml(r.form.label)} · ${COOL_LABEL[c]} · R ${st.rSink.toFixed(2)} K/W per head">
        <span class="study-bar-name">${escHtml(r.form.short)} ${tag}</span>
        <span class="study-bar-track"><span class="study-bar-fill" style="width:${pct.toFixed(1)}%"></span></span>
        <span class="study-bar-val ${tjClass(st.tj)}">${st.tj.toFixed(0)} °C <small>${COOL_LABEL[c]}</small></span>
      </button>`;
    }).join('');
  }

  function renderSpec() {
    const f = form(), tm = tmOf();
    if (!dom.spec || !tm) return;
    const env = holderEnvelope(f, tm), sec = env.section, e = sec.extent, fin = sec.fin;
    const row = selectedRow(), m = row?.model;
    const dx = env.x[1] - env.x[0], dy = env.y[1] - env.y[0], dz = env.z[1] - env.z[0];
    const lowest = Math.min(env.z[0], ...sec.regions.filter(r => r.kind !== 'pcb').flatMap(r => r.pts.map(p => p[1])));
    const lines = [
      ['Envelope X × Y × Z', `${dx.toFixed(0)} × ${dy.toFixed(0)} × ${dz.toFixed(0)} mm`],
      ['Above the mean flour', `${lowest.toFixed(1)} → ${env.z[1].toFixed(1)} mm (optics below: 3.4 mm)`],
    ];
    if (m) lines.push(['Mass · surface (head)', `${(m.mass_kg * 1000).toFixed(0)} g · ${(m.area_m2 * 1e4).toFixed(0)} cm²`]);
    lines.push(['Material', f.kind === 'row' ? '6063-T5 extrusions + carrier frame' : HOLDER.material]);
    lines.push(['Process', f.process]);
    lines.push(['Boards', `2 × Al-core MCPCB ${(2 * 29.1).toFixed(1)} × ${(BOARD.u[1] - BOARD.u[0]).toFixed(1)} × 1.6 mm, 5 × M2.5 each, tilted 35°`]);
    lines.push(['Interface', HOLDER.tim]);
    if (f.kind === 'mono') {
      lines.push(['Camera slot', `${(2 * e.ySlot).toFixed(1)} mm along the whole line; ${HOLDER.WALL} mm walls to ${e.zTip.toFixed(0)} mm`]);
      lines.push(['End plates', `rear ${HOLDER.END} mm (2 × M4 into the hanger yoke, 4 × M3), front bridge ${HOLDER.END} mm (6 × M3)`]);
    }
    if (fin?.type === 'xcut') lines.push(['Fins', `${fin.n} cross-cut plates · ${fin.t} mm thick · ${fin.h} mm high · ${fin.gap.toFixed(1)} mm gap`]);
    else if (fin?.type === 'long') lines.push(['Fins', `${fin.n} plates per half along the line · ${fin.t} mm · ${fin.h} mm high · ${fin.gap.toFixed(1)} mm gap`]);
    else if (fin?.type === 'pin') lines.push(['Pins', `Ø${fin.d} mm × ${fin.h} mm · pitch ${fin.pitchY} × ${fin.pitchX} mm · ${fin.columns.length * Math.round(HOLDER.L / fin.pitchX)} per half`]);
    if (f.channel) {
      lines.push(['Cold plate', `Ø${f.channel.d} mm gun-drilled channel per half, ${(-f.channel.w + BOARD.w[0] - f.channel.d / 2).toFixed(1)} mm wall to the board`]);
      lines.push(['Coolant loop', `${WATER.flow_lpm} L/min per head · ${WATER.hose} · front U-bend, rear fittings`]);
      lines.push(['Remote cooler', `${WATER.unit_mm.join(' × ')} mm on the bench, ${Math.abs(WATER.unit_pos_mm[0]).toFixed(0)} mm behind the line; 120 mm fan blows away from the belt`]);
    }
    if (state.cooling === 'fan' && f.kind === 'mono') lines.push(['Fans', `4 × ${FAN.size_mm} mm per head on a hood, tilted ${FAN.tilt_deg}° outward, extraction`]);
    dom.specSub.textContent = f.short;
    dom.spec.innerHTML = `<p>${escHtml(f.note)}</p>` + lines.map(([k, v]) => `<span>${escHtml(k)}</span><strong>${escHtml(v)}</strong>`).join('');
  }

  function renderCoolingFacts() {
    const run = state.run;
    for (const b of document.querySelectorAll('[data-th-cooling]')) {
      b.classList.toggle('is-active', b.dataset.thCooling === state.cooling);
    }
    if (dom.coolNote) dom.coolNote.textContent = state.cooling === 'water'
      ? WATER.label + '. No air is moved at the belt.'
      : state.cooling === 'fan' ? FAN.label + '. Air enters at the outer side of the fins and leaves away from the flour and the camera slot.'
      : 'Natural convection and radiation only: zero airflow at the flour, nothing to clean or fail.';
    if (!dom.coolFacts) return;
    const st = run?.steadyInfo;
    if (!st) { dom.coolFacts.innerHTML = '<span>Solving…</span><strong></strong>'; return; }
    let html = `<span>h fins / open faces</span><strong>${st.h.channel.toFixed(1)} / ${st.h.open.toFixed(1)} W/m²K</strong>`;
    if (state.cooling === 'fan' && st.fan) {
      const fo = st.fan;
      html += `<span>Fans</span><strong>${FAN.per_row * 2} × ${FAN.size_mm} mm per head · ${(fo.power_w * 2).toFixed(1)} W</strong>
        <span>Airflow per row</span><strong>${(fo.Q * 60000).toFixed(0)} L/min · ${(fo.Q * 3600).toFixed(1)} m³/h</strong>
        <span>Between the fins</span><strong>${fo.V.toFixed(2)} m/s · Δp ${fo.dp.toFixed(1)} Pa · Re ${fo.re.toFixed(0)}</strong>`;
    }
    if (state.cooling === 'water' && st.water) {
      const w = st.water;
      html += `<span>Coolant</span><strong>${WATER.flow_lpm} L/min · ${w.V.toFixed(2)} m/s · Re ${w.re.toFixed(0)}</strong>
        <span>h in the channel</span><strong>${w.h.toFixed(0)} W/m²K</strong>
        <span>Coolant temperature</span><strong>${st.tWater.toFixed(1)} °C (ambient + ${(st.tWater - state.ambientC).toFixed(1)} K)</strong>
        <span>Rise along the channel</span><strong>${(st.heatW / w.mdotCp).toFixed(2)} K</strong>
        <span>Loop Δp · pump · cooler fan</span><strong>${(w.dp / 1000).toFixed(1)} kPa · ${w.pump_w} W · ${w.fan_w} W</strong>
        <span>Radiator (both heads)</span><strong>${w.R_rad} K/W water to air</strong>`;
    }
    html += `<span>Heat into the head</span><strong>${st.heatW.toFixed(1)} W (${(st.heatW / 2).toFixed(1)} W per row)</strong>`;
    dom.coolFacts.innerHTML = html;
  }

  function renderMeshFacts() {
    for (const b of document.querySelectorAll('[data-th-res]')) b.classList.toggle('is-active', b.dataset.thRes === state.res);
    const m = state.model;
    if (!dom.meshFacts || !m) return;
    const conv = state.convergence;
    dom.meshFacts.innerHTML = `
      <span>Cell size</span><strong>${m.res} mm</strong>
      <span>Solid cells (both halves)</span><strong>${m.cells.toLocaleString('en-US')}</strong>
      <span>Grid (one half)</span><strong>${m.nx} × ${m.nz}</strong>
      <span>Transient 0 → 60 min</span><strong>${state.solveMs ? (state.solveMs / 1000).toFixed(1) + ' s' : '…'}</strong>
      <span>Grid convergence (steady T<sub>j</sub>)</span><strong>${conv ? `${conv.std.toFixed(2)} → ${conv.fine.toFixed(2)} °C (Δ ${(conv.fine - conv.std).toFixed(2)} K)` : '<button id="btn-th-converge" class="btn-outline btn-xs" type="button">Check 0.5 vs 0.25 mm</button>'}</strong>`;
    $('btn-th-converge')?.addEventListener('click', () => {
      const tm = tmOf(), opts = {heatW: headHeatW(), cooling: state.cooling, ambientC: state.ambientC};
      $('btn-th-converge').textContent = 'solving…';
      setTimeout(() => {
        const a = steadyThermal(buildThermalModel(tm, form(), {res: RESOLUTIONS.standard}), opts);
        const b = steadyThermal(buildThermalModel(tm, form(), {res: RESOLUTIONS.fine}), {...opts, hint: a});
        state.convergence = {std: a.tj, fine: b.tj};
        renderMeshFacts();
      }, 30);
    });
  }

  function renderFacts() {
    const row = selectedRow();
    if (!dom.facts) return;
    if (!row) { dom.facts.innerHTML = '<span>Solving…</span><strong></strong>'; return; }
    const c = effectiveCooling(row.form), st = row.res[c], m = row.model;
    const area = m.area_m2, massG = m.mass_kg * 1000, vol = m.volume_cm3, G = 1 / st.rSink;
    const derate = 100 * -0.0028 * (st.tj - 25);
    dom.facts.innerHTML = `
      <span>Steady T<sub>j</sub> / holder max</span><strong class="${tjClass(st.tj)}">${st.tj.toFixed(0)} / ${st.tmax.toFixed(0)} °C</strong>
      <span>R holder→air · junction→air</span><strong>${st.rSink.toFixed(2)} · ${st.rJA.toFixed(2)} K/W</strong>
      <span>Surface · mass · envelope</span><strong>${(area * 1e4).toFixed(0)} cm² · ${massG.toFixed(0)} g · ${vol.toFixed(0)} cm³</strong>
      <span title="Heat removed per kelvin and per m² of surface">Surface efficiency 1/(R·A)</span><strong>${(G / area).toFixed(1)} W/m²K</strong>
      <span title="Conductance per 100 g of aluminium">Mass efficiency</span><strong>${(G / massG * 100).toFixed(2)} W/K per 100 g</strong>
      <span title="Conductance per 100 cm³ of envelope">Volume efficiency</span><strong>${(G / vol * 100).toFixed(2)} W/K per 100 cm³</strong>
      <span>Fin efficiency</span><strong>${row.form.fin ? (100 * st.finEfficiency).toFixed(0) + ' %' : '–'}</strong>
      <span>UV flux at steady T<sub>j</sub></span><strong>${derate.toFixed(0)} %</strong>`;
  }

  function drawScatter() {
    const c = dom.scatter, rows = state.compare;
    if (!c || !rows) return;
    const rect = c.getBoundingClientRect();
    if (rect.width < 10) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1), W = Math.round(rect.width), H = Math.round(rect.height);
    c.width = W * dpr; c.height = H * dpr;
    const ctx = c.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const axis = state.axis;
    const xOf = r => axis === 'mass' ? r.model.mass_kg * 1000 : axis === 'volume' ? r.model.volume_cm3 : r.model.area_m2 * 1e4;
    const unit = axis === 'mass' ? 'g' : axis === 'volume' ? 'cm³' : 'cm²';
    const xs = rows.map(xOf), ys = rows.flatMap(r => Object.values(r.res).map(v => v.tj));
    const padL = 34, padR = 10, padT = 10, padB = 22;
    const x1 = Math.max(...xs) * 1.12;
    const y0 = Math.floor(state.ambientC / 10) * 10, y1 = Math.max(140, Math.ceil(Math.max(...ys) / 10) * 10 + 10);
    const sx = x => padL + (W - padL - padR) * x / x1;
    const sy = y => padT + (H - padT - padB) * (1 - (y - y0) / (y1 - y0));
    ctx.font = '10px "JetBrains Mono", Consolas, monospace';
    ctx.strokeStyle = 'rgba(255,255,255,.07)'; ctx.fillStyle = '#8b8f9c'; ctx.lineWidth = 1;
    const ys0 = y1 - y0 > 120 ? 40 : 20;
    for (let v = Math.ceil(y0 / ys0) * ys0; v <= y1; v += ys0) {
      ctx.beginPath(); ctx.moveTo(padL, sy(v)); ctx.lineTo(W - padR, sy(v)); ctx.stroke();
      ctx.textAlign = 'right'; ctx.fillText(v + '°', padL - 4, sy(v) + 3);
    }
    const xstep = [50, 100, 200, 250, 500, 1000].find(s => x1 / s <= 6) || 1000;
    ctx.textAlign = 'center';
    for (let v = 0; v <= x1; v += xstep) ctx.fillText(String(v), sx(v), H - 8);
    ctx.textAlign = 'right'; ctx.fillText(unit, W - padR, H - 8);
    for (const [limit, col] of [[NICHIA.tj_max, '#ef4444'], [NICHIA.tj_rated, '#f59e0b']]) {
      if (limit > y1) continue;
      ctx.setLineDash([4, 3]); ctx.strokeStyle = col; ctx.globalAlpha = .65;
      ctx.beginPath(); ctx.moveTo(padL, sy(limit)); ctx.lineTo(W - padR, sy(limit)); ctx.stroke();
      ctx.setLineDash([]); ctx.globalAlpha = 1;
    }
    const placed = [];
    for (const r of rows) {
      const x = sx(xOf(r)), sel = r.form.id === state.form;
      const pts = Object.entries(r.res).map(([k, v]) => [k, sy(v.tj)]);
      if (pts.length > 1) {
        ctx.strokeStyle = sel ? 'rgba(224,70,34,.8)' : 'rgba(150,160,180,.35)'; ctx.lineWidth = sel ? 1.6 : 1;
        ctx.beginPath(); ctx.moveTo(x, pts[0][1]); ctx.lineTo(x, pts[1][1]); ctx.stroke();
      }
      for (const [k, y] of pts) {
        if (k === 'passive') { ctx.fillStyle = sel ? '#e04622' : '#c9ccd6'; ctx.beginPath(); ctx.arc(x, y, sel ? 4.2 : 3.2, 0, Math.PI * 2); ctx.fill(); }
        else if (k === 'fan') { ctx.strokeStyle = sel ? '#e04622' : '#8fe3ff'; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.arc(x, y, sel ? 4 : 3.2, 0, Math.PI * 2); ctx.stroke(); }
        else { ctx.fillStyle = sel ? '#e04622' : '#5aa9ff'; ctx.beginPath(); ctx.moveTo(x, y - 4.5); ctx.lineTo(x + 4.5, y); ctx.lineTo(x, y + 4.5); ctx.lineTo(x - 4.5, y); ctx.closePath(); ctx.fill(); }
      }
      const yp = pts[0][1];
      ctx.font = (sel ? '600 ' : '') + '10px "Inter","Segoe UI",sans-serif';
      const label = r.form.short.replace('Integrated ', ''), tw = ctx.measureText(label).width, th = 11;
      const slots = [[x + 6, yp - th / 2], [x - 6 - tw, yp - th / 2], [x - tw / 2, yp - 7 - th], [x - tw / 2, yp + 6],
        [x + 6, yp - th * 1.6], [x - 6 - tw, yp - th * 1.6], [x + 6, yp + th * .6], [x - 6 - tw, yp + th * .6]];
      const free = ([lx, ly]) => lx >= padL + 1 && lx + tw <= W - padR && ly >= padT && ly + th <= H - padB &&
        !placed.some(q => lx < q[0] + q[2] + 2 && lx + tw + 2 > q[0] && ly < q[1] + q[3] && ly + th > q[1]);
      const [lx, ly] = slots.find(free) || slots[0];
      placed.push([lx, ly, tw, th]);
      ctx.fillStyle = sel ? '#f4f4f6' : '#a6aab6';
      ctx.textAlign = 'left';
      ctx.fillText(label, lx, ly + th - 2);
      ctx.font = '10px "JetBrains Mono", Consolas, monospace';
    }
  }

  function updateToolbar() {
    if (dom.toolbarTitle) dom.toolbarTitle.textContent = `${form().short} · ${COOL_LABEL[state.cooling]} · ${state.powerW} W · ${state.band.toUpperCase()} head`;
  }

  /* ---------------- actions ---------------- */
  function refreshAll({design = true} = {}) {
    if (design) applyDesign();
    state.convergence = null;
    updateToolbar();
    renderSpec(); renderCoolingFacts(); renderList(); renderFacts(); drawScatter();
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
  function setPower(w, rerun = true) {
    state.powerW = Math.max(0, Math.min(40, Math.round(w)));
    dom.power.value = String(state.powerW);
    dom.power.style.setProperty('--fill', (100 * state.powerW / 40) + '%');
    dom.powerVal.textContent = `${state.powerW} W`;
    dom.heatVal.textContent = `${headHeatW().toFixed(1)} W (${state.band.toUpperCase()} rows)`;
    updateToolbar();
    if (rerun) { resimulate(); clearTimeout(cmpTimer); cmpTimer = setTimeout(() => ensureComparison(), 180); }
  }
  let cmpTimer = 0;
  function heatLoop(now) {
    if (!state.playing || !state.active) { state.raf = 0; return; }
    const dt = state.last ? Math.min(.1, (now - state.last) / 1000) : 0;
    state.last = now;
    const solved = state.run ? state.run.times[state.run.times.length - 1] : 0;
    state.t = Math.min(3600, Math.min(state.t + dt * state.speed, Math.max(solved, state.t)));
    paint();
    if (state.t >= 3600) setPlaying(false);
    else state.raf = requestAnimationFrame(heatLoop);
  }
  function setPlaying(on) {
    state.playing = Boolean(on) && state.active;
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
      const min = dom.mapWin.classList.toggle('is-min');
      $('btn-th-map-min').textContent = min ? '+' : '–';
    });
    for (const b of document.querySelectorAll('[data-th-band]')) b.addEventListener('click', () => {
      state.band = b.dataset.thBand === 'nir' ? 'nir' : 'uv';
      for (const x of document.querySelectorAll('[data-th-band]')) {
        const on = x.dataset.thBand === state.band;
        x.classList.toggle('is-active', on); x.setAttribute('aria-pressed', String(on));
      }
      getSceneView?.()?.setFocusBand?.(state.band);
      setPower(state.powerW, false);
      refreshAll({design: false});
      ensureComparison();
    });
    dom.time.addEventListener('input', () => { state.t = Number(dom.time.value); setPlaying(false); paint(true); });
    dom.play.addEventListener('click', () => setPlaying(!state.playing));
    $('btn-th-reset').addEventListener('click', () => { state.t = 0; paint(true); });
    for (const b of document.querySelectorAll('[data-th-speed]')) b.addEventListener('click', () => {
      state.speed = Number(b.dataset.thSpeed);
      for (const x of document.querySelectorAll('[data-th-speed]')) x.classList.toggle('is-active', x === b);
    });
    dom.power.addEventListener('input', () => setPower(Number(dom.power.value)));
    dom.ambient.addEventListener('change', () => {
      const v = Number(dom.ambient.value);
      if (!Number.isFinite(v)) return;
      state.ambientC = Math.max(5, Math.min(50, v));
      dom.ambient.value = String(state.ambientC);
      resimulate(); ensureComparison();
    });
    for (const b of document.querySelectorAll('[data-th-scale]')) b.addEventListener('click', () => {
      state.scale = b.dataset.thScale;
      for (const x of document.querySelectorAll('[data-th-scale]')) x.classList.toggle('is-active', x === b);
      paint(true);
    });
    dom.list?.addEventListener('click', e => { const b = e.target.closest('[data-pick-form]'); if (b) selectForm(b.dataset.pickForm); });
    for (const b of document.querySelectorAll('[data-th-cooling]')) b.addEventListener('click', () => setCooling(b.dataset.thCooling));
    $('th-flow')?.addEventListener('change', e => { state.flow = e.target.checked; setFlowVisible(state.flow); });
    for (const b of document.querySelectorAll('[data-th-res]')) b.addEventListener('click', () => {
      state.res = b.dataset.thRes === 'fine' ? 'fine' : 'standard';
      renderMeshFacts();
      refreshAll({design: false});
    });
    $('th-cells')?.addEventListener('change', e => { state.cells = e.target.checked; paint(true); });
    for (const b of document.querySelectorAll('[data-th-axis]')) b.addEventListener('click', () => {
      state.axis = b.dataset.thAxis;
      for (const x of document.querySelectorAll('[data-th-axis]')) x.classList.toggle('is-active', x === b);
      drawScatter();
    });
    $('btn-th-closeup')?.addEventListener('click', () => {
      jumpCameraPreset?.('led');
      $('btn-th-closeup').classList.add('is-active'); $('btn-th-overview').classList.remove('is-active');
    });
    $('btn-th-overview')?.addEventListener('click', () => {
      jumpCameraPreset?.('isometric');
      $('btn-th-overview').classList.add('is-active'); $('btn-th-closeup').classList.remove('is-active');
    });
  }

  wire();
  return {
    state,
    /** First fit once the scene and the optics profiles are ready. */
    onSceneReady(powerW) {
      if (Number.isFinite(powerW)) setPower(Math.min(40, powerW), false);
      applyDesign();
      updateToolbar();
      ensureComparison();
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
      getSceneView?.()?.setFocusBand?.(state.band);
      applyDesign();
      attachView();
      ensureComparison();
      renderSpec(); renderCoolingFacts(); renderMeshFacts();
      if (!state.run || state.runKey !== runKey()) { state.t = 0; resimulate(true); }
      else paint(true);
      setPlaying(true);
      setTimeout(() => { drawScatter(); paint(true); }, 260);
    },
    onLeave() {
      state.active = false;
      setPlaying(false);
      state.view?.detach();
      state.view = null;
    },
    getDesign: () => ({form: form(), cooling: state.cooling, tm: tmOf(), liftMm: liftOf()}),
  };
}
