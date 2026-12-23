/**
 * The Studio menu: how the picture is made (first tab) and what is simulated (second tab, sim_panel.js). It slides in at the right, the 3D view goes on
 * beside it and shows every change at once. Settings are remembered on this computer.
 */
import {chipName} from './speed.js';
import {PICTURE, PRESETS, withPreset, presetOf, clean} from './settings.js';
import {LIGHTINGS} from '../look.js';
import {SURFACES, SLOTS} from './textures.js';

const STORE = 'kinocam.studio.v1', TRY = 'kinocam.studio.starting', THUMBS = 'kinocam.studio.thumbs.v1';
export const el = (tag, cls = '', html = '') => { const e = document.createElement(tag); if (cls) e.className = cls; if (html) e.innerHTML = html; return e; };
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }, save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* full or not allowed: works without */ } };
export const clock = s => !Number.isFinite(s) ? '–' : s < 1 ? 'under 1 s' : s < 90 ? Math.round(s) + ' s' : s < 5400 ? Math.round(s / 60) + ' min' : (s / 3600).toFixed(1) + ' h';
const SLOT_NAME = {housing: 'Housings', metal: 'Frame and metal', belt: 'Belt', flour: 'Flour', bench: 'Bench'};

/** One line of the menu. Every control writes one setting and can be told a new value. */
export function controls(get, change) {
  const all = [], note = f => { all.push(f); f(); };
  return {
    refresh() { for (const f of all) f(); },
    row(label, title = '') { const r = el('div', 'st-row'); const l = el('span', 'st-label', label); if (title) l.title = title; r.append(l); return r; },
    seg(key, label, options, title) {
      const r = this.row(label, title), g = el('div', 'seg st-seg'); g.setAttribute('role', 'group'); g.setAttribute('aria-label', label);
      for (const [value, text, tip] of options) { const b = el('button', 'seg__btn', text); b.type = 'button'; if (tip) b.title = tip; b.onclick = () => change({[key]: value}); note(() => { const on = get()[key] === value; b.classList.toggle('is-active', on); b.setAttribute('aria-pressed', String(on)); }); g.append(b); } r.append(g); return r;
    },
    toggle(key, label, title) {
      const r = this.row(label, title), l = el('label', 'adv-toggle adv-toggle--compact', '<input type="checkbox"><span class="adv-toggle__track"></span>'), i = l.firstChild; i.setAttribute('aria-label', label); i.onchange = () => change({[key]: i.checked}); note(() => { i.checked = Boolean(get()[key]); }); r.append(l); return r;
    },
    slider(key, label, [min, max, step], show, title) {
      const r = this.row(label, title), v = el('output', 'st-value'), i = el('input', 'slider'); r.classList.add('st-row--slider'); Object.assign(i, {type: 'range', min, max, step}); i.setAttribute('aria-label', label); r.append(v, i);
      const paint = () => { i.style.setProperty('--fill', (100 * (i.value - min) / (max - min)).toFixed(1) + '%'); v.textContent = show(+i.value); }; i.oninput = () => { paint(); change({[key]: +i.value}, true); }; i.onchange = () => change({[key]: +i.value}); i.ondblclick = () => change({[key]: PICTURE[key]}); i.title = 'Double click: back to normal'; note(() => { i.value = get()[key]; paint(); }); return r;
    },
    pictures(key, items, wide = false) {
      const g = el('div', 'st-thumbs' + (wide ? ' st-thumbs--wide' : '')); g.setAttribute('role', 'listbox');
      for (const [value, label] of items) { const b = el('button', 'st-thumb', `<span class="st-thumb__img" data-thumb="${key}/${value}"></span><span class="st-thumb__name">${label}</span>`); b.type = 'button'; b.setAttribute('role', 'option'); b.onclick = () => change({[key]: value}); note(() => { const on = get()[key] === value; b.classList.toggle('is-active', on); b.setAttribute('aria-selected', String(on)); }); g.append(b); } return g;
    },
  };
}
function fold(title, ...content) { const d = el('details', 'fold st-fold'), b = el('div', 'fold__body'); d.append(el('summary', 'fold__head', `<span>${title}</span>`), b); b.append(...content.filter(Boolean)); return d; }

/**
 * views(): {main, head}: objects with setStudio(settings, {quick}) and info(). button: opens the menu. sim(host): fills the second tab. photo(settings, size, tell) makes a picture.
 */
export function createStudioPanel({host, button, views, sim, photo, onWidth}) {
  let s = clean(load(STORE, null), SURFACES), before = null, open = false, preview = null, thumbsDone = load(THUMBS, {}), wait = 0, tab = 'picture', started = false;
  const root = el('aside', 'studio-panel'); root.id = 'studio-panel'; root.hidden = true; root.setAttribute('aria-label', 'Rendering and simulation');
  root.innerHTML = `<header class="st-head"><div class="st-tabs" role="tablist"><button type="button" role="tab" class="st-tab is-active" data-st-tab="picture">Rendering</button><button type="button" role="tab" class="st-tab" data-st-tab="sim">Simulation</button></div><button type="button" class="icon-btn" id="btn-studio-close" aria-label="Close the menu" title="Close">✕</button></header>
    <div class="st-pane" data-st-pane="picture"><div class="st-hero"><canvas class="st-life" width="720" height="368" aria-label="Preview of the chosen surfaces and light"></canvas><span class="st-hero__tag">Preview</span></div><div class="st-presets" role="group" aria-label="Quality"></div><div class="st-status" role="status"></div><div class="st-body"></div></div>
    <div class="st-pane" data-st-pane="sim" hidden></div>`;
  host.append(root); const $ = q => root.querySelector(q), body = $('.st-body'), lifeCanvas = $('.st-life'), tag = $('.st-hero__tag'), status = $('.st-status');

  const C = controls(() => s, change), percent = v => Math.round(100 * v) + ' %', presets = $('.st-presets');
  for (const name in PRESETS) { const b = el('button', 'st-preset', `<b>${PRESETS[name].label}</b><small>${PRESETS[name].note}</small>`); b.type = 'button'; b.dataset.preset = name; b.onclick = () => set(withPreset(s, name)); presets.append(b); }
  const surfaces = SLOTS.map(slot => { const w = el('div', 'st-slot'); w.append(el('span', 'st-slot__name', SLOT_NAME[slot]), C.pictures(slot, Object.entries(SURFACES[slot]).map(([k, v]) => [k, v.label]))); return w; });
  const pathOnly = [C.seg('samples', 'Samples', [[256, '256'], [1024, '1024'], [4096, '4096'], [8192, '8192']], 'Rays per point of the picture. More take longer and leave less noise'), C.slider('bounces', 'Bounces', [2, 16, 1], v => String(v), 'How often light may be thrown on before it is given up'), C.toggle('denoise', 'Noise filter', 'Takes the grain out of the first seconds. It fades out as the picture gets better'), C.seg('power', 'Work of the chip', [[0, 'Gentle', 'Quiet fans, slow'], [1, 'Normal'], [2, 'Full', 'Everything the graphics card has']]), C.toggle('live', 'Also while moving', 'Traces rays while the camera moves. Needs a fast graphics card')].map(e => { e.dataset.only = 'path'; return e; });
  const drawnOnly = [C.seg('stills', 'Still picture', [[48, '48'], [96, '96'], [256, '256'], [512, '512']], 'So many slightly different pictures are added up while the view rests')];
  const folds = [
    fold('Light', C.pictures('light', Object.entries(LIGHTINGS).map(([k, v]) => [k, v.label]), true), C.slider('lightPower', 'Brightness', [.2, 2.5, .05], percent), C.slider('lightTurn', 'Direction', [-180, 180, 5], v => v + '°'), C.slider('warmth', 'Warmth', [-1, 1, .05], v => Math.abs(v) < .03 ? 'neutral' : v > 0 ? 'warm ' + Math.round(100 * v) : 'cool ' + Math.round(-100 * v)), C.slider('hard', 'Shadows', [0, 1, .05], v => v < .35 ? 'soft' : v > .65 ? 'sharp' : 'normal')),
    fold('Surfaces', ...surfaces, C.seg('textures', 'Texture size', [[512, '512'], [1024, '1K'], [2048, '2K'], [4096, '4K']], 'Points along one tile. 4K needs about 0.9 GB on the graphics card'), C.slider('relief', 'Relief', [0, 2.5, .05], percent)),
    fold('Quality', C.seg('engine', 'Method', [['raster', 'Standard'], ['high', 'High'], ['path', 'Path traced', 'Every bounce of the light is followed']]), C.seg('msaa', 'Smooth edges', [[2, '2×'], [4, '4×'], [8, '8×']], 'Anti-aliasing: places looked at per point while something moves'), C.toggle('taa', 'Steady edges', 'Also mixes each moving picture with the ones before (temporal anti-aliasing)'), C.slider('scale', 'Sharpness', [.5, 2, .05], percent, 'Points drawn per point of the screen. Above 100 % the picture is worked out larger and then reduced'), C.toggle('detail', 'Finest 3D models'), ...drawnOnly, ...pathOnly),
    fold('Effects', C.toggle('bounce', 'Light between parts', 'Flour, light line and screen light what is near them'), C.toggle('mirror', 'Reflecting bench'), C.toggle('dust', 'Dust in the light', 'Lighting Lab'), C.slider('haze', 'Light in the air', [0, 2.5, .05], percent, 'How clearly the beam can be seen in the Lighting Lab'), C.slider('bloom', 'Glow', [0, 3, .05], percent)),
    fold('Camera', C.slider('exposure', 'Exposure', [-2, 2, .1], v => (v > 0 ? '+' : '') + v.toFixed(1) + ' EV'), C.seg('curve', 'Tones', [['true', 'True', 'Colours as they are'], ['film', 'Film', 'More contrast'], ['gentle', 'Gentle', 'Bright light fades to white slowly']], 'Colour scales of temperature and light always stay exact'), C.slider('blur', 'Depth of field', [0, 1, .02], v => v ? percent(v) : 'off', 'Sharp in the middle of the view, soft in front of it and behind'), C.slider('grain', 'Film grain', [0, 1, .05], v => v ? percent(v) : 'off'), C.slider('vignette', 'Darker corners', [0, .6, .02], v => v ? percent(v) : 'off'), C.slider('fringe', 'Colour fringes', [0, 1, .05], v => v ? percent(v) : 'off')),
    fold('Photo', photoBox()),
  ];
  folds[0].open = folds[1].open = true; body.append(...folds);

  function photoBox() {
    const b = el('div', 'st-photo', '<div class="st-row"><span class="st-label">Size</span><div class="seg st-seg" role="group" aria-label="Size of the photo"><button type="button" class="seg__btn is-active" data-px="1">View</button><button type="button" class="seg__btn" data-px="3840">4K</button><button type="button" class="seg__btn" data-px="7680">8K</button></div></div><button type="button" class="btn-primary btn-block" id="btn-photo">Take a photo</button><div class="prog-bar" hidden><div class="prog-bar__fill" style="width:0"></div></div><p class="st-note">Path traced on this computer, with the settings above. The belt stands still for it.</p>');
    let size = 1, stop = null; for (const q of b.querySelectorAll('[data-px]')) q.onclick = () => { size = +q.dataset.px; for (const r of b.querySelectorAll('[data-px]')) r.classList.toggle('is-active', r === q); };
    const go = b.querySelector('#btn-photo'), bar = b.querySelector('.prog-bar'), fill = bar.firstChild, note = b.querySelector('.st-note'), usual = note.textContent;
    go.onclick = async () => {
      if (stop) { stop(); return; } bar.hidden = false; go.textContent = 'Stop'; let live = true; stop = () => { live = false; };
      try { const r = await photo(s, size, (k, left) => { fill.style.width = (100 * k).toFixed(1) + '%'; note.textContent = k < 1 ? `${Math.round(100 * k)} % · about ${clock(left)} left` : 'Saving…'; }, () => live); note.textContent = r ? `Saved, ${r.w} × ${r.h} points, ${r.samples} samples in ${clock(r.seconds)}.` : 'Stopped.'; }
      catch (e) { console.error('KinoCam: photo', e); note.textContent = 'That did not work: ' + (e.message || e); }
      stop = null; bar.hidden = true; fill.style.width = '0'; go.textContent = 'Take a photo'; setTimeout(() => { if (!stop) note.textContent = usual; }, 9000);
    };
    return b;
  }

  /** quick: a slider is still moving. */
  function change(patch, quick = false) { if (s.engine === 'raster' && !('engine' in patch)) patch = {...patch, engine: 'high'}; set({...s, ...patch}, quick); }      // the standard picture has no settings: the first change switches High on
  function set(next, quick = false) { s = clean(next, SURFACES); C.refresh(); mark(); if (!quick) save(STORE, s); apply(quick); if (open && tab === 'picture') life(quick); }
  function mark() {
    const name = presetOf(s); for (const b of presets.children) { const on = b.dataset.preset === name; b.classList.toggle('is-active', on); b.setAttribute('aria-pressed', String(on)); }
    for (const e of pathOnly) e.hidden = s.engine !== 'path'; for (const e of drawnOnly) e.hidden = s.engine === 'path'; root.dataset.engine = s.engine; button.querySelector('[data-studio-name]').textContent = name === 'custom' ? 'Custom' : PRESETS[name].label; button.classList.toggle('is-on', s.engine !== 'raster');
  }
  function apply(quick) { const v = views(); for (const k of ['main', 'head']) { try { v[k]?.setStudio(s, {quick}); } catch (e) { console.error('KinoCam: settings', e); } } }

  let lifeAt = 0;
  function life(quick) {
    clearTimeout(lifeAt); lifeAt = setTimeout(async () => { const p = await maker(); if (!p || !open || tab !== 'picture') return; const g = lifeCanvas.getContext('2d'); p.life(s, quick ? [360, 184] : [720, 368], (c, n, of) => { g.imageSmoothingQuality = 'high'; g.drawImage(c, 0, 0, 720, 368); tag.textContent = n < of ? `Preview · ${n} of ${of} samples` : 'Preview'; }, quick ? 14 : 220); }, quick ? 60 : 260);
  }
  let making = null;
  /** The small path tracer for previews. It uses the chip of the machine view and is made when the menu is opened for the first time. */
  function maker() { return making ??= (async () => { const v = views().main; if (!v?.renderer) { making = null; return null; } const {createPreview} = await import('./preview.js'); return preview = createPreview(v.renderer); })(); }
  async function thumbs() {
    const p = await maker(); if (!p) return; const px = Math.min(192, Math.round(84 * Math.min(2, devicePixelRatio || 1)));
    for (const e of root.querySelectorAll('[data-thumb]')) {
      const key = e.dataset.thumb, [slot, name] = key.split('/'), show = url => { e.style.backgroundImage = `url(${url})`; e.classList.add('is-ready'); }; if (thumbsDone[key]) { show(thumbsDone[key]); continue; } if (e.dataset.asked) continue; e.dataset.asked = '1';
      const done = url => { show(url); thumbsDone[key] = url; clearTimeout(wait); wait = setTimeout(() => save(THUMBS, thumbsDone), 800); }; if (slot === 'light') p.light(name, px, done); else p.surface(slot, name, px, done);
    }
  }

  let chip = '';
  function tellStatus() {
    if (!open || tab !== 'picture') return; const v = views(), i = v.info?.(), t = i?.trace; let text = '', k = -1;
    if (i?.state === 'failed') text = 'This graphics chip could not build it. The standard picture stays.';
    else if (i?.state === 'loading') text = 'Building the shaders. The picture goes on meanwhile.';
    else if (s.engine === 'path' && t) { if (!t.ready || t.taking) text = 'Preparing the rays…'; else if (t.samples < t.goal) { const left = (t.goal - t.samples) * t.msPerSample * (i.share ?? 1) / 1000; k = t.samples / t.goal; text = `${t.samples} of ${t.goal} samples · about ${clock(left)} left`; } else { k = 1; text = `Finished: ${t.goal} samples per point, ${t.triangles.toLocaleString('en')} triangles`; } }
    else if (s.engine === 'high') text = i?.ms ? `${i.ms.toFixed(1)} ms per picture, ${i.size}` : 'High Rendering is on'; else text = 'The picture every computer can show. Choose High or more to unlock the settings.';
    // laptops often have two chips, and the browser does not always take the fast one: so it is named here
    chip ||= v.main?.renderer ? chipName(v.main.renderer) : ''; const slow = s.engine === 'path' && s.live && t?.tooSlow ? 'Too slow here for tracing while the camera moves. The drawn picture takes over then.' : '';
    const html = `<span>${text}</span>` + (slow ? `<small>${slow}</small>` : '') + (chip && s.engine !== 'raster' ? `<small>Runs on ${chip}</small>` : '') + (k >= 0 ? `<div class="prog-bar"><div class="prog-bar__fill" style="width:${(100 * k).toFixed(1)}%"></div></div>` : ''); if (status.innerHTML !== html) status.innerHTML = html;
  }
  setInterval(tellStatus, 400);

  function showTab(name) { tab = name; for (const b of root.querySelectorAll('[data-st-tab]')) { const on = b.dataset.stTab === name; b.classList.toggle('is-active', on); b.setAttribute('aria-selected', String(on)); } for (const p of root.querySelectorAll('[data-st-pane]')) p.hidden = p.dataset.stPane !== name; if (name === 'picture') { life(false); thumbs(); tellStatus(); } else preview?.pause(); simPane?.show(name === 'sim'); }
  let simPane = null;
  for (const b of root.querySelectorAll('[data-st-tab]')) b.onclick = () => showTab(b.dataset.stTab);
  function show(on, which) {
    open = on; if (on) { root.hidden = false; void root.offsetWidth; simPane ??= sim?.($('[data-st-pane="sim"]')); } root.classList.toggle('is-open', on); button.setAttribute('aria-expanded', String(on)); button.classList.toggle('is-active', on); onWidth(on ? root.offsetWidth : 0);
    if (on) showTab(which ?? tab); else { preview?.pause(); simPane?.show(false); setTimeout(() => { if (!open) root.hidden = true; }, 320); }
  }
  button.onclick = () => show(!open); $('#btn-studio-close').onclick = () => { show(false); button.focus(); };
  new ResizeObserver(() => { if (open) onWidth(root.offsetWidth); }).observe(root);
  mark();
  return {
    get settings() { return s; }, get open() { return open; }, show, set, width: () => open ? root.offsetWidth : 0,
    /** Once the machine is on screen: the choice of last time. If that choice brought the page down, the standard picture is used. */
    start() { if (started) return; started = true; if (s.engine === 'raster') return; if (load(TRY, false)) { save(TRY, false); s = {...s, engine: 'raster'}; save(STORE, s); C.refresh(); mark(); return; } save(TRY, true); apply(false); setTimeout(() => save(TRY, false), 12000); },
    /** Another view was opened: it gets the settings too. */
    again() { apply(false); },
  };
}
