/**
 * KinoCam Hyperspectral — Lighting Lab controller (LED optics, Monte Carlo rays, heat)
 *
 * Integrates Claude's uv_line_sim study, re-mounted for a 5 mm peak-to-valley
 * flour bed (mirrors trimmed 3.5 mm above the mean plane), into:
 *  - the Lighting Lab icon rail + slide-out drawer (same logic as the Instrument tab)
 *  - the shared Three.js viewport (GLB swap on UV + NIR, up to 8192 traced paths,
 *    flour-draped irradiance heatmap, smooth light-field mode, keep-out wedge)
 *  - the fixed bottom-right map window (2D irradiance map, or heat propagation)
 * Heat propagation and the holder design live in the Thermal tab
 * (thermal_ui.js); onOpticsChanged tells it when another optic is fitted.
 */
import {INFERNO_LUT, infernoSample, decodeEmap, smoothField, parseRayFile} from './shaders.js';
import {
  NIR_LONGPASS, rayTransmission, meanTransmission, acceptanceDeg, bandpassTable,
  getFilterSpec, setFilterSpec, getFilterMeta, evalFilterCurve, ledSpectrum,
  incidenceDeg, specKey, setUvSpectrum, alternatives, FILTER_TYPES,
} from './filters.js';
import {HEAD_W, LEDS_PER_BAR, LEDS_PER_HEAD, MAX_HEAD_W, UV_SOURCES, sourceFor, uvPoint} from './led_sources.js';

const RAY_MAX = 8192;
const DRAWER_TITLES = {optics: 'Optics', rays: 'Rays', dims: 'Dims'};

function escHtml(v) {
  return String(v ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}
const sliderToRays = pos => Math.max(1, Math.round(Math.exp(pos / 1000 * Math.log(RAY_MAX))));
const raysToSlider = n => Math.round(1000 * Math.log(Math.max(1, n)) / Math.log(RAY_MAX));

// The UV head: two bars of Nichia NVSU233B (365 nm, 3.5 × 3.5 mm, Lambertian).
export const NVSU233B = {vendor: 'Nichia', model: 'NVSU233B', shape: '3.5 × 3.5 mm', peak: 365, fwhm: 9, beam: 120, height: 1.33,
  vf: true, rth_js: 5.7, tj_max: 130};

export function createLedOpticsController({ getSceneView, getBeltWidthMm, switchTab, jumpCameraPreset, onOpticsChanged, onDrawer, getDrivePowerW, beforeUvChange, onUvChange, uvHead = null }) {
  const $ = (id) => document.getElementById(id);

  const state = {
    data: null,
    presetId: 'side_ellipse_sheet',
    ledChoiceId: 'nichia_20w',
    rayCount: 512, uniformRays: true,
    band: 'uv', // 'uv' (365 nm) | 'nir' (980 nm)
    showRays: true,
    showMissRays: true,
    showIrradiance: true,
    showKeepout: false,
    showHeatsinks: true,
    smooth: true,
    loadedGlbId: 'side_ellipse_sheet', // gantry.glb ships with side_ellipse_sheet mounted by default
    drawer: 'optics', drawerCollapsed: false,
    rayFiles: new Map(),
    filter: true, filterT: null,   // excitation filter (UV head), mean transmission per placement
    filterRank: new Map(),          // preset id -> mean transmission (cover window), for the ranked list
    filterWinOpen: false,           // right-side excitation filter plot & datasheet window
    filterPlotLog: false,           // false = linear % (0–100%), true = log OD (0–6)
    filterHoverWl: null,            // cursor wavelength on the transmission plot
  };

  const dom = {
    tabPill: $('optics-count-pill'),
    layout: $('lab-layout'),
    railBtns: Array.from(document.querySelectorAll('.rail-btn[data-lab-drawer]')),
    drawerTitle: $('lab-drawer-title'),
    panes: {optics: $('lab-drawer-optics'), rays: $('lab-drawer-rays'), dims: $('lab-drawer-dims')},
    chkRays: $('chk-led-rays'),
    chkMiss: $('chk-led-miss'),
    chkIrr: $('chk-led-irr'),
    chkKo: $('chk-led-ko'),
    chkHs: $('chk-led-hs'),
    chkSmooth: $('chk-led-smooth'),
    chkSmoothQuick: $('chk-led-smooth-quick'),
    studyBandBtns: Array.from(document.querySelectorAll('[data-study-band]')),

    studyBeltBadge: $('study-belt-badge'),
    studyTitle: $('study-design-title'),

    studyKpis: $('study-kpis'),
    studyCanvas: $('study-emap-canvas'),
    studyLegendBar: $('study-legend-bar'),
    studyLegendMax: $('study-legend-max'),
    studyCompare: $('study-compare-bars'),
    mapWin: $('lab-map-window'),
    mapTitle: $('map-win-title'),
    mapSub: $('map-win-sub'),
    filterWin: $('lab-filter-window'),
    filterWinTitle: $('flt-win-title'),
    filterWinSub: $('flt-win-sub'),
    filterBtn: $('btn-filter-window'),
    filterCanvas: $('filter-plot-canvas'),
    filterScaleBtn: $('btn-flt-scale'),
    filterHover: $('flt-plot-hover'),
  };

  /** NIR (and reference) optics from the measured profiles. */
  function nirPreset(id = state.presetId) {
    return state.data?.presets?.find((p) => p.id === id) || state.data?.presets?.[0] || null;
  }
  /** The current optic of the band shown. UV comes from the live Nichia head (id 'uv_<optic>'). */
  function getPreset(id) {
    if (uvHead && (id == null ? state.band === 'uv' : String(id).startsWith('uv_')))
      return uvHead.preset(id == null ? undefined : String(id).slice(3));
    return nirPreset(id ?? state.presetId);
  }

  // Geometry is shared. Each package owns its UV paths, map and line statistics.
  const sourceData = new Map();
  let configDir = '', requestId = 0;
  function getChoice(id = state.ledChoiceId) {
    if (uvHead) {
      // UV: the computed head (steady state at the chosen current). NIR: the drive power.
      const pw = uvHead.preset()?.powers, sh = uvHead.shared, P = Math.max(0, Math.min(MAX_HEAD_W, Number(getDrivePowerW?.() ?? HEAD_W)));
      const uv = pw?.pairUv ?? 0, el = pw?.pairEl ?? 0;
      return {id: 'nichia_nvsu233b', led: NVSU233B, current: sh.I, extrapolated: false, P_el_W: el, uv_flux_W: uv, heat_W: el - uv,
        wpe_pct: el ? 100 * uv / el : 0, scale_uv: 1, nir_P_el_W: P, nir_flux_W: P * .42, scale_nir: P * .42 / 16.8,
        label: `Nichia NVSU233B · 2 × ${sh.n} LEDs at ${Math.round(1000 * sh.I)} mA`, short: 'NVSU233B'};
    }
    const led = sourceFor(id), P = Math.max(0, Math.min(MAX_HEAD_W, Number(getDrivePowerW?.() ?? HEAD_W)));
    const point = uvPoint(id, P), uv = point.opticalW, nir = P * .42;
    return {id, led, ...point, P_el_W:P, uv_flux_W:uv, nir_flux_W:nir, heat_W:point.heatW,
      wpe_pct:P ? 100*uv/P : 0, scale_uv:uv/15.24, scale_nir:nir/16.8,
      label:led.vendor + ' ' + led.model + ' · ' + P + ' W per head (2 × ' + LEDS_PER_BAR + ' LEDs)', short:led.model};
  }

  function showSource() {
    if (uvHead) {
      const c = getChoice(), p = uvHead.preset(), sh = uvHead.shared;
      $('study-source').hidden = state.band !== 'uv';
      const tj = p?.powers?.tj;
      $('study-led-summary').innerHTML = `<span>2 bars × ${sh.n} LEDs</span><strong>${Math.round(1000 * sh.I)} mA per LED</strong>
        <span>Electrical (pair)</span><strong>${c.P_el_W.toFixed(1)} W</strong><span>UV emitted (pair)</span><strong>${c.uv_flux_W.toFixed(2)} W</strong>
        <span>Steady junction</span><strong>${tj ? tj.toFixed(0) + ' °C' : '…'}</strong><span>Window</span><strong>ZWB2 · ${uvHead.shared.t} mm</strong>`;
      const simpleNote = $('study-led-simple-note');
      if (simpleNote) { simpleNote.hidden = false; simpleNote.textContent = 'Steady state at ' + Math.round(1000 * sh.I) + ' mA · sizes in the Design tab'; }
      if ($('th-led-summary')) $('th-led-summary').innerHTML = `<span>Junction to solder</span><strong>${NVSU233B.rth_js} K/W · ${NVSU233B.tj_max} °C max</strong>`;
      return;
    }
    const {led, uv_flux_W, current, extrapolated, P_el_W} = getChoice();
    $('study-source').hidden = state.band !== 'uv';
    const drive = current == null ? LEDS_PER_HEAD + ' LEDs' : Math.round(1000*current) + ' mA/LED';
    const setback = getPreset()?.pcb_setback_mm || 0;
    const mount = setback > 0 ? '<span>PCB setback</span><strong>' + setback.toFixed(2) + ' mm</strong>' : '';
    const warning = !extrapolated ? '' : led.vf ? '<em>Below 200 mA per LED · extrapolated</em>'
      : '<em>Beyond the 1.5 W per LED efficiency fit · extrapolated</em>';
    $('study-led-summary').innerHTML = `<span>2 × ${LEDS_PER_BAR} LEDs</span><strong>${P_el_W/2} W per bar · 2 × ${P_el_W/4} W</strong><span>${led.peak} nm · ${led.fwhm} nm FWHM</span><strong>${led.beam}° · ${led.height.toFixed(2)} mm</strong>
      <span>${drive} · ${led.vf ? '25 °C solder' : 'reference'}</span><strong>${uv_flux_W.toFixed(2)} W UV</strong>` + mount + warning;
    const simpleNote = $('study-led-simple-note');
    if (simpleNote) {
      simpleNote.hidden = !led.vf;
      simpleNote.textContent = led.vf ? '25 °C ref · warms lower under load (Thermal)' : '';
      simpleNote.title = led.vf ? 'Optical estimates use the 25 °C solder reference; steady-state output under passive/active cooling is shown in the Thermal tab.' : '';
    }
    if ($('th-led-summary')) {
      $('th-led-summary').innerHTML = `<span>Junction to solder</span><strong>${led.rth_js} K/W · ${led.tj_max} °C max</strong>` + warning;
    }
  }

  function sourceStatus(message) {
    for (const el of document.querySelectorAll('.uv-loading')) {
      el.textContent = message;
      el.hidden = !message;
    }
  }

  /* ------------------------------------------------------------------
     Icon rail + slide-out drawer (same behaviour as the Instrument tab)
     ------------------------------------------------------------------ */
  function setDrawerCollapsed(collapsed) {
    state.drawerCollapsed = Boolean(collapsed);
    dom.layout?.classList.toggle('is-collapsed', state.drawerCollapsed);
    for (const btn of dom.railBtns) {
      const active = !state.drawerCollapsed && btn.dataset.labDrawer === state.drawer;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    }
    setTimeout(() => getSceneView?.()?.resize?.(), 200);
  }
  function openDrawer(name) {
    if (!dom.panes[name]) return;
    state.drawer = name;
    if (dom.drawerTitle) dom.drawerTitle.textContent = DRAWER_TITLES[name] || name;
    for (const [key, pane] of Object.entries(dom.panes)) {
      if (!pane) continue;
      pane.hidden = key !== name;
      pane.classList.toggle('is-active', key === name);
    }
    setDrawerCollapsed(false);
    onDrawer?.(name);
  }

  function computeEffectiveMetrics(preset, choice, band, beltMm) {
    if (!preset) return null;
    const is40 = Number(beltMm) <= 45;
    // AliExpress 3W rejected reference overrides metrics with its dedicated camera-safe ray trace
    if (choice?.id === 'aliexpress_3w' && band === 'uv') {
      const m = is40 ? choice.override_metrics_40mm : choice.override_metrics_50mm;
      return {...m, scale: choice.scale_uv, rejected: true};
    }
    const base =
      band === 'nir' && preset.metrics_nir_50mm
        ? (is40 ? preset.metrics_nir_40mm : preset.metrics_nir_50mm)
        : (is40 ? preset.metrics_uv_40mm : preset.metrics_uv_50mm);
    if (!base) return null;
    // Live UV presets already carry absolute watts at the computed drive.
    const scale = band === 'nir' ? (choice?.scale_nir ?? 1.0) : preset.live ? 1 : (choice?.scale_uv ?? 1.0);
    return {
      P_target_W: base.P_target_W * scale,
      E_mean_W_cm2: base.E_mean_W_cm2 * scale,
      E_peak_W_cm2: base.E_peak_W_cm2 * scale,
      eta: base.eta,
      U_minmax: base.U_minmax,
      fwhm_x_mm: base.fwhm_x_mm,
      across_x_mm: base.across_x_mm,
      across_E_W_cm2: base.across_E_W_cm2.map((v) => v * scale),
      along_y_mm: base.along_y_mm,
      along_E_W_cm2: base.along_E_W_cm2.map((v) => v * scale),
      scale,
      rejected: Boolean(choice?.rejected),
    };
  }

  /* ------------------------------------------------------------------
     Full recorded ray populations (binary, loaded on demand)
     ------------------------------------------------------------------ */
  function loadRays(preset, band) {
    const entry = preset?.rays_bin?.[band];
    if (!entry) return Promise.resolve(null);
    const key = entry.url;
    if (!state.rayFiles.has(key)) {
      const step = state.data?.trace?.ray_step_mm ?? .005;
      state.rayFiles.set(key, fetch(entry.url).then(r => {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.arrayBuffer();
      }).then(buf => parseRayFile(buf, step)).catch(err => {
        console.warn('KinoCam: ray file unavailable, using the JSON subset', err);
        state.rayFiles.delete(key);
        return null;
      }));
    }
    return state.rayFiles.get(key);
  }

  async function sync3DScene({ swapMesh = false } = {}) {
    const view = getSceneView?.();
    if (!view) return;
    if (uvHead) {
      // UV is always the new Nichia head; only the NIR head swaps its optic.
      await uvHead.install();
      const nir = nirPreset();
      if (swapMesh && nir?.glb && nir.id !== state.loadedGlbId && view.swapLEDBar) {
        const previous = state.loadedGlbId;
        try {
          state.loadedGlbId = null;
          const lift = (nir.geometry?.mount_lift_mm ?? 0) - (nirPreset(state.data.default_preset)?.geometry?.mount_lift_mm ?? 0);
          const ok = await view.swapLEDBar('NIR', nir.id === state.data.default_preset ? null : nir.glb, {liftMm: lift});
          if (!ok || nir.id !== state.presetId) return;
          state.loadedGlbId = nir.id;
          onOpticsChanged?.(nir);
        } catch (err) {
          console.warn('KinoCam: NIR optic unavailable', err);
          if (state.presetId !== nir.id) return;
          state.presetId = previous || state.data.default_preset;
          renderStudyTab();
          await sync3DScene({swapMesh: true});
          return;
        }
      }
    }
    const preset = getPreset();
    if (!preset) return;

    if (!uvHead && swapMesh && preset.glb && preset.id !== state.loadedGlbId && view.swapLEDBar) {
      const previous = state.loadedGlbId;
      try {
        state.loadedGlbId = null;
        const source = preset.id === state.data.default_preset ? null : preset.glb;
        const lift = (preset.geometry?.mount_lift_mm ?? 0) - (getPreset(state.data.default_preset)?.geometry?.mount_lift_mm ?? 0);
        const swapped = await Promise.all(['UV', 'NIR'].map(band => view.swapLEDBar(band, source, {liftMm: lift})));
        if (!swapped.every(Boolean) || preset.id !== state.presetId) return;
        state.loadedGlbId = preset.id;
        onOpticsChanged?.(preset);
        if (state.filter) applyFilter3D();
      } catch (err) {
        if (state.presetId !== preset.id) return;
        // Keep the complete previous case (model, rays, map and numbers), never a mix.
        console.warn('KinoCam: optic unavailable', err);
        state.presetId = previous || state.data.default_preset;
        state.filterT = null;
        renderStudyTab();
        await sync3DScene({swapMesh: true});
        $('lab-plane').textContent = `Could not load ${preset.short} (offline?) · still showing ${getPreset()?.short || 'the previous optic'}. Select it again to retry.`;
        return;
      }
    }

    if (view.setLedOpticalGeometry && preset.geometry) {
      const hLed = preset.geometry.led_window_height_mm || 20.53;
      const d = preset.geometry.window_to_aim_mm || 24.76;
      const th = ((preset.geometry.tilt_deg || 35) * Math.PI) / 180;
      const yOff = preset.geometry.row_offset_mm ?? Math.max(3.5, d * Math.sin(th));
      view.setLedOpticalGeometry(hLed, yOff, true);
    }

    if (view.setLedOpticsOverlay) {
      // Only paths ending on the selected width qualify. Constrain the input
      // to the actual recorded population in target-only and spill modes.
      const band = state.band;
      const full = preset.live ? preset.raySet : await loadRays(preset, band);
      if (preset !== getPreset() || band !== state.band) return;
      const source = full || (band === 'nir' ? preset.rays_nir_mm : preset.rays_kino_mm);
      const half = getBeltWidthMm() / 2;
      const available = group => (group || []).filter(p => Math.abs(p[p.length - 3]) <= half).length;
      const uni = source?.uniform;
      const inLine = uni ? uni.filter(p => p.fate === 0 && Math.abs(p[p.length - 3]) <= half).length : 0;
      const maximum = Math.max(1, Math.min(RAY_MAX, uni ? (state.showMissRays ? uni.length : inLine)
        : available(source?.hit) + (state.showMissRays ? available(source?.miss) : 0)));
      const count = Math.min(state.rayCount, maximum);
      const tm = preset.thermal_model;
      const wkey = preset.id + ':' + specKey();
      const weight = state.filter && band === 'uv' && tm && !preset.live ? (state._weight?.key === wkey ? state._weight.fn
        : (state._weight = {key: wkey, fn: rayTransmission('led', tm)}).fn) : null;
      const m = computeEffectiveMetrics(preset, getChoice(), band, getBeltWidthMm());
      if (!uvHead) view.setUvPackage?.(getChoice(), tm, preset.geometry.mount_lift_mm || 0);
      const displayed = view.setLedOpticsOverlay({
        preset, band, rayCount: count, uniformRays: state.uniformRays,
        rayWeight: weight, powerScale: m?.scale ?? 1,
        raySet: full || null,
        smooth: state.smooth,
        showRays: state.showRays,
        showMissRays: state.showMissRays,
        showIrradiance: state.showIrradiance,
        showKeepout: state.showKeepout,
        beltWidthMm: getBeltWidthMm(),
      });
      const field = $('ray-value'), slider = $('ray-count');
      field.max = String(maximum);
      field.value = String(displayed || count);
      field.title = state.smooth ? 'Turn off Ray density to show individual rays' : '';
      if ($('envelope-hint')) $('envelope-hint').hidden = !state.smooth;
      $('led-draw-label').textContent = state.smooth ? 'Light' : 'Rays';
      dom.chkMiss.disabled = !state.showRays;
      slider.value = String(raysToSlider(count));
      slider.style.setProperty('--fill', (Number(slider.value) / 10) + '%');
      slider.title = 'Up to ' + maximum.toLocaleString('en-US') + ' recorded paths for this selection';
      // The density field uses the recorded paths independently of the line count.
      for (const chip of document.querySelectorAll('[data-ray-count]')) {
        chip.classList.toggle('is-active', !state.smooth && Number(chip.dataset.rayCount) === count);
        chip.disabled = !state.showRays || state.smooth;
      }
      slider.disabled = $('ray-uniform').disabled = field.disabled = !state.showRays || state.smooth;
      const pct = v => Math.round(100 * v / Math.max(1, uni?.length || 1)) + '%';
      const totalRays = uni ? uni.length : full ? (full.hit.length + full.miss.length) : 0;
      $('ray-source').textContent = !full ? 'loading…' : totalRays.toLocaleString('en-US') + ' rays';
      $('ray-source').title = !full ? '' : uni
        ? `${totalRays.toLocaleString('en-US')} emitted rays · ${pct(inLine)} line · ${pct(uni.length - inLine - (full.lost?.length || 0))} outside · ${pct(full.lost?.length || 0)} lost`
        : `${totalRays.toLocaleString('en-US')} recorded rays`;
      $('ray-key').hidden = !state.showRays && !(state.filter && band==='uv');
      $('lab-spill').hidden = state.smooth || !state.showMissRays || !state.showRays;
      $('lab-lost').hidden = state.smooth || !state.showMissRays || !uni || !state.showRays;
      $('lab-target').hidden = !state.showRays;
      const keyLabel=$('lab-target');
      keyLabel.textContent = band.toUpperCase() + (state.smooth ? (state.showMissRays ? ' · Ray density' : ' · Target density') : ' · target');
      keyLabel.classList.toggle('density-key',state.smooth);
      keyLabel.title = state.smooth ? 'Dim to bright · relative path density within this optic. Read absolute irradiance on the belt map.' : '';
      keyLabel.style.setProperty('--density-ramp',band==='uv'?'#39207a, #9155f7, #ecdfff':'#782236, #ff6640, #ffe2cc');
      $('lab-target').style.setProperty('--ray-color', band === 'uv' ? '#ad99ff' : '#ff7765');
      if (band === 'uv' && tm && !preset.live) updateFilterFacts(preset, source);
      renderStudyTab({canvasOnly: true});
    }

    if (view.setHeatsinksVisible) view.setHeatsinksVisible(state.showHeatsinks);
  }

  function renderHeatmapCanvas(preset, m, beltMm) {
    const canvas = dom.studyCanvas;
    if (!canvas || !preset?.emap?.data) return;
    const e = state.band === 'nir' && preset.emap_nir ? preset.emap_nir : preset.emap;
    const nx = e.nx, ny = e.ny;
    const candidate = getSceneView?.()?.getLedField?.();
    const field = candidate?.preset === preset.id && candidate.band === state.band && candidate.emap === e ? candidate : null;
    const v = field?.values ?? smoothField(decodeEmap(e), nx, ny, 1.35);

    // Horizontal = along the line (KinoCam X, 64 mm); vertical = across the
    // line, +-12 mm by default. A resized (taller) window shows more of the
    // belt across the line at the same mm scale, up to the traced +-24 mm.
    const W = 640, cssW = canvas.clientWidth, cssH = canvas.clientHeight;
    const fill = dom.mapWin?.classList.contains('is-resized') && cssW > 40 && cssH > 40;
    const H = fill ? Math.round(Math.max(120, Math.min(1280, W * cssH / cssW))) : 240;
    const ACROSS = Math.min(24, Math.max(6, 12 * H / 240));
    const r0 = Math.max(0, Math.floor((-ACROSS - e.x0) / (e.x1 - e.x0) * nx));
    const r1 = Math.min(nx, Math.ceil((ACROSS - e.x0) / (e.x1 - e.x0) * nx));
    const rows = r1 - r0, xa = e.x0 + r0 * (e.x1 - e.x0) / nx, xb = e.x0 + r1 * (e.x1 - e.x0) / nx;
    canvas.width = W * 2; canvas.height = H * 2;
    const axis = dom.mapWin?.querySelector('.axis-row span:nth-child(2)');
    if (axis) axis.textContent = `along the line (X) · ±${Math.round(ACROSS)} mm across`;
    const ctx = canvas.getContext('2d');
    ctx.scale(2, 2);

    const halfL = beltMm * 0.5;
    const pxLeft = ((-halfL - e.y0) / (e.y1 - e.y0)) * W;
    const pxRight = ((halfL - e.y0) / (e.y1 - e.y0)) * W;
    const pyTop = ((-2.0 - xa) / (xb - xa)) * H;
    const pyBot = ((2.0 - xa) / (xb - xa)) * H;

    const rayMode = !state.smooth;
    if (dom.mapTitle) dom.mapTitle.textContent = rayMode ? '2D Belt Ray Map' : '2D Belt Irradiance Map';
    if ($('map-irr-legend')) $('map-irr-legend').hidden = rayMode;
    if ($('map-ray-legend')) $('map-ray-legend').hidden = !rayMode;

    if (rayMode) {
      // Dark optical spot-diagram grid matching the exact individual rays drawn in 3D
      ctx.fillStyle = '#08090f';
      ctx.fillRect(0, 0, W, H);
      // Shade zones outside the active conveyor belt width
      ctx.fillStyle = 'rgba(0, 0, 0, 0.42)';
      ctx.fillRect(0, 0, pxLeft, H);
      ctx.fillRect(pxRight, 0, W - pxRight, H);
      // Subtle mm reference grid
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.11)';
      ctx.lineWidth = 1;
      for (const xm of [-30, -20, -10, 0, 10, 20, 30]) {
        const gx = ((xm - e.y0) / (e.y1 - e.y0)) * W;
        ctx.beginPath(); ctx.moveTo(gx, 0); ctx.lineTo(gx, H); ctx.stroke();
      }
      for (let ym = 4 - 4 * Math.ceil(ACROSS / 4); ym < ACROSS; ym += 4) {
        const gy = ((xb - ym) / (xb - xa)) * H;
        ctx.beginPath(); ctx.moveTo(0, gy); ctx.lineTo(W, gy); ctx.stroke();
      }
      // Subtle active belt boundaries
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.28)';
      ctx.beginPath();
      ctx.moveTo(pxLeft, 0); ctx.lineTo(pxLeft, H);
      ctx.moveTo(pxRight, 0); ctx.lineTo(pxRight, H);
      ctx.stroke();

      const drawn = getSceneView?.()?.getLedRays?.();
      const matching = drawn && drawn.preset === preset.id && drawn.band === state.band ? drawn : null;
      const powerOn = (m?.scale ?? 1) > 0;
      const showRays = state.showRays && powerOn && Boolean(matching);
      const hitPaths = showRays ? (matching.hit || []) : [];
      const missPaths = showRays && state.showMissRays ? (matching.miss || []) : [];
      const nTotal = hitPaths.length + missPaths.length;
      const rDot = Math.max(1.85, Math.min(4.2, 8.8 / Math.pow(Math.max(16, nTotal), 0.20)));
      const baseAlpha = Math.max(0.30, Math.min(0.96, 11.5 / Math.sqrt(Math.max(32, nTotal))));
      const weightFn = matching?.rayWeight || null;
      const hitRGB = state.band === 'nir' ? [255, 134, 112] : [192, 168, 255];
      const missRGB = [122, 206, 245];
      const drawHalo = nTotal <= 1024;

      let plottedHits = 0, plottedSpill = 0;
      if (nTotal > 0) {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        const drawGroup = (paths, rgb, isSpill) => {
          const dim = isSpill ? 0.78 : 1.0;
          for (const p of paths) {
            const xMm = p[p.length - 3], yMm = p[p.length - 2];
            if (xMm < e.y0 || xMm > e.y1 || yMm < xa || yMm > xb) continue;
            const px = ((xMm - e.y0) / (e.y1 - e.y0)) * W;
            const py = ((xb - yMm) / (xb - xa)) * H;
            const w = weightFn ? 0.42 + 0.58 * weightFn(p) : 1.0;
            const a = Math.min(0.96, baseAlpha * dim * w);
            if (drawHalo) {
              ctx.fillStyle = `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${(a * 0.26).toFixed(3)})`;
              ctx.beginPath();
              ctx.arc(px, py, rDot * 1.9, 0, Math.PI * 2);
              ctx.fill();
            }
            ctx.fillStyle = `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${a.toFixed(3)})`;
            ctx.beginPath();
            ctx.arc(px, py, rDot, 0, Math.PI * 2);
            ctx.fill();
            if (isSpill) plottedSpill++; else plottedHits++;
          }
        };
        drawGroup(missPaths, missRGB, true);
        drawGroup(hitPaths, hitRGB, false);
        ctx.restore();
      }

      if ($('map-ray-dot-hit')) $('map-ray-dot-hit').style.background = state.band === 'nir' ? '#ff7765' : '#ad99ff';
      if ($('map-ray-hit-lbl')) $('map-ray-hit-lbl').textContent = `${state.band.toUpperCase()} target (${plottedHits.toLocaleString('en-US')})`;
      if ($('map-ray-spill-wrap')) $('map-ray-spill-wrap').hidden = !state.showMissRays;
      if ($('map-ray-spill-lbl')) $('map-ray-spill-lbl').textContent = `Spill (${plottedSpill.toLocaleString('en-US')})`;
      if ($('map-ray-meta')) {
        $('map-ray-meta').textContent = !powerOn ? '0 W · off'
          : !state.showRays ? 'rays off'
          : (state.filter && state.band === 'uv' ? 'filtered' : '');
      }
    } else {
      const off = document.createElement('canvas');
      off.width = ny; off.height = rows;
      const octx = off.getContext('2d');
      const img = octx.createImageData(ny, rows);
      for (let ix = r0; ix < r1; ix++) for (let iy = 0; iy < ny; iy++) {
        const [r, g, b] = infernoSample(v[ix * ny + iy]);
        const o = ((r1 - 1 - ix) * ny + ny - 1 - iy) * 4;
        img.data[o] = r; img.data[o + 1] = g; img.data[o + 2] = b; img.data[o + 3] = 255;
      }
      octx.putImageData(img, 0, 0);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(off, 0, 0, W, H);
    }

    // Dashed target box for the active belt width (40 x 4 mm or 50 x 4 mm)
    ctx.save();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.6;
    ctx.setLineDash([6, 4]);
    ctx.strokeRect(pxLeft, pyTop, pxRight - pxLeft, pyBot - pyTop);
    ctx.setLineDash([]);
    // The window shows the canvas at ~2/3 size: size the label for that.
    ctx.font = '600 17px "JetBrains Mono", Consolas, monospace';
    const label = `Target ${beltMm} × 4 mm`, lw = ctx.measureText(label).width;
    ctx.fillStyle = 'rgba(11, 17, 27, 0.78)';
    ctx.fillRect(pxLeft + 6, pyTop - 34, lw + 14, 26);
    ctx.fillStyle = '#f8fafc';
    ctx.fillText(label, pxLeft + 13, pyTop - 15);
    ctx.restore();

    if (dom.studyLegendBar) {
      dom.studyLegendBar.style.background =
        'linear-gradient(90deg,' + INFERNO_LUT.map((c) => `rgb(${c[0]},${c[1]},${c[2]})`).join(',') + ')';
    }
    if (dom.studyLegendMax) {
      const peakVal = field?.peak_W_cm2 ?? (e.vmax_W_cm2 || m?.E_peak_W_cm2 || 0) * (m?.scale ?? 1.0);
      dom.studyLegendMax.textContent = `${peakVal.toFixed(2)} W/cm²`;
      dom.studyLegendMax.title = 'Full-trace scale. Smoothing affects display only.';
    }
    const note = $('map-ray-note');
    if (note) note.textContent = state.filter && state.band === 'uv' ? 'filtered' : '';
  }

  /** The single optic selector: a ranked list that also compares the designs. */
  /** UV: the six optics of the Nichia head, each re-traced at the same LED output. */
  function renderUvRanking(beltMm) {
    const rows = uvHead.rank(beltMm), current = uvHead.state.optic;
    if (!rows.length) {
      dom.studyCompare.innerHTML = '<p class="hs-note">Tracing the six optics of the new head…</p>';
      return;
    }
    const maxP = Math.max(.001, ...rows.map(r => r.P));
    dom.studyCompare.innerHTML = rows.map(({o, p, P, eta, clear}) => {
      const active = o.id === current, pct = !P ? 0 : Math.max(1, P / maxP * 100);
      const badge = o.tag === 'New' ? '<span class="study-tag study-tag--new">New</span>' : o.tag === 'Rig' ? '<span class="study-tag study-tag--win">Rig</span>' : '';
      const warn = p && !clear ? '<span class="study-tag study-tag--blk" title="Outside the camera or flour clearance">Check</span>' : '';
      const g = p?.geometry;
      const title = `${o.label} · ${g ? g.tilt_deg.toFixed(1) + '° tilt, ' + uvHead.per[o.id].L.toFixed(1) + ' mm aim' : 'not traced'} · ${o.part}`;
      return `
        <button type="button" role="option" aria-selected="${active}" class="study-bar-row ${active ? 'is-active' : ''}"
                data-pick-preset="uv_${escHtml(o.id)}" title="${escHtml(title)}" ${p ? '' : 'disabled'}>
          <span class="study-bar-top">
            <span class="study-bar-title"><span class="study-bar-name">${escHtml(o.short)}</span>${badge}${warn}</span>
            <span class="study-bar-val">${!p ? '—' : `<span class="simple-only">${Math.round(pct)}%</span><span class="adv-only">${P.toFixed(2)} W <small>(${(eta * 100).toFixed(0)}%)</small></span>`}</span>
          </span>
          <span class="study-bar-track"><span class="study-bar-fill" style="width:${pct.toFixed(1)}%"></span></span>
        </button>`;
    }).join('');
    for (const btn of dom.studyCompare.querySelectorAll('[data-pick-preset]'))
      btn.addEventListener('click', () => selectPreset(btn.dataset.pickPreset));
  }

  function renderComparisonBars(beltMm) {
    if (!dom.studyCompare || !state.data) return;
    if (uvHead && state.band === 'uv') { renderUvRanking(beltMm); return; }
    const choice = getChoice();
    const filtered = state.filter && state.band === 'uv';
    const rows = state.data.presets.map((p) => {
      const m = p.camera_view === 'clear' ? computeEffectiveMetrics(p, choice, state.band, beltMm) : null;
      const t = m ? rankT(p) : 1;
      return { p, P: m ? m.P_target_W * (t ?? 0) : 0, eta: m ? m.eta * (t ?? 0) : 0, pending: filtered && m && t == null };
    }).sort((a, b) => b.P - a.P || Number(b.pending) - Number(a.pending));
    const maxP = Math.max(.001, ...rows.map(r => r.P));
    dom.studyCompare.innerHTML = rows.map(({ p, P, eta, pending }) => {
      const active = p.id === state.presetId;
      const blocked = p.camera_view !== 'clear';
      const pct = blocked || !P ? 0 : Math.max(1, (P / maxP) * 100);
      const lift = p.geometry?.mount_lift_mm > 0.01 ? ` · +${p.geometry.mount_lift_mm.toFixed(1)} mm` : '';
      const badge = p.id === state.data.default_preset ? '<span class="study-tag study-tag--win">Rig</span>'
        : blocked ? '<span class="study-tag study-tag--blk">Blocked</span>' : '';
      const name = p.id === 'cat_lj4918' ? 'Cylinder LJ4918' : blocked ? 'Top trough' : p.short;
      return `
        <button type="button" role="option" aria-selected="${active}" class="study-bar-row ${active ? 'is-active' : ''} ${blocked ? 'is-blocked' : ''}"
                data-pick-preset="${escHtml(p.id)}" title="${escHtml((p.label || p.short) + (blocked ? ' — blocks camera view' : lift ? ' — raised' + lift : ''))}"
                ${blocked ? 'disabled' : ''}>
          <span class="study-bar-top">
            <span class="study-bar-title"><span class="study-bar-name">${escHtml(name)}</span>${badge}</span>
            <span class="study-bar-val" title="Relative to best optic in client mode. Advanced shows line watts and percentage of emitted optical power.">${blocked ? '—' : pending ? '…' : `<span class="simple-only">${Math.round(pct)}%</span><span class="adv-only">${P.toFixed(2)} W <small>(${(eta * 100).toFixed(0)}%)</small></span>`}</span>
          </span>
          <span class="study-bar-track"><span class="study-bar-fill" style="width:${pct.toFixed(1)}%"></span></span>
        </button>`;
    }).join('');
    for (const btn of dom.studyCompare.querySelectorAll('[data-pick-preset]'))
      btn.addEventListener('click', () => selectPreset(btn.dataset.pickPreset));
  }

  /**
   * Filtered along-line uniformity: the full-trace profile (2.5 mm bins) times
   * the mean transmission of the line hits in each bin. Bins are mirrored
   * (+X/-X) and lightly smoothed against sampling noise.
   */
  function filteredUniformity(preset, hits, tm, half) {
    // Power scales all bins equally. Normalize from the trace even when the drive is off.
    const m = half <= 22.5 ? preset.metrics_uv_40mm : preset.metrics_uv_50mm;
    if (!m?.along_y_mm) return null;
    const nb = Math.max(2, Math.round(2 * half / 2.5)), w = 2 * half / nb;
    const sumT = new Float64Array(nb), cnt = new Float64Array(nb), f = rayTransmission('led', tm);
    for (const p of hits) {
      const X = p[p.length - 3];
      for (const x of [X, -X]) {
        const i = Math.floor((x + half) / w);
        if (i >= 0 && i < nb) { sumT[i] += f(p); cnt[i]++; }
      }
    }
    const tb = Array.from(sumT, (s, i) => cnt[i] ? s / cnt[i] : NaN);
    const ts = tb.map((v, i) => { const a = [tb[i - 1], v, tb[i + 1]].filter(Number.isFinite); return a.length ? a.reduce((s, x) => s + x) / a.length : NaN; });
    const e = new Float64Array(nb), ec = new Float64Array(nb);
    m.along_y_mm.forEach((y, k) => { const i = Math.floor((y + half) / w); if (i >= 0 && i < nb) { e[i] += m.along_E_W_cm2[k]; ec[i]++; } });
    const un = [], fi = [];
    for (let i = 0; i < nb; i++) if (ec[i] && Number.isFinite(ts[i])) { un.push(e[i] / ec[i]); fi.push(e[i] / ec[i] * ts[i]); }
    if (un.length < 2 || !(Math.max(...fi) > 0)) return null;
    const u = a => Math.min(...a) / Math.max(...a);
    return Math.min(1, m.U_minmax * u(fi) / Math.max(1e-6, u(un)));
  }
  /** Mean filter transmission of the line rays, per placement (UV head only). */
  function updateFilterFacts(preset, rays, forExport = false) {
    const tm = preset.thermal_model, half = getBeltWidthMm() / 2;
    const hits = (rays?.hit || []).filter(p => Math.abs(p[p.length - 3]) <= half);
    if (!hits.length || !tm) return;
    const key = preset.id + ':' + half + ':' + specKey();
    if (state.filterT?.key !== key) {
      const angles = hits.map(path => incidenceDeg(path, 'led', tm)).sort((a, b) => a - b);
      state.filterT = {key, medianAngle: angles[Math.floor(angles.length / 2)], spec: getFilterSpec(), led: meanTransmission(hits, 'led', tm), exit: meanTransmission(hits, 'exit', tm),
        normal: bandpassTable(0), U: filteredUniformity(preset, hits, tm, half),
        alt: alternatives().map(s => ({type: s.type, led: meanTransmission(hits, 'led', tm, s), exit: meanTransmission(hits, 'exit', tm, s)}))};
      state.filterRank.set(preset.id + ':' + half + ':' + specKey(), state.filterT.led);
    }
    if (forExport) return;
    renderFilterFacts();
    if (state.filter && state.band === 'uv') { renderKpis(preset, computeEffectiveMetrics(preset, getChoice(), 'uv', getBeltWidthMm())); rankWithFilter(); }
  }
  /** With the filter on, every optic is ranked on its own filtered power (its rays load in the background). */
  let rankRun = 0;
  async function rankWithFilter(forExport = false) {
    if (!state.filter || (!forExport && state.band !== 'uv') || !state.data) return;
    const run = forExport ? rankRun : ++rankRun, half = getBeltWidthMm() / 2, sk = specKey();
    if (forExport) {
      const current=getPreset();
      const uv=await loadRays(current,'uv');
      if (current !== getPreset() || sk !== specKey()) return;
      updateFilterFacts(current,uv || current.rays_kino_mm,true);
    }
    for (const p of state.data.presets) {
      if (p.camera_view !== 'clear' || !p.thermal_model) continue;
      const key = p.id + ':' + half + ':' + sk;
      if (state.filterRank.has(key)) continue;
      const rays = await loadRays(p, 'uv');
      if (sk !== specKey() || (!forExport && run !== rankRun)) return;
      const hits = (rays?.hit || p.rays_kino_mm?.hit || []).filter(q => Math.abs(q[q.length - 3]) <= half);
      if (hits.length) state.filterRank.set(key, meanTransmission(hits, 'led', p.thermal_model));
      renderComparisonBars(getBeltWidthMm());
    }
    renderComparisonBars(getBeltWidthMm());
  }
  const rankT = p => state.filter && state.band === 'uv' ? state.filterRank.get(p.id + ':' + getBeltWidthMm() / 2 + ':' + specKey()) : 1;
  function applyFilter3D() {
    if (uvHead) {
      // The ZWB2 window in the cartridge is the UV filter (traced). No extra plate.
      getSceneView?.()?.setExcitationFilter?.(false);
      if ($('lab-filter-badge')) $('lab-filter-badge').hidden = true;
      return;
    }
    const p = getPreset();
    if (!p) return;
    // The plate belongs to the VIS illuminator even while inspecting NIR.
    getSceneView?.()?.setExcitationFilter?.(state.filter, {
      emitter: getChoice().led,
      tm: p.thermal_model,
      liftMm: p.geometry?.mount_lift_mm ?? 0,
      presetId: p.id,
      family: p.family,
    });
    const badge = $('lab-filter-badge'), meta = getFilterMeta();
    if (badge) {
      badge.hidden = !state.filter || state.band !== 'uv';
      badge.textContent = meta?.shortName || meta?.name || '';
    }
  }

  function setFilterWindowOpen(open) {
    state.filterWinOpen = Boolean(open);
    if (dom.filterWin) dom.filterWin.hidden = !state.filterWinOpen;
    if (dom.filterBtn) {
      dom.filterBtn.setAttribute('aria-expanded', String(state.filterWinOpen));
      dom.filterBtn.textContent = state.filterWinOpen ? 'Hide filter data & plot' : 'Filter data & plot ↗';
      dom.filterBtn.classList.toggle('is-active', state.filterWinOpen);
    }
    if (state.filterWinOpen) {
      renderFilterPlot();
      renderFilterFacts();
    }
  }

  function renderFilterPlot() {
    const canvas = dom.filterCanvas;
    if (!canvas || !state.filterWinOpen) return;
    const isNir = state.band === 'nir';
    const meta = isNir ? NIR_LONGPASS : getFilterMeta();
    const wlMin = isNir ? 400 : 300;
    const wlMax = isNir ? 1100 : 750;
    const isLog = state.filterPlotLog;

    if (dom.filterWinTitle) dom.filterWinTitle.textContent = meta.name;
    if (dom.filterWinSub) dom.filterWinSub.textContent = isNir ? 'NIR camera filter' : meta.vendor;
    if ($('flt-leg-led-lbl')) $('flt-leg-led-lbl').textContent = isNir ? '980 nm LED' : getChoice().led.peak + ' nm LED';
    if ($('flt-leg-fluo-wrap')) $('flt-leg-fluo-wrap').hidden = isNir;
    if (dom.filterScaleBtn) {
      dom.filterScaleBtn.textContent = isLog ? 'Linear %' : 'Log OD';
      dom.filterScaleBtn.classList.toggle('is-active', isLog);
    }

    // Logical 760 x 310 drawing; the buffer follows the on-screen size (sharp
    // when the window is enlarged). Hover maps on the logical width.
    const W = 760, H = 310;
    const k = Math.min(3, Math.max(1, (canvas.clientWidth || W) * (window.devicePixelRatio || 1) / W));
    const bw = Math.round(W * k), bh = Math.round(H * k);
    if (canvas.width !== bw || canvas.height !== bh) { canvas.width = bw; canvas.height = bh; }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(k, 0, 0, k, 0, 0);
    const padL = 62, padR = 18, padT = 18, padB = 38;
    const pw = W - padL - padR, ph = H - padT - padB;

    const xOf = wl => padL + ((wl - wlMin) / (wlMax - wlMin)) * pw;
    const yOfT = t => {
      const tc = Math.max(1e-6, Math.min(1, t));
      if (!isLog) return padT + ph * (1 - tc);
      const od = Math.min(6, Math.max(0, -Math.log10(tc)));
      return padT + ph * (od / 6);
    };

    // Background
    ctx.fillStyle = '#0b0c10';
    ctx.fillRect(0, 0, W, H);

    // Shaded fluorescence band (400–650 nm, UV mode only)
    if (!isNir) {
      const fx0 = xOf(400), fx1 = xOf(650);
      ctx.fillStyle = 'rgba(52, 211, 153, 0.08)';
      ctx.fillRect(fx0, padT, fx1 - fx0, ph);
      ctx.strokeStyle = 'rgba(52, 211, 153, 0.28)';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(fx0, padT); ctx.lineTo(fx0, padT + ph);
      ctx.moveTo(fx1, padT); ctx.lineTo(fx1, padT + ph);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(110, 231, 183, 0.72)';
      ctx.font = '600 13px "Inter", "Segoe UI", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Flour fluorescence (400–650 nm)', (fx0 + fx1) * 0.5, padT + 18);
    }

    // Horizontal grid & Y labels
    ctx.font = '500 13px "JetBrains Mono", Consolas, monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    const yTicks = isLog
      ? [0, 1, 2, 3, 4, 5, 6].map(od => ({ y: padT + ph * (od / 6), lbl: od === 0 ? 'OD 0' : `OD ${od}` }))
      : [0, 20, 40, 60, 80, 100].map(p => ({ y: padT + ph * (1 - p / 100), lbl: `${p}%` }));
    for (const tk of yTicks) {
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(padL, tk.y); ctx.lineTo(padL + pw, tk.y); ctx.stroke();
      ctx.fillStyle = '#94a3b8';
      ctx.fillText(tk.lbl, padL - 8, tk.y);
    }

    // Vertical grid & X wavelength ticks
    const stepWl = isNir ? 100 : 50;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (let wl = wlMin; wl <= wlMax; wl += stepWl) {
      const x = xOf(wl);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
      ctx.beginPath(); ctx.moveTo(x, padT); ctx.lineTo(x, padT + ph); ctx.stroke();
      ctx.fillStyle = '#94a3b8';
      ctx.fillText(String(wl), x, padT + ph + 8);
    }
    ctx.fillStyle = '#64748b';
    ctx.font = '600 12px "Inter", "Segoe UI", sans-serif';
    ctx.fillText('Wavelength (nm)', padL + pw * 0.5, padT + ph + 23);

    // Shaded LED emission spectrum
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(xOf(wlMin), padT + ph);
    for (let wl = wlMin; wl <= wlMax; wl += 1) {
      const s = ledSpectrum(wl, isNir ? 'nir' : 'uv');
      const y = padT + ph * (1 - s * 0.88);
      ctx.lineTo(xOf(wl), y);
    }
    ctx.lineTo(xOf(wlMax), padT + ph);
    ctx.closePath();
    ctx.fillStyle = isNir ? 'rgba(249, 115, 22, 0.24)' : 'rgba(139, 92, 246, 0.28)';
    ctx.fill();
    ctx.strokeStyle = isNir ? 'rgba(251, 146, 60, 0.72)' : 'rgba(167, 139, 250, 0.78)';
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.restore();

    // Helper to stroke transmission curve at angle deg
    const strokeCurve = (deg, color, dash) => {
      const rad = deg * Math.PI / 180;
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = dash.length ? 2.2 : 2.8;
      ctx.setLineDash(dash);
      ctx.beginPath();
      const samples = 450;
      for (let i = 0; i <= samples; i++) {
        const wl = wlMin + (i / samples) * (wlMax - wlMin);
        const t = evalFilterCurve(wl, rad, meta.id);
        const x = xOf(wl), y = yOfT(t);
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.restore();
    };

    // 45° oblique AOI curve (dashed amber) + 0° normal AOI curve (solid cyan)
    strokeCurve(45, '#f59e0b', [8, 5]);
    strokeCurve(0, '#38bdf8', []);

    // Plot border
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
    ctx.lineWidth = 1;
    ctx.strokeRect(padL, padT, pw, ph);

    // Interactive hover crosshair
    if (state.filterHoverWl != null && state.filterHoverWl >= wlMin && state.filterHoverWl <= wlMax) {
      const wl = state.filterHoverWl;
      const x = xOf(wl);
      const t0 = evalFilterCurve(wl, 0, meta.id);
      const t45 = evalFilterCurve(wl, Math.PI / 4, meta.id);
      ctx.strokeStyle = 'rgba(248, 250, 252, 0.35)';
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x, padT); ctx.lineTo(x, padT + ph); ctx.stroke();
      for (const [t, col] of [[t45, '#f59e0b'], [t0, '#38bdf8']]) {
        ctx.fillStyle = col;
        ctx.beginPath(); ctx.arc(x, yOfT(t), 4.5, 0, Math.PI * 2); ctx.fill();
      }
      if (dom.filterHover) {
        const fmtT = v => isLog ? `OD ${(-Math.log10(Math.max(1e-6, v))).toFixed(2)}`
          : v >= 0.01 ? `${(100 * v).toFixed(1)}%` : `${(100 * v).toExponential(1)}%`;
        dom.filterHover.textContent = `${wl.toFixed(0)} nm · 0° ${fmtT(t0)} · 45° ${fmtT(t45)}`;
      }
    } else if (dom.filterHover) {
      dom.filterHover.textContent = isLog ? 'Log OD (0–6)' : 'Hover curve';
    }
  }

  function renderFilterFacts() {
    const el = $('filter-facts');
    const isNir = state.band === 'nir';
    if ($('filter-switch')) $('filter-switch').hidden = isNir;
    if ($('filter-parameters')) $('filter-parameters').hidden = isNir;
    if (state.filterWinOpen) renderFilterPlot();
    if (!el) return;
    if (isNir) {
      const n = NIR_LONGPASS;
      el.innerHTML = `
        <span class="filter-facts__sub">NIR Camera Objective Filter</span>
        <span>Part</span><strong>${escHtml(n.partNumber)}</strong>
        <span>Type</span><strong>${escHtml(n.kind)}</strong>
        <span>Substrate</span><strong>${escHtml(n.substrate)}</strong>
        <span>Passband</span><strong>${escHtml(n.passband)}</strong>
        <span>Blocking</span><strong>${escHtml(n.blocking)}</strong>
        <p class="flt-note">${escHtml(n.note)}</p>`;
      return;
    }
    const f = state.filterT, preset = getPreset(), choice = getChoice();
    const m = preset && computeEffectiveMetrics(preset, choice, 'uv', getBeltWidthMm());
    const meta = getFilterMeta();
    const tPeak = evalFilterCurve(choice.led.peak, 0, meta.id);
    const t400 = evalFilterCurve(400, 0, meta.id);
    const t420 = evalFilterCurve(420, 0, meta.id);
    const fmtPct = v => v >= 0.01 ? (100 * v).toFixed(1) + '%' : v >= 1e-4 ? (100 * v).toFixed(3) + '%' : `<${(100 * Math.max(1e-5, v)).toFixed(3)}%`;
    const watts = t => m ? (m.P_target_W * t).toFixed(2) + ' W' : '–';
    const altHtml = f && m ? (f.alt || []).map(a => {
      const am = getFilterMeta(a.type);
      const active = a.type === meta.id;
      return `<button type="button" class="flt-cmp-btn ${active ? 'is-active' : ''}" data-pick-filter="${escHtml(a.type)}">
        <span>${escHtml(am.name)}</span>
        <strong>${(100 * a.led).toFixed(0)}% · ${watts(a.led)}</strong>
      </button>`;
    }).join('') : '';

    el.innerHTML = `
      <span class="filter-facts__sub">Manufacturer Specification</span>
      <span>Vendor / Part</span><strong>${escHtml(meta.vendor)} · ${escHtml(meta.partNumber)}</strong>
      <span>Technology</span><strong>${escHtml(meta.kind)}</strong>
      <span>Substrate</span><strong>${escHtml(meta.substrate)}</strong>
      <span>Passband</span><strong>${escHtml(meta.passband)}</strong>
      <span>Blocking</span><strong>${escHtml(meta.blocking)}</strong>
      <span>0° T at ${choice.led.peak} / 400 / 420 nm</span><strong>${fmtPct(tPeak)} / ${fmtPct(t400)} / ${fmtPct(t420)}</strong>
      <span>Index / Red leak</span><strong>${meta.mechanism === 'glass' ? `n = ${meta.nGlass}` : `n_eff = ${meta.nEff}`} · ${escHtml(meta.redLeak)}</strong>
      ${f && m ? `
        <span class="filter-facts__sub">Ray-Traced Impact (${escHtml(preset.short)} · ${choice.P_el_W.toFixed(0)} W)</span>
        <span>Unfiltered line power</span><strong>${watts(1)}</strong>
        <span>${state.filter ? 'LED cover window (active)' : 'If fitted on LEDs'}</span><strong>${(100 * f.led).toFixed(0)}% · ${watts(f.led)}</strong>
        <span>Exit window alternative</span><strong>${(100 * f.exit).toFixed(0)}% · ${watts(f.exit)}</strong>
        ${m.P_target_W > 0 && f.U != null ? `<span>Filtered uniformity</span><strong>${(100 * f.U).toFixed(0)}%</strong>` : ''}
        <span>Median cover AOI / ½-angle</span><strong>${f.medianAngle.toFixed(1)}° · ${acceptanceDeg().toFixed(1)}°</strong>
        <span class="filter-facts__sub">Catalog Comparison (LED cover · click to switch)</span>
        ${altHtml}` : `<span class="filter-facts__sub">Ray-Traced Impact</span><span>Calculating…</span><strong></strong>`}
      <p class="flt-note">${escHtml(meta.note)}</p>`;

    for (const btn of el.querySelectorAll('[data-pick-filter]')) {
      btn.addEventListener('click', () => {
        const sel = $('filter-type');
        if (sel) {
          sel.value = btn.dataset.pickFilter;
          sel.dispatchEvent(new Event('change'));
        }
      });
    }
  }

  function renderStudyTab({canvasOnly = false} = {}) {
    if (!state.data) return;
    const preset = getPreset();
    const choice = getChoice();
    const beltMm = getBeltWidthMm();
    const m = computeEffectiveMetrics(preset, choice, state.band, beltMm);
    if (!preset || !choice || !m) {
      // UV head still calculating: list and progress only.
      if (!canvasOnly && uvHead && state.band === 'uv') {
        if (dom.studyTitle) dom.studyTitle.textContent = uvHead.OPTICS.find(o => o.id === uvHead.state.optic)?.label || '';
        if (dom.studyKpis) dom.studyKpis.innerHTML = '';
        showSource();
        renderComparisonBars(beltMm);
      }
      return;
    }
    if (canvasOnly) {
      renderHeatmapCanvas(preset,m,beltMm); renderKpis(preset,m);
      return;
    }
    const g = preset.geometry;
    if ($('lab-plane')) {
      $('lab-plane').textContent = preset.live
        ? `Metal ${preset.env.metal.toFixed(2)} mm · glass ${Number.isFinite(preset.env.glass) ? preset.env.glass.toFixed(2) + ' mm' : '–'} above the mean flour · camera +${preset.env.camera.toFixed(2)} mm · ${g.tilt_deg.toFixed(1)}° tilt · aim ${uvHead.params().L.toFixed(1)} mm`
        : `Clearance ${g.clearance_mm.toFixed(2)} mm` +
        (g.mount_lift_mm > .01 ? ` · +${g.mount_lift_mm.toFixed(1)} mm lift` : '') +
        ` · 2 bars × ${(getChoice()?.nir_P_el_W ?? getChoice()?.P_el_W ?? HEAD_W)/2} W`;
    }
    if (dom.studyBeltBadge) dom.studyBeltBadge.textContent = `Belt ${beltMm} × 4 mm`;
    if (dom.studyTitle) dom.studyTitle.textContent = preset.label || preset.short;
    if ($('lab-rank-title')) $('lab-rank-title').textContent = state.band==='nir'?'NIR output':state.filter?'UV filtered':'UV output';
    if (dom.mapSub) dom.mapSub.textContent = `${preset.short} · ${state.band.toUpperCase()}`;
    showSource();
    renderKpis(preset, m);
    renderFilterFacts();
    renderHeatmapCanvas(preset, m, beltMm);
    renderComparisonBars(beltMm);
  }

  /** KPI tiles; with the excitation filter on, target power and irradiance include its loss. */
  function renderKpis(preset, m) {
    if (!dom.studyKpis) return;
    const ko = preset.geometry.keepout;
    const t = state.filter && state.band === 'uv' && state.filterT ? state.filterT.led : 1;
    const tag = t < 1 ? ` <small title="Mean transmission through the excitation filter">· T ${(100*t).toFixed(0)}%</small>` : '';
    const U = t < 1 && state.filterT?.U != null ? state.filterT.U : m.U_minmax;
    dom.studyKpis.innerHTML = `
      <div class="lab-kpi adv-only"><span class="lab-kpi__lbl">Target Power</span><strong class="lab-kpi__val ${m.rejected ? 'is-bad' : ''}">${(m.P_target_W * t).toFixed(2)} W${tag}</strong></div>
      <div class="lab-kpi adv-only"><span class="lab-kpi__lbl">Irradiance</span><strong class="lab-kpi__val">${(m.E_mean_W_cm2 * t).toFixed(2)} W/cm²</strong></div>
      <div class="lab-kpi"><span class="lab-kpi__lbl">Uniformity</span><strong class="lab-kpi__val">${m.P_target_W > 0 ? (U * 100).toFixed(0)+'%' : '—'}</strong></div>
      <div class="lab-kpi"><span class="lab-kpi__lbl">Camera View</span><strong class="lab-kpi__val ${ko.camera_clear ? 'is-ok' : 'is-bad'}">${ko.camera_clear ? 'Clear' + '<small class="adv-only"> (+' + ko.min_margin_to_16mm_f4_cone_mm.toFixed(1) + ' mm)</small>' : 'Blocked'}</strong></div>`;
  }

  function populateDropdowns() {
    if (!state.data) return;
    if (dom.tabPill) dom.tabPill.textContent = String(state.data.presets.length);
    if (uvHead) {
      // One UV source: the Nichia head (sizes and current in the Design tab).
      for (const el of [$('study-led-choice'), $('th-led-choice')]) {
        el.replaceChildren(new Option('Nichia NVSU233B · 365 nm · 3.5 × 3.5 mm', 'nichia_nvsu233b'));
        el.value = 'nichia_nvsu233b';
        el.disabled = true;
        el.title = 'Current, LED count and layout: Design tab';
      }
      return;
    }
    for (const el of [$('study-led-choice'), $('th-led-choice')]) {
      el.replaceChildren(...Object.entries(UV_SOURCES).map(([id, led]) =>
        new Option(led.vendor+' '+led.model+' · '+led.shape, id)));
      el.value = state.ledChoiceId;
      el.disabled = false;
      el.onchange = () => selectChoice(el.value);
    }
  }

  async function selectPreset(id) {
    if (uvHead && String(id).startsWith('uv_')) {
      const view = getSceneView?.(), looking = view?.opticsInView?.('uv');
      uvHead.select(String(id).slice(3));
      renderStudyTab();
      await sync3DScene();
      if (!looking) view?.focusOptics?.('uv');
      return;
    }
    const p = getPreset(id);
    if (!p || p.camera_view !== 'clear') return;
    const view = getSceneView?.();
    // Keep the view when the LED head is already on screen at a useful size.
    const looking = view?.opticsInView?.(state.band);
    state.presetId = p.id;
    state.filterT = null;
    renderStudyTab();
    await sync3DScene({ swapMesh: true });
    // Otherwise frame the chosen optic (the holder is ghosted in the lab).
    if (p.id === state.presetId && !looking) view?.focusOptics?.(state.band);
  }

  async function selectChoice(id) {
    if (uvHead || !Object.hasOwn(UV_SOURCES, id) || !state.data) return;
    const token = ++requestId;
    const selects = [$('study-led-choice'), $('th-led-choice')];
    for (const el of selects) el.value = id;
    sourceStatus('');
    if (id === state.ledChoiceId) return;
    let next = sourceData.get(id);
    try {
      if (!next) {
        sourceStatus('Loading measured LED paths…');
        const res = await fetch(configDir + id + '.json');
        if (!res.ok) throw new Error('Emitter data ' + res.status);
        const {optics,reference_W,leds_per_bar} = await res.json();
        if (leds_per_bar !== LEDS_PER_BAR) throw new Error('Emitter count mismatch');
        if (reference_W !== 15.24) throw new Error('Unexpected reference flux');
        const base = sourceData.get('nichia_20w');
        next = {...base, default_led_choice:id, presets:base.presets.map(p => {
          if (p.camera_view !== 'clear') return p;
          const v = optics[p.id];
          if (!v?.uv_bin?.url || !v.emap?.data || !v.metrics_uv_40mm || !v.metrics_uv_50mm)
            throw new Error('Incomplete UV source');
          // The UV PCB and its heat sink move together. The NIR row stays put.
          const tm = p.thermal_model, delta = v.pcb_setback_mm;
          if (!Number.isFinite(delta) || delta < 0 || delta > 2) throw new Error('Invalid LED setback');
          const shifted = delta ? {...tm, setback:delta, F1:tm.F1.map((x,i) => x - delta*tm.a[i])} : tm;
          return {...p, ...v, thermal_model:shifted, nir_thermal_model:tm,
            rays_bin:{...p.rays_bin, uv:v.uv_bin}};
        })};
        sourceData.set(id, next);
      }
      const selected = next.presets.find(p => p.id === state.presetId);
      if (!await loadRays(selected, 'uv')) throw new Error('Missing UV ray file');
    } catch (err) {
      if (token !== requestId) return;
      for (const el of selects) el.value = state.ledChoiceId;
      sourceStatus('LED data unavailable. Keeping ' + getChoice().led.model + '.');
      return;
    }
    if (token !== requestId) return;
    beforeUvChange?.();
    ++rankRun;
    state.data = next;
    state.ledChoiceId = id;
    setUvSpectrum(id);
    state.filterT = state._weight = null;
    sourceStatus('');
    const p = getPreset();
    getSceneView?.()?.setUvPackage?.(getChoice(), p.thermal_model, p.geometry.mount_lift_mm || 0);
    applyFilter3D();
    onUvChange?.();
    renderStudyTab();
    await sync3DScene();
  }

  function setSmooth(on) {
    state.smooth = Boolean(on);
    if (dom.chkSmooth) dom.chkSmooth.checked = state.smooth;
    if (dom.chkSmoothQuick) dom.chkSmoothQuick.checked = state.smooth;
    renderStudyTab();
    sync3DScene();
  }

  function wireEvents() {
    for (const btn of dom.railBtns) {
      btn.addEventListener('click', () => {
        const target = btn.dataset.labDrawer;
        if (!state.drawerCollapsed && state.drawer === target) setDrawerCollapsed(true);
        else openDrawer(target);
      });
    }
    $('btn-open-study')?.addEventListener('click', () => switchTab?.('optics'));
    $('btn-lab-drawer-close')?.addEventListener('click', () => setDrawerCollapsed(true));
    $('btn-lab-rail-collapse')?.addEventListener('click', () => setDrawerCollapsed(!state.drawerCollapsed));
    $('btn-map-win-min')?.addEventListener('click', () => {
      const btn = $('btn-map-win-min');
      const min = dom.mapWin.classList.toggle('is-min');
      btn.textContent = min ? '+' : '–';
      btn.setAttribute('aria-label', min ? 'Restore map window' : 'Minimise map window');
      btn.title = min ? 'Restore' : 'Minimise';
    });

    $('ray-value').addEventListener('change', e => {
      const value = e.target.valueAsNumber;
      if (Number.isFinite(value)) state.rayCount = Math.max(1, Math.min(Math.round(value), RAY_MAX));
      sync3DScene();
    });
    $('ray-count').addEventListener('input', e => {
      state.rayCount = sliderToRays(e.target.valueAsNumber);
      sync3DScene();
    });
    for (const chip of document.querySelectorAll('[data-ray-count]')) {
      chip.addEventListener('click', () => { state.rayCount = Number(chip.dataset.rayCount); sync3DScene(); });
    }
    $('ray-uniform').addEventListener('change', e => {
      state.uniformRays = e.target.checked;
      sync3DScene();
    });
    $('chk-exc-filter')?.addEventListener('change', e => {
      state.filter = e.target.checked;
      applyFilter3D();
      sync3DScene();
      renderStudyTab();
      rankWithFilter();
    });
    const onSpec = () => {
      setFilterSpec({ type: $('filter-type')?.value });
      state.filterT = null; state._weight = null; state.filterRank.clear();
      applyFilter3D();
      sync3DScene();
      renderStudyTab();
      rankWithFilter();
    };
    $('filter-type')?.addEventListener('change', onSpec);
    dom.filterBtn?.addEventListener('click', () => setFilterWindowOpen(!state.filterWinOpen));
    $('btn-flt-win-close')?.addEventListener('click', () => setFilterWindowOpen(false));
    dom.filterScaleBtn?.addEventListener('click', () => {
      state.filterPlotLog = !state.filterPlotLog;
      renderFilterPlot();
    });
    if (dom.filterCanvas) {
      dom.filterCanvas.addEventListener('mousemove', e => {
        const rect = dom.filterCanvas.getBoundingClientRect();
        if (rect.width <= 0) return;
        const px = ((e.clientX - rect.left) / rect.width) * 760;
        const padL = 62, padR = 18, pw = 760 - padL - padR;
        const u = (px - padL) / pw;
        const isNir = state.band === 'nir';
        const wlMin = isNir ? 400 : 300, wlMax = isNir ? 1100 : 750;
        state.filterHoverWl = (u >= 0 && u <= 1) ? wlMin + u * (wlMax - wlMin) : null;
        renderFilterPlot();
      });
      dom.filterCanvas.addEventListener('mouseleave', () => {
        state.filterHoverWl = null;
        renderFilterPlot();
      });
    }

    const bindToggle = (el, key) => {
      if (!el) return;
      el.checked = state[key];
      el.addEventListener('change', () => {
        state[key] = Boolean(el.checked);
        sync3DScene({ swapMesh: false });
      });
    };
    bindToggle(dom.chkRays, 'showRays');
    bindToggle(dom.chkMiss, 'showMissRays');
    bindToggle(dom.chkIrr, 'showIrradiance');
    bindToggle(dom.chkKo, 'showKeepout');
    bindToggle(dom.chkHs, 'showHeatsinks');
    dom.chkSmooth?.addEventListener('change', () => setSmooth(dom.chkSmooth.checked));
    dom.chkSmoothQuick?.addEventListener('change', () => setSmooth(dom.chkSmoothQuick.checked));
    $('btn-open-thermal')?.addEventListener('click', () => switchTab?.('thermal'));

    for (const btn of dom.studyBandBtns) {
      btn.addEventListener('click', () => {
        state.band = btn.dataset.studyBand === 'nir' ? 'nir' : 'uv';
        for (const b of dom.studyBandBtns) {
          const on = b.dataset.studyBand === state.band;
          b.classList.toggle('is-active', on);
          b.setAttribute('aria-pressed', String(on));
        }
        renderStudyTab();
        sync3DScene();
        applyFilter3D();
        getSceneView?.()?.setFocusBand?.(state.band);
        jumpCameraPreset?.($('btn-lab-end')?.classList.contains('is-active') ? 'labEnd' : 'led');
      });
    }
  }

  async function init() {
    wireEvents();
    const candidates = ['./config/led_optics_profiles.json', '../config/led_optics_profiles.json', '/config/led_optics_profiles.json'];
    for (const url of candidates) {
      try {
        const res = await fetch(url, { cache: 'no-store' });
        if (!res.ok) continue;
        state.data = await res.json();
        state.presetId = state.data.default_preset || 'side_ellipse_sheet';
        configDir = url.slice(0, url.lastIndexOf('/') + 1);
        state.ledChoiceId = 'nichia_20w';
        sourceData.set(state.ledChoiceId, state.data);
        setUvSpectrum(state.ledChoiceId);
        if (uvHead) {
          state.filter = false;
          if ($('chk-exc-filter')) $('chk-exc-filter').checked = false;
          if ($('lab-filter-fold')) $('lab-filter-fold').hidden = true;
          uvHead.subscribe(what => {
            if (what === 'result' || what === 'optic' || what === 'error') {
              renderStudyTab();
              if (what !== 'error') sync3DScene();
            } else if (what === 'busy' && state.band === 'uv' && !uvHead.state.result) renderStudyTab();
          });
        }
        populateDropdowns();
        renderStudyTab();
        applyFilter3D();
        await sync3DScene({ swapMesh: false });
        return true;
      } catch { /* try next candidate */ }
    }
    return false;
  }

  return {
    init,
    leaveAdvanced() { if (state.drawer === 'dims') openDrawer('optics'); },
    onSceneReady() {
      applyFilter3D();
      sync3DScene({ swapMesh: state.presetId !== state.loadedGlbId });
    },
    onEnterLab() {
      getSceneView?.()?.setFocusBand?.(state.band);
      renderStudyTab();
      sync3DScene({ swapMesh: state.presetId !== state.loadedGlbId });
    },
    onLeaveLab() {},
    onBeltWidthChange() {
      renderStudyTab();
      sync3DScene({ swapMesh: false });
    },
    getCyclesExtras(isRaytracedWindow = false) {
      const p = uvHead ? nirPreset() : getPreset();
      return {
        uv_source: uvHead ? 'nichia_nvsu233b' : state.ledChoiceId,
        uv_head: uvHead ? uvHead.params() : null,
        led_optics: p && p.camera_view === 'clear' ? p.id : 'side_ellipse_sheet',
        show_rays: isRaytracedWindow && state.showRays && !state.smooth && getChoice()?.P_el_W > 0,
        show_irradiance: isRaytracedWindow ? state.showIrradiance && getChoice()?.P_el_W > 0 : false,
        show_heatsinks: !isRaytracedWindow || state.showHeatsinks,
        lighting_lab: isRaytracedWindow, lab_band: state.band,
        ray_count: Math.min(state.rayCount, Number($('ray-value').max) || RAY_MAX), uniform_rays: state.uniformRays, show_spill: state.showMissRays,
      };
    },
    selectPreset,
    selectChoice,
    setSmooth,
    getPreset: () => getPreset(),
    getNirPreset: () => nirPreset(),
    getUvPreset: () => uvHead ? uvHead.preset() : getPreset(),
    getChoice: () => getChoice(),
    render: () => renderStudyTab(),
    sync: opts => sync3DScene(opts),
    getState: () => state,
    /** The drive power changed in the Thermal tab: light scales with it. */
    onPowerChange() {
      renderStudyTab();
      sync3DScene({ swapMesh: false });
    },
    onWindowResize(which) {
      if (which === 'filter') {
        if (state.filterWinOpen) renderFilterPlot();
      } else if (state.data && !dom.mapWin?.classList.contains('is-min')) {
        renderStudyTab({ canvasOnly: true });
      }
    },
    /** Per-optic transmission of the current filter, for the reports (null when unknown). */
    filterFor: id => state.filterRank.get(id + ':' + getBeltWidthMm() / 2 + ':' + specKey()) ?? null,
    getFilterSpec,
    rankWithFilter,
  };
}
