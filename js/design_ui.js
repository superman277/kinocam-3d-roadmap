/**
 * Design tab: every size of the new UV head in one place (optic, source, heatsink,
 * holder, calculation). Edits re-run the optics and heat in a worker; the loading
 * bar shows the progress and the time left. Same rail + drawer + viewport layout
 * as the other tabs.
 */
const TITLES = {optic: 'Optic', source: 'Source', sink: 'Heatsink', holder: 'Holder', calc: 'Calculation'};
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));

// [key, label, min, max, step, unit, scope('per'|'shared'), shown(optic), title]
const OPTIC = [
  ['deg', 'Tilt of each bar', 0, 60, .5, '°', 'per', () => true, 'Angle of the LED axis from vertical'],
  ['L', 'Aim distance (LED face to line)', 6, 80, .5, 'mm', 'per', () => true, 'Distance along the LED axis from the LED face to the mean flour line'],
  ['g', 'Optic gap above the LED face', 2.75, 12, .05, 'mm', 'per', o => o.kind === 'rod' || o.kind === 'lens', 'Rear of the rod or lens above the LED face (window front at 2.65 mm)'],
  ['b', 'Ellipse half-width (0 = auto)', 0, 25, .1, 'mm', 'per', o => o.kind === 'ellipse' || o.kind === 'facet', '0 opens the ellipse to the window aperture'],
  ['trim', 'Mirror trim above the flour', 2, 12, .25, 'mm', 'shared', o => o.kind === 'ellipse' || o.kind === 'facet', 'Mirrors stop this far above the mean flour plane'],
  ['Rm', 'Mirror reflectance', .6, .98, .01, '', 'shared', o => o.kind === 'ellipse' || o.kind === 'facet', 'UV aluminium ≈ 0.88 at 365 nm'],
];
const SOURCE = [
  ['n', 'LEDs per bar', 4, 8, 1, '', 'shared'],
  ['I', 'Drive current per LED', 100, 1000, 10, 'mA', 'shared', null, 'NVSU233B: 1000 mA maximum', 1000],
  ['t', 'ZWB2 window thickness', 1, 3, .1, 'mm', 'shared'],
  ['tau', 'ZWB2 internal transmission (per mm, 365 nm)', .5, .99, .01, '', 'shared'],
  ['Ta', 'Ambient', 5, 50, 1, '°C', 'shared'],
  ['rjs', 'Junction to solder', 2, 12, .1, 'K/W', 'shared'],
  ['rb', 'Solder to board', 0, 8, .1, 'K/W', 'shared'],
];
const SINK = [
  ['span', 'Length (through both end plates)', 96, 300, 1, 'mm', 'shared'],
  ['depth', 'Depth across', 24, 120, 1, 'mm', 'shared'],
  ['inset', 'Inward offset (behind the board)', 12, 60, 1, 'mm', 'shared'],
  ['base', 'Base thickness', 2, 20, .5, 'mm', 'shared'],
  ['height', 'Fin height', 5, 80, 1, 'mm', 'shared'],
  ['fins', 'Fins', 3, 61, 1, '', 'shared'],
  ['thick', 'Fin thickness', .8, 6, .1, 'mm', 'shared'],
  ['R', 'Sink to air (per bar)', .3, 8, .01, 'K/W', 'shared', null, 'From the profile; scaled by wetted area when “auto” is on'],
];
const CALC = [['rays', 'Rays per run (2^k)', 14, 20, 1, '', 'shared', null, 'Main optic; the other five use 2^15 for the ranking']];

export function createDesignController({uvHead, getSceneView, jumpCameraPreset, openExplode}) {
  const $ = id => document.getElementById(id);
  const dom = {layout: $('design-layout'), title: $('ds-drawer-title'), rail: [...document.querySelectorAll('.rail-btn[data-ds-drawer]')],
    panes: Object.fromEntries(Object.keys(TITLES).map(k => [k, $('ds-pane-' + k)])), kpis: $('ds-kpis')};
  const state = {drawer: 'optic', collapsed: false, active: false};
  const opt = () => uvHead.OPTICS.find(o => o.id === uvHead.state.optic);

  function value(key, scope) { return scope === 'per' ? uvHead.per[uvHead.state.optic][key] : uvHead.shared[key]; }
  function field([key, label, min, max, step, unit, scope, , title, k = 1]) {
    const v = value(key, scope) * k;
    return `<div class="ds-field" title="${esc(title || '')}">
      <label class="ctrl__label" for="ds-${key}">${esc(label)}</label>
      <div class="ds-field__row">
        <input id="ds-${key}-r" class="slider" type="range" min="${min}" max="${max}" step="${step}" value="${v}" data-ds-key="${key}" data-ds-k="${k}" aria-label="${esc(label)}">
        <div class="num-wrap"><input id="ds-${key}" class="num-input" type="number" lang="en" min="${min}" max="${max}" step="${step}" value="${+v.toFixed(3)}" data-ds-key="${key}" data-ds-k="${k}">${unit ? `<span class="num-unit">${unit}</span>` : ''}</div>
      </div>
    </div>`;
  }
  const fill = el => el.type === 'range' && el.style.setProperty('--fill', (100 * (el.value - el.min) / (el.max - el.min)) + '%');

  /* ---------------- panes ---------------- */
  function opticList() {
    const o = opt(), rank = uvHead.rank(50), byId = Object.fromEntries(rank.map(r => [r.o.id, r]));
    return uvHead.OPTICS.map(x => {
      const r = byId[x.id], active = x.id === o.id;
      return `<button type="button" role="option" aria-selected="${active}" class="study-bar-row ${active ? 'is-active' : ''}" data-ds-optic="${x.id}" title="${esc(x.part)}">
        <span class="study-bar-top"><span class="study-bar-title"><span class="study-bar-name">${esc(x.short)}</span>${x.tag ? `<span class="study-tag ${x.tag === 'Rig' ? 'study-tag--win' : 'study-tag--new'}">${x.tag}</span>` : ''}</span>
        <span class="study-bar-val" title="Line 50 × 4 mm, pair, same LED output">${r?.P ? r.P.toFixed(2) + ' W' : '…'}</span></span></button>`;
    }).join('');
  }
  function clearance() {
    const env = uvHead.envelope(), C = uvHead.CLEAR;
    const ok = (v, lim) => v >= lim - 1e-6 ? 'is-ok' : 'is-bad';
    return `${env ? `<span>Camera cone margin</span><strong class="${ok(env.camera, C.camera)}">${env.camera >= 0 ? '+' : ''}${env.camera.toFixed(2)} mm</strong>
        <span>Lowest metal above mean flour (≥ ${C.metal})</span><strong class="${ok(env.metal, C.metal)}">${env.metal.toFixed(2)} mm</strong>
        <span>Lowest glass above mean flour (≥ ${C.glass})</span><strong class="${Number.isFinite(env.glass) ? ok(env.glass, C.glass) : 'is-ok'}">${Number.isFinite(env.glass) ? env.glass.toFixed(2) + ' mm' : 'no glass'}</strong>`
          : '<span>Geometry</span><strong class="is-bad">invalid</strong>'}
        <span>Limits metal / glass</span><strong><input id="ds-clr-metal" class="num-input num-input--xs" type="number" step=".5" min="0" value="${C.metal}" title="Metal above mean flour (mm)"> / <input id="ds-clr-glass" class="num-input num-input--xs" type="number" step=".5" min="0" value="${C.glass}" title="Glass above mean flour (mm)"> mm</strong>`;
  }
  function renderOptic() {
    const o = opt();
    dom.panes.optic.innerHTML = `
      <div id="ds-optic-list" class="bar-list" role="listbox" aria-label="Optic">${opticList()}</div>
      <p class="hs-note">${esc(o.part)}</p>
      ${OPTIC.filter(f => f[7](o)).map(field).join('')}
      <div class="ds-actions"><button type="button" class="btn-outline btn-xs" id="ds-tuned" title="Tilt, aim and gap from the constrained search">Use tuned values</button></div>
      <details class="fold" open><summary class="fold__head"><span>Clearances</span><span class="mono-muted">live</span></summary>
        <div id="ds-clear" class="fold__body heat-facts">${clearance()}</div></details>`;
  }
  function renderSource() {
    const sh = uvHead.shared;
    dom.panes.source.innerHTML = `
      <p class="hs-note">Nichia NVSU233B · 365 nm · 3.5 × 3.5 mm ceramic, on a 72 × 24 × 1.6 mm MCPCB per bar, behind a ZWB2 window.</p>
      ${SOURCE.map(field).join('')}
      <div class="ctrl__row"><span class="ctrl__label">LED layout</span>
        <div class="seg" role="group" aria-label="LED layout">
          <button class="seg__btn ${sh.layout !== 'edge' ? 'is-active' : ''}" type="button" data-ds-layout="uniform">Uniform</button>
          <button class="seg__btn ${sh.layout === 'edge' ? 'is-active' : ''}" type="button" data-ds-layout="edge">Edge-weighted</button>
        </div></div>`;
  }
  function renderSink() {
    const sh = uvHead.shared;
    dom.panes.sink.innerHTML = `
      <p class="hs-note">Plain cut extrusion, no holes. It slides through the O-frames of both end plates and is pressed onto the board by two thumbscrews.</p>
      <div class="ctrl__row"><span class="ctrl__label">Profile</span>
        <div class="seg seg--wide" role="group" aria-label="Heatsink profile">${['cut', 'wide', 'compact', 'eff'].map(k =>
          `<button class="seg__btn ${sh.sink === k ? 'is-active' : ''}" type="button" data-ds-sink="${k}">${{cut: 'Cut 200', wide: 'Wide 75', compact: 'Short 100', eff: 'Long 300'}[k]}</button>`).join('')}</div></div>
      ${SINK.map(field).join('')}
      <label class="motion-option"><input type="checkbox" id="ds-autoR" ${uvHead.state.autoR ? 'checked' : ''}> Auto R from the fin area</label>
      <label class="motion-option"><input type="checkbox" id="ds-sink-show" ${uvHead.state.sinkOn ? 'checked' : ''}> Show the heatsink in 3D</label>`;
  }
  function renderHolder() {
    const sh = uvHead.shared, d = uvHead.prepared();
    const fin = d ? (d.base + d.height).toFixed(0) : '–';
    dom.panes.holder.innerHTML = `
      <p class="hs-note"><strong>Sealed LED cartridge + clamp frame.</strong> The LED board, ZWB2 window and optic sit in a cartridge with snap-on end caps,
        a gasket and a keyed connector. It locates on two dowel pins in each end plate, under a lip. The heatsink has no holes:
        it slides sideways through both O-frames and two captive thumbscrews with disc springs push pressure shoes on the fin tips,
        pressing the sink onto the board through a reusable 0.2 mm graphite pad.</p>
      <div class="heat-facts">
        <span>Swap the heatsink</span><strong>Back off 2 thumbscrews · slide out</strong>
        <span>Swap LEDs or optic</span><strong>Sink out · cartridge drops off the dowels</strong>
        <span>Cartridge</span><strong>80 × 26 × 8.2 mm · PBT-GF / Al</strong>
        <span>End plates</span><strong>6 mm Al 6082 · O-frame + lip</strong>
        <span>Heatsink</span><strong>${sh.span} × ${sh.depth} × ${fin} mm · ${sh.fins} fins</strong>
        <span>Thumbscrews</span><strong>2 × M5 captive · Belleville stack</strong>
        <span>Thermal pad</span><strong>Graphite 0.2 mm · 10 W/m·K</strong>
      </div>
      <div class="ds-actions">
        <button type="button" class="btn-outline btn-xs" id="ds-explode">Explode the assembly ↗</button>
        <button type="button" class="btn-outline btn-xs" id="ds-focus">Close-up</button>
      </div>`;
  }
  function renderCalc() {
    const s = uvHead.state, r = s.result;
    dom.panes.calc.innerHTML = `
      ${CALC.map(field).join('')}
      <div class="heat-facts">
        <span>Last run</span><strong>${r ? (r.timing.total / 1000).toFixed(1) + ' s · ' + r.timing.rays.toLocaleString('en-US') + ' rays' : '–'}</strong>
        <span>Split</span><strong>${r ? `trace ${(r.timing.trace / 1000).toFixed(1)} s · heat ${(r.timing.heat / 1000).toFixed(1)} s · ranking ${((r.timing.total - r.timing.trace - r.timing.heat) / 1000).toFixed(1)} s` : '–'}</strong>
        <span>Heat solver</span><strong>${r ? r.info?.nodes?.toLocaleString('en-US') + ' cells' : '–'}</strong>
      </div>
      <div class="ds-actions">
        <button type="button" class="btn-primary btn-xs" id="ds-run">Recalculate now</button>
        <button type="button" class="btn-outline btn-xs" id="ds-json" ${r ? '' : 'disabled'}>Export JSON</button>
        <button type="button" class="btn-outline btn-xs" id="ds-reset">Reset all</button>
      </div>
      <p class="hs-note">The tracer reproduces GPT's Ø8 rod study exactly (same LED, carrier and ZWB2 sequence); the heat solver is GPT's rod_heat.js.</p>`;
  }
  function renderKpis() {
    const p = uvHead.preset(), s = uvHead.state;
    if (!dom.kpis) return;
    if (!p) { dom.kpis.innerHTML = s.error ? `<p class="hs-note is-bad">${esc(s.error)}</p>` : ''; return; }
    const m50 = p.metrics_uv_50mm, m40 = p.metrics_uv_40mm, w = p.powers;
    dom.kpis.innerHTML = `
      <div class="lab-kpi"><span class="lab-kpi__lbl">Line 50 × 4</span><strong class="lab-kpi__val">${m50.P_target_W.toFixed(2)} W <small>${(100 * m50.eta).toFixed(1)}%</small></strong></div>
      <div class="lab-kpi"><span class="lab-kpi__lbl">Line 40 × 4</span><strong class="lab-kpi__val">${m40.P_target_W.toFixed(2)} W</strong></div>
      <div class="lab-kpi"><span class="lab-kpi__lbl">Irradiance</span><strong class="lab-kpi__val">${m50.E_mean_W_cm2.toFixed(2)} W/cm²</strong></div>
      <div class="lab-kpi"><span class="lab-kpi__lbl">Steady T<sub>j</sub></span><strong class="lab-kpi__val ${w.tj >= 130 ? 'is-bad' : w.tj >= 85 ? 'is-warn' : 'is-ok'}">${w.tj.toFixed(0)} °C</strong></div>`;
  }
  const RENDER = {optic: renderOptic, source: renderSource, sink: renderSink, holder: renderHolder, calc: renderCalc};
  function render(all = false) {
    renderKpis();
    for (const [k, f] of Object.entries(RENDER)) if (all || k === state.drawer) f();
    for (const el of document.querySelectorAll('#design-drawer input.slider')) fill(el);
    uvHead.renderProgress();
  }

  /* ---------------- drawer ---------------- */
  function setCollapsed(c) {
    state.collapsed = Boolean(c);
    dom.layout?.classList.toggle('is-collapsed', state.collapsed);
    for (const b of dom.rail) {
      const on = !state.collapsed && b.dataset.dsDrawer === state.drawer;
      b.classList.toggle('is-active', on); b.setAttribute('aria-pressed', String(on));
    }
    setTimeout(() => getSceneView?.()?.resize?.(), 220);
  }
  function openDrawer(name) {
    if (!dom.panes[name]) return;
    state.drawer = name;
    dom.title.textContent = TITLES[name];
    for (const [k, p] of Object.entries(dom.panes)) { p.hidden = k !== name; p.classList.toggle('is-active', k === name); }
    setCollapsed(false);
    render();
  }

  /* ---------------- events (delegated: panes are re-rendered) ---------------- */
  const drawer = $('design-drawer');
  let typing = null;
  drawer.addEventListener('input', e => {
    const el = e.target, key = el.dataset.dsKey;
    if (!key) return;
    const k = Number(el.dataset.dsK || 1), v = Number(el.value);
    if (!Number.isFinite(v)) return;
    const twin = el.type === 'range' ? $('ds-' + key) : $('ds-' + key + '-r');
    if (twin) { twin.value = String(v); fill(twin); }
    fill(el);
    typing = key;
    uvHead.set({[key]: v / k});
    if (state.drawer === 'optic') renderClearOnly();
  });
  function renderClearOnly() {
    // Never replace the slider being dragged: refresh only the clearance block.
    const el = $('ds-clear');
    if (el && !el.contains(document.activeElement)) el.innerHTML = clearance();
  }
  drawer.addEventListener('change', e => {
    const el = e.target;
    if (el.id === 'ds-autoR') { uvHead.set({autoR: el.checked}); render(); }
    else if (el.id === 'ds-sink-show') uvHead.setSinkVisible(el.checked);
    else if (el.id === 'ds-clr-metal' || el.id === 'ds-clr-glass') {
      const v = Math.max(0, Number(el.value) || 0);
      uvHead.CLEAR[el.id === 'ds-clr-metal' ? 'metal' : 'glass'] = v;
      uvHead.state.presets.clear();
      render(); uvHead.set({});
    } else if (el.dataset.dsKey) { typing = null; render(); }
  });
  drawer.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.dsOptic) { uvHead.select(b.dataset.dsOptic); render(); }
    else if (b.dataset.dsLayout) { uvHead.set({layout: b.dataset.dsLayout}); render(); }
    else if (b.dataset.dsSink) { uvHead.set({sink: b.dataset.dsSink}); render(); }
    else if (b.id === 'ds-tuned') { uvHead.resetOptic(); render(); }
    else if (b.id === 'ds-run') uvHead.schedule(0);
    else if (b.id === 'ds-reset') { uvHead.resetAll(); render(); }
    else if (b.id === 'ds-explode') openExplode?.();
    else if (b.id === 'ds-focus') focus();
    else if (b.id === 'ds-json') {
      const text = uvHead.exportJson();
      if (!text) return;
      const a = Object.assign(document.createElement('a'), {href: URL.createObjectURL(new Blob([text], {type: 'application/json'})),
        download: `kinocam_uv_head_${uvHead.state.optic}.json`});
      a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    }
  });
  for (const b of dom.rail) b.addEventListener('click', () => {
    const k = b.dataset.dsDrawer;
    if (!state.collapsed && state.drawer === k) setCollapsed(true); else openDrawer(k);
  });
  $('btn-ds-drawer-close')?.addEventListener('click', () => setCollapsed(true));
  $('btn-ds-rail-collapse')?.addEventListener('click', () => setCollapsed(!state.collapsed));
  $('btn-ds-closeup')?.addEventListener('click', focus);
  $('btn-ds-overview')?.addEventListener('click', () => {
    jumpCameraPreset?.('isometric');
    $('btn-ds-overview').classList.add('is-active'); $('btn-ds-closeup').classList.remove('is-active');
  });
  function focus() {
    getSceneView?.()?.setFocusBand?.('uv');
    jumpCameraPreset?.('led');
    $('btn-ds-closeup')?.classList.add('is-active'); $('btn-ds-overview')?.classList.remove('is-active');
  }
  /** Refresh every field from the design state, except the one being edited. */
  function syncFields() {
    const scopes = Object.fromEntries([...OPTIC, ...SOURCE, ...SINK, ...CALC].map(f => [f[0], f[6]]));
    for (const el of drawer.querySelectorAll('input[data-ds-key]')) {
      if (el === document.activeElement) continue;
      const key = el.dataset.dsKey, v = value(key, scopes[key]) * Number(el.dataset.dsK || 1);
      if (!Number.isFinite(v)) continue;
      el.value = String(el.type === 'range' ? v : +v.toFixed(3));
      fill(el);
    }
  }
  uvHead.subscribe(what => {
    if (!state.active) return;
    syncFields();
    if (what === 'result' || what === 'error') {
      // Fresh numbers without rebuilding the fields (a slider may be held).
      renderKpis();
      const list = $('ds-optic-list');
      if (list) list.innerHTML = opticList();
      if (state.drawer === 'calc' || state.drawer === 'holder') render();
      else if (state.drawer === 'optic') renderClearOnly();
    } else if (what === 'optic') render();
    else if (what === 'params' && !typing) render();
  });

  return {
    onEnter() {
      state.active = true;
      uvHead.install();
      render(true);
      openDrawer(state.drawer);
      focus();
    },
    onLeave() { state.active = false; },
    render,
  };
}
