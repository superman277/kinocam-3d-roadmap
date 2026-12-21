/**
 * KinoCam rod-lens UV line: Lighting Lab (Monte Carlo ray trace, both bars) and Thermal (0.5 mm 3D
 * voxel model, steady state + 60 min warm-up). Same console layout as the KinoCam repo.
 * All numbers are simulation estimates; see the design document for assumptions.
 */
import {preset} from './presets.js';
import {smoothField} from '../../js/shaders.js';
import {fluorescence} from './fluorescence.js';
import {headDimensions} from './head_dims.js?v=mount1';
import {SINKS} from './lens_config.js';
import {duct} from './flow.js';
import {DEFAULT_DESIGN,NIR_DESIGN, LEDS, OPTICS, traceConfig, checkClearances, lensLayout, ledPoint, toWorld,
  SLOT_HALF, WALL_IN, WALL_OUT, BOARD_T} from './lens_config.js';
import {createScene} from './scene.js?v=mount1';
import {makeFloatingWindow} from './floating_windows.js';
import {turbo, turboCss, heatGradient, inferno, infernoGradient} from './colormaps.js';

const $ = id => document.getElementById(id);
const clone = o => JSON.parse(JSON.stringify(o));
const fmtClock = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
function paintSlider(el) {
  if (!el) return;
  const mn = Number(el.min || 0), mx = Number(el.max || 100), v = Number(el.value);
  const pct = mx > mn ? Math.max(0, Math.min(100, (100 * (v - mn)) / (mx - mn))) : 0;
  el.style.setProperty('--fill', pct.toFixed(2) + '%');
}
// Best distances per optic at 35° with the filter on the LEDs (tools/presets.mjs, 1 M rays).
const PRESETS=OPTICS;
const BAND_AREA_CM2 = 5.0 * 0.4, BIN_CM2 = 0.05 * 0.025;

const state = {
  d: clone(DEFAULT_DESIGN), tab: 'optics', nRays: 1000000, showRays: true, advanced:false, smooth:true, showSpill: true, nShow: 128,
  trace: null, lm: null, traceKey: '', optId: 0, list: {}, listKey: '',
  th: {id: 0, worker: null, info: null, nodeOf: null, mat: null, steady: null, snaps: [], key: '', stale: true, busy: false,
    t: 3600, steadyView: true, playing: false, speed: 60, plane: 'uw', scale: 'absolute', mesh: 0.5, last: 0},
};

/* ---------------- workers ---------------- */
let opticsWorker,listWorker;

/* ---------------- scene ---------------- */
const scene = createScene($('lab-viewport-stage'));
scene.setDesign(state.d);
scene.setMode('optics');
const dimensions=headDimensions(scene,()=>state.d);
const flour=fluorescence(fitCanvas,{onVisibilityChange:()=>syncRightWindows()});
dimensions.onTab('optics');
/* ---------------- helpers ---------------- */
const designKey = d => JSON.stringify(d);
const opticsKey = d => JSON.stringify([d.led, d.nLed, d.optic, d.gap, d.L, d.tilt, d.yAim, d.filter, d.filterT, d.filterW, d.filterZ0, d.xm, d.Rend, d.hFlour]);
const heads={nichia:state.d,nir:clone(NIR_DESIGN)};
const isNir=()=>state.d.led==='nir';
for(const b of document.querySelectorAll('[data-head]'))b.onclick=()=>{
  if(state.d===heads[b.dataset.head])return;
  state.d=heads[b.dataset.head];
  state.th.plane='uw';setSeg($('seg-plane'),'data-plane','uw');
  state.list={};state.listKey='';
  changed();
};
function ledPower(Tj) { return ledPoint(state.d, Tj); }
function hotTj() { const s = state.th.steady; return s && state.th.key === designKey(state.d) ? s.tj : null; }
function setSeg(groupEl, attr, value) {
  for (const b of groupEl.querySelectorAll(`[${attr}]`)) {
    const on = String(b.getAttribute(attr)) === String(value);
    b.classList.toggle('is-active', on); b.setAttribute('aria-pressed', String(on));
  }
}
function fitCanvas(c, Hcss) {
  const dpr = Math.min(2, window.devicePixelRatio || 1), W = Math.max(160, Math.round(c.getBoundingClientRect().width || 300));
  const H = Hcss ?? Math.max(60, Math.round(c.getBoundingClientRect().height || 100));
  c.style.height = H + 'px';
  if (c.width !== W * dpr || c.height !== H * dpr) { c.width = W * dpr; c.height = H * dpr; }
  const ctx = c.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
  return {ctx, W, H};
}

/* ---------------- tabs, rails, drawers ---------------- */
for (const btn of document.querySelectorAll('.win-tab')) btn.addEventListener('click', () => switchTab(btn.dataset.tab));
function switchTab(tab){
  if(tab==='thermal'&&exploded)toggleExplode();
  if(state.tab!==tab && secState.active)scene.setSectionActive(false);
  if(scene.inspecting())showSplit('');
  state.tab=tab;clearTimeout(tThermal);dimensions.onTab(tab);
  for(const el of document.querySelectorAll('[data-view]'))el.classList.toggle('is-active',el.dataset.view==='closeup');
  for (const btn of document.querySelectorAll('.win-tab')) {
    const on = btn.dataset.tab === tab; btn.classList.toggle('is-active', on); btn.setAttribute('aria-selected', String(on));
  }
  $('panel-optics').hidden = tab !== 'optics';
  $('panel-thermal').hidden = tab !== 'thermal';
  const stageEl = $(tab === 'optics' ? 'lab-viewport-stage' : 'thermal-viewport-stage');
  scene.attach(stageEl);
  if ($('section-panel') && $('section-panel').parentElement !== stageEl) stageEl.appendChild($('section-panel'));
  scene.preset('closeup');
  scene.setMode(tab === 'thermal' && scene.hasHeat() && !state.th.stale && !!state.th.steady ? 'thermal' : 'optics');
  if (tab === 'thermal') { if (state.th.stale || state.th.key !== designKey(state.d)) runThermal(); else paintThermal(true); }
  else {drawMap();if(state.lm)renderLabKpis()}
  if(tab==='thermal'&&!$('th-drawer-split').hidden)showSplit(splitChoice);
  syncRightWindows();
}
function syncRightWindows() {
  const fl = $('fl-window'), mapWin = $('lab-map-window'), thWin = $('th-map-window');
  const flOpen = fl && !fl.hidden && !fl.classList.contains('is-min');
  if (mapWin) {
    const wasSolo = mapWin.classList.contains('is-solo');
    mapWin.classList.toggle('is-solo', !flOpen);
    if (wasSolo !== !flOpen && state.tab === 'optics' && state.trace && state.lm) {
      requestAnimationFrame(() => drawMap());
    }
  }
  const activeWin = state.tab === 'thermal' ? thWin : mapWin;
  const dockW = activeWin && !activeWin.hidden && !activeWin.classList.contains('is-min')
    ? (activeWin.offsetWidth || 350)
    : (state.tab === 'optics' && flOpen ? (fl.offsetWidth || 350) : 0);
  scene.setRightDockWidth(dockW);
}
function wireRail(attr, prefix, titleEl, titles) {
  for (const b of document.querySelectorAll(`[${attr}]`)) b.addEventListener('click', () => {
    const name = b.getAttribute(attr);
    b.closest('.studio-layout').classList.remove('is-collapsed');
    for (const o of document.querySelectorAll(`[${attr}]`)) { const on = o === b; o.classList.toggle('is-active', on); o.setAttribute('aria-pressed', String(on)); }
    for (const p of document.querySelectorAll(`.drawer-pane[id^="${prefix}"]`)) { const on = p.id === prefix + name; p.hidden = !on; p.classList.toggle('is-active', on); }
    $(titleEl).textContent = titles[name] || name;
    if(attr==='data-th-drawer'){
      if(name==='split')showSplit(splitChoice);
      if(name==='dims'&&scene.inspecting())showSplit('');
    }
    if (prefix === 'th-drawer-' && name === 'sink') requestAnimationFrame(() => renderSinkFacts());
  });
}
wireRail('data-lab-drawer', 'lab-drawer-', 'lab-drawer-title', {optics: 'Optics', layout: 'Layout', rays: 'Rays', dims: 'Dimensions'});
wireRail('data-th-drawer', 'th-drawer-', 'th-drawer-title', {run: 'Heat', sink: 'Heatsink', split:'Split', solver: 'Solver', dims: 'Dimensions'});
$('btn-lab-rail-collapse').addEventListener('click', () => { $('lab-layout').classList.toggle('is-collapsed'); setTimeout(() => scene.resize(), 50); });
$('btn-th-rail-collapse').addEventListener('click', () => { $('thermal-layout').classList.toggle('is-collapsed'); setTimeout(() => scene.resize(), 50); });
for(const key of ['lab','th'])$('btn-'+key+'-drawer-close').onclick=()=>$('btn-'+key+'-rail-collapse').click();
for (const b of document.querySelectorAll('[data-view]')) b.addEventListener('click', () => {
  if(exploded)toggleExplode();
  if(scene.inspecting())showSplit('');
  scene.preset(b.dataset.view);
  for (const o of b.parentElement.querySelectorAll('[data-view]')) o.classList.toggle('is-active', o === b);
});
/* ---------------- SolidWorks-style Section View UI ---------------- */
let secState = {active: false, panelOpen: false, picking: false, placed: false, depth: 0, flipped: false, showGizmo: false};
function syncSectionUi(s) {
  secState = s;
  for (const b of document.querySelectorAll('[data-section-btn]')) {
    b.classList.toggle('is-active', s.active);
    b.setAttribute('aria-pressed', String(s.active));
    b.textContent = !s.active ? 'Section' : (s.panelOpen ? 'Section ▴' : 'Section ▾');
  }
  const panel = $('section-panel');
  if (!panel) return;
  panel.hidden = !(s.active && s.panelOpen);
  const pickBtn = $('sec-pick');
  if (pickBtn) pickBtn.classList.toggle('is-active', s.picking);
  const hint = $('sec-hint');
  if (hint) {
    hint.hidden = s.placed && !s.picking;
    hint.textContent = s.picking ? 'Click any 3D surface to set the cut plane' : '';
  }
  const controlsBox = $('sec-controls');
  if (controlsBox) controlsBox.hidden = !s.placed;
  if ($('sec-depth')) {
    $('sec-depth').value = String(s.depth);
    paintSlider($('sec-depth'));
  }
  if ($('sec-depth-num') && document.activeElement !== $('sec-depth-num')) {
    $('sec-depth-num').value = s.depth.toFixed(1);
  }
  if ($('sec-flip')) $('sec-flip').classList.toggle('is-active', s.flipped);
  if ($('sec-gizmo')) $('sec-gizmo').checked = s.showGizmo;
}
scene.onSectionChange(syncSectionUi);
for (const b of document.querySelectorAll('[data-section-btn]')) {
  b.addEventListener('click', () => {
    if (exploded) toggleExplode();
    if(scene.inspecting())showSplit('');
    scene.toggleSectionButton();
  });
}
$('sec-pick')?.addEventListener('click', e => { e.stopPropagation(); scene.startSectionPick(); });
$('sec-close')?.addEventListener('click', e => { e.stopPropagation(); scene.setSectionActive(false); });
$('sec-flip')?.addEventListener('click', e => { e.stopPropagation(); scene.flipSection(); });
$('sec-gizmo')?.addEventListener('change', e => scene.setSectionGizmoVisible(e.target.checked));
$('sec-depth')?.addEventListener('input', e => scene.setSectionDepth(Number(e.target.value)));
$('sec-depth-num')?.addEventListener('input', e => {
  const v = Number(e.target.value);
  if (Number.isFinite(v)) scene.setSectionDepth(v);
});
for (const b of document.querySelectorAll('[data-sec-axis]')) {
  b.addEventListener('click', e => { e.stopPropagation(); scene.setSectionAxis(b.dataset.secAxis); });
}
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && secState.active) scene.setSectionActive(false);
});
paintSlider($('sec-depth'));
makeFloatingWindow($('lab-map-window'), {id: 'rl-lab-map', onResize: () => drawMap()});
makeFloatingWindow($('th-map-window'), {id: 'rl-th-map', onResize: () => paintThermal(true)});
$('btn-map-win-min').addEventListener('click', () => {
  $('lab-map-window').classList.toggle('is-min');
  syncRightWindows();
  if (!$('lab-map-window').classList.contains('is-min')) requestAnimationFrame(() => drawMap());
});
$('btn-th-map-min').addEventListener('click', () => {
  $('th-map-window').classList.toggle('is-min');
  syncRightWindows();
  if (!$('th-map-window').classList.contains('is-min')) requestAnimationFrame(() => paintThermal(true));
});
$('map-legend').style.background = infernoGradient;
$('th-bar').style.background = heatGradient;

/* ---------------- controls ---------------- */
let exploded=false;
function toggleExplode(){
 exploded=!exploded;scene.explode(exploded);
  if(exploded)flour.close();
  $('fl-action').hidden=exploded||isNir();
 $('lab-map-window').style.visibility=exploded?'hidden':'';
  if(!exploded&&state.lm)renderLabKpis();
 $('exploded').classList.toggle('is-active',exploded);$('exploded').textContent=exploded?'Assemble':'Explode bar';
}
$('exploded').onclick=toggleExplode;
{
  const el = $('sink-choice');
  el.innerHTML = Object.entries(SINKS).map(([k, s]) => '<option value="' + k + '">' + s.label + '</option>').join('');
  el.onchange = () => { state.d.sink = el.value; state.d.hs = clone(SINKS[el.value]); changed('sink'); };
}
const cosine=Math.cos(35*Math.PI/180);

$('seg-nled').addEventListener('click', e => { const b = e.target.closest('[data-nled]'); if (!b) return; if(+b.dataset.nled===state.d.nLed)return;
  state.d.nLed = +b.dataset.nled;
  changed(); });
const sliders = [
 ['blower-speed',v=>state.d.fanSpeed=v/100,'sink',false],['hose-length',v=>state.d.hoseLength=v,'sink',false],
 ['rng-current',v=>state.d.current=v,'sink',true],
 ['rng-L',v=>state.d.L=v/cosine,undefined,true],
 ['rng-h',v=>state.d.hFlour=v,undefined,true]
];
for (const [id, set, kind, advOnly] of sliders) $(id)?.addEventListener('input', e => {
  if (advOnly && !state.advanced) return;
  paintSlider(e.target);
  set(+e.target.value);
  changed(kind);
});
$('btn-preset').onclick=()=>{state.d.L=34;state.d.hFlour=0;changed()};
$('chk-rays').addEventListener('change', e => { state.showRays = e.target.checked; drawRays(); if (!state.smooth) drawMap(); });
$('chk-spill').addEventListener('change', e => { state.showSpill = e.target.checked; drawRays(); if (!state.smooth) drawMap(); });
$('chk-ko').addEventListener('change', e => scene.setKeepout(e.target.checked));
$('chk-led-smooth').onchange=e=>{state.smooth=e.target.checked;drawRays();drawMap()};
$('chk-irr').onchange=e=>scene.setMap(e.target.checked);
$('chk-hs').onchange=e=>scene.setSink(e.target.checked);
$('ray-uniform').onchange=()=>{drawRays(); if (!state.smooth) drawMap();};
function setCount(v){
  state.nShow=Math.max(1,Math.min(8192,Math.round(v||128)));
  $('ray-count').value=Math.log2(state.nShow)*1000/13;
  paintSlider($('ray-count'));
  $('ray-value').value=state.nShow;
  drawRays();
  if (!state.smooth) drawMap();
}
paintSlider($('ray-count'));
$('ray-count').oninput=e=>setCount(2**(13*e.target.value/1000));
$('ray-value').onchange=e=>setCount(+e.target.value);
for(const b of document.querySelectorAll('[data-ray-count]'))b.onclick=()=>setCount(+b.dataset.rayCount);
$('sel-rays').addEventListener('change', e => { state.nRays = +e.target.value; state.traceKey = ''; changed(); });
const updateAmbient = () => {
  const v = Number($('th-ambient').value);
  if (!Number.isFinite(v)) return;
  const clamped = Math.max(5, Math.min(50, v));
  if (clamped === state.d.ambient) return;
  state.d.ambient = clamped;
  changed('sink');
};
$('th-ambient').addEventListener('change', () => {
  const clamped = Math.max(5, Math.min(50, Number($('th-ambient').value) || 25));
  $('th-ambient').value = String(clamped);
  if (clamped !== state.d.ambient) { state.d.ambient = clamped; changed('sink'); }
});
$('th-ambient').addEventListener('input', updateAmbient);
$('seg-mesh').addEventListener('click', e => { const b = e.target.closest('[data-mesh]'); if (!b) return; state.th.mesh = +b.dataset.mesh; setSeg($('seg-mesh'), 'data-mesh', state.th.mesh);  });
$('seg-plane').addEventListener('click', e => { const b = e.target.closest('[data-plane]'); if (!b) return; state.th.plane = b.dataset.plane; setSeg($('seg-plane'), 'data-plane', state.th.plane); paintThermal(true); });
$('seg-scale').addEventListener('click', e => { const b = e.target.closest('[data-scale]'); if (!b) return; state.th.scale = b.dataset.scale; setSeg($('seg-scale'), 'data-scale', state.th.scale); paintThermal(true); });
$('chk-cut').addEventListener('change', e => { if(scene.inspecting())showSplit(''); if (state.th.info) scene.setCut(e.target.checked, cutX()); });
$('btn-th-solve').onclick=()=>{if(state.advanced&&state.tab==='thermal')runThermal(true)};

let splitChoice='bar';
function showSplit(kind){
  const gap=+$('split-gap').value,heat=$('split-heat').getAttribute('aria-pressed')==='true';
  if(kind&&secState.active)scene.setSectionActive(false);
  if(kind)splitChoice=kind;
  scene.inspect(kind,gap,heat);
  $('split-gap-row').hidden=kind==='mount';
  $('split-value').textContent=gap+' mm';
  $('split-gap').style.setProperty('--fill',100*gap/+$('split-gap').max+'%');
  $('split-heat').textContent=heat?'Heat on':'Heat off';
  $('split-heat').classList.toggle('is-active',heat);
  $('split-key').hidden=!heat;
  $('split-mount').hidden=kind!=='mount';
  for(const b of document.querySelectorAll('[data-inspect]')){
    b.classList.toggle('is-active',b.dataset.inspect===kind);
    b.setAttribute('aria-pressed',String(b.dataset.inspect===kind));
  }
  for(const b of $('thermal-viewport-stage').querySelectorAll('[data-view]'))b.classList.toggle('is-active',!kind&&b.dataset.view==='closeup');
}
for(const button of document.querySelectorAll('[data-inspect]'))button.onclick=()=>showSplit(button.dataset.inspect);
$('split-gap').oninput=()=>showSplit('bar');
$('split-heat').onclick=e=>{
  const b=e.currentTarget;
  b.setAttribute('aria-pressed',String(b.getAttribute('aria-pressed')!=='true'));
  showSplit(splitChoice);
};
function applyPreset(k){state.d.gap=OPTICS[k].gap}

function syncControls() {
  const d = state.d;
  setSeg($('seg-nled'),'data-nled',d.nLed);
  const el=ledPower(25);
  $('drive-w').textContent=(d.nLed*el.pEl).toFixed(2)+' W';
  $('cur-note').textContent=el.pEl.toFixed(2)+' W / LED';
  const nir=isNir(), maxCurrent=nir ? .70 : 1, input=d.nLed*2*el.pEl;
  for(let b of document.querySelectorAll('[data-head]')){
    const active=b.dataset.head===d.led;
    b.classList.toggle('is-active',active);b.setAttribute('aria-pressed',String(active));
  }
  for(const label of document.querySelectorAll('.driver-readout'))label.textContent=input.toFixed(1)+' W / head · 1 driver';
  document.querySelector('.rl-title').textContent=nir?'B01 · NIR 980':'B01 · UV 365';
  $('split-seal').textContent=nir?'Open NIR seat · no dust barrier':'ZWB2 between two pads · seal untested';
  $('split-components').textContent=(nir?'980 nm':'365 nm')+'  ·  '+d.nLed+' LEDs  ·  '+OPTICS[d.optic].short;
  $('split-rod').hidden=d.optic!=='rod8';
  $('mount-note').textContent='Nominal mount · 34 mm aim'+(Math.abs(d.L-34)>.001?' · adjusted aim needs a new yoke':'');
  flour.sync(!nir&&!exploded,null,state.advanced);
  $('ray-band').style.setProperty('--ray-color',nir?'#ff7850':'#9e7aff');
  document.querySelector('[data-plane="xu"]').style.display=nir?'none':'';
  $('th-filter').parentElement.style.display=nir?'none':'';
  $('rng-current').max=maxCurrent;
  $('cur-cap').textContent=maxCurrent.toFixed(2)+' A';
  $('rng-current').value=d.current;$('val-current').textContent=d.current.toFixed(2)+' A';
  $('rng-L').value=d.L*cosine;
  $('val-L').textContent=(d.L*cosine).toFixed(1)+' mm';
  $('rng-h').value=d.hFlour;$('val-h').textContent=d.hFlour.toFixed(2)+' mm';
  $('sink-choice').value=d.sink;
  for (const id of ['rng-current', 'rng-L', 'rng-h', 'blower-speed', 'hose-length', 'ray-count']) paintSlider($(id));
  if(window.parent!==window)parent.postMessage({kind:'barDesign',d:clone(d)},location.origin);
  $('th-ambient').value = d.ambient;
}

let tOptics = 0, tThermal = 0;
function changed(kind) {
  const d = state.d;
  state.th.id++;state.th.worker?.terminate();state.th.busy=false;state.th.info=null;$('btn-th-solve').disabled=true;
  state.th.steady=null;state.th.snaps=[];state.th.playing=false;
  clearTimeout(tThermal);
  $('th-kpis').textContent='Updating model…';
  for(let id of ['th-tj','th-steady','th-note','th-power-facts','th-holder','th-filter'])if($(id))$(id).textContent='–';
  for(let id of ['th-section','th-chart'])if($(id))$(id).getContext('2d').clearRect(0,0,$(id).width,$(id).height);
  setState('Waiting for current design',0);scene.setMode(state.tab==='thermal'?'building':'optics');
  if(kind!=='sink'){
    $('loss-facts').textContent='';$('lab-map-window').style.opacity='.4';
    state.optId++;state.traceKey='';state.trace=null;state.lm=null;scene.setRays(null,d);opticsWorker?.terminate();
    $('lab-kpis').textContent='Updating beam…';
  }
  syncControls();renderList();
  scene.setDesign(d);
  renderClearance(); renderDims(); renderSinkFacts();
  state.th.stale = true;
  if(kind!=='sink'){clearTimeout(tOptics);if(fixed(d))runOptics();else tOptics=setTimeout(runOptics,130)}
  else if(state.trace&&state.lm){renderLabKpis();renderList();drawMap();$('btn-th-solve').disabled=false;}
  if(state.tab==='thermal' && kind==='sink')tThermal=setTimeout(runThermal,state.advanced?110:0);
  else { scene.setMode(state.tab==='thermal'?'building':'optics'); }
}

/* ---------------- optics ---------------- */
function fixed(d) {
  return d.L===DEFAULT_DESIGN.L && d.hFlour===0 && state.nRays===1000000;
}
async function runOptics() {
  const d = state.d, key = opticsKey(d) + state.nRays;
  if (key === state.traceKey && state.trace) { afterTrace(); return; }
  const id=++state.optId;
  opticsWorker?.terminate();
  if(fixed(d)){
    listWorker?.terminate();state.listKey='';
    $('lab-status').textContent='';
    try{
      const data=await preset(clone(d));
      if(id!==state.optId)return;
      state.trace=data.res;state.lm=data.lm;state.list=data.list;state.traceKey=key;
      afterTrace();
    }catch(err){
      if(id!==state.optId)return;
      console.error(err);
      $('lab-status').textContent='Preset unavailable · select the optic to retry';
      $('th-status').textContent='Preset unavailable';
    }
    return;
  }
  opticsWorker=new Worker(new URL('./optics_worker.js',import.meta.url),{type:'module'});
  $('lab-status').textContent = 'Tracing rays…';
  opticsWorker.onmessage = e => {
    const m = e.data; if (m.id !== state.optId) return;
    if (m.error) { $('lab-status').textContent = 'Trace error: ' + m.error; return; }
    if (m.progress !== undefined) { $('lab-status').textContent = `Tracing ${(state.nRays / 1e6).toFixed(1)} M rays · ${Math.round(100 * m.progress)} %`; return; }
    state.trace = m.res; state.lm = m.lm; state.traceKey = key;
    $('lab-status').textContent = '';
    afterTrace();
  };
  opticsWorker.postMessage({id, cfg: traceConfig(d), nRays: state.nRays, seed: 1, keepPaths: 14500, bars: d.bars});
  runList();
}
function afterTrace() {
  $('btn-th-solve').disabled=false;
  $('lab-map-window').style.opacity='1';renderLabKpis(); renderLosses(); drawMap(); drawRays(); renderList();
  if (state.tab === 'thermal' && state.th.stale && !state.th.busy) runThermal();
}
function drawRays() {
  const {smooth,showRays,showSpill,nShow}=state;
  $('led-draw-label').textContent=smooth?'Light':'Rays';
  $('ray-key').hidden=!showRays;
  $('ray-band').textContent=(isNir()?'NIR':'UV')+(smooth?' · Ray density':' · Target');
  for(const el of $('ray-key').querySelectorAll('span:not(#ray-band)'))el.hidden=smooth||!showSpill;
  for(const el of document.querySelectorAll('[data-ray-count],#ray-count,#ray-value,#ray-uniform')){
    el.disabled=smooth||!showRays;
    el.classList.toggle('is-active',!el.disabled&&+el.dataset.rayCount===nShow);
  }
  paintSlider($('ray-count'));
  if (!state.trace) return;
  scene.setRays(state.trace.paths,state.d,{show:showRays,spill:showSpill,maxRays:nShow,smooth,uniform:$('ray-uniform').checked});
}
/** W per ray-weight for the head: each bar emits nLed × P_opt. */
function wattsPerRay(Tj) { return state.d.nLed * ledPower(Tj).pOpt / state.trace.nRays; }
function lineNumbers() {
  const hot = hotTj(), Tj = hot ?? 25;
  const pLine = state.lm.etaBand * state.d.bars * state.d.nLed * ledPower(Tj).pOpt;
  return {Tj, hot: hot !== null, pLine, E: pLine / BAND_AREA_CM2};
}
function renderLabKpis() {
  if (!state.lm) return;
  const n = lineNumbers();
  flour.sync(!isNir()&&!exploded,n.E,state.advanced);
  $('lab-kpis').innerHTML = `
    <div class="lab-kpi"><span class="lab-kpi__lbl">Line power</span><strong class="lab-kpi__val">${n.pLine.toFixed(2)} W</strong></div>
    <div class="lab-kpi"><span class="lab-kpi__lbl">Irradiance</span><strong class="lab-kpi__val">${n.E.toFixed(2)} W/cm²</strong></div>
`;

}
function renderLosses() {
  const t = state.trace, lm = state.lm, L = t.loss, A = t.absorbed;
  const row = (k, v, cls = '') => `<span>${k}</span><strong class="${cls}">${(100 * v).toFixed(1)} %</strong>`;
  $('loss-facts').innerHTML = [
    row('On the 4 mm line', lm.etaBand, 'is-ok'),
    row('On the belt outside it', Math.max(0, t.flour - lm.etaBand)),
    isNir()?'':row('Absorbed in the ZWB2', A.filter || 0),
    row('Blocked by holder, rod mount', L.apertures + L.walls + L.edges),
    row('Reflected back (Fresnel)', L.fresnel + L.tir),
    row('Absorbed in front optic',(A.rod||0)+(A.lens||0)),
    row('Escaped, other', L.escaped + L.board),

  ].join('');
}
function renderClearance() {
  const c = checkClearances(state.d);
  const r = (k, v, ok, unit = ' mm') => `<span>${k}</span><strong class="${ok ? 'is-ok' : 'is-bad'}">${v.toFixed(1)}${unit}</strong>`;
  $('clear-facts').innerHTML = [
    r('Camera keep-out margin', c.keepout, c.keepout >= 0.3),
    r('Lowest metal above belt', c.metalZ, c.metalZ >= 3.5),
    c.glassZ>1e6?'':r('Lowest glass above belt', c.glassZ, c.glassZ >= 7.5),

  ].join('');
}
function renderDims(){
  dimensions.refresh();

}
function renderSinkFacts(){
 const d=state.d,s=d.hs,flow=d.sink==='duct'?duct({speed:d.fanSpeed,length:d.hoseLength}):null;
 $('duct-settings').hidden=!flow;
 $('blower-val').textContent=($('blower-speed').value=Math.round(100*d.fanSpeed))+'%';
 $('hose-val').textContent=($('hose-length').value=d.hoseLength)+' m';
 paintSlider($('blower-speed'));paintSlider($('hose-length'));
 $('sink-facts').innerHTML =
   `<span>Envelope</span><strong>80 × ${s.uIn + s.uOut} × ${5 + s.finH} mm</strong>` +
   (d.sink === 'duct' ? `<span>Plenum span</span><strong>144 × 28 × 26.5 mm</strong><span>Hose ports</span><strong>2 × Ø18 mm</strong>` : `<span>Fins</span><strong>${s.n} × ${s.finH} mm</strong>`) +
   `<span>Material</span><strong>6063 Al</strong>`;
 const p=$('duct-facts');p.innerHTML='';
 if(flow){
  const vMax = Math.max(...flow.mesh.field) * flow.v;
  p.innerHTML =
    `<div class="duct-head"><strong>Fin-channel velocity</strong><span>20 × 2.5 mm duct</span></div>` +
    `<canvas class="duct-canvas" aria-label="Laminar velocity cross-section between two fins"></canvas>` +
    `<div class="duct-bar-row"><span>0</span><span class="duct-bar"></span><span>${vMax.toFixed(1)} m/s</span></div>` +
    `<div class="heat-facts">` +
      `<span>Flow / bar</span><strong>${(flow.q * 60000).toFixed(1)} L/min</strong>` +
      `<span>Pressure drop</span><strong>${flow.pressure.toFixed(0)} Pa</strong>` +
      `<span>Peak speed</span><strong>${vMax.toFixed(1)} m/s</strong>` +
      `<span>Reynolds</span><strong>Re ${flow.Re.toFixed(0)}</strong>` +
      `<span>Convection h</span><strong>${flow.effective.toFixed(0)} W/m²K</strong>` +
    `</div>`;
  const canvas = p.querySelector('canvas');
  const {ctx, W, H} = fitCanvas(canvas, 108);
  const {field, M, N} = flow.mesh, peak = Math.max(...field) || 1;
  const padL = 24, padR = 12, padT = 14, padB = 18;
  const wallT = 4;
  const ix0 = padL, iy0 = padT + wallT, iw = Math.max(40, W - padL - padR), ih = Math.max(24, H - padT - padB - 2 * wallT);
  // Crisp metallic fin walls (top/bottom = 2.5 mm fin channel, left = heatsink base, right = top shroud)
  ctx.fillStyle = '#0c0c10';
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#3c4554';
  ctx.fillRect(ix0 - 4, iy0 - wallT, iw + 8, wallT);
  ctx.fillRect(ix0 - 4, iy0 + ih, iw + 8, wallT);
  ctx.fillStyle = '#586478';
  ctx.fillRect(ix0 - 4, iy0 - wallT, 4, ih + 2 * wallT); // base plate
  ctx.fillStyle = '#2d3748';
  ctx.fillRect(ix0 + iw, iy0 - wallT, 4, ih + 2 * wallT); // duct shroud cover
  // Smooth bilinear Poiseuille velocity field inside channel
  const img = new ImageData(M + 1, N + 1);
  for (let i = 0; i <= N; i++) {
    for (let j = 0; j <= M; j++) {
      const f = Math.max(0, Math.min(1, field[j * (N + 1) + i] / peak));
      // Deep navy (#0d1633) -> steel blue (#174b8c) -> cyan (#17a2b8) -> bright aqua (#7cf5ff)
      let r, g, b;
      if (f < 0.35) {
        const u = f / 0.35;
        r = 13 + u * (23 - 13); g = 22 + u * (75 - 22); b = 51 + u * (140 - 51);
      } else if (f < 0.72) {
        const u = (f - 0.35) / 0.37;
        r = 23 + u * (23 - 23); g = 75 + u * (162 - 75); b = 140 + u * (184 - 140);
      } else {
        const u = (f - 0.72) / 0.28;
        r = 23 + u * (124 - 23); g = 162 + u * (245 - 162); b = 184 + u * (255 - 184);
      }
      const o = (i * (M + 1) + j) * 4;
      img.data[o] = Math.round(r); img.data[o + 1] = Math.round(g); img.data[o + 2] = Math.round(b); img.data[o + 3] = 255;
    }
  }
  const off = new OffscreenCanvas(M + 1, N + 1);
  off.getContext('2d').putImageData(img, 0, 0);
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(off, ix0, iy0, iw, ih);
  // Subtle flow-velocity contour border & center peak annotation
  ctx.strokeStyle = 'rgba(125,211,252,.35)';
  ctx.lineWidth = 1;
  ctx.strokeRect(ix0 + 0.5, iy0 + 0.5, iw - 1, ih - 1);
  ctx.font = '600 9.5px "JetBrains Mono", monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#07131c';
  ctx.fillText(`v_max ${vMax.toFixed(1)} m/s`, ix0 + iw / 2 + 0.5, iy0 + ih / 2 + 0.5);
  ctx.fillStyle = '#e8fbff';
  ctx.fillText(`v_max ${vMax.toFixed(1)} m/s`, ix0 + iw / 2, iy0 + ih / 2);
  // Crisp structural labels
  ctx.font = '9px "JetBrains Mono", monospace';
  ctx.fillStyle = '#9aa1b2';
  ctx.textAlign = 'left'; ctx.fillText('Base', ix0 - 4, 7.5);
  ctx.textAlign = 'center'; ctx.fillText('Al 6063 fin wall', ix0 + iw / 2, 7.5);
  ctx.textAlign = 'right'; ctx.fillText('Shroud', ix0 + iw + 4, 7.5);
  ctx.textAlign = 'center'; ctx.fillText('20 mm fin height', ix0 + iw / 2, H - 6.5);
  ctx.save();
  ctx.translate(10, iy0 + ih / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.textAlign = 'center';
  ctx.fillText('2.5 mm', 0, 0);
  ctx.restore();
  ctx.textBaseline = 'alphabetic';
 }
}
let listQueue = [];
function runList() {
  const d = state.d;
  const key = JSON.stringify([d.L,d.led, d.nLed, d.current, d.tilt, d.filter, d.filterZ0, d.hFlour, d.bars]);
  if (key === state.listKey) return;
  state.listKey = key; state.list = {};renderList();
  listWorker?.terminate();listWorker=new Worker(new URL('./optics_worker.js', import.meta.url),{type:'module'});
  listQueue=Object.keys(PRESETS);
  renderList();
  nextList(key);
}
function nextList(key) {
  if (key !== state.listKey || !listQueue.length) return;
  const optic = listQueue.shift();
  const d = {...clone(state.d), optic};
  d.gap=PRESETS[optic].gap;
  listWorker.onmessage = e => {
    const m = e.data; if (m.progress !== undefined) return;
    if (key !== state.listKey) return;
    if (!m.error) state.list[optic] = {eta: m.lm.etaBand, U: m.lm.U, clear: checkClearances(d), d};
    renderList(); nextList(key);
  };
  listWorker.postMessage({id: 1, cfg: traceConfig(d), nRays: 200000, seed: 2, keepPaths: 0, bars: d.bars});
}
function renderList() {
  const d = state.d, P = ledPower(hotTj()??25).pOpt;
  if(state.lm&&state.traceKey===opticsKey(d)+state.nRays)state.list[d.optic]={eta:state.lm.etaBand,clear:checkClearances(d),d};
  const vals = Object.keys(PRESETS).map(k => state.list[k] ? state.list[k].eta * d.bars * d.nLed * P : 0);
  const mx = Math.max(...vals, 1e-9);
  $('optic-list').innerHTML = Object.keys(PRESETS).map((k, i) => {
    const o = OPTICS[k], r = state.list[k], active = k === d.optic, v = vals[i];
    const blocked = r && !r.clear.ok;
    return `<button type="button" role="option" aria-selected="${active}" class="study-bar-row ${active ? 'is-active' : ''} ${blocked ? 'is-blocked' : ''}" data-optic="${k}" title="${esc(o.label)}">
      <span class="study-bar-top"><span class="study-bar-title"><span class="study-bar-name">${esc(o.short)}</span>${k === 'rod8' ? '<span class="study-tag study-tag--win">Default</span>' : ''}</span>
      <span class="study-bar-val">${r ? `${v.toFixed(2)} W <small>(${(100 * r.eta).toFixed(0)}%)</small>` : '…'}</span></span>
      <span class="study-bar-track"><span class="study-bar-fill" style="width:${(100 * v / mx).toFixed(1)}%"></span></span></button>`;
  }).join('');
  for (const b of $('optic-list').querySelectorAll('[data-optic]')) b.addEventListener('click', () => {
    state.d.optic = b.dataset.optic; applyPreset(state.d.optic); changed();
  });
}

/* irradiance map + profiles */
function selectDisplayedRays(paths, d, {spill = true, maxRays = 128, uniform = true} = {}) {
  if (!paths || !paths.length) return {selected: [], totalDrawn: 0};
  let ordered = paths;
  if (uniform) {
    const buckets = Array.from({length: d.nLed}, () => []);
    for (const path of paths) {
      const bin = Math.max(0, Math.min(d.nLed - 1, Math.floor((path.pts[0][0] / (2 * d.xm) + 0.5) * d.nLed)));
      buckets[bin].push(path);
    }
    ordered = [];
    const maxLen = Math.max(0, ...buckets.map(b => b.length));
    for (let i = 0; i < maxLen; i++) for (const b of buckets) if (b[i]) ordered.push(b[i]);
  }
  const t = d.tilt * Math.PI / 180, st = Math.sin(t), ct = Math.cos(t);
  const selected = [];
  let shown = 0;
  for (let p = 0; p < ordered.length; p++) {
    const {pts, status} = ordered[p];
    const last = pts[pts.length - 1];
    const Y = d.yAim + (d.L - last[2]) * st + last[1] * ct;
    const inBand = status === 'flour' && Math.abs(Y) <= 2 && Math.abs(last[0]) <= 25;
    if ((!inBand && !spill) || Math.abs(last[0]) > 110 || Math.abs(Y) > 78) continue;
    if (shown++ >= maxRays) break;
    if (status === 'flour') selected.push({x: last[0], y: Y, inBand});
  }
  return {selected, totalDrawn: shown};
}

function drawMap() {
  const t = state.trace, lm = state.lm; if (!t || !lm) return;
  const d = state.d, {nx, ny, xHalf, yHalf, xBin, yBin} = t;
  const n = lineNumbers(), Tj = n.Tj, k = wattsPerRay(Tj) / BIN_CM2;   // W/cm2 per ray-weight per bin
  const c = $('emap-canvas');
  const W0 = Math.max(160, Math.round(c.getBoundingClientRect().width || 300));
  const {ctx, W, H} = fitCanvas(c, Math.round(W0 * (2 * yHalf) / (2 * xHalf)));
  const px = x => (x + xHalf) / (2 * xHalf) * W, py = y => (yHalf - y) / (2 * yHalf) * H;

  if (!state.smooth) {
    // Ray-traced mode: 2D belt map & 1D profiles follow the exact number of rays displayed (#ray-count)
    const uniform = $('ray-uniform')?.checked ?? true;
    const {selected, totalDrawn} = state.showRays
      ? selectDisplayedRays(t.paths, d, {spill: state.showSpill, maxRays: state.nShow, uniform})
      : {selected: [], totalDrawn: 0};
    const rayHead = new Float64Array(nx * ny);
    const profRay = new Float64Array(nx), acrossRay = new Float64Array(ny);
    const hits = [];
    for (const h of selected) {
      const ys = d.bars === 2 ? [h.y, -h.y] : [h.y];
      for (const yw of ys) {
        hits.push({x: h.x, y: yw, inBand: h.inBand});
        const ix = Math.floor((h.x + xHalf) / xBin), iy = Math.floor((yw + yHalf) / yBin);
        if (ix >= 0 && ix < nx && iy >= 0 && iy < ny) {
          rayHead[iy * nx + ix] += 1;
          if (Math.abs(h.x) <= 25) acrossRay[iy] += 1;
          if (Math.abs(h.x) <= 25 && Math.abs(yw) <= 2) profRay[ix] += 1;
        }
      }
    }
    let rayMx = 0;
    for (let i = 0; i < rayHead.length; i++) if (rayHead[i] > rayMx) rayMx = rayHead[i];
    // Scale sampled hits to physical W/cm² using the active ray sample count
    const sampleScale = totalDrawn > 0 ? (t.nRays / totalDrawn) * k : k;
    const EmaxRay = rayMx * sampleScale;
    $('map-legend').style.background = isNir()
      ? 'linear-gradient(90deg, #1b1214, #6b352c, #ff7850, #ffd8a8)'
      : 'linear-gradient(90deg, #12121b, #4c4680, #9e7aff, #f0e6ff)';
    $('map-legend-max').textContent = `${hits.length} hits (${state.nShow} rays)`;
    scene.setIrradiance(rayHead, nx, ny, Math.max(1, rayMx));

    // Crisp dark background + subtle gridlines + discrete ray hit scatter plot
    ctx.fillStyle = '#0b0c10';
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = 'rgba(255,255,255,.06)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(px(0), 0); ctx.lineTo(px(0), H);
    ctx.moveTo(0, py(0)); ctx.lineTo(W, py(0));
    ctx.stroke();

    const rDot = state.nShow <= 64 ? 2.6 : state.nShow <= 256 ? 2.1 : state.nShow <= 1024 ? 1.65 : state.nShow <= 2048 ? 1.35 : 1.05;
    const alphaTarget = state.nShow <= 256 ? 0.92 : state.nShow <= 1024 ? 0.72 : 0.48;
    const alphaSpill = state.nShow <= 256 ? 0.65 : state.nShow <= 1024 ? 0.45 : 0.28;
    const colTarget = isNir() ? `rgba(255,126,80,${alphaTarget})` : `rgba(176,144,255,${alphaTarget})`;
    const colSpill = `rgba(110,118,176,${alphaSpill})`;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const h of hits) {
      if (Math.abs(h.x) > xHalf || Math.abs(h.y) > yHalf) continue;
      ctx.fillStyle = h.inBand ? colTarget : colSpill;
      ctx.beginPath();
      ctx.arc(px(h.x), py(h.y), rDot, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    ctx.setLineDash([4, 3]); ctx.strokeStyle = 'rgba(125,211,252,.85)'; ctx.lineWidth = 1;
    ctx.strokeRect(px(-25), py(2), px(25) - px(-25), py(-2) - py(2)); ctx.setLineDash([]);
    ctx.fillStyle = 'rgba(244,244,246,.88)'; ctx.font = '10px "JetBrains Mono", monospace';
    ctx.fillText('50 × 4 mm line', px(-25) + 3, py(2) - 4);
    drawProfiles(sampleScale, {prof: profRay, across: acrossRay});
    return;
  }

  // Smooth ray-density mode (full 1M-ray trace)
  $('map-legend').style.background = infernoGradient;
  const head = lm.smooth ??= smoothField(lm.head, ny, nx, 1.35, false);
  let mx = 0; for (let i = 0; i < head.length; i++) mx = Math.max(mx, head[i]);
  const Emax = mx * k;
  $('map-legend-max').textContent = Emax.toFixed(2) + ' W/cm²';
  scene.setIrradiance(head, nx, ny, mx);
  const img = new ImageData(nx, ny);
  for (let iy = 0; iy < ny; iy++) for (let ix = 0; ix < nx; ix++) {
    const v = head[iy * nx + ix] / mx, [r, g, b] = inferno(v), o = ((ny - 1 - iy) * nx + ix) * 4;
    img.data[o] = r; img.data[o + 1] = g; img.data[o + 2] = b; img.data[o + 3] = 255;
  }
  const off = new OffscreenCanvas(nx, ny); off.getContext('2d').putImageData(img, 0, 0);
  ctx.imageSmoothingEnabled = true; ctx.drawImage(off, 0, 0, W, H);
  ctx.setLineDash([4, 3]); ctx.strokeStyle = 'rgba(125,211,252,.85)'; ctx.lineWidth = 1;
  ctx.strokeRect(px(-25), py(2), px(25) - px(-25), py(-2) - py(2)); ctx.setLineDash([]);
  ctx.fillStyle = 'rgba(244,244,246,.85)'; ctx.font = '10px "JetBrains Mono", monospace';
  ctx.fillText('50 × 4 mm line', px(-25) + 3, py(2) - 4);
  drawProfiles(k);
}
function drawProfiles(k, override = null) {
  const t = state.trace, lm = state.lm, {nx, ny, xBin, yBin, xHalf, yHalf} = t;
  const profEl = $('prof-canvas');
  const soloH = $('lab-map-window')?.classList.contains('is-solo') && !$('lab-map-window')?.classList.contains('is-resized') ? 174 : 124;
  const {ctx, W, H} = fitCanvas(profEl, soloH);
  const bandBins = Math.round(4 / yBin), lenBins = Math.round(50 / xBin);
  const srcProf = override ? override.prof : lm.prof;
  const srcAcross = override ? override.across : lm.across;
  const along = Array.from(srcProf, v => v * k / bandBins);                    // mean over the 4 mm band
  const across = Array.from(srcAcross, v => v * k / lenBins);                  // mean over the 50 mm length
  const half = (W - 12) / 2;
  const arrowHead = (x, y, dir, col) => {
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x - dir * 5, y - 2.6);
    ctx.lineTo(x - dir * 5, y + 2.6);
    ctx.closePath();
    ctx.fillStyle = col;
    ctx.fill();
  };
  const plot = (x0, w, xs, ys, xmin, xmax, title, unit, mark, extentLabel) => {
    const pl = 30, pr = 4, pt = 16, pb = 16, ymax = Math.max(...ys) * 1.1 || 1;
    const sx = x => x0 + pl + (w - pl - pr) * (x - xmin) / (xmax - xmin), sy = y => pt + (H - pt - pb) * (1 - y / ymax);
    ctx.strokeStyle = 'rgba(255,255,255,.08)'; ctx.fillStyle = '#8b8f9c'; ctx.font = '9.5px "JetBrains Mono", monospace';
    for (let f = 0; f <= 1.001; f += 0.5) { const y = f * ymax / 1.1; ctx.beginPath(); ctx.moveTo(sx(xmin), sy(y)); ctx.lineTo(sx(xmax), sy(y)); ctx.stroke(); ctx.textAlign = 'right'; ctx.fillText(y.toFixed(1), x0 + pl - 3, sy(y) + 3); }
    ctx.textAlign = 'center';
    for (const xv of [xmin, 0, xmax]) ctx.fillText(String(xv), sx(xv), H - 4);
    if (mark) {
      ctx.setLineDash([3, 3]); ctx.strokeStyle = 'rgba(125,211,252,.65)'; ctx.lineWidth = 1;
      for (const m of mark) { ctx.beginPath(); ctx.moveTo(sx(m), pt); ctx.lineTo(sx(m), H - pb); ctx.stroke(); }
      ctx.setLineDash([]);
    }
    ctx.strokeStyle = '#ffb347'; ctx.lineWidth = 1.5; ctx.beginPath();
    xs.forEach((x, i) => { const X = sx(x), Y = sy(ys[i]); i ? ctx.lineTo(X, Y) : ctx.moveTo(X, Y); }); ctx.stroke();
    // Double-headed CAD dimension arrow showing exact X / Y target extent
    if (mark && extentLabel) {
      const mx0 = sx(mark[0]), mx1 = sx(mark[1]), spanPx = mx1 - mx0;
      const ay = H - pb - 11;
      const col = '#7dd3fc';
      ctx.font = '600 9.5px "JetBrains Mono", monospace';
      const tw = ctx.measureText(extentLabel).width + 8;
      ctx.strokeStyle = col; ctx.lineWidth = 1.15;
      if (spanPx >= tw + 16) {
        // Inside double-headed arrow: <── 50 mm ──>
        ctx.beginPath(); ctx.moveTo(mx0 + 2, ay); ctx.lineTo(mx1 - 2, ay); ctx.stroke();
        arrowHead(mx0 + 1, ay, -1, col);
        arrowHead(mx1 - 1, ay, 1, col);
        const cx = (mx0 + mx1) / 2;
        ctx.fillStyle = 'rgba(12,12,15,.92)';
        ctx.fillRect(cx - tw / 2, ay - 6.5, tw, 13);
        ctx.fillStyle = col; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(extentLabel, cx, ay + 0.5);
        ctx.textBaseline = 'alphabetic';
      } else {
        // Outside inward-pointing CAD arrows: ──>| 4 mm |<──
        const wing = Math.min(18, Math.max(10, (mx0 - (x0 + pl)) - 3));
        ctx.beginPath();
        ctx.moveTo(mx0 - wing, ay); ctx.lineTo(mx0 - 1, ay);
        ctx.moveTo(mx1 + wing, ay); ctx.lineTo(mx1 + 1, ay);
        ctx.stroke();
        arrowHead(mx0 - 1, ay, 1, col);
        arrowHead(mx1 + 1, ay, -1, col);
        const cx = (mx0 + mx1) / 2, ly = Math.max(pt + 8, ay - 11);
        ctx.fillStyle = 'rgba(12,12,15,.92)';
        ctx.fillRect(cx - tw / 2, ly - 6.5, tw, 13);
        ctx.fillStyle = col; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(extentLabel, cx, ly + 0.5);
        ctx.textBaseline = 'alphabetic';
      }
    }
    ctx.font = '9.5px "JetBrains Mono", monospace';
    ctx.textAlign = 'left'; ctx.fillStyle = '#c9ccd6'; ctx.fillText(title, x0 + pl, 10);
    ctx.textAlign = 'right'; ctx.fillStyle = '#8b8f9c'; ctx.fillText(unit, x0 + w - pr, 10);
  };
  const xs = Array.from({length: nx}, (_, i) => -xHalf + (i + .5) * xBin), ys = Array.from({length: ny}, (_, i) => -yHalf + (i + .5) * yBin);
  plot(0, half, xs, along, -xHalf, xHalf, 'Along X, mm', 'W/cm²', [-25, 25], '50 mm');
  plot(half + 12, half, ys, across, -yHalf, yHalf, 'Across Y, mm', 'W/cm²', [-2, 2], '4 mm');
}

/* ---------------- thermal ---------------- */
function runThermal(detailed=false) {
  const quick=!(detailed===true&&state.advanced);
  const th = state.th, d = state.d;
  if (!state.trace || state.traceKey !== opticsKey(d) + state.nRays) { clearTimeout(tOptics);setState('Tracing LED loads…',0);runOptics(); th.stale = true; return; }
  clearTimeout(tThermal);if(th.worker)th.worker.terminate();
  th.worker = new Worker(new URL('./thermal_worker.js', import.meta.url), {type: 'module'});
  const id = ++th.id, key = designKey(d), t0 = performance.now();
  const mesh=quick?1:th.mesh;
  $('btn-th-solve').disabled=!quick;
  $('th-filter-label').textContent='Filter';
  scene.setMode('building');th.info=null;
  $('th-clock').textContent='Steady';
  $('th-kpis').textContent='Updating model…';
  for(let id of ['th-tj','th-steady','th-note','th-power-facts','th-filter'])$(id).textContent='–';
  for(let id of ['th-section','th-chart'])$(id).getContext('2d').clearRect(0,0,$(id).width,$(id).height);
  th.busy = true; th.stale = false; th.snaps = []; th.steady = null; th.key = key;th.quick=quick; th.playing = false;
  $('btn-th-play').textContent = '▶ Play';
  setState(quick?'Solving cross section…':`Building ${mesh} mm model…`, 0);
  const tr = state.trace;
  th.worker.onerror=e=>{
    if(id!==th.id)return;
    $('btn-th-solve').disabled=false;
    th.stale=true;th.busy=false;setState('Thermal calculation failed',0);
  };
  th.worker.onmessage = e => {
    const m = e.data; if (m.id !== th.id) return;
    if (m.stage === 'quick') {
      th.busy=false; th.steady=m.steady;th.snaps=m.snaps;
      th.worker.terminate();
      setState('2D cross section · row average',1);
      renderLabKpis();renderList();
      if(state.tab==='thermal')scene.setMode('thermal');else drawMap();
      paintThermal(true);
      return;
    }
    if(m.stage==='error'){$('btn-th-solve').disabled=false;th.stale=true;setState('Solver error: '+m.error,0);th.busy=false;return}
    if (m.stage === 'model') {
      th.info = m.nodeInfo; th.nodeOf = m.nodeOf; th.mat = m.mat; th.nodeU = m.nodeU; th.nodeW = m.nodeW;
      scene.setHeatModel(m.nodeInfo, m.nodeOf, m.mat, m.nodeU, m.nodeW, m.plateT, d);
      if ($('chk-cut').checked) scene.setCut(true, cutX());
      scene.setMode(state.tab==='thermal'?'building':'optics');
      if(!quick)setState(`${(m.nodeInfo.nNodes / 1000).toFixed(0)} k cells · solving steady state…`, 0.02);
    } else if (m.stage === 'progress') {
      const p = m.phase === 'steady' ? 0.02 + 0.18 * m.p : 0.2 + 0.8 * m.p;
      setState(m.phase === 'steady' ? `Steady state ${Math.round(100 * m.p)} %` : `Warm-up ${fmtClock(3600 * m.p)} of 60:00 solved`, p);
    } else if (m.stage === 'steady') {
      th.steady = {T: m.T, tj: m.tj, tSolder: m.tSolder, stats: m.stats, heat: m.heat};
      renderLabKpis();renderList();if(state.tab==='optics')drawMap();else scene.setMode('thermal');
      paintThermal(true);
    } else if (m.stage === 'snap') {
      th.snaps[m.i] = {t: m.t, T: m.T, hist: m.hist};
      paintThermal(m.i % 3 === 0);
    } else if (m.stage === 'done') {
      th.busy = false;th.worker.terminate();$('btn-th-solve').disabled=false;
      setState(`${(th.info.nNodes / 1000).toFixed(0)} k cells of ${mesh} mm · solved in ${((performance.now() - t0) / 1000).toFixed(0)} s`, 1);
      paintThermal(true);
    }
  };
  th.worker.postMessage({id, quick, design: d, h: mesh, trace: {filtMap: tr.filtMap, nfx: tr.nfx, nfu: tr.nfu, fx: tr.fx, fu: tr.fu, cfg: tr.cfg, loss: tr.loss, absorbed: tr.absorbed}});
}
function setState(text, p) {
  const active = p < 1 && Boolean(text);
  $('th-solve-state').textContent = active ? text : '';
  $('th-status').textContent = active ? text : '';
  $('th-progress').style.width = (100 * Math.max(0, Math.min(1, p))) + '%';
}
function cutX() { const info = state.th.info; return info ? (info.ledX[0] || 0) + info.h / 2 : 0; }

// time controls
const timeEl = $('th-time');
timeEl.addEventListener('input', () => { state.th.t = +timeEl.value; state.th.steadyView = false; paintThermal(true); });
$('btn-th-reset').addEventListener('click', () => { state.th.t = 0; state.th.steadyView = false; paintThermal(true); });
$('btn-th-steady').addEventListener('click', () => { state.th.steadyView = !state.th.steadyView; paintThermal(true); });
for (const b of document.querySelectorAll('[data-th-speed]')) b.addEventListener('click', () => { state.th.speed = +b.dataset.thSpeed; setSeg(b.parentElement, 'data-th-speed', state.th.speed); });
$('btn-th-play').addEventListener('click', () => {
  const th = state.th; th.playing = !th.playing;
  if (th.playing) { th.steadyView = false; if (th.t >= 3599) th.t = 0; th.last = performance.now(); requestAnimationFrame(play); }
  $('btn-th-play').textContent = th.playing ? '❚❚ Pause' : '▶ Play';
});
function play(now) {
  const th = state.th; if (!th.playing) return;
  const dt = (now - th.last) / 1000; th.last = now;
  const solved = th.snaps.length ? th.snaps[th.snaps.length - 1].t : 0;
  th.t = Math.min(3600, Math.min(solved, th.t + dt * th.speed));
  paintThermal(true);
  if (th.t >= 3600) { th.playing = false; $('btn-th-play').textContent = '▶ Play'; return; }
  requestAnimationFrame(play);
}
function sampleAt(t) {
  const s = state.th.snaps; if (!s.length) return null;
  let i = 0; while (i + 1 < s.length && s[i + 1] && s[i + 1].t <= t) i++;
  const a = s[i], b = s[i + 1];
  if (!b || b.t <= a.t) return {T: a.T, hist: a.hist, t: a.t};
  const f = (t - a.t) / (b.t - a.t), T = new Float32Array(a.T.length);
  for (let n = 0; n < T.length; n++) T[n] = a.T[n] + f * (b.T[n] - a.T[n]);
  const hist = {}; for (const k in a.hist) hist[k] = a.hist[k] === null ? null : a.hist[k] + f * (b.hist[k] - a.hist[k]);
  return {T, hist, t};
}
function paintThermal(force) {
  const th = state.th; if (!th.info) return;
  if (!force && th.steadyView) return;
  const solved = th.snaps.length ? th.snaps[th.snaps.length - 1].t : -1;
  const useSteady = th.steadyView || solved < 0;
  const smp = useSteady ? null : sampleAt(Math.min(th.t, solved));
  const field = useSteady ? th.steady?.T : smp?.T;
  if (!field) return;
  const st = th.steady, Ta = state.d.ambient, led = LEDS[state.d.led];
  const tj = useSteady ? st.tj : smp.hist.tj, fmax = useSteady ? st.stats.filter?.max : smp.hist.filterMax;
  let lo = Ta, hi = Math.max(led.tjMax, Ta + 10);
  if (th.scale === 'gradient') {
    lo = Infinity; hi = -Infinity; for (let n = 0; n < field.length; n++) { lo = Math.min(lo, field[n]); hi = Math.max(hi, field[n]); }
    if (hi - lo < 1) hi = lo + 1;
  }
  scene.colorHeat(field, lo, hi, tj);
  timeEl.value = String(Math.round(useSteady ? 3600 : th.t)); timeEl.style.setProperty('--fill', (100 * (useSteady ? 3600 : th.t) / 3600) + '%');
  $('btn-th-steady').setAttribute('aria-pressed', String(useSteady));
  $('th-clock').textContent = useSteady ? 'Steady' : 't = ' + fmtClock(th.t) + (th.t > solved + 1 ? ' (solving)' : '');
  const cls = v => v >= led.tjMax ? 'is-bad' : v >= 85 ? 'is-warn' : '';
  $('th-tj').textContent = tj.toFixed(1) + ' °C'; $('th-tj').className = cls(tj);
  $('th-filter').classList.toggle('is-warn',fmax>=85);
  $('th-filter').textContent = fmax != null ? fmax.toFixed(1) + ' °C' : '–';
  const sinkVal = useSteady ? st?.stats?.heatsink?.mean : st?.tj;
  if ($('th-third-label')) $('th-third-label').textContent = useSteady ? 'Heatsink' : 'Steady Tj';
  $('th-steady').textContent = sinkVal != null ? sinkVal.toFixed(1) + ' °C' : '…';
  $('th-steady').className = !useSteady && st ? cls(st.tj) : '';
  const dec = th.scale === 'gradient' ? 1 : 0;
  $('th-bar-lo').textContent = lo.toFixed(dec) + ' °C'; $('th-bar-hi').textContent = (th.scale === 'absolute' ? '≥' : '') + hi.toFixed(dec) + ' °C';
  drawSection(field, lo, hi, tj);
  drawChart(useSteady ? null : th.t);
  renderThKpis(useSteady, smp);
  if (st) {
    const bad = st.tj >= led.tjMax, warn = !bad && st.tj >= 85;
    $('th-note').className = 'heat-note' + (bad ? ' is-bad' : '');
    $('th-note').textContent=bad?'Junction limit exceeded.':warn?'Above 85 °C junction target.':'';
  }
}
function renderThKpis(useSteady, smp) {
  const th = state.th, st = th.steady; if (!st) return;
  const h = useSteady ? null : smp?.hist;
  const tjNow = h ? h.tj : st.tj, sink = h ? h.heatsinkMean : st.stats.heatsink.mean;
  // 95 % warm-up time of the junction
  let t95 = null;
  const s = th.snaps.filter(Boolean);
  if (s.length) { const T0 = s[0].hist.tj, target = T0 + 0.95 * (st.tj - T0); for (const q of s) if (q.hist.tj >= target) { t95 = q.t; break; } }
  const pEl = st.heat.pEl * state.d.nLed, pOpt = st.heat.pOpt * state.d.nLed;
  $('th-kpis').innerHTML = `
    <div class="lab-kpi"><span class="lab-kpi__lbl">${useSteady ? 'Steady LED' : 'LED now'}</span><strong class="lab-kpi__val ${tjNow >= LEDS[state.d.led].tjMax ? 'is-bad' : tjNow < 85 ? 'is-ok' : ''}">${tjNow.toFixed(1)} °C</strong></div>
    <div class="lab-kpi"><span class="lab-kpi__lbl">95 % warm-up</span><strong class="lab-kpi__val">${t95 !== null ? fmtClock(t95) + ' min' : th.busy ? 'solving…' : '> 60 min'}</strong></div>
    <div class="lab-kpi"><span class="lab-kpi__lbl">Heatsink</span><strong class="lab-kpi__val">${sink.toFixed(1)} °C</strong></div>
    <div class="lab-kpi"><span class="lab-kpi__lbl">Board</span><strong class="lab-kpi__val">${(h ? h.boardMax : st.stats.board.max).toFixed(1)} °C</strong></div>`;
  $('th-power-facts').innerHTML = `
    <span>Electrical / bar</span><strong>${pEl.toFixed(1)} W</strong>
    <span>${isNir()?'NIR':'UV'} emitted / bar</span><strong>${pOpt.toFixed(2)} W</strong>
    <span>Heat / bar</span><strong>${(pEl - pOpt * (state.lm ? (state.trace.flour+state.trace.loss.escaped) : 0)).toFixed(1)} W</strong>`;
}
/** Slice of a node field: 'uw' at x index i, 'xw' at u index j, 'xu' at w index k. */
function slice(field, plane, idx) {
  const {nx, nu, nw} = state.th.info, nodeOf = state.th.nodeOf, id = (i, j, k) => (k * nu + j) * nx + i;
  if (plane === 'uw') { const o = new Float32Array(nu * nw).fill(NaN); for (let k = 0; k < nw; k++) for (let j = 0; j < nu; j++) { const n = nodeOf[id(idx, j, k)]; if (n >= 0) o[k * nu + j] = field[n]; } return o; }
  if (plane === 'xw') { const o = new Float32Array(nx * nw).fill(NaN); for (let k = 0; k < nw; k++) for (let i = 0; i < nx; i++) { const n = nodeOf[id(i, idx, k)]; if (n >= 0) o[k * nx + i] = field[n]; } return o; }
  const o = new Float32Array(nx * nu).fill(NaN); for (let j = 0; j < nu; j++) for (let i = 0; i < nx; i++) { const n = nodeOf[id(i, j, idx)]; if (n >= 0) o[j * nx + i] = field[n]; } return o;
}
function drawSection(field, lo, hi, tj) {
  const th = state.th, info = th.info, d = state.d, c = $('th-section');
  const {nx, nu, nw, h, uMin, wMin} = info;
  const W0 = Math.max(200, Math.round(c.getBoundingClientRect().width || 340));
  const lut = i => turbo(i);
  let img, cw, ch, scale, drawExtra;
  let hot = -Infinity, hotXY = null;
  if (th.plane === 'uw') {
    // world view of the cut through the LED nearest the middle: both bars, belt at the bottom
    const iL = Math.max(0, Math.min(nx - 1, Math.floor(info.ledX[0] / h)));
    const s = slice(field, 'uw', iL);
    const t = d.tilt * Math.PI / 180, st = Math.sin(t), ct = Math.cos(t);
    // frame the solid cells of this cut (both bars), plus the belt and a margin
    let Ymax = 6, Zmax = 10;
    for (let k = 0; k < nw; k++) for (let j = 0; j < nu; j++) {
      if (Number.isNaN(s[k * nu + j])) continue;
      const [Yc, Zc] = toWorld(d, uMin + (j + .5) * h, wMin + (k + .5) * h);
      Ymax = Math.max(Ymax, Math.abs(Yc) + 3); Zmax = Math.max(Zmax, Zc + 3);
    }
    const res = 0.25; cw = Math.ceil(2 * Ymax / res); ch = Math.ceil((Zmax + 2) / res);
    img = new ImageData(cw, ch);
    for (let py = 0; py < ch; py++) for (let px = 0; px < cw; px++) {
      const Yw = -Ymax + (px + .5) * res, Z = Zmax - (py + .5) * res;
      if (d.bars === 1 && Yw < 0) continue;
      const Y = Math.abs(Yw) - d.yAim;
      const u = Y * ct - Z * st, a = Y * st + Z * ct, w = d.L - a;
      const j = Math.floor((u - uMin) / h), k = Math.floor((w - wMin) / h);
      if (j < 0 || j >= nu || k < 0 || k >= nw) continue;
      const v = s[k * nu + j]; if (Number.isNaN(v)) continue;
      if (v > hot) { hot = v; hotXY = [px, py]; }
      const [r, g, b] = lut((v - lo) / (hi - lo)), o = (py * cw + px) * 4;
      img.data[o] = 255 * r; img.data[o + 1] = 255 * g; img.data[o + 2] = 255 * b; img.data[o + 3] = 255;
    }
    drawExtra = (ctx, sc, ox, oy) => {
      const X = Y => ox + (Y + Ymax) / res * sc, Zp = Z => oy + (Zmax - Z) / res * sc;
      ctx.strokeStyle = 'rgba(207,198,176,.9)'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(X(-Ymax), Zp(0)); ctx.lineTo(X(Ymax), Zp(0)); ctx.stroke();
      ctx.setLineDash([3, 3]); ctx.strokeStyle = 'rgba(125,211,252,.7)'; ctx.lineWidth = 1;
      for (const sg of [1, -1]) { ctx.beginPath(); ctx.moveTo(X(sg * 1.5), Zp(0)); ctx.lineTo(X(sg * (1.5 + 0.06 * Zmax)), Zp(Zmax)); ctx.stroke(); }
      ctx.setLineDash([]);
      // UV light path to the line (lens axis)
      const [Yl, Zl] = toWorld(d, 0, 0);
      ctx.strokeStyle = 'rgba(158,122,255,.6)'; ctx.beginPath();
      for (const sg of (d.bars === 2 ? [1, -1] : [1])) { ctx.moveTo(X(sg * Yl), Zp(Zl)); ctx.lineTo(X(sg * d.yAim), Zp(0)); }
      ctx.stroke();
      // Duct shroud cap across the fin tips when Remote blower is selected
      if (d.sink === 'duct') {
        const wCap = -12.03 - d.hs.finH - 0.8;
        const [Y0, Z0] = toWorld(d, -d.hs.uIn, wCap), [Y1, Z1] = toWorld(d, d.hs.uOut, wCap);
        ctx.strokeStyle = 'rgba(125,211,252,.85)'; ctx.lineWidth = 2.2;
        ctx.beginPath();
        for (const sg of (d.bars === 2 ? [1, -1] : [1])) {
          ctx.moveTo(X(sg * Y0), Zp(Z0)); ctx.lineTo(X(sg * Y1), Zp(Z1));
        }
        ctx.stroke();
      }
      return [X, Zp];
    };
  } else if (th.plane === 'xw') {
    const jL = Math.max(0, Math.min(nu - 1, Math.floor((0 - uMin) / h)));
    const s = slice(field, 'xw', jL);
    cw = 2 * nx; ch = nw; img = new ImageData(cw, ch);
    for (let k = 0; k < nw; k++) for (let i = 0; i < nx; i++) {
      const v = s[k * nx + i]; if (Number.isNaN(v)) continue;
      if (v > hot) { hot = v; hotXY = [nx + i, nw - 1 - k]; }
      const [r, g, b] = lut((v - lo) / (hi - lo));
      for (const col of [nx + i, nx - 1 - i]) { const o = ((nw - 1 - k) * cw + col) * 4; img.data[o] = 255 * r; img.data[o + 1] = 255 * g; img.data[o + 2] = 255 * b; img.data[o + 3] = 255; }
    }
    drawExtra = (ctx, sc, ox, oy) => {
      ctx.fillStyle = 'rgba(244,244,246,.75)'; ctx.font = '10px "JetBrains Mono", monospace'; ctx.textAlign = 'left';
      ctx.fillText('↑ toward the belt (lens, filter)', ox + 4, oy + 11);
    };
  } else {
    const fz = d.filter === 'led' ? (d.filterZ0 ?? 0.1) + d.filterT / 2 : lensLayout(d).w1 + 1 + d.filterT / 2;
    const kL = Math.max(0, Math.min(nw - 1, Math.floor((fz - wMin) / h)));
    const s = slice(field, 'xu', kL);
    cw = 2 * nx; ch = nu; img = new ImageData(cw, ch);
    for (let j = 0; j < nu; j++) for (let i = 0; i < nx; i++) {
      const v = s[j * nx + i]; if (Number.isNaN(v)) continue;
      if (v > hot) { hot = v; hotXY = [nx + i, nu - 1 - j]; }
      const [r, g, b] = lut((v - lo) / (hi - lo));
      for (const col of [nx + i, nx - 1 - i]) { const o = ((nu - 1 - j) * cw + col) * 4; img.data[o] = 255 * r; img.data[o + 1] = 255 * g; img.data[o + 2] = 255 * b; img.data[o + 3] = 255; }
    }
    drawExtra = (ctx, sc, ox, oy) => {
      ctx.fillStyle = 'rgba(244,244,246,.75)'; ctx.font = '10px "JetBrains Mono", monospace'; ctx.textAlign = 'left';
      ctx.fillText(`plane through the ZWB2, ${fz.toFixed(1)} mm above the LEDs`, ox + 4, oy + 11);
    };
  }
  const resized = $('th-map-window').classList.contains('is-resized');
  const maxH = resized ? Math.max(90, Math.round(($('th-map-window').clientHeight - 150) * 0.5)) : 235;
  const H = Math.max(88, Math.min(maxH, Math.round(W0 * ch / cw) + 18));
  const {ctx, W} = fitCanvas(c, H);
  scale = Math.min((W - 8) / cw, (H - 18) / ch);
  const ox = (W - cw * scale) / 2, oy = 2;
  const off = new OffscreenCanvas(cw, ch); off.getContext('2d').putImageData(img, 0, 0);
  ctx.imageSmoothingEnabled = th.plane === 'uw'; ctx.drawImage(off, ox, oy, cw * scale, ch * scale);
  drawExtra(ctx, scale, ox, oy);
  if (hotXY) { ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.arc(ox + (hotXY[0] + .5) * scale, oy + (hotXY[1] + .5) * scale, 4.5, 0, 2 * Math.PI); ctx.stroke(); }
  const by = H - 7, mmPx = th.plane === 'uw' ? scale / 0.25 : scale / h;
  ctx.font = '10px "JetBrains Mono", monospace'; ctx.textBaseline = 'middle';
  ctx.textAlign = 'left'; ctx.fillStyle = 'rgba(244,244,246,.85)'; ctx.fillText(`hot spot ${hot.toFixed(0)} °C`, 4, by);
  ctx.textAlign = 'center'; ctx.fillStyle = '#f4f4f6'; ctx.fillText(`Tj ${tj.toFixed(0)} °C`, W / 2, by);
  const sb = 10 * mmPx;
  ctx.strokeStyle = 'rgba(244,244,246,.8)'; ctx.lineWidth = 1.4; ctx.beginPath(); ctx.moveTo(W - 6 - sb, by); ctx.lineTo(W - 6, by); ctx.stroke();
  ctx.textAlign = 'right'; ctx.fillText('10 mm', W - 10 - sb, by); ctx.textBaseline = 'alphabetic';
}
let chartHoverT = null, chartDrag = false;
{
  const c = $('th-chart');
  const tFromEvent = e => {
    const r = c.getBoundingClientRect();
    const padL = 30, padR = 36, span = Math.max(1, r.width - padL - padR);
    return Math.max(0, Math.min(3600, Math.round(((e.clientX - r.left - padL) / span) * 3600)));
  };
  c.style.cursor = 'crosshair';
  c.addEventListener('pointerdown', e => {
    if (e.button !== 0 || !state.th.snaps.length) return;
    chartDrag = true;
    c.setPointerCapture(e.pointerId);
    state.th.playing = false; $('btn-th-play').textContent = '▶ Play';
    state.th.steadyView = false;
    state.th.t = tFromEvent(e);
    paintThermal(true);
  });
  c.addEventListener('pointermove', e => {
    if (!state.th.snaps.length) return;
    const t = tFromEvent(e);
    if (chartDrag) {
      state.th.steadyView = false;
      state.th.t = t;
      paintThermal(true);
    } else {
      chartHoverT = t;
      drawChart(state.th.steadyView ? null : state.th.t);
    }
  });
  c.addEventListener('pointerup', e => {
    if (!chartDrag) return;
    chartDrag = false;
    try { c.releasePointerCapture(e.pointerId); } catch {}
  });
  c.addEventListener('pointerleave', () => {
    if (chartHoverT !== null) {
      chartHoverT = null;
      drawChart(state.th.steadyView ? null : state.th.t);
    }
  });
}

function drawChart(t) {
  const th = state.th, s = th.snaps.filter(Boolean), c = $('th-chart');
  const {ctx, W, H} = fitCanvas(c, Math.max(76, c.parentElement.clientHeight || 120));
  const led = LEDS[state.d.led], lo = Math.floor(state.d.ambient / 10) * 10;
  const st = th.steady;
  const peak = Math.max(st ? Math.max(st.tj, st.stats.filter?.max ?? 0) : 60, ...s.map(q => Math.max(q.hist.tj, q.hist.filterMax ?? 0)), 60);
  const top = Math.max(peak * 1.08, led.tjMax * 1.04);
  const padL = 30, padR = 36, padT = 20, padB = 16;
  const plotR = W - padR;
  const sx = x => padL + (plotR - padL) * x / 3600, sy = y => padT + (H - padT - padB) * (1 - (y - lo) / (top - lo));
  ctx.font = '9.5px "JetBrains Mono", monospace'; ctx.fillStyle = '#8b8f9c'; ctx.strokeStyle = 'rgba(255,255,255,.07)'; ctx.lineWidth = 1;
  const step = top - lo > 120 ? 40 : 20;
  for (let v = Math.ceil(lo / step) * step; v <= top; v += step) {
    ctx.beginPath(); ctx.moveTo(padL, sy(v)); ctx.lineTo(plotR, sy(v)); ctx.stroke();
    ctx.textAlign = 'right'; ctx.fillText(v + '°', padL - 4, sy(v) + 3);
  }
  ctx.textAlign = 'center';
  for (const mnt of [0, 15, 30, 45, 60]) ctx.fillText(mnt + (mnt ? '' : ' min'), Math.min(plotR - 6, Math.max(padL + 12, sx(mnt * 60))), H - 4);
  for (const [lim, col] of [[led.tjMax, '#ef4444'], [85, '#f59e0b']]) {
    ctx.setLineDash([4, 3]); ctx.strokeStyle = col; ctx.globalAlpha = .65;
    ctx.beginPath(); ctx.moveTo(padL, sy(lim)); ctx.lineTo(plotR, sy(lim)); ctx.stroke();
    ctx.setLineDash([]); ctx.globalAlpha = 1;
  }

  const cursorT = chartHoverT !== null ? chartHoverT : t;
  const smpCursor = cursorT !== null && s.length ? sampleAt(Math.min(cursorT, s[s.length - 1].t)) : null;

  const series = [
    ['heatsinkMean', 'rgba(160,170,190,.85)', 1.25],
    ['boardMax', '#f4f4f6', 1.3],
    ...(isNir() ? [] : [['filterMax', '#b28cff', 1.6]]),
    ['tj', '#ff7a45', 1.9],
  ];
  const drawSeries = (key, col, wdt) => {
    if (cursorT !== null && s.length) {
      // Dimmed full future curve (t -> 60 min)
      ctx.save(); ctx.globalAlpha = 0.26; ctx.strokeStyle = col; ctx.lineWidth = wdt; ctx.beginPath();
      s.forEach((q, i) => { const v = q.hist[key]; if (v == null) return; const X = sx(q.t), Y = sy(v); i ? ctx.lineTo(X, Y) : ctx.moveTo(X, Y); });
      ctx.stroke(); ctx.restore();
      // Vivid elapsed curve (0 -> cursorT)
      ctx.strokeStyle = col; ctx.lineWidth = wdt + 0.35; ctx.beginPath();
      let started = false;
      for (const q of s) {
        if (q.t > cursorT) break;
        const v = q.hist[key]; if (v == null) continue;
        const X = sx(q.t), Y = sy(v);
        if (!started) { ctx.moveTo(X, Y); started = true; } else ctx.lineTo(X, Y);
      }
      if (smpCursor && smpCursor.hist[key] != null) {
        const X = sx(smpCursor.t), Y = sy(smpCursor.hist[key]);
        if (!started) ctx.moveTo(X, Y); else ctx.lineTo(X, Y);
      }
      ctx.stroke();
    } else {
      ctx.strokeStyle = col; ctx.lineWidth = wdt; ctx.beginPath();
      s.forEach((q, i) => { const v = q.hist[key]; if (v == null) return; const X = sx(q.t), Y = sy(v); i ? ctx.lineTo(X, Y) : ctx.moveTo(X, Y); });
      ctx.stroke();
    }
  };
  for (const [key, col, wdt] of series) drawSeries(key, col, wdt);

  if (st) {
    ctx.setLineDash([2, 3]); ctx.strokeStyle = 'rgba(255,122,69,.5)';
    ctx.beginPath(); ctx.moveTo(padL, sy(st.tj)); ctx.lineTo(plotR, sy(st.tj)); ctx.stroke();
    ctx.setLineDash([]);
  }

  // Active time cursor line + glowing curve markers
  if (cursorT !== null && smpCursor) {
    const cx = sx(smpCursor.t);
    ctx.strokeStyle = chartHoverT !== null ? 'rgba(125,211,252,.7)' : 'rgba(255,255,255,.68)';
    ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.moveTo(cx, padT); ctx.lineTo(cx, H - padB); ctx.stroke();
    for (const [key, col] of series) {
      const v = smpCursor.hist[key]; if (v == null) continue;
      const cy = sy(v);
      ctx.fillStyle = '#0c0c0f'; ctx.beginPath(); ctx.arc(cx, cy, 4.1, 0, 2 * Math.PI); ctx.fill();
      ctx.fillStyle = col; ctx.beginPath(); ctx.arc(cx, cy, 2.7, 0, 2 * Math.PI); ctx.fill();
    }
    // Crisp time badge at cursor top
    const tag = fmtClock(smpCursor.t);
    ctx.font = '600 9px "JetBrains Mono", monospace';
    const tw = ctx.measureText(tag).width + 8;
    const bx = Math.max(padL, Math.min(plotR - tw, cx - tw / 2));
    ctx.fillStyle = 'rgba(16,18,24,.92)';
    ctx.fillRect(bx, padT - 1, tw, 13);
    ctx.strokeStyle = chartHoverT !== null ? 'rgba(125,211,252,.6)' : 'rgba(255,255,255,.35)';
    ctx.lineWidth = 1;
    ctx.strokeRect(bx + 0.5, padT - 0.5, tw - 1, 12);
    ctx.fillStyle = '#f4f4f6'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(tag, bx + tw / 2, padT + 5.5);
    ctx.textBaseline = 'alphabetic';
  }

  // Collision-avoided right-edge live temperature readouts (for cursor time or steady state)
  const endLabels = [];
  for (const [key, col] of series) {
    let val = null;
    if (smpCursor && smpCursor.hist[key] != null) val = smpCursor.hist[key];
    else if (st) {
      val = key === 'tj' ? st.tj : key === 'filterMax' ? st.stats.filter?.max : key === 'boardMax' ? st.stats.board?.max : st.stats.heatsink?.mean;
    }
    if (val != null) endLabels.push({y: sy(val), val, col});
  }
  endLabels.sort((a, b) => a.y - b.y);
  const minGap = 10.5;
  for (let i = 1; i < endLabels.length; i++) {
    if (endLabels[i].y - endLabels[i - 1].y < minGap) endLabels[i].y = endLabels[i - 1].y + minGap;
  }
  for (let i = endLabels.length - 1; i >= 0; i--) {
    const maxY = H - padB - 2 - (endLabels.length - 1 - i) * minGap;
    if (endLabels[i].y > maxY) endLabels[i].y = maxY;
  }
  ctx.font = '600 9.5px "JetBrains Mono", monospace';
  ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  for (const lb of endLabels) {
    ctx.fillStyle = lb.col;
    ctx.fillText(lb.val.toFixed(0) + '°', plotR + 4, Math.max(padT + 4, lb.y));
  }

  // Top legend
  ctx.font = '9.5px "JetBrains Mono", monospace';
  const items = [['Tj', '#ff7a45'], ...(isNir()?[]:[['ZWB2 max', '#b28cff']]), ['board', '#f4f4f6'], ['sink', 'rgba(160,170,190,.9)']];
  let lx = padL; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  for (const [label, col] of items) { ctx.strokeStyle = col; ctx.lineWidth = 1.8; ctx.beginPath(); ctx.moveTo(lx, 9.5); ctx.lineTo(lx + 9, 9.5); ctx.stroke(); ctx.fillStyle = col; ctx.fillText(label, lx + 12, 10); lx += 24 + ctx.measureText(label).width; }
  ctx.textBaseline = 'alphabetic';
}

window.addEventListener('resize', () => { if (state.tab === 'optics') drawMap(); else paintThermal(true); });

/* ---------------- start ---------------- */
syncControls(); renderClearance(); renderDims(); renderSinkFacts();
runOptics();
function show(tab,advanced){
  const leaving=state.advanced&&!advanced;
  state.advanced=!!advanced;
  document.body.classList.toggle('client',!advanced);
  if(leaving){
    for(const d of Object.values(heads)){
      const {sink,hs,optic,nLed,gap}=d;
      Object.assign(d,clone(d.led==='nir'?NIR_DESIGN:DEFAULT_DESIGN),{sink,hs,optic,nLed,gap});
      if(d!==state.d&&window!==parent)parent.postMessage({kind:'barDesign',d:clone(d)},location.origin);
    }
    $('sel-rays').value=state.nRays=1000000;
    state.nShow=128;$('ray-value').value=128;$('ray-count').value=538;paintSlider($('ray-count'));$('ray-uniform').checked=true;
    $('chk-spill').checked=state.showSpill=true;
    $('chk-ko').checked=false;scene.setKeepout(false);
    state.tab='sleep';changed();
  }
 if(!advanced&&$('lab-drawer-layout').classList.contains('is-active'))document.querySelector('[data-lab-drawer="optics"]').click();
 if(!advanced&&$('th-drawer-solver')?.classList.contains('is-active'))document.querySelector('[data-th-drawer="run"]').click();
  if(tab==='sleep'){state.tab=tab;state.th.playing=false;return}
 switchTab(tab);requestAnimationFrame(()=>scene.resize());
}
if(window!==parent){
 window.addEventListener('message',e=>{
   if(e.origin!==location.origin||e.source!==parent)return;
   if(e.data?.kind==='headMode')show(e.data.tab,e.data.advanced);
   if(e.data?.kind==='rigState')scene.setRigState(e.data.rig);
 });
 parent.postMessage({kind:'barReady'},location.origin);
}else show('optics',false);
