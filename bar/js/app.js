/**
 * KinoCam light heads: Lighting Lab (Monte Carlo ray trace, both bars) and Thermal (temperatures and warm-up).
 * Both stations start with the line head without fan. The UV station can also carry the one with heatsinks, with fans or water-cooled. Comparison at both: the earlier B01 bar.
 * All numbers are simulation estimates; see the design documents for assumptions.
 */
import {preset, presetTj} from './presets.js';
import {smoothField} from '../../js/shaders.js';
import {fluorescence} from './fluorescence.js';
import {headDimensions} from './head_dims.js';
import {SINKS} from './lens_config.js';
import {duct} from './flow.js';
import {START, LEDS, OPTICS, opticAt, traceConfig, checkClearances, lensLayout, ledPoint, toWorld,
  isHead, isFan, isBox, isWater, maxCurrent as currentLimit, opticsFor, baseFor, withOptic, stringPower, CHANNEL_W, thermalGeometry} from './lens_config.js';
import {createScene} from './scene.js';
import {loadHeat, headHeat, headEnd, sectionAcross, sectionAlong, sectionFilter, filterProfile, headYZ} from './uvhead_heat.js';
import {HEAD_ASSETS} from './uvhead_optics.js';
import {makeFloatingWindow} from './floating_windows.js';
import {followDrawer} from '../../js/drawer_follow.js';
import {glideMarkers} from '../../js/ink.js';
import {numberField} from '../../js/num_field.js';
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
/** A number that glides to its new value. */
const calm = matchMedia('(prefers-reduced-motion: reduce)');
/** Width of the page. While it still loads behind the main page it has none of its own. */
const pageWidth = () => innerWidth || parent.innerWidth || 1280;
function roll(el, value, digits = 2, unit = '') {
  if (!el) return;
  const write = v => { el.textContent = v.toFixed(digits) + unit; }, from = el._to;
  cancelAnimationFrame(el._raf); el._to = value;
  if (from === undefined || !Number.isFinite(from) || calm.matches || document.hidden || Math.abs(from - value) < .5 * 10 ** -digits) { write(value); return; }
  const start = performance.now(), step = now => { const k = Math.min(1, Math.max(0, (now - start) / 420)), e = 1 - (1 - k) ** 3; write(from + (value - from) * e); if (k < 1) el._raf = requestAnimationFrame(step); };
  el._raf = requestAnimationFrame(step);
}
const BAND_AREA_CM2 = 5.0 * 0.4, BIN_CM2 = 0.05 * 0.025;
/** Words, files and the poorer case of each new head. */
const HEAD_TEXT = {
  rodlens: {name: 'UV head with heatsinks', body: 'still-head', docs: 'uv-head', cooler: 'Heatsink', parts: 'Heatsinks'},
  rodfan: {name: 'UV head with fans', body: 'fan-head', docs: 'uv-head-fan', cooler: 'Heatsink', parts: 'Heatsinks', other: 'Data sheet', why: "The maker's data sheet gives a poorer value than the simulation. The truth should lie between the two."},
  rodbox: {name: 'UV head without fan', body: 'box-head', docs: 'uv-head-no-fan', cooler: 'Hood', parts: 'Hood', other: 'Pessimistic', why: 'Pessimistic: poor joints, a layer of flour on the hood, less heat radiation. The truth should lie between the two.'},
  rodwater: {name: 'UV head, water-cooled', body: 'water-head', docs: 'uv-head-water', cooler: 'Water', parts: 'Water parts', other: 'Pessimistic', why: 'Pessimistic: half the water, a radiator that is more than half blocked, poor contacts. The truth should lie between the two.'},
};
/** The same housing at the NIR station. There are no drawings of its own yet. */
const NIR_HEAD_TEXT = {...HEAD_TEXT.rodbox, name: opticAt('rodbox', 'nir').short};
const textOf = d => (d.led === 'nir' && isHead(d) ? NIR_HEAD_TEXT : HEAD_TEXT[d.optic]) ?? {cooler: 'Heatsink', parts: 'Heatsinks'};

const state = {
  d: clone(START.nichia), tab: 'optics', nRays: 1000000, showRays: true, advanced:false, smooth:true, showSpill: true, nShow: 128,
  trace: null, lm: null, traceKey: '', optId: 0, list: {}, listKey: '',
  th: {id: 0, worker: null, info: null, nodeOf: null, mat: null, steady: null, snaps: [], key: '', stale: true, busy: false,
    t: 3600, steadyView: true, playing: false, speed: 60, plane: 'uw', scale: 'absolute', mesh: 0.5, last: 0},
};

/* ---------------- workers ---------------- */
let opticsWorker,listWorker;

/* ---------------- scene ---------------- */
const scene = createScene($('lab-viewport-stage'));
window.KinoCamHead = scene;                               // for checks from outside, like KinoCamApp on the main page
scene.setDesign(state.d);
scene.setMode('optics');
for(const id of ['lab-status','th-status'])$(id).textContent='Loading the 3D head…';
scene.onReady(()=>{for(const id of ['lab-status','th-status'])if($(id).textContent.startsWith('Loading the 3D'))$(id).textContent=''});
// the drawer contact of the new head: light only while both drawers are in
scene.onLight(on=>{
  const out=!on&&scene.drawerOut();
  $('lab-status').textContent=out?'Light off: a drawer is out':'';
  $('ray-key').classList.toggle('is-off',!on);$('lab-map-window').classList.toggle('is-dark',out);
});
/** Temperatures and outlines of a new head: loaded when it is first chosen, then every setting is worked out at once. */
const headData={},headAsked={},headMemo=new Map();
function fetchHead(kind){
  headAsked[kind]??=Promise.all([loadHeat(kind),fetch(new URL('../assets/'+HEAD_ASSETS[kind]+'/uvhead.json?v=box1',import.meta.url)).then(r=>r.json())]).then(([heat,shape])=>{
    headData[kind]={heat,geo:shape.geo};
    if(state.lm){if(state.d.optic===kind)renderLabKpis();renderList();if(state.tab==='optics')drawMap()}
    if(state.d.optic!==kind)return;
    if(state.tab==='thermal')runThermal();else renderSinkFacts();
  }).catch(e=>{headAsked[kind]=null;console.error(e);$('th-status').textContent='Heat data could not be loaded'});
}
fetchHead(state.d.optic);
function headState(d){
  const key=[d.led,d.optic,d.nLed,d.current,d.ambient,d.airQ,d.safe,d.flow,d.nirOn].join();
  if(!headMemo.has(key)){const {heat,geo}=headData[d.optic],H=headHeat(heat,d);H.geo=geo;if(headMemo.size>7)headMemo.delete(headMemo.keys().next().value);headMemo.set(key,H)}
  return headMemo.get(key);
}
const dimensions=headDimensions(scene,()=>state.d);
const flour=fluorescence(fitCanvas,{onVisibilityChange:()=>syncRightWindows(),onMapChange:()=>requestAnimationFrame(()=>drawMap())});
dimensions.onTab('optics');
/* ---------------- helpers ---------------- */
const designKey = d => JSON.stringify(d);
const opticsKey = d => JSON.stringify([d.led, d.nLed, d.optic, d.gap, d.L, d.tilt, d.yAim, d.filter, d.filterT, d.filterW, d.filterZ0, d.xm, d.Rend, d.hFlour]);
const heads={nichia:state.d,nir:clone(START.nir)};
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
/** LED temperature at which the light is given: the solved one, else the stored one of the standard setting, scaled with the power. */
function warmTj(d = state.d) {
  if (isHead(d)) return headData[d.optic] ? headState(d).tj : presetTj(d) ?? 77;
  const hot = d === state.d ? hotTj() : null; if (hot !== null) return hot;
  const ref = presetTj(d), base = baseFor(d.led, d.optic), W = x => x.current * LEDS[x.led].vf(x.current, 60);
  return d.ambient + ((ref ?? 75) - 25) * W(d) / W(base);
}
const tEnd = () => isHead(state.d) ? headEnd(state.d.optic) : 3600;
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
const windows = [];
let studioDock = 0;                                        // width of the Studio menu of the main page
for (const id of ['sec-depth-num', 'th-ambient', 'fl-time', 'fl-cal', 'ray-value']) numberField($(id));
for (const btn of document.querySelectorAll('.win-tab')) btn.addEventListener('click', () => switchTab(btn.dataset.tab));
function switchTab(tab){
  if(tab==='thermal'){if(exploded)toggleExplode();if(scene.drawerOut())toggleDrawer()}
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
  if(scene.turning())scene.setTurn(false);
  panels[tab].refresh();
  scene.attach(stageEl);
  scene.setLeftInset(panels[tab].now(), panels[tab].goal(), true);
  if ($('section-panel') && $('section-panel').parentElement !== stageEl) stageEl.appendChild($('section-panel'));
  scene.preset('closeup');
  scene.setMode(tab === 'thermal' && scene.hasHeat() && !state.th.stale && !!state.th.steady ? 'thermal' : 'optics');
  if (tab === 'thermal') { if (state.th.stale || state.th.key !== designKey(state.d)) runThermal(); else paintThermal(true); }
  else {drawMap();if(state.lm)renderLabKpis()}
  if(tab==='thermal'&&!$('th-drawer-split').hidden)showSplit(splitChoice);
  syncRightWindows();
}
/** The Studio menu of the main page opens at the right. Where that leaves little room, the drawings fold up until it is closed again. */
let foldedFor = [];
function makeRoom(px) {
  const was = studioDock; studioDock = px; document.documentElement.style.setProperty('--studio', px + 'px');
  if (px && !was && pageWidth() - px < 1180) foldedFor = ['lab-map-window', 'th-map-window', 'fl-window'].filter(id => !$(id).classList.contains('is-min'));
  for (const id of foldedFor) $(id).classList.toggle('is-min', Boolean(px)); if (!px) { foldedFor = []; requestAnimationFrame(() => { if (state.tab === 'optics') drawMap(); else paintThermal(true); }); }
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
  const dockW = exploded && state.tab !== 'thermal' ? 0 : activeWin && !activeWin.hidden && !activeWin.classList.contains('is-min')
    ? (activeWin.offsetWidth || 350)
    : (state.tab === 'optics' && flOpen ? (fl.offsetWidth || 350) : 0);
  scene.setRightDockWidth(dockW + studioDock);
  placeTop();
}
const BESIDE = 190;                                        // px: less is no place for the buttons
const FLOATING = ['fl-window', 'lab-map-window', 'th-map-window'];
for (const id of ['lab-viewport-stage', 'thermal-viewport-stage']) new ResizeObserver(() => placeTop()).observe($(id));
for (const id of FLOATING) { $(id).addEventListener('transitionend', () => placeTop()); new ResizeObserver(() => placeTop()).observe($(id)); new MutationObserver(() => placeTop()).observe($(id), {attributes: true, attributeFilter: ['style', 'class', 'hidden']}); }
/** The buttons and the section panel at the top right stand beside an open window that would cover them. */
function placeTop() { placeButtons(); placeSection(); }
/** How far (px from the right edge) something has to move so that no open window of its stage lies on it. 0: it can stay. */
function beside(el, box) {
  const stage = el.parentElement.getBoundingClientRect(); let shift = 0;
  for (const id of FLOATING) {
    const w = $(id), r = w.getBoundingClientRect();
    if (r.width && w.parentElement === el.parentElement && r.top < box.bottom + 4 && r.bottom > box.top && r.left < box.right && r.right > box.left) shift = Math.max(shift, stage.right - r.left + 8);
  }
  return shift;
}
/** Free width (px) between the side panel and a place that far from the right edge. */
const roomAt = (el, shift) => el.parentElement.clientWidth - shift - (panels[state.tab]?.goal() ?? 0) - 8;
function placeButtons() {
  const bar = $(state.tab === 'thermal' ? 'thermal-viewport-stage' : 'lab-viewport-stage').querySelector('.stage-top-right'); if (!bar.offsetParent) return;
  const buttons = [...bar.children], from = buttons.map(b => b.getBoundingClientRect());
  bar.style.transition = 'none'; bar.style.right = bar.style.maxWidth = ''; bar.classList.remove('is-aside');      // its place without any window
  const shift = beside(bar, bar.getBoundingClientRect()), room = roomAt(bar, shift);
  if (shift && room >= BESIDE) { bar.style.right = shift + 'px'; bar.style.maxWidth = room + 'px'; bar.classList.add('is-aside'); }      // a phone has no room beside the window: there it stands lower (fluorescence.js)
  // where every button will rest, without the movement that may still be going on
  const moving = buttons.map(b => b.getAnimations().find(a => a.id === 'aside')), rest = buttons.map((b, i) => { const r = b.getBoundingClientRect(), t = moving[i] ? new DOMMatrix(getComputedStyle(b).transform) : {e: 0, f: 0}; return {left: r.left - t.e, top: r.top - t.f, width: r.width}; });
  bar.style.transition = '';
  const last = bar._rest; bar._rest = rest; if (last && rest.every((r, i) => last[i] && Math.abs(r.left - last[i].left) + Math.abs(r.top - last[i].top) < 1) && moving.some(Boolean) || calm.matches) return;
  buttons.forEach((b, i) => {                              // every button glides from where it is to its new place
    const dx = from[i].left - rest[i].left, dy = from[i].top - rest[i].top; moving[i]?.cancel(); if (!rest[i].width || !from[i].width || Math.abs(dx) + Math.abs(dy) < 1) return;
    b.animate([{transform: `translate(${dx}px,${dy}px)`}, {transform: 'none'}], {id: 'aside', duration: 380, easing: 'cubic-bezier(.3,.75,.25,1)'});
  });
}
function placeSection() {
  const panel = $('section-panel'); if (!panel || panel.hidden) return;
  const was = panel.style.right, bar = panel.parentElement.querySelector('.stage-top-right'), under = bar.offsetTop + bar.offsetHeight + 8;
  panel.style.transition = 'none'; panel.style.right = panel.style.top = ''; if (under > panel.offsetTop) panel.style.top = under + 'px';      // the buttons can take two lines
  const box = panel.getBoundingClientRect(), shift = beside(panel, box), next = shift && roomAt(panel, shift) > box.width ? shift + 'px' : '';
  panel.style.right = was; panel.getBoundingClientRect(); panel.style.transition = ''; panel.style.right = next;      // it slides there from where it was
}
function wireRail(attr, prefix, titleEl, titles) {
  for (const b of document.querySelectorAll(`[${attr}]`)) b.addEventListener('click', () => {
    const name = b.getAttribute(attr), layout = b.closest('.studio-layout');
    // a second tap on the open panel's own button closes it, as in the Instrument tab
    if (!layout.classList.contains('is-collapsed') && b.classList.contains('is-active')) { layout.classList.add('is-collapsed'); return; }
    layout.classList.remove('is-collapsed');
    for (const o of document.querySelectorAll(`[${attr}]`)) { const on = o === b; o.classList.toggle('is-active', on); o.setAttribute('aria-pressed', String(on)); }
    for (const p of document.querySelectorAll(`.drawer-pane[id^="${prefix}"]`)) { const on = p.id === prefix + name; p.hidden = !on; p.classList.toggle('is-active', on); }
    $(titleEl).textContent = titles[name] || name;
    if(attr==='data-th-drawer'){
      if(name==='split')showSplit(splitChoice);
      else if(scene.inspecting())showSplit('');            // the split view belongs to its own panel
    }
  });
}
wireRail('data-lab-drawer', 'lab-drawer-', 'lab-drawer-title', {optics: 'Optics', layout: 'Layout', rays: 'Rays', dims: 'Dimensions'});
wireRail('data-th-drawer', 'th-drawer-', 'th-drawer-title', {run: 'Heat', split:'Split', solver: 'Solver', dims: 'Dimensions'});
$('btn-lab-rail-collapse').addEventListener('click', () => $('lab-layout').classList.toggle('is-collapsed'));
$('btn-th-rail-collapse').addEventListener('click', () => $('thermal-layout').classList.toggle('is-collapsed'));
// The panel slides over the 3D view, the picture glides aside.
const panels = {};
for (const [tab, layout, stage] of [['optics', 'lab-layout', 'lab-viewport-stage'], ['thermal', 'thermal-layout', 'thermal-viewport-stage']])
  panels[tab] = followDrawer($(layout), $(stage), (now, goal) => {
    if (state.tab !== tab) return;
    scene.setLeftInset(now, goal);
    if (Math.abs(now - goal) < .5) { for (const w of windows) w?.sync(); placeTop(); }
  });
for(const key of ['lab','th'])$('btn-'+key+'-drawer-close').onclick=()=>$('btn-'+key+'-rail-collapse').click();
for (const b of document.querySelectorAll('[data-view]')) b.addEventListener('click', () => {
  if(exploded)toggleExplode();
  if(scene.drawerOut())toggleDrawer();
  if(scene.inspecting())showSplit('');
  scene.preset(b.dataset.view);
  if(state.tab==='thermal'&&isHead(state.d))paintThermal(true);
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
    hint.textContent = s.picking ? 'Click on any surface to cut there' : '';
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
  placeTop();
}
scene.onSectionChange(s=>{syncSectionUi(s);if(state.tab==='thermal'&&isHead(state.d))paintThermal(true)});
for (const b of document.querySelectorAll('[data-section-btn]')) {
  b.addEventListener('click', () => {
    if (exploded) toggleExplode();
    if(scene.drawerOut())toggleDrawer();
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
$('sec-depth-num')?.addEventListener('blur', e => { e.target.value = secState.depth.toFixed(1); });   // 200 typed, 100 possible: say 100
for (const b of document.querySelectorAll('[data-sec-axis]')) {
  b.addEventListener('click', e => { e.stopPropagation(); scene.setSectionAxis(b.dataset.secAxis); });
}
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && secState.active) scene.setSectionActive(false);
});
paintSlider($('sec-depth'));
windows.push(makeFloatingWindow($('lab-map-window'), {id: 'rl-lab-map', onResize: () => drawMap()}),
  makeFloatingWindow($('th-map-window'), {id: 'rl-th-map', onResize: () => paintThermal(true)}));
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
function markViews(name){for(const b of $('lab-viewport-stage').querySelectorAll('[data-view]'))b.classList.toggle('is-active',b.dataset.view===name)}
function toggleExplode(){
  if(!exploded&&scene.drawerOut())toggleDrawer();
  exploded=!exploded;
  if(exploded)flour.close();
  $('fl-action').hidden=exploded||isNir();
  $('lab-map-window').style.visibility=exploded?'hidden':'';
  $('ray-key').style.visibility=exploded?'hidden':'';
  $('exploded').classList.toggle('is-active',exploded);$('exploded').textContent=exploded?'Assemble':'Explode bar';
  markViews(exploded?'':'closeup');syncRightWindows();
  scene.explode(exploded);
  if(!exploded&&state.lm)renderLabKpis();
}
$('exploded').onclick=toggleExplode;
/** Service view of the new head: one thumb screw, then the drawer with rod, filter and lens slides out. */
function toggleDrawer(){
  const on=!scene.drawerOut();
  if(on&&exploded)toggleExplode();
  $('btn-drawer').classList.toggle('is-active',on);$('btn-drawer').textContent=on?'Push drawer in':'Pull drawer';
  $('btn-drawer').setAttribute('aria-pressed',String(on));
  markViews(on?'':'closeup');
  scene.setDrawer(on);
  if(on)$('lab-status').textContent='Light off: a drawer is out';      // also when the light was off before, in the exploded view
}
$('btn-drawer').onclick=toggleDrawer;
for(const b of document.querySelectorAll('[data-turn]'))b.onclick=()=>scene.setTurn(!scene.turning());
scene.onTurn(on=>{for(const b of document.querySelectorAll('[data-turn]')){b.classList.toggle('is-active',on);b.setAttribute('aria-pressed',String(on))}});
$('sink-choice').innerHTML=Object.entries(SINKS).map(([k,s])=>'<option value="'+k+'">'+s.label+'</option>').join('');      // rear heatsinks of the B01 bar
$('cooler-fold').addEventListener('toggle',()=>requestAnimationFrame(renderSinkFacts));      // its drawing needs a width
$('sink-choice').onchange=e=>{state.d.sink=e.target.value;state.d.hs=clone(SINKS[e.target.value]);changed('sink')};
const cosine=Math.cos(35*Math.PI/180);

$('seg-nled').addEventListener('click', e => { const b = e.target.closest('[data-nled]'); if (!b) return; if(+b.dataset.nled===state.d.nLed)return;
  state.d.nLed = +b.dataset.nled;
  changed(); });
const sliders = [
 ['blower-speed',v=>state.d.fanSpeed=v/100,'sink',false],['hose-length',v=>state.d.hoseLength=v,'sink',false],
 ['fan-flow',v=>state.d.airQ=v,'sink',false],['water-flow',v=>state.d.flow=v,'sink',false],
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
$('seg-safe').addEventListener('click',e=>{const b=e.target.closest('[data-safe]');if(!b||state.d.safe===undefined||(b.dataset.safe==='1')===state.d.safe)return;state.d.safe=b.dataset.safe==='1';changed('sink')});
/** The NIR lamp on the same cooling unit: 80 W more, and the water splits up between both heads (1.5 or 0.84 l/min with 5 m of tube). */
$('chk-nir').onchange=e=>{if(!isWater(state.d))return;state.d.nirOn=e.target.checked;state.d.flow=e.target.checked?.84:1.5;changed('sink')};
$('btn-preset').onclick=()=>{state.d.L=baseFor(state.d.led,state.d.optic).L;state.d.hFlour=0;changed()};
$('chk-flow').onchange=e=>scene.setFlow(e.target.checked);
$('chk-air').onchange=e=>scene.setAir(e.target.checked);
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
$('chk-cut').addEventListener('change', e => { if(scene.inspecting())showSplit(''); if (state.th.info||isHead(state.d)) scene.setCut(e.target.checked, cutX()); if(isHead(state.d))paintThermal(true); });
$('btn-th-solve').onclick=()=>{if(state.advanced&&state.tab==='thermal')runThermal(true)};

let splitChoice='bar';
function showSplit(kind){
  const gap=+$('split-gap').value,heat=$('split-heat').getAttribute('aria-pressed')==='true';
  if(kind&&secState.active)scene.setSectionActive(false);
  if(kind)splitChoice=kind;
  scene.inspect(kind,gap,heat);
  $('split-gap-row').hidden=kind==='mount';
  // the parts of the new head move different ways: a share of the drawn spread instead of one distance
  $('split-value').textContent=isHead(state.d)?Math.round(gap*12.5)+' %':gap+' mm';
  $('split-end').textContent=isHead(state.d)?'Wide apart':'18 mm';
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
function syncControls() {
  if(isHead(state.d)&&$('th-drawer-solver').classList.contains('is-active')){const shut=$('thermal-layout').classList.contains('is-collapsed');document.querySelector('[data-th-drawer="run"]').click();$('thermal-layout').classList.toggle('is-collapsed',shut)}      // that solver is for the earlier bars, the new heads have theirs in the Studio menu
  const d = state.d, head = isHead(d), words = textOf(d), docs = '../docs/' + (words.docs ?? 'uv-head') + '/';
  document.body.classList.toggle('new-head', head);document.body.classList.toggle('nir-station', isNir());for (const t of Object.values(HEAD_TEXT)) document.body.classList.toggle(t.body, t.body === words.body);
  if(head)fetchHead(d.optic);
  if(head&&!scene.headReady())for(const id of ['lab-status','th-status'])$(id).textContent='Loading the 3D head…';
  if(isFan(d)){$('fan-flow').value=d.airQ;$('fan-flow-val').textContent=d.airQ.toFixed(0)+' m³/h';paintSlider($('fan-flow'))}
  if(isWater(d)){$('water-flow').value=d.flow;$('water-flow-val').textContent=d.flow.toFixed(2)+' l/min';paintSlider($('water-flow'));$('chk-nir').checked=d.nirOn}
  if(words.other){$('case-other').textContent=words.other;$('case-why').title=words.why;setSeg($('seg-safe'),'data-safe',d.safe?'1':'0')}
  $('chk-hs').nextElementSibling.textContent=words.parts;$('kpi-sink-lbl').textContent=words.cooler;
  if(!head&&scene.drawerOut())toggleDrawer();
  setSeg($('seg-nled'),'data-nled',d.nLed);
  const el=ledPower(25);
  $('cur-note').textContent=el.pEl.toFixed(2)+' W / LED';
  const nir=isNir(), maxCurrent=currentLimit(d), input=d.nLed*2*el.pEl, string=head?stringPower(d):null;
  for(let b of document.querySelectorAll('[data-head]')){
    const active=b.dataset.head===d.led;
    b.classList.toggle('is-active',active);b.setAttribute('aria-pressed',String(active));
  }
  for(const label of document.querySelectorAll('.driver-readout'))label.textContent=input.toFixed(1)+' W / head · '+(head?'2 T-Lights, one per bar':'1 driver');
  for(const label of document.querySelectorAll('.channel-readout')){
    label.hidden=!head;if(!head)continue;
    const over=string.watts>CHANNEL_W+.05;
    label.classList.toggle('is-bad',over);label.classList.toggle('expert',!over);
    label.textContent=string.watts.toFixed(1)+' of '+CHANNEL_W+' W per T-Light channel'+(over?' · too much':'');
  }
  document.querySelector('.rl-title').textContent=head?words.name+(nir?' · 980 nm':' · 365 nm'):nir?'B01 · NIR 980':'B01 · UV 365';
  $('split-seal').textContent=head?(nir?'Rod and lens sit in one drawer, without a filter.':'Rod, filter and lens sit in one drawer.')+' One thumb screw opens it.':nir?'This bar is open: nothing keeps dust out.':'UV filter between two pads. The seal has not been tested.';
  $('split-components').textContent=(nir?'980 nm':'365 nm')+'  ·  '+d.nLed+' LEDs  ·  '+word(OPTICS[d.optic].plain??opticAt(d.optic,d.led).short,opticAt(d.optic,d.led).short);
  $('split-rod').hidden=d.optic!=='rod8';
  $('split-drawing').textContent=head?(nir?'Build and service guide of the UV version ↗':'Build and service guide ↗'):'Mount and seals · Drawing ↗';
  $('split-drawing').href=head?docs+'UV_line_head_build_and_service_guide.pdf':'../docs/B01.pdf?v=mount1#page=8';
  $('mount-line-1').textContent=head?'2 × M5 up, 2 × M5 low into the side plate':'4 × M2 into the spreaders';
  $('mount-line-2').textContent=head?'4 × M5 around the 18 × 16 mm rail':'2 × M4 around the 18 × 16 mm rail';
  $('mount-note').textContent=head?'Example bracket · two set screws hold the height':'Nominal mount · 34 mm aim'+(Math.abs(d.L-34)>.001?' · adjusted aim needs a new yoke':'');
  $('btn-drawer').hidden=!head;
  $('th-time').max=tEnd();
  $('th-scale-mid').textContent=tEnd()/120+' min';$('th-scale-end').textContent=tEnd()/60+' min';
  flour.sync(!nir&&!exploded,null,state.advanced);
  $('ray-band').style.setProperty('--ray-color',nir?'#ff7850':'#9e7aff');
  document.querySelector('[data-plane="xu"]').hidden=nir;
  $('rng-current').max=maxCurrent;
  $('cur-cap').textContent=maxCurrent.toFixed(2)+' A';
  $('rng-current').value=d.current;$('val-current').textContent=d.current.toFixed(2)+' A';
  $('rng-L').value=d.L*cosine;
  $('val-L').textContent=(d.L*cosine).toFixed(1)+' mm';
  $('rng-h').value=d.hFlour;$('val-h').textContent=d.hFlour.toFixed(2)+' mm';
  if(!head)$('sink-choice').value=d.sink;
  for (const id of ['rng-current', 'rng-L', 'rng-h', 'blower-speed', 'hose-length', 'ray-count']) paintSlider($(id));
  if(window.parent!==window)parent.postMessage({kind:'barDesign',d:clone(d)},location.origin);
  $('th-ambient').value = d.ambient;
}

let tOptics = 0, tThermal = 0;
function changed(kind) {
  const d = state.d;
  simulation?.changed(designKey(d));
  cancelAnimationFrame(sweep);state.th.id++;dropWorker();state.th.busy=false;state.th.info=null;$('btn-th-solve').disabled=true;
  state.th.steady=null;state.th.snaps=[];state.th.playing=false;
  clearTimeout(tThermal);
  // the old numbers stay, dimmed, until the new ones are there: nothing jumps
  busyLook('th',true);
  if(!isHead(d)){setState('Waiting for current design',0);scene.setMode(state.tab==='thermal'?'building':'optics')}
  if(kind!=='sink'){
    busyLook('lab',true);
    state.optId++;state.traceKey='';state.trace=null;state.lm=null;scene.setRays(null,d);opticsWorker?.terminate();
  }
  syncControls();renderList();
  scene.setDesign(d);
  renderClearance(); renderDims(); renderSinkFacts();
  state.th.stale = true;
  if(kind!=='sink'){clearTimeout(tOptics);if(fixed(d))runOptics();else tOptics=setTimeout(runOptics,130)}
  else if(state.trace&&state.lm){renderLabKpis();renderList();drawMap();$('btn-th-solve').disabled=isHead(d);}
  if(isHead(d)){if(state.tab==='thermal')runThermal();else scene.setMode('optics')}
  else if(state.trace && kind==='sink')tThermal=setTimeout(runThermal,state.advanced?110:0);
  else { scene.setMode(state.tab==='thermal'?'building':'optics'); }
}
/** Dims numbers and drawings while a new result is on its way. */
function busyLook(which,on){
  for(const id of which==='lab'?['lab-kpis','loss-facts','lab-map-window']:['th-kpis','th-map-window'])$(id).classList.toggle('is-updating',on);
}

/* ---------------- optics ---------------- */
function fixed(d) {
  return d.L===baseFor(d.led,d.optic).L && d.hFlour===0 && state.nRays===1000000;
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
  opticsWorker=new Worker(new URL('./optics_worker.js?v=box1',import.meta.url),{type:'module'});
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
  $('btn-th-solve').disabled=isHead(state.d);
  busyLook('lab',false);renderLabKpis(); renderLosses(); drawMap(); drawRays(); renderList();
  // solved in the background too, so the Lighting Lab always gives the light of warm LEDs
  if (state.th.stale && !state.th.busy && (state.tab === 'thermal' || !isHead(state.d))) runThermal();
}
function rayWords() {
  $('ray-band').textContent=(isNir()?'NIR':'UV')+(state.smooth?word(' light',' · Ray density'):word(' light on the line',' · Target'));
}
function drawRays() {
  const {smooth,showRays,showSpill,nShow}=state;
  $('led-draw-label').textContent=smooth?'Light':'Rays';
  $('ray-key').hidden=!showRays;$('chk-flow').disabled=!showRays;
  rayWords();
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
  const Tj = warmTj();
  const pLine = state.lm.etaBand * state.d.bars * state.d.nLed * ledPower(Tj).pOpt;
  return {Tj, pLine, E: pLine / BAND_AREA_CM2};
}
/** Smoothed light map, as drawn on the belt. */
const smoothMap = () => state.lm.smooth ??= smoothField(state.lm.head, state.trace.ny, state.trace.nx, 1.35, false);
/** Brightest spot of that map over the mean of the 50 × 4 mm line. */
function brightest() {
  const mean = state.lm.etaBand * state.d.bars * state.trace.nRays * BIN_CM2 / BAND_AREA_CM2;
  return smoothMap().reduce((a, b) => Math.max(a, b), 0) / mean;
}
function renderLabKpis() {
  if (!state.lm) return;
  const n = lineNumbers();
  flour.sync(!isNir()&&!exploded,n.E,state.advanced,isNir()?1:brightest());
  roll($('kpi-line'), n.pLine, 2, ' W');
  roll($('kpi-irr'), n.E, 2, ' W/cm²');
  $('kpi-warm').textContent = `Warm, LED chips at ${n.Tj.toFixed(0)} °C. On 50 × 4 mm, both bars.`;
  // the report of the main page uses the numbers that are shown here
  if (window.parent !== window) parent.postMessage({kind: 'headResult', r: {led: state.d.led, design: clone(state.d), eta: state.lm.etaBand, fwhm: state.lm.fwhm, U: state.lm.U, pLine: n.pLine, E: n.E, Tj: n.Tj}}, location.origin);
}
function renderLosses() {
  const t = state.trace, lm = state.lm, L = t.loss, A = t.absorbed;
  const row = (k, v, cls = '') => `<span>${k}</span><strong class="${cls}">${(100 * v).toFixed(1)} %</strong>`;
  $('loss-facts').innerHTML = [
    row('On the 4 mm line', lm.etaBand, 'is-ok'),
    row('On the belt outside it', Math.max(0, t.flour - lm.etaBand)),
    isNir()?'':row(word('Absorbed in the UV filter','Absorbed in the ZWB2'), A.filter || 0),
    row(isHead(state.d)?'Blocked by the drawer rails':'Blocked by holder, rod mount', L.apertures + L.walls + L.edges),
    row('Reflected at glass surfaces', L.fresnel + L.tir),
    ...(L.endMirrors>0?[row('Lost at the end mirrors',L.endMirrors)]:[]),
    row(isHead(state.d)?'Absorbed in rod and lens':'Absorbed in front optic',(A.rod||0)+(A.lens||0)),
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
 if(isHead(state.d)){
  const d=state.d,fan=isFan(d);
  $('duct-settings').hidden=true;$('duct-facts').innerHTML='';$('fan-settings').hidden=!fan;$('water-settings').hidden=!isWater(d);$('case-settings').hidden=!textOf(d).other;
  const st=headData[state.d.optic]?headState(state.d).steady:null,row=(k,v)=>`<span>${k}</span><strong>${v}</strong>`;
  /** What the simulation of the design found, in a room at 35 °C, with film and report. */
  const found=(rows,note,report)=>'<div class="duct-head"><strong>Simulated</strong><span>room at 35 °C</span></div><div class="heat-facts">'+rows.map(r=>row(...r)).join('')+'</div><p class="list-note">'+note+' Calculated, not measured yet.</p><div class="doc-links"><a href="../docs/'+textOf(d).docs+'/flour_film.mp4" target="_blank" rel="noopener">Flour film ▶</a><a href="../docs/'+textOf(d).docs+'/'+report+'" target="_blank" rel="noopener">Simulation report ↗</a></div>';
  if(isBox(d)){
   $('sink-facts').innerHTML=row('Hood, one for both bars','roof, walls and light skirt in one sheet')+row('Material','aluminium 5005, 3 mm, black')+row('Weight of the head','1.4 kg')+row('Fan','none')+
    (st?row('Heat per bar',st.P.toFixed(1)+' W')+row('Hood, warm',st.fins.toFixed(0)+' °C')+row('Temperature probe',st.probe.toFixed(0)+' °C'):'')+
    '<p>The housing is the cooler. Warm air rises along it by itself, nothing sucks flour in. '+(isNir()?'Designed and simulated as a UV head. With the NIR LEDs it carries less heat.':'Made for 1.5 W/cm² for hours, 2.0 for up to 10 minutes.')+'</p>';
   $('duct-facts').innerHTML=isNir()?'':found([['Hottest LED, 1.5 W/cm²','73 °C, worst case 81'],['After 10 min at 2.0 W/cm²','80 °C, worst case 89'],['95 % warm after','75 to 88 min'],['Flour drawn in','none']],'While it warms up, the light drops by 9 to 11 %. The outside gets hot: do not cover it.','UV_head_without_fan_simulation_report.pdf');
   return;
  }
  if(isWater(d)){
   $('sink-facts').innerHTML=row('Channel, one per bar','Ø6 mm through the carrier')+row('Cooling unit','39 × 16 × 6 cm, 2.7 kg, 12 V')+row('Water in the circuit','0.75 l with glycol')+row('Weight of the head','1.0 kg (standard 1.4)')+
    (st?row('Heat per bar',st.P.toFixed(1)+' W')+row('Water in → out',st.fins.toFixed(1)+' → '+st.waterOut.toFixed(1)+' °C')+row('Temperature probe',st.probe.toFixed(0)+' °C'):'')+
    '<p>The water runs through both carriers, one after the other. The unit has no compressor, so the head is never colder than the room: no dew. Made for 1.5 W/cm², 2.0 without a time limit.</p>';
   $('duct-facts').innerHTML=found([['Hottest LED, 1.5 W/cm²','48 °C, worst case 53'],['with the NIR lamp on the unit','53 °C, worst case 65'],['95 % warm after','6 to 16 min'],['If the water stops','light off after 6 to 39 min'],['Flour drawn in','none']],'Thermostats in the head switch the LEDs off when the water stops.','UV_head_water_cooled_simulation_report.pdf');
   return;
  }
  if(fan){
   $('sink-facts').innerHTML=row('Tube, one per bar','40 × 40 × 100 mm, closed')+row('Fan, one per bar','40 mm, 24 V, IP68')+row('Weight of the head','1.7 kg (standard 1.4)')+
    (st?row('Heat per bar',st.P.toFixed(1)+' W')+row('Tube, warm',st.fins.toFixed(0)+' °C')+row('Air in → out',st.room.toFixed(0)+' → '+st.airOut.toFixed(0)+' °C')+row('Temperature probe',st.probe.toFixed(0)+' °C'):'')+
    '<p>The fins sit inside the tube. Air goes in and out beside the belt, through filter mats.</p>';
   $('duct-facts').innerHTML='<div class="duct-head"><strong>Flour, simulated</strong><span>16 m³/h per bar</span></div><div class="heat-facts">'+
    row('Pull on the flour','2 % of lift-off')+row('Grains from 80 µm, drawn in','none')+row('40 µm','under 0.5 %')+row('Dust up to 10 µm','about 30 %')+
    '</div><p class="list-note">Of the grains that already float close to the head. The filter mat has to stop the fine dust. Calculated, not measured yet.</p>'+
    '<div class="doc-links"><a href="../docs/uv-head-fan/flour_film.mp4" target="_blank" rel="noopener">Flour film ▶</a><a href="../docs/uv-head-fan/UV_head_with_fans_simulation_report.pdf" target="_blank" rel="noopener">Simulation report ↗</a></div>';
   return;
  }
  $('sink-facts').innerHTML=row('Size, one per bar','200 × 40 × 150 mm')+row('Fins','18 × 30 mm, upright')+row('Weight','1.58 kg each')+row('Fan','none')+
   (st?row('Heat per bar',st.P.toFixed(1)+' W')+row('Fins, warm',st.fins.toFixed(0)+' °C'):'')+
   '<p>The two heatsinks are the long walls of the housing. No fan, so nothing blows at the flour.</p>';
  return;
 }
 for(const id of ['fan-settings','water-settings','case-settings'])$(id).hidden=true;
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
  listWorker?.terminate();listWorker=new Worker(new URL('./optics_worker.js?v=box1', import.meta.url),{type:'module'});
  listQueue=opticsFor(d.led);
  renderList();
  nextList(key);
}
function nextList(key) {
  if (key !== state.listKey || !listQueue.length) return;
  const optic = listQueue.shift();
  const d = clone(withOptic(state.d, optic));
  listWorker.onmessage = e => {
    const m = e.data; if (m.progress !== undefined) return;
    if (key !== state.listKey) return;
    if (!m.error) state.list[optic] = {eta: m.lm.etaBand, U: m.lm.U, clear: checkClearances(d), d};
    renderList(); nextList(key);
  };
  listWorker.postMessage({id: 1, cfg: traceConfig(d), nRays: 200000, seed: 2, keepPaths: 0, bars: d.bars});
}
/** The rows stay in place, so their bars and numbers can move to the new values. */
function renderList() {
  const d = state.d, keys = opticsFor(d.led), box = $('optic-list');
  if(state.lm&&state.traceKey===opticsKey(d)+state.nRays)state.list[d.optic]={...state.list[d.optic],eta:state.lm.etaBand,clear:checkClearances(d),d};
  if (box.dataset.led !== d.led) {
    box.dataset.led = d.led;
    box.innerHTML = keys.map(k => `${k === 'ellipse' ? '<div class="list-head" role="presentation"><span class="plain-only">Earlier light bar, for comparison</span><span class="expert">Earlier B01 bar, for comparison</span></div>' : ''}<button type="button" role="option" class="study-bar-row" data-optic="${k}" title="${esc(opticAt(k, d.led).label)}">
      <span class="study-bar-top"><span class="study-bar-title"><span class="study-bar-name"><span class="plain-only">${esc(OPTICS[k].plain??opticAt(k, d.led).short)}</span><span class="expert">${esc(opticAt(k, d.led).short)}</span></span>${k === START[d.led].optic ? '<span class="study-tag study-tag--win">Standard</span>' : OPTICS[k].level ? `<span class="study-tag study-tag--water" title="Option, made for ${OPTICS[k].level} W/cm² in the middle of the line">${OPTICS[k].level} W/cm²</span>` : OPTICS[k].type === 'head' ? '<span class="study-tag study-tag--ok">Option</span>' : ''}</span>
      <span class="study-bar-val"><b>…</b> <small></small></span></span>
      <span class="study-bar-track"><span class="study-bar-fill"></span></span></button>`).join('');
    for (const b of box.querySelectorAll('[data-optic]')) b.onclick = () => {
      if (b.dataset.optic === state.d.optic) return;
      if (scene.drawerOut()) toggleDrawer();
      if (exploded && (isHead(state.d) || OPTICS[b.dataset.optic].type === 'head')) toggleExplode();
      heads[state.d.led] = state.d = clone(withOptic(state.d, b.dataset.optic)); changed();
    };
  }
  // every candidate with its own standard current and its own warm LEDs
  const vals = keys.map(k => { const r = state.list[k]; if (!r) return 0; const c = k === d.optic ? d : r.d; return r.eta * c.bars * c.nLed * ledPoint(c, warmTj(c)).pOpt; });
  const mx = Math.max(...vals, 1e-9);
  keys.forEach((k, i) => {
    const b = box.querySelector(`[data-optic="${k}"]`), r = state.list[k], active = k === d.optic;
    b.setAttribute('aria-selected', String(active)); b.classList.toggle('is-active', active); b.classList.toggle('is-blocked', Boolean(r && !r.clear.ok));
    if (!r) return;
    roll(b.querySelector('b'), vals[i], 2, ' W'); b.querySelector('small').textContent = `(${(100 * r.eta).toFixed(0)}%)`;
    b.querySelector('.study-bar-fill').style.width = (100 * vals[i] / mx).toFixed(1) + '%';
  });
  const nir = d.led === 'nir', worth = (a, b) => vals[keys.indexOf(a)] && vals[keys.indexOf(b)] ? (vals[keys.indexOf(a)] / vals[keys.indexOf(b)]).toFixed(1) : '', more = worth('rodfan', 'rodbox');
  const shown = {rodbox: 'standard', rodlens: 'heatsinks', rodfan: 'fans', rodwater: 'water', rod8: 'B01'};
  $('list-note').textContent = (state.advanced ? 'Every row at its own current per LED: ' + Object.keys(shown).filter(k => keys.includes(k)).map(k => `${shown[k]} ${(k === d.optic ? d : state.list[k]?.d ?? baseFor(d.led, k)).current.toFixed(2)} A`).join(', ') + '. ' : '')
    + (nir ? 'The NIR LED is not chosen yet, so light and heat are estimates.' : 'The standard head has no fan. It is made for 1.5 W/cm² for hours and 2.0 for up to 10 minutes.' + (more ? ` With heatsinks or fans up to ${more} × the light, but bigger.` : ''));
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
    // Rays: the map shows where the drawn ones land (#ray-count). The curves below always come from the whole trace: a few hundred rays say nothing about W/cm²
    const uniform = $('ray-uniform')?.checked ?? true;
    const {selected} = state.showRays
      ? selectDisplayedRays(t.paths, d, {spill: state.showSpill, maxRays: state.nShow, uniform})
      : {selected: []};
    const rayHead = new Float64Array(nx * ny);
    const hits = [];
    for (const h of selected) {
      const ys = d.bars === 2 ? [h.y, -h.y] : [h.y];
      for (const yw of ys) {
        hits.push({x: h.x, y: yw, inBand: h.inBand});
        const ix = Math.floor((h.x + xHalf) / xBin), iy = Math.floor((yw + yHalf) / yBin);
        if (ix >= 0 && ix < nx && iy >= 0 && iy < ny) rayHead[iy * nx + ix] += 1;
      }
    }
    let rayMx = 0;
    for (let i = 0; i < rayHead.length; i++) if (rayHead[i] > rayMx) rayMx = rayHead[i];
    $('map-legend').style.background = isNir()
      ? 'linear-gradient(90deg, #1b1214, #6b352c, #ff7850, #ffd8a8)'
      : 'linear-gradient(90deg, #12121b, #4c4680, #9e7aff, #f0e6ff)';
    $('map-legend-max').textContent = `${hits.length} hits (${state.nShow} rays)`;
    scene.setIrradiance(rayHead, nx, ny, Math.max(1, rayMx), isNir() ? 'nir' : 'uv');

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
    drawProfiles(k);
    return;
  }

  // Smooth ray-density mode (full 1M-ray trace)
  $('map-legend').style.background = infernoGradient;
  const head = smoothMap();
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
function drawProfiles(k) {
  const t = state.trace, lm = state.lm, {nx, ny, xBin, yBin, xHalf, yHalf} = t;
  const profEl = $('prof-canvas');
  // under the fluorescence window there can be less room for them (dock() in fluorescence.js)
  const win = $('lab-map-window'), own = win.classList.contains('is-resized') ? 124 : win.classList.contains('is-solo') ? 174 : parseInt(win.style.getPropertyValue('--curves')) || 124;
  const {ctx, W, H} = fitCanvas(profEl, own);
  const bandBins = Math.round(4 / yBin), lenBins = Math.round(50 / xBin);
  const along = Array.from(lm.prof, v => v * k / bandBins);                    // mean over the 4 mm band
  const across = Array.from(lm.across, v => v * k / lenBins);                  // mean over the 50 mm length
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
    const pl = 30, pr = 4, pt = 16, pb = 16, peak = Math.max(...ys) || 1;
    // even steps with labels that are exactly what they say
    const raw = peak / 3, p10 = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].find(m => m * p10 >= raw) * p10, digits = Math.max(0, -Math.floor(Math.log10(step) + 1e-9) + (Math.abs(step / p10 - 2.5) < 1e-9 ? 1 : 0)), ymax = Math.max(peak * 1.08, 2 * step);
    const sx = x => x0 + pl + (w - pl - pr) * (x - xmin) / (xmax - xmin), sy = y => pt + (H - pt - pb) * (1 - y / ymax);
    ctx.strokeStyle = 'rgba(255,255,255,.08)'; ctx.fillStyle = '#8b8f9c'; ctx.font = '9.5px "JetBrains Mono", monospace';
    for (let y = 0; y <= ymax + 1e-9; y += step) { ctx.beginPath(); ctx.moveTo(sx(xmin), sy(y)); ctx.lineTo(sx(xmax), sy(y)); ctx.stroke(); ctx.textAlign = 'right'; ctx.fillText(y.toFixed(digits), x0 + pl - 3, sy(y) + 3); }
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
    if (ctx.measureText(title + unit).width + 8 > w - pl - pr) title = title.replace(', mm', '');
    if (ctx.measureText(title + unit).width + 8 > w - pl - pr) unit = '';      // the scale above says it too
    ctx.textAlign = 'left'; ctx.fillStyle = '#c9ccd6'; ctx.fillText(title, x0 + pl, 10);
    ctx.textAlign = 'right'; ctx.fillStyle = '#8b8f9c'; ctx.fillText(unit, x0 + w - pr, 10);
  };
  const xs = Array.from({length: nx}, (_, i) => -xHalf + (i + .5) * xBin), ys = Array.from({length: ny}, (_, i) => -yHalf + (i + .5) * yBin);
  plot(0, half, xs, along, -xHalf, xHalf, word('Along the line, mm', 'Along X, mm'), 'W/cm²', [-25, 25], '50 mm');
  plot(half + 12, half, ys, across, -yHalf, yHalf, word('Across the line, mm', 'Across Y, mm'), 'W/cm²', [-2, 2], '4 mm');
}

/* ---------------- thermal ---------------- */
/** New head: the solved fields of the design, scaled to this setting. Ready at once. */
/** Plain words for clients, the terms of the engineers in Advanced. */
function word(plain,expert){return state.advanced?expert:plain}
/** Stops a heat calculation. A worker that waits for work keeps its model and stays, so the next answer comes sooner. */
function dropWorker(all=false){const th=state.th;scene.setQuiet(false);if(th.worker&&(all||!th.worker.idle)){th.worker.terminate();th.worker=null}}
/** Heat of the new head that is shown from now on. */
function useHead(H){
  const th=state.th,d=state.d,s=H.steady;th.head=H;th.snaps=H.snaps;
  th.steady={tj:H.tj,stats:{filter:{max:s.filter},heatsink:{mean:s.fins},board:{max:s.board}},heat:{pEl:s.pEl/d.nLed,pOpt:s.pOpt/d.nLed}};
}
function runHeadHeat(){
  const th=state.th,d=state.d;
  dropWorker(true);clearTimeout(tThermal);
  if(!headData[d.optic]){fetchHead(d.optic);setState('Loading heat data…',.2);return}
  const key=designKey(d);
  th.id++;th.busy=false;th.stale=false;th.quick=true;th.info=null;th.key=key;useHead(th.run?.use&&th.run.key===key?th.run.H:headState(d));const H=th.head;
  setState('',1);busyLook('th',false);renderSinkFacts();
  scene.setHeadHeat(H);
  if(state.tab==='thermal'){scene.setMode('thermal');paintThermal(true)}
}
function runThermal(detailed=false) {
  if(isHead(state.d)){runHeadHeat();return}
  const quick=!(detailed===true&&state.advanced);
  const th = state.th, d = state.d;th.head=null;
  if (!state.trace || state.traceKey !== opticsKey(d) + state.nRays) { clearTimeout(tOptics);setState('Tracing LED loads…',0);runOptics(); th.stale = true; return; }
  clearTimeout(tThermal);dropWorker(!quick);
  th.worker ??= new Worker(new URL('./thermal_worker.js?v=box1', import.meta.url), {type: 'module'});th.worker.idle=false;
  scene.setQuiet(!quick);                                   // a full 3D solve is done in half the time when nothing else is drawn
  const id = ++th.id, key = designKey(d), t0 = performance.now();
  const mesh=quick?1:th.mesh;
  $('btn-th-solve').disabled=!quick;
  if(state.tab==='thermal')scene.setMode('building');th.info=null;
  $('th-clock').textContent=word('Warm','Steady');
  busyLook('th',true);
  th.busy = true; th.stale = false; th.snaps = []; th.steady = null; th.key = key;th.quick=quick; th.playing = false;
  $('btn-th-play').textContent = '▶ Play';
  setState(quick?'Solving cross section…':`Building ${mesh} mm model…`, 0);
  const tr = state.trace;
  th.worker.onerror=e=>{
    if(id!==th.id)return;
    $('btn-th-solve').disabled=false;scene.setQuiet(false);
    th.stale=true;th.busy=false;setState('Thermal calculation failed',0);
  };
  th.worker.onmessage = e => {
    const m = e.data; if (m.id !== th.id) return;
    if (m.stage === 'quick') {
      th.busy=false; th.steady=m.steady;th.snaps=m.snaps;
      th.worker.idle=true;
      setState('2D cross section · row average',1);busyLook('th',false);
      renderLabKpis();renderList();
      if(state.tab==='thermal')scene.setMode('thermal');else drawMap();
      paintThermal(true);
      return;
    }
    if(m.stage==='error'){scene.setQuiet(false);$('btn-th-solve').disabled=false;th.stale=true;setState('Solver error: '+m.error,0);th.busy=false;return}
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
      th.steady = {T: m.T, tj: m.tj, tSolder: m.tSolder, stats: m.stats, heat: m.heat};busyLook('th',false);
      renderLabKpis();renderList();if(state.tab==='optics')drawMap();else scene.setMode('thermal');
      paintThermal(true);
    } else if (m.stage === 'snap') {
      th.snaps[m.i] = {t: m.t, T: m.T, hist: m.hist};
      // while the final state is on screen only the curve grows: colouring the model anew would take its time from the solver
      if (!th.steadyView) paintThermal(m.i % 3 === 0); else if (m.i % 3 === 0) { drawChart(null); renderThKpis(true, null); }
    } else if (m.stage === 'done') {
      th.busy = false;dropWorker(true);$('btn-th-solve').disabled=false;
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
const ledX = d => d.nLed % 2 ? 0 : 50.5 / d.nLed / 2;       // the LED nearest the middle

// time controls
const timeEl = $('th-time');
timeEl.addEventListener('input', () => { cancelAnimationFrame(sweep); state.th.follow = false; state.th.t = +timeEl.value; state.th.steadyView = false; paintThermal(true); });
let sweep = 0;
/** Runs through the warm-up to another time within a moment, so the heat can be seen coming or going. end: the final state. */
function sweepTo(target, end) {
  const th = state.th, last = th.snaps.length ? th.snaps[th.snaps.length - 1].t : 0, from = th.steadyView ? last : Math.min(th.t, last), to = end ? last : target; cancelAnimationFrame(sweep); if (th.playing) { th.playing = false; $('btn-th-play').textContent = '▶ Play'; }
  if (calm.matches || document.hidden || !last || Math.abs(from - to) < 1) { th.t = target; th.steadyView = end; paintThermal(true); return; }
  const start = performance.now(), a = Math.cbrt(from), b = Math.cbrt(to);      // even steps in temperature, not in time: most of it happens early
  const step = now => { const k = Math.min(1, Math.max(0, (now - start) / 650)), e = k < .5 ? 4 * k ** 3 : 1 - (2 - 2 * k) ** 3 / 2; th.steadyView = false; th.t = (a + (b - a) * e) ** 3; if (k >= 1) { th.t = target; th.steadyView = end; paintThermal(true); return; } paintThermal(true); sweep = requestAnimationFrame(step); };
  sweep = requestAnimationFrame(step);
}
$('btn-th-reset').addEventListener('click', () => sweepTo(0, false));
$('btn-th-steady').addEventListener('click', () => { if (!state.th.steadyView) sweepTo(tEnd(), true); });
for (const b of document.querySelectorAll('[data-th-speed]')) b.addEventListener('click', () => { state.th.speed = +b.dataset.thSpeed; setSeg(b.parentElement, 'data-th-speed', state.th.speed); });
$('btn-th-play').addEventListener('click', () => {
  cancelAnimationFrame(sweep); const th = state.th; th.playing = !th.playing;
  if (th.playing) { th.steadyView = false; if (th.t >= tEnd() - 1) th.t = 0; th.last = performance.now(); requestAnimationFrame(play); }
  $('btn-th-play').textContent = th.playing ? '❚❚ Pause' : '▶ Play';
});
function play(now) {
  const th = state.th; if (!th.playing) return;
  const dt = (now - th.last) / 1000; th.last = now;
  const solved = th.snaps.length ? th.snaps[th.snaps.length - 1].t : 0;
  th.t = Math.min(tEnd(), Math.min(solved, th.t + dt * th.speed));
  paintThermal(true);
  if (th.t >= tEnd()) { th.playing = false; $('btn-th-play').textContent = '▶ Play'; return; }
  requestAnimationFrame(play);
}
function sampleAt(t) {
  const s = state.th.snaps; if (!s.length) return null;
  let i = 0; while (i + 1 < s.length && s[i + 1] && s[i + 1].t <= t) i++;
  const a = s[i], b = s[i + 1];
  if (!b || b.t <= a.t) return {T: a.T, hist: a.hist, t: a.t};
  const f = (t - a.t) / (b.t - a.t), T = a.T ? new Float32Array(a.T.length) : null;
  if (T) for (let n = 0; n < T.length; n++) T[n] = a.T[n] + f * (b.T[n] - a.T[n]);
  const hist = {}; for (const k in a.hist) hist[k] = a.hist[k] === null ? null : a.hist[k] + f * (b.hist[k] - a.hist[k]);
  return {T, hist, t};
}
function paintThermal(force) {
  const th = state.th, head = isHead(state.d) ? th.head : null; if (!th.info && !head) return;
  if (!force && th.steadyView) return;
  const solved = th.snaps.length ? th.snaps[th.snaps.length - 1].t : -1;
  const useSteady = th.steadyView || solved < 0;
  const smp = useSteady ? null : sampleAt(Math.min(th.t, solved));
  const field = head ? head.at(useSteady ? Infinity : Math.min(th.t, solved)) : useSteady ? th.steady?.T : smp?.T;
  if (!field) return;
  const st = th.steady, Ta = state.d.ambient, led = LEDS[state.d.led];
  const tj = useSteady ? st.tj : smp.hist.tj;
  let lo = Ta, hi = Math.max(led.tjMax, Ta + 10);
  if (th.scale === 'gradient') {
    if (head) { lo = Math.min(field.fins - 2, field.carrier); hi = Math.max(field.filterMax, field.chip); }
    else { lo = Infinity; hi = -Infinity; for (let n = 0; n < field.length; n++) { lo = Math.min(lo, field[n]); hi = Math.max(hi, field[n]); } }
    if (hi - lo < 1) hi = lo + 1;
  }
  if (head) scene.colorHead(field, lo, hi); else scene.colorHeat(field, lo, hi, tj);
  timeEl.value = String(Math.round(useSteady ? tEnd() : th.t)); timeEl.style.setProperty('--fill', (100 * (useSteady ? tEnd() : th.t) / tEnd()) + '%');
  $('btn-th-steady').setAttribute('aria-pressed', String(useSteady));
  $('th-clock').textContent = useSteady ? word('Warm', 'Steady') : 't = ' + fmtClock(th.t) + (th.t > solved + 1 ? ' (solving)' : '');
  const dec = th.scale === 'gradient' ? 1 : 0;
  $('th-bar-lo').textContent = lo.toFixed(dec) + ' °C'; $('th-bar-hi').textContent = (th.scale === 'absolute' ? '≥' : '') + hi.toFixed(dec) + ' °C';
  if (head) drawHeadSection(head, field, lo, hi, tj); else drawSection(field, lo, hi, tj);
  drawChart(useSteady ? null : th.t);
  renderThKpis(useSteady, smp);
  if (st) {
    const bad = st.tj >= led.tjMax, warn = !bad && st.tj >= 85;
    $('th-note').className = 'heat-note' + (bad ? ' is-bad' : '');
    $('th-note').textContent=bad?'Junction limit exceeded.':head?`${isNir() ? 'LED' : 'Hottest LED'} about ${head.steady.worst.toFixed(0)} °C, limit ${led.tjMax} °C.${isNir() ? ' The NIR LED is not chosen yet: placeholder values.' : ''}${state.d.safe===false?` ${isFan(state.d)?'If the cooler is only as good as its data sheet':'In the pessimistic case'}: ${headState({...state.d,safe:true}).steady.worst.toFixed(0)} °C.`:''} Calculated, not measured yet.`:warn?'Above 85 °C junction target.':'';
  }
}
function renderThKpis(useSteady, smp) {
  const th = state.th, st = th.steady; if (!st) return;
  const h = useSteady ? null : smp?.hist;
  const tjNow = h ? h.tj : st.tj, sink = h ? h.heatsinkMean : st.stats.heatsink.mean;
  // 95 % warm-up time of the junction
  let t95 = th.head && isHead(state.d) ? th.head.t95 : null;
  const s = th.snaps.filter(Boolean);
  if (s.length && t95 === null) { const T0 = s[0].hist.tj, target = T0 + 0.95 * (st.tj - T0); for (const q of s) if (q.hist.tj >= target) { t95 = q.t; break; } }
  const pEl = st.heat.pEl * state.d.nLed, pOpt = st.heat.pOpt * state.d.nLed;
  $('kpi-led-lbl').textContent = useSteady ? word('LED, warm', 'Steady LED') : 'LED now';
  $('kpi-led').className = 'lab-kpi__val ' + (tjNow >= LEDS[state.d.led].tjMax ? 'is-bad' : tjNow < 85 ? 'is-ok' : '');
  const glide = useSteady && !th.playing;
  // the hottest place next to the LEDs: the filter, and without one the board
  const filter = h ? h.filterMax : st.stats.filter?.max; $('kpi-hot-lbl').textContent = filter == null ? 'Board' : 'UV filter'; $('kpi-hot').classList.toggle('is-warn', filter >= 85);
  for (const [id, v] of [['kpi-led', tjNow], ['kpi-sink', sink], ['kpi-hot', filter ?? (h ? h.boardMax : st.stats.board.max)]]) { if (!glide) $(id)._to = undefined; roll($(id), v, 1, ' °C'); }
  $('kpi-warmup').textContent = t95 !== null ? fmtClock(t95) + ' min' : th.busy ? 'solving…' : '> ' + tEnd() / 60 + ' min';
  $('th-power-facts').innerHTML = `
    <span>Electrical / bar</span><strong>${pEl.toFixed(1)} W</strong>
    <span>${isNir()?'NIR':'UV'} emitted / bar</span><strong>${pOpt.toFixed(2)} W</strong>
    <span>Heat / bar</span><strong>${(th.head && isHead(state.d) ? th.head.steady.P : pEl - pOpt * (state.lm ? (state.trace.flour+state.trace.loss.escaped) : 0)).toFixed(1)} W</strong>`;
}
/** Slice of a node field: 'uw' at x index i, 'xw' at u index j, 'xu' at w index k. */
function slice(field, plane, idx) {
  const {nx, nu, nw} = state.th.info, nodeOf = state.th.nodeOf, id = (i, j, k) => (k * nu + j) * nx + i;
  if (plane === 'uw') { const o = new Float32Array(nu * nw).fill(NaN); for (let k = 0; k < nw; k++) for (let j = 0; j < nu; j++) { const n = nodeOf[id(idx, j, k)]; if (n >= 0) o[k * nu + j] = field[n]; } return o; }
  if (plane === 'xw') { const o = new Float32Array(nx * nw).fill(NaN); for (let k = 0; k < nw; k++) for (let i = 0; i < nx; i++) { const n = nodeOf[id(i, idx, k)]; if (n >= 0) o[k * nx + i] = field[n]; } return o; }
  const o = new Float32Array(nx * nu).fill(NaN); for (let j = 0; j < nu; j++) for (let i = 0; i < nx; i++) { const n = nodeOf[id(i, j, idx)]; if (n >= 0) o[j * nx + i] = field[n]; } return o;
}
let absorbedMemo = {};
/** Solved sections of the new head, drawn from its true outlines. */
function drawHeadSection(H, s, lo, hi, tj) {
  const d = state.d, low = {rodfan: 99, rodbox: 96, rodwater: 84}[d.optic], side = {rodbox: 56, rodwater: 54}[d.optic] ?? 82, geo = H.geo, lensEnd = geo.lensW0 + 3.05, plane = state.th.plane, c = $('th-section'), W0 = Math.max(200, Math.round(c.getBoundingClientRect().width || 340));
  const big = $('th-map-window').classList.contains('is-resized'), maxH = big ? Math.max(120, Math.round(($('th-map-window').clientHeight - 150) * .62)) : 250;
  const b = plane === 'uw' ? [-side, low ? -low : big ? -188 : -104, side, 5] : plane === 'xw' ? [-102, -99, 102, 4] : [-28, -12.5, 28, 9], bw = b[2] - b[0], bh = b[3] - b[1];
  const HH = Math.max(92, Math.min(maxH, Math.round((W0 - 8) * bh / bw) + 20)), {ctx, W} = fitCanvas(c, HH), k = Math.min((W - 8) / bw, (HH - 20) / bh), ox = W / 2 - (b[0] + b[2]) / 2 * k, oy = 2 - b[1] * k;
  ctx.save(); ctx.beginPath(); ctx.rect(0, 0, W, HH - 17); ctx.clip(); ctx.translate(ox, oy); ctx.scale(k, k);
  let best;
  if (plane === 'uw') {
    const P = (u, w, m) => { const [y, z] = headYZ(u, w, geo); return [m * y, -z]; };
    for (const m of [1, -1]) {                               // the light on its last way to the flour
      const g = ctx.createLinearGradient(0, -16, 0, 0), [r0, r1] = isNir() ? ['rgba(255,96,56,.18)', 'rgba(255,140,100,.55)'] : ['rgba(150,112,255,.20)', 'rgba(176,146,255,.62)']; g.addColorStop(0, r0); g.addColorStop(1, r1); ctx.fillStyle = g;
      ctx.beginPath(); ctx.moveTo(...P(-5.6, lensEnd, m)); ctx.lineTo(...P(5.6, lensEnd, m)); ctx.lineTo(1.9 * m, 0); ctx.lineTo(-1.9 * m, 0); ctx.fill();
    }
    ctx.fillStyle = 'rgba(214,203,176,.95)'; ctx.fillRect(b[0], 0, bw, 1.1);
    ctx.strokeStyle = 'rgba(125,211,252,.65)'; ctx.lineWidth = 1 / k; ctx.setLineDash([3 / k, 3 / k]);
    for (const m of [1, -1]) { ctx.beginPath(); ctx.moveTo(1.5 * m, 0); ctx.lineTo((1.5 + .06 * 190) * m, -190); ctx.stroke(); }
    ctx.setLineDash([]);
    best = sectionAcross(ctx, H, s, lo, hi, {x: ledX(d) + .01, line: .8 / k});
    ctx.strokeStyle = isNir() ? 'rgba(255,190,165,.5)' : 'rgba(214,196,255,.5)'; ctx.lineWidth = 1 / k;
    for (const m of [1, -1]) { ctx.beginPath(); ctx.moveTo(...P(0, .6, m)); ctx.lineTo(0, 0); ctx.stroke(); }
  } else if (plane === 'xw') {
    ctx.fillStyle = isNir() ? 'rgba(255,96,56,.20)' : 'rgba(150,112,255,.22)'; ctx.fillRect(-25, -17.5, 50, 17.5);
    ctx.fillStyle = 'rgba(214,203,176,.95)'; ctx.fillRect(b[0], 0, bw, 1.1);
    best = sectionAlong(ctx, H, s, lo, hi, {top: 99, line: .8 / k});
  } else {
    if (absorbedMemo.trace !== state.trace) absorbedMemo = {trace: state.trace, f: state.trace?.filtMap ? filterProfile(state.trace) : () => 1};
    best = sectionFilter(ctx, H, s, lo, hi, absorbedMemo.f, {line: 1 / k});
  }
  ctx.restore();
  if (!low && (plane === 'uw' && !big || plane === 'xw')) {  // the heatsinks go on above the picture
    const g = ctx.createLinearGradient(0, 0, 0, 16); g.addColorStop(0, '#0c0c0f'); g.addColorStop(1, 'rgba(12,12,15,0)'); ctx.fillStyle = g; ctx.fillRect(0, 0, W, 16);
  }
  if (plane !== 'uw') { ctx.fillStyle = 'rgba(244,244,246,.8)'; ctx.font = '10px "JetBrains Mono", monospace'; ctx.textAlign = 'left'; ctx.fillText(plane === 'xw' ? 'along the line' : word('UV filter between its two rails', 'ZWB2 filter between its two rails'), 6, plane === 'xw' ? HH - 30 : 11); }
  sectionFooter(ctx, W, HH, k, best.at ? [ox + best.at[0] * k, oy + best.at[1] * k] : null, best.hot, tj);
}
function sectionFooter(ctx, W, H, mmPx, hotXY, hot, tj) {
  if (hotXY) { ctx.strokeStyle = 'rgba(8,10,14,.8)'; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(...hotXY, 4.5, 0, 2 * Math.PI); ctx.stroke(); ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.3; ctx.beginPath(); ctx.arc(...hotXY, 4.5, 0, 2 * Math.PI); ctx.stroke(); }
  const by = H - 7, sb = 10 * mmPx;
  ctx.font = '10px "JetBrains Mono", monospace'; ctx.textBaseline = 'middle';
  ctx.textAlign = 'left'; ctx.fillStyle = 'rgba(244,244,246,.85)'; ctx.fillText(`hot spot ${hot.toFixed(0)} °C`, 4, by);
  ctx.textAlign = 'center'; ctx.fillStyle = '#f4f4f6'; ctx.fillText(`${word('LED', 'Tj')} ${tj.toFixed(0)} °C`, W / 2, by);
  ctx.strokeStyle = 'rgba(244,244,246,.8)'; ctx.lineWidth = 1.4; ctx.beginPath(); ctx.moveTo(W - 6 - sb, by); ctx.lineTo(W - 6, by); ctx.stroke();
  ctx.textAlign = 'right'; ctx.fillStyle = 'rgba(244,244,246,.85)'; ctx.fillText('10 mm', W - 10 - sb, by); ctx.textBaseline = 'alphabetic';
}
/** True outline of the cut B01 bar as a mask, so round glass looks round although the heat was solved on square cells. */
function b01Mask(w, h, k, d, x, toPx) {
  const c = new OffscreenCanvas(w, h), m = c.getContext('2d');
  const shape = (p, sg) => {
    let pts;
    if (p.type === 'section') pts = p.outline;
    else if (p.type === 'cyl') {
      const lo = p.w0 ?? p.wc - p.R, hi = p.w1 ?? p.wc + p.R, half = Math.min(p.half ?? p.R, p.R), n = 40, top = [], bottom = [];
      for (let i = 0; i <= n; i++) { const u = half * Math.sin(Math.PI * (i / n - .5)), r = Math.sqrt(Math.max(0, p.R * p.R - u * u)); top.push([p.uc + u, Math.min(hi, p.wc + r)]); bottom.push([p.uc + u, Math.max(lo, p.wc - r)]); }
      pts = [...top, ...bottom.reverse()];
    } else pts = [[p.u0, p.w0], [p.u1, p.w0], [p.u1, p.w1], [p.u0, p.w1]];
    m.beginPath(); pts.forEach(([u, v], i) => { const [Y, Z] = toWorld(d, u, v), q = toPx(sg * Y, Z); i ? m.lineTo(q[0] * k, q[1] * k) : m.moveTo(q[0] * k, q[1] * k); }); m.closePath(); m.fill();
  };
  for (const sg of d.bars === 2 ? [1, -1] : [1]) {
    const one = sg === 1 ? m : m;
    for (const p of thermalGeometry(d, .1).parts) {
      if (x < (p.x0 ?? -1e9) || x > (p.x1 ?? 1e9)) continue;
      one.globalCompositeOperation = p.mat ? 'source-over' : 'destination-out'; shape(p, sg);
    }
  }
  m.globalCompositeOperation = 'source-in';
  return [c, m];
}
/** Gives empty cells beside the solid the value of their nearest neighbour. */
function grow(a, w, h, rounds = 2) {
  let s = a;
  for (let r = 0; r < rounds; r++) {
    const o = Float32Array.from(s);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      if (!Number.isNaN(s[j * w + i])) continue;
      let sum = 0, n = 0;
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const p = i + di, q = j + dj; if (p < 0 || q < 0 || p >= w || q >= h) continue; const v = s[q * w + p]; if (!Number.isNaN(v)) { sum += v; n++; } }
      if (n) o[j * w + i] = sum / n;
    }
    s = o;
  }
  return s;
}
function drawSection(field, lo, hi, tj) {
  const th = state.th, info = th.info, d = state.d, c = $('th-section');
  const {nx, nu, nw, h, uMin, wMin} = info;
  const W0 = Math.max(200, Math.round(c.getBoundingClientRect().width || 340));
  const lut = i => turbo(i);
  let img, cw, ch, scale, drawExtra, masked = null;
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
    const wide = grow(s, nu, nw);
    masked = (w, h, k) => b01Mask(w, h, k, d, info.ledX[0] + .01, (Y, Z) => [(Y + Ymax) / res, (Zmax - Z) / res]);
    for (let py = 0; py < ch; py++) for (let px = 0; px < cw; px++) {
      const Yw = -Ymax + (px + .5) * res, Z = Zmax - (py + .5) * res;
      if (d.bars === 1 && Yw < 0) continue;
      const Y = Math.abs(Yw) - d.yAim;
      const u = Y * ct - Z * st, a = Y * st + Z * ct, w = d.L - a;
      const j = Math.floor((u - uMin) / h), k = Math.floor((w - wMin) / h);
      if (j < 0 || j >= nu || k < 0 || k >= nw) continue;
      const solid = s[k * nu + j], v = wide[k * nu + j]; if (Number.isNaN(v)) continue;
      if (solid > hot) { hot = solid; hotXY = [px, py]; }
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
      ctx.fillText(`plane through the ${word('UV filter', 'ZWB2')}, ${fz.toFixed(1)} mm above the LEDs`, ox + 4, oy + 11);
    };
  }
  const resized = $('th-map-window').classList.contains('is-resized');
  const maxH = resized ? Math.max(90, Math.round(($('th-map-window').clientHeight - 150) * 0.5)) : 235;
  const H = Math.max(88, Math.min(maxH, Math.round(W0 * ch / cw) + 18));
  const {ctx, W} = fitCanvas(c, H);
  scale = Math.min((W - 8) / cw, (H - 18) / ch);
  const ox = (W - cw * scale) / 2, oy = 2;
  const off = new OffscreenCanvas(cw, ch); off.getContext('2d').putImageData(img, 0, 0);
  ctx.imageSmoothingEnabled = th.plane === 'uw';
  if (masked) {
    const px = ctx.getTransform().a * scale, w = Math.max(1, Math.round(cw * px)), hh = Math.max(1, Math.round(ch * px)), [mc, m] = masked(w, hh, px);
    m.imageSmoothingEnabled = true; m.drawImage(off, 0, 0, w, hh); ctx.drawImage(mc, ox, oy, cw * scale, ch * scale);
  } else ctx.drawImage(off, ox, oy, cw * scale, ch * scale);
  drawExtra(ctx, scale, ox, oy);
  sectionFooter(ctx, W, H, th.plane === 'uw' ? scale / 0.25 : scale / h, hotXY ? [ox + (hotXY[0] + .5) * scale, oy + (hotXY[1] + .5) * scale] : null, hot, tj);
}
let chartHoverT = null, chartDrag = false;
{
  const c = $('th-chart');
  const tFromEvent = e => {
    const r = c.getBoundingClientRect();
    const padL = 30, padR = 36, span = Math.max(1, r.width - padL - padR);
    return Math.max(0, Math.min(tEnd(), Math.round(((e.clientX - r.left - padL) / span) * tEnd())));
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
  const sx = x => padL + (plotR - padL) * x / tEnd(), sy = y => padT + (H - padT - padB) * (1 - (y - lo) / (top - lo));
  ctx.font = '9.5px "JetBrains Mono", monospace'; ctx.fillStyle = '#8b8f9c'; ctx.strokeStyle = 'rgba(255,255,255,.07)'; ctx.lineWidth = 1;
  const step = top - lo > 120 ? 40 : 20;
  for (let v = Math.ceil(lo / step) * step; v <= top; v += step) {
    ctx.beginPath(); ctx.moveTo(padL, sy(v)); ctx.lineTo(plotR, sy(v)); ctx.stroke();
    ctx.textAlign = 'right'; ctx.fillText(v + '°', padL - 4, sy(v) + 3);
  }
  ctx.textAlign = 'center';
  for (const mnt of [0, 1, 2, 3, 4].map(q => q * tEnd() / 240)) ctx.fillText(mnt + (mnt ? '' : ' min'), Math.min(plotR - 6, Math.max(padL + 12, sx(mnt * 60))), H - 4);
  for (const [lim, col] of [[led.tjMax, '#ef4444'], [85, '#f59e0b']]) {
    ctx.setLineDash([4, 3]); ctx.strokeStyle = col; ctx.globalAlpha = .65;
    ctx.beginPath(); ctx.moveTo(padL, sy(lim)); ctx.lineTo(plotR, sy(lim)); ctx.stroke();
    ctx.setLineDash([]); ctx.globalAlpha = .9; ctx.fillStyle = col;
    const [name, x] = lim === 85 ? ['LED target', padL + 22] : ['LED limit', plotR - 2];
    ctx.textAlign = lim === 85 ? 'left' : 'right'; ctx.lineWidth = 3; ctx.strokeStyle = '#0c0c0f'; ctx.strokeText(name, x, sy(lim) - 3); ctx.fillText(name, x, sy(lim) - 3); ctx.lineWidth = 1;
    ctx.globalAlpha = 1;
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
  const items = [[word('LED', 'Tj'), '#ff7a45'], ...(isNir()?[]:[[word('filter', 'ZWB2 max'), '#b28cff']]), ['board', '#f4f4f6'], [isHead(state.d) && textOf(state.d).cooler !== 'Heatsink' ? textOf(state.d).cooler.toLowerCase() : word('heatsink', 'sink'), 'rgba(160,170,190,.9)']];
  let lx = padL; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  for (const [label, col] of items) { ctx.strokeStyle = col; ctx.lineWidth = 1.8; ctx.beginPath(); ctx.moveTo(lx, 9.5); ctx.lineTo(lx + 9, 9.5); ctx.stroke(); ctx.fillStyle = col; ctx.fillText(label, lx + 12, 10); lx += 24 + ctx.measureText(label).width; }
  ctx.textBaseline = 'alphabetic';
}

window.addEventListener('resize', () => { if (state.tab === 'optics') drawMap(); else paintThermal(true); });

/* ---------------- simulation ---------------- */
/** The solvers of the Studio menu (js/studio/sim_panel.js in the main page) for the head on screen. They are loaded when the menu asks for them first. */
let simulation=null,simulationAsked=null;
window.KinoCamSim={
  /** Which head it is: '' for the earlier B01 bar and for the NIR station, whose LEDs these solvers do not know. */
  get head(){return isHead(state.d)&&!isNir()?state.d.optic:''},
  /** Length of its warm-up in s. */
  get end(){return headEnd(state.d.optic)},
  get tab(){return state.tab},
  get ready(){return isHead(state.d)&&!isNir()&&Boolean(headData[state.d.optic])&&scene.headReady()&&Boolean(state.trace)},
  get parts(){return simulation},
  /** The outlines and stored temperatures of this head are here. */
  get known(){return Boolean(headData[state.d.optic])},
  /** The whole head from outside: the only view where moving air can be followed. */
  whole(){
    if(exploded)toggleExplode();if(scene.drawerOut())toggleDrawer();if(scene.inspecting())showSplit('');if(secState.active)scene.setSectionActive(false);scene.preset('air');
    for(const b of document.querySelectorAll('[data-view]'))b.classList.toggle('is-active',b.dataset.view==='overview');if(state.tab==='thermal')paintThermal(true);
  },
  load:()=>simulationAsked??=import('./simulate.js').then(m=>simulation=m.createSimulation({
    renderer:scene.renderer,scene,
    /** The setting on screen as text, its outlines (while they load: undefined), and everything a run needs. */
    key:()=>designKey(state.d),geo:()=>headData[state.d.optic]?.geo,
    design:()=>({d:clone(state.d),key:designKey(state.d),D:headData[state.d.optic]?.heat,geo:headData[state.d.optic]?.geo,H:headState(state.d),trace:state.trace,lm:state.lm}),
    Vector3:scene.camera.position.constructor,
    /** Temperatures on screen, at the time of the slider. */
    heatNow(){if(!headData[state.d.optic])return null;const H=state.th.key===designKey(state.d)&&state.th.head||headState(state.d);if(!H)return null;const s=state.th.steadyView||state.tab!=='thermal'?H.at(Infinity):H.at(state.th.t),k=(s.fins-H.steady.room)/Math.max(1,H.steady.fins-H.steady.room);return {room:H.steady.room,fins:s.fins,airQ:state.d.airQ,airOut:H.steady.airOut===null?null:H.steady.room+(H.steady.airOut-H.steady.room)*Math.max(0,Math.min(1,k))}},
    /** Light map of a run: takes the place of the stored one for this design. */
    light(res,lm,done){
      const old=state.trace;state.optId++;state.trace={...res,paths:old?.paths??[]};state.lm=lm;state.traceKey=opticsKey(state.d)+state.nRays;
      renderLabKpis();renderLosses();renderList();if(state.tab==='optics')drawMap();
    },
    /** Rays as they are followed right now. null: back to the usual picture. */
    rays(paths){
      if(!state.trace)return;if(!paths){if(state.usual){state.trace.paths=state.usual.paths;state.smooth=state.usual.smooth;state.nShow=state.usual.nShow;state.usual=null;drawRays();drawMap()}return}
      state.usual??={paths:state.trace.paths,smooth:state.smooth,nShow:state.nShow};state.trace.paths=paths;state.smooth=false;state.nShow=512;drawRays();
    },
    /** A run has something new to show. */
    heat(run,t,done){
      const th=state.th;th.run=run;if(run?.key!==designKey(state.d))return;
      if(!run.use){if(th.key===run.key)runHeadHeat();return}
      if(!run.shown){run.shown=true;th.follow=true}useHead(run.H);scene.setHeadHeat(run.H);th.stale=false;th.key=run.key;
      if(th.follow){th.playing=false;th.t=Number.isFinite(t)?t:tEnd();th.steadyView=done||!Number.isFinite(t)}
      if(state.tab==='thermal'){scene.setMode('thermal');paintThermal(true);if(done)renderSinkFacts()}
    },
  })).catch(e=>{simulationAsked=null;throw e}),
};

/* ---------------- start ---------------- */
// Phone: the head first. Panels open from the rail, the drawings from their title bar.
if (pageWidth() <= 760) {
  for (const id of ['lab-layout', 'thermal-layout']) $(id).classList.add('is-collapsed');
  for (const id of ['lab-map-window', 'th-map-window']) $(id).classList.add('is-min');
}
syncControls(); renderClearance(); renderDims(); renderSinkFacts();
runOptics();
function show(tab,advanced){
  const leaving=state.advanced&&!advanced,entering=!state.advanced&&!!advanced;
  state.advanced=!!advanced;
  document.body.classList.toggle('client',!advanced);
  if(leaving){
    for(const d of Object.values(heads)){
      const {optic,nLed,gap}=d;                              // all other settings belong to Advanced
      Object.assign(d,clone(baseFor(d.led,optic)),{optic,nLed,gap});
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
  if(entering){syncControls();rayWords();if(state.lm&&state.trace){renderLabKpis();renderLosses();renderList();drawMap()}if(state.th.steady)paintThermal(true)}
 switchTab(tab);requestAnimationFrame(()=>{panels[tab]?.refresh();scene.resize()});
}
/** The main page changes the tab itself and needs the new view drawn at once (js/head_panel.js). */
let onScreen='sleep';
window.KinoCamShow=(tab,advanced)=>{
  const fresh=onScreen==='sleep';onScreen=tab;show(tab,advanced);if(tab==='sleep')return;
  panels[tab]?.refresh();scene.resize();syncRightWindows();if(fresh)scene.land();scene.paint();      // from another tab: already in place. Between the two views of the head the camera glides
};
if(window!==parent){
 // hidden in the background: the programs are built before anyone looks
 scene.onReady(()=>{if(window.frameElement?.hidden)setTimeout(()=>scene.warm().catch(()=>{}),200)});
 window.addEventListener('message',e=>{
   if(e.origin!==location.origin||e.source!==parent)return;
   if(e.data?.kind==='headMode')show(e.data.tab,e.data.advanced);
   if(e.data?.kind==='rigState')scene.setRigState(e.data.rig);
   if(e.data?.kind==='dock')makeRoom(pageWidth()>900?e.data.px:0);
   if(e.data?.kind==='studio')scene.setStudio(e.data.settings,{quick:e.data.quick});
 });
 parent.postMessage({kind:'barReady'},location.origin);
}else show('optics',false);
glideMarkers();
