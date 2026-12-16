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
import {NIR_LONGPASS, rayTransmission, meanTransmission, acceptanceDeg, bandpassTable, getFilterSpec, setFilterSpec,
  filterLabel, specKey, alternatives, FILTER_TYPES} from './filters.js';
import {wallPlugEfficiency} from './thermal.js';

const RAY_MAX = 8192;
const DRAWER_TITLES = {optics: 'Optics', rays: 'Rays', dims: 'Dims', data: 'Data'};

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

export function createLedOpticsController({ getSceneView, getBeltWidthMm, switchTab, jumpCameraPreset, onOpticsChanged, onDrawer, getDrivePowerW }) {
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
  };

  const dom = {
    tabPill: $('optics-count-pill'),
    layout: $('lab-layout'),
    railBtns: Array.from(document.querySelectorAll('.rail-btn[data-lab-drawer]')),
    drawerTitle: $('lab-drawer-title'),
    panes: {optics: $('lab-drawer-optics'), rays: $('lab-drawer-rays'), dims: $('lab-drawer-dims'), data: $('lab-drawer-data')},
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
    studyAlongSvg: $('study-along-svg'),
    studyAcrossSvg: $('study-across-svg'),
    studyCompare: $('study-compare-bars'),
    studyKeepoutBox: $('study-keepout-box'),
    studyThermalBody: $('study-thermal-tbody'),
    studyCatalogBody: $('study-catalog-tbody'),
    studySensBody: $('study-sens-tbody'),
    mapWin: $('lab-map-window'),
    mapTitle: $('map-win-title'),
    mapSub: $('map-win-sub'),
  };

  function getPreset(id = state.presetId) {
    return state.data?.presets?.find((p) => p.id === id) || state.data?.presets?.[0] || null;
  }

  function baseChoice(id = state.ledChoiceId) {
    return state.data?.led_choices?.find((c) => c.id === id) || state.data?.led_choices?.[0] || null;
  }
  /**
   * The operating point: the drive power per head set in the Thermal tab, with
   * the same wall-plug efficiencies as the heat model (UV from the Nichia 20 W
   * and 40 W points, NIR 42 % assumed). Traces are on the 40 W basis
   * (15.24 W UV, 16.8 W NIR emitted), so 0 W gives no light at all.
   */
  function getChoice(id = state.ledChoiceId) {
    const base = baseChoice(id);
    if (!base || base.rejected || !base.id?.startsWith('nichia')) return base;
    const ref = baseChoice('nichia_40w') || base;
    const P = Math.max(0, Math.min(40, Number(getDrivePowerW?.() ?? base.P_el_W ?? 20)));
    const uv = P * wallPlugEfficiency(P), nir = P * .42;
    return {...base, id: 'nichia_' + P + 'w', P_el_W: P, uv_flux_W: uv, nir_flux_W: nir, heat_W: P - uv,
      wpe_pct: 100 * wallPlugEfficiency(P), scale_uv: uv / (ref.uv_flux_W || 15.24), scale_nir: nir / (ref.nir_flux_W || 16.8),
      label: `Nichia NVSU233B · ${P} W per head (26 LEDs)`, short: `Nichia ${P} W`};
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
    const scale = band === 'nir' ? (choice?.scale_nir ?? 1.0) : (choice?.scale_uv ?? 1.0);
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
    const key = preset.id + ':' + band;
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
    const preset = getPreset();
    if (!view || !preset) return;

    if (swapMesh && preset.glb && preset.id !== state.loadedGlbId && view.swapLEDBar) {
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
      const band = state.band, key = preset.id + ':' + band;
      const pending = loadRays(preset, band);
      const full = state.rayFiles.has(key) ? await pending : null;
      if (preset.id !== state.presetId || band !== state.band) return;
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
      const weight = state.filter && band === 'uv' && tm ? (state._weight?.key === wkey ? state._weight.fn
        : (state._weight = {key: wkey, fn: rayTransmission('led', tm)}).fn) : null;
      const m = computeEffectiveMetrics(preset, getChoice(), band, getBeltWidthMm());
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
      field.title = state.smooth ? 'Disable Envelope to show individual rays' : '';
      $('envelope-hint').hidden = !state.smooth;
      $('led-draw-label').textContent = state.smooth ? 'Beam' : 'Rays';
      dom.chkMiss.disabled = state.smooth || !state.showRays;
      slider.value = String(raysToSlider(count));
      slider.style.setProperty('--fill', (Number(slider.value) / 10) + '%');
      slider.title = 'Up to ' + maximum.toLocaleString('en-US') + ' recorded paths for this selection';
      // The envelope uses all successful paths, independent of sample controls.
      for (const chip of document.querySelectorAll('[data-ray-count]')) {
        chip.classList.toggle('is-active', !state.smooth && Number(chip.dataset.rayCount) === count);
        chip.disabled = !state.showRays || state.smooth;
      }
      slider.disabled = $('ray-uniform').disabled = field.disabled = !state.showRays || state.smooth;
      const pct = v => Math.round(100 * v / Math.max(1, uni?.length || 1)) + ' %';
      $('ray-source').textContent = !full ? 'loading…' : uni
        ? uni.length.toLocaleString('en-US') + ' emitted rays · ' + pct(inLine) + ' line · '
          + pct(uni.length - inLine - (full.lost?.length || 0)) + ' outside · ' + pct(full.lost?.length || 0) + ' lost'
          + (state.smooth ? ' · envelope' : '')
        : (full.hit.length + full.miss.length).toLocaleString('en-US') + (state.smooth ? ' recorded · envelope' : ' recorded');
      $('ray-source').title = uni ? 'An unbiased sample of the source, in emission order: N rays are the first N emitted, '
        + 'whatever they do, so the picture follows the LEDs\' real angular emission. Counts are rays, not watts '
        + '(each mirror bounce keeps only part of a ray\'s power).' : '';
      $('ray-key').hidden = !state.showRays && !(state.filter && band==='uv');
      $('lab-spill').hidden = state.smooth || !state.showMissRays || !state.showRays;
      $('lab-lost').hidden = state.smooth || !state.showMissRays || !uni || !state.showRays;
      $('lab-target').hidden = !state.showRays;
      $('lab-target').textContent = band.toUpperCase() + (state.smooth?' · envelope':' · target');
      $('lab-target').style.setProperty('--ray-color', band === 'uv' ? '#ad99ff' : '#ff7765');
      if (!full && pending) pending.then(r => { if (r && preset.id === state.presetId && band === state.band) sync3DScene(); });
      if (full && band === 'uv' && tm) updateFilterFacts(preset, full);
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
    const field = candidate?.preset === preset.id && candidate.band === state.band ? candidate : null;
    const v = field?.values ?? smoothField(decodeEmap(e), nx, ny, 1.35);

    // Horizontal = along the line (KinoCam X, 64 mm); vertical = across the
    // line, cropped to +-12 mm (the trace keeps +-24 mm), stretched x2.
    const ACROSS = 12;
    const r0 = Math.max(0, Math.floor((-ACROSS - e.x0) / (e.x1 - e.x0) * nx));
    const r1 = Math.min(nx, Math.ceil((ACROSS - e.x0) / (e.x1 - e.x0) * nx));
    const rows = r1 - r0, xa = e.x0 + r0 * (e.x1 - e.x0) / nx, xb = e.x0 + r1 * (e.x1 - e.x0) / nx;
    const W = 640, H = 240;
    canvas.width = W * 2; canvas.height = H * 2;
    const ctx = canvas.getContext('2d');
    ctx.scale(2, 2);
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

    // Dashed target box for the active belt width (40 x 4 mm or 50 x 4 mm)
    const halfL = beltMm * 0.5;
    const pxLeft = ((-halfL - e.y0) / (e.y1 - e.y0)) * W;
    const pxRight = ((halfL - e.y0) / (e.y1 - e.y0)) * W;
    const pyTop = ((-2.0 - xa) / (xb - xa)) * H;
    const pyBot = ((2.0 - xa) / (xb - xa)) * H;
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
    if (note) note.textContent = '2.08 M rays · smoothed' +
      (state.filter && state.band === 'uv' ? ' · mean filter loss' : '');
  }

  function renderProfileSvg(svg, xs, ys, { targetMin, targetMax, xUnit = 'mm', yUnit = 'W/cm²', color = '#8b5cf6' }) {
    if (!svg || !xs?.length || !ys?.length) return;
    const W = 520, H = 148;
    const padL = 42, padR = 14, padT = 14, padB = 26;
    const pw = W - padL - padR, ph = H - padT - padB;
    const xMin = xs[0], xMax = xs[xs.length - 1];
    const yMax = Math.max(0.2, ...ys) * 1.12;
    const sx = (x) => padL + ((x - xMin) / (xMax - xMin || 1)) * pw;
    const sy = (y) => padT + ph - (y / yMax) * ph;
    const pts = xs.map((x, i) => `${sx(x).toFixed(1)},${sy(ys[i]).toFixed(1)}`).join(' ');
    const area = `${sx(xs[0]).toFixed(1)},${(padT + ph).toFixed(1)} ${pts} ${sx(xs[xs.length - 1]).toFixed(1)},${(padT + ph).toFixed(1)}`;
    const tX0 = sx(targetMin), tX1 = sx(targetMax);
    const yTicks = [0, yMax * 0.5, yMax].map((v) => {
      const py = sy(v);
      return `<line x1="${padL}" y1="${py.toFixed(1)}" x2="${W - padR}" y2="${py.toFixed(1)}" stroke="rgba(255,255,255,0.08)" />
              <text x="${padL - 6}" y="${(py + 3.5).toFixed(1)}" text-anchor="end" fill="#a1a1aa" font-size="10" font-family="JetBrains Mono, Consolas, monospace">${v.toFixed(1)}</text>`;
    }).join('');
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.innerHTML = `
      <rect x="${tX0.toFixed(1)}" y="${padT}" width="${Math.max(1, tX1 - tX0).toFixed(1)}" height="${ph}" fill="rgba(224,70,34,0.10)" />
      <line x1="${tX0.toFixed(1)}" y1="${padT}" x2="${tX0.toFixed(1)}" y2="${padT + ph}" stroke="rgba(224,70,34,0.45)" stroke-dasharray="3 3" />
      <line x1="${tX1.toFixed(1)}" y1="${padT}" x2="${tX1.toFixed(1)}" y2="${padT + ph}" stroke="rgba(224,70,34,0.45)" stroke-dasharray="3 3" />
      ${yTicks}
      <polygon points="${area}" fill="${color}" fill-opacity="0.16" />
      <polyline points="${pts}" fill="none" stroke="${color}" stroke-width="1.8" />
      <text x="${padL}" y="${H - 6}" fill="#71717a" font-size="10" font-family="JetBrains Mono, Consolas, monospace">${xMin.toFixed(0)} ${xUnit}</text>
      <text x="${(padL + pw / 2).toFixed(1)}" y="${H - 6}" text-anchor="middle" fill="#a1a1aa" font-size="10" font-family="JetBrains Mono, Consolas, monospace">0 ${xUnit} (${targetMin}..+${targetMax})</text>
      <text x="${W - padR}" y="${H - 6}" text-anchor="end" fill="#71717a" font-size="10" font-family="JetBrains Mono, Consolas, monospace">+${xMax.toFixed(0)} ${xUnit}</text>
      <text x="${padL + 6}" y="${padT + 10}" fill="#a1a1aa" font-size="10" font-family="JetBrains Mono, Consolas, monospace">${yUnit}</text>
    `;
  }

  /** The single optic selector: a ranked list that also compares the designs. */
  function renderComparisonBars(beltMm) {
    if (!dom.studyCompare || !state.data) return;
    const choice = getChoice();
    const filtered = state.filter && state.band === 'uv';
    const rows = state.data.presets.map((p) => {
      const m = p.camera_view === 'clear' ? computeEffectiveMetrics(p, choice, state.band, beltMm) : null;
      const t = m ? rankT(p) : 1;
      return { p, P: m ? m.P_target_W * (t ?? 1) : 0, eta: m ? m.eta * (t ?? 1) : 0, pending: filtered && m && t == null };
    }).sort((a, b) => b.P - a.P);
    const maxP = Math.max(.001, ...rows.map(r => r.P));
    dom.studyCompare.innerHTML = rows.map(({ p, P, eta, pending }) => {
      const active = p.id === state.presetId;
      const blocked = p.camera_view !== 'clear';
      const pct = blocked ? 0 : Math.max(1, (P / maxP) * 100);
      const lift = p.geometry?.mount_lift_mm > 0.01 ? ` · +${p.geometry.mount_lift_mm.toFixed(1)} mm` : '';
      const badge = p.id === state.data.default_preset
        ? '<span class="study-tag study-tag--win">Rig</span>'
        : p.fallback_catalog
          ? '<span class="study-tag study-tag--cat">Catalog</span>'
          : blocked
            ? '<span class="study-tag study-tag--blk">Blocks Cam</span>'
            : '';
      return `
        <button type="button" role="option" aria-selected="${active}" class="study-bar-row ${active ? 'is-active' : ''} ${blocked ? 'is-blocked' : ''}"
                data-pick-preset="${escHtml(p.id)}" title="${escHtml((p.label || p.short) + (blocked ? ' — blocks the camera view' : lift ? ' — raised' + lift : ''))}"
                ${blocked ? 'disabled' : ''}>
          <span class="study-bar-name">${escHtml(p.short)} ${badge}</span>
          <span class="study-bar-track"><span class="study-bar-fill" style="width:${pct.toFixed(1)}%"></span></span>
          <span class="study-bar-val">${blocked ? '—' : (pending ? '… ' : '') + P.toFixed(2) + ' W <small>(' + (eta * 100).toFixed(0) + '%' + ')</small>'}</span>
        </button>`;
    }).join('');
    for (const btn of dom.studyCompare.querySelectorAll('[data-pick-preset]'))
      btn.addEventListener('click', () => selectPreset(btn.dataset.pickPreset));
  }

  function renderReferenceTables() {
    if (!state.data) return;
    if (dom.studyThermalBody && state.data.thermal?.cases) {
      dom.studyThermalBody.innerHTML = state.data.thermal.cases.map((c) => {
        const passive = c.case.startsWith('Passive');
        return `
          <tr>
            <td>${escHtml(c.case)} ${passive ? '<span class="study-tag study-tag--ok">Zero Airflow</span>' : '<span class="study-tag study-tag--warn">Isolated Fan</span>'}</td>
            <td>${escHtml(c.board)}</td>
            <td class="num">${c.R_sa.toFixed(2)}</td>
            <td class="num">${c.Tj.toFixed(1)} °C</td>
            <td class="num">${c.flux_vs_25C.toFixed(1)}%</td>
            <td class="num">${c.mass_g.toFixed(0)} g</td>
          </tr>`;
      }).join('');
    }
    if (dom.studyCatalogBody && state.data.catalog_parts) {
      dom.studyCatalogBody.innerHTML = state.data.catalog_parts.map((p) => `
        <tr>
          <td><a href="${escHtml(p.url)}" target="_blank" rel="noopener noreferrer">${escHtml(p.part)} ↗</a></td>
          <td>${escHtml(p.spec)}</td>
          <td class="num">${escHtml(p.price)}</td>
        </tr>`).join('');
    }
    if (dom.studySensBody && state.data.sensitivity) {
      dom.studySensBody.innerHTML = state.data.sensitivity.map((s) => `
        <tr>
          <td><code>${escHtml(s.design)}</code></td>
          <td>${escHtml(s.case)}</td>
          <td class="num">${s.P.toFixed(2)} W</td>
          <td class="num">${(s.eta * 100).toFixed(1)}%</td>
          <td class="num">${(s.U * 100).toFixed(1)}%</td>
        </tr>`).join('');
    }
  }

  /**
   * Filtered along-line uniformity: the full-trace profile (2.5 mm bins) times
   * the mean transmission of the line hits in each bin. Bins are mirrored
   * (+X/-X) and lightly smoothed against sampling noise.
   */
  function filteredUniformity(preset, hits, tm, half) {
    const m = computeEffectiveMetrics(preset, getChoice(), 'uv', getBeltWidthMm());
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
    if (un.length < 2) return null;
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
      state.filterT = {key, spec: getFilterSpec(), led: meanTransmission(hits, 'led', tm), exit: meanTransmission(hits, 'exit', tm),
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
      updateFilterFacts(current,uv || current.rays_kino_mm,true);
    }
    for (const p of state.data.presets) {
      if (p.camera_view !== 'clear' || !p.thermal_model) continue;
      const key = p.id + ':' + half + ':' + sk;
      if (state.filterRank.has(key)) continue;
      const rays = await loadRays(p, 'uv');
      if (!forExport && run !== rankRun) return;
      const hits = (rays?.hit || p.rays_kino_mm?.hit || []).filter(q => Math.abs(q[q.length - 3]) <= half);
      if (hits.length) state.filterRank.set(key, meanTransmission(hits, 'led', p.thermal_model));
      renderComparisonBars(getBeltWidthMm());
    }
    renderComparisonBars(getBeltWidthMm());
  }
  const rankT = p => state.filter && state.band === 'uv' ? state.filterRank.get(p.id + ':' + getBeltWidthMm() / 2 + ':' + specKey()) : 1;
  function applyFilter3D() {
    const p = getPreset();
    if(!p) return;
    // The plate belongs to the VIS illuminator even while inspecting NIR.
    getSceneView?.()?.setExcitationFilter?.(state.filter, {tm:p.thermal_model,liftMm:p.geometry?.mount_lift_mm ?? 0});
    const badge=$('lab-filter-badge'), spec=getFilterSpec();
    badge.hidden=!state.filter || state.band!=='uv';
    badge.textContent=spec.type==='bandpass' ? 'BP 365 / '+spec.fwhm+' nm' : FILTER_TYPES[spec.type];
  }
  function renderFilterFacts() {
    const el = $('filter-facts');
    if (!el) return;
    const f = state.filterT, preset = getPreset();
    const m = preset && computeEffectiveMetrics(preset, getChoice(), 'uv', getBeltWidthMm());
    if (state.band === 'nir') {
      el.innerHTML = `<p>The NIR head needs no excitation filter. The NIR camera takes a ${NIR_LONGPASS.label}: it blocks the 365 nm light and the flour's visible fluorescence from the UV station.</p>`;
      return;
    }
    if (!f || !m) { el.innerHTML = '<span>Waiting for the traced rays…</span><strong></strong>'; return; }
    const P = m.P_target_W, s = f.spec || getFilterSpec();
    const alt = (f.alt || []).map(a => `<span>${escHtml(FILTER_TYPES[a.type])}${a.type === s.type ? ' (selected)' : ''}</span>`
      + `<strong>${(100 * a.led).toFixed(0)} % on the LEDs · ${(P * a.led).toFixed(2)} W</strong>`).join('');
    const why = s.type === 'glass'
      ? 'Coloured glass absorbs instead of interfering: no band shift with angle, only a slightly longer path in the glass for oblique rays.'
      : 'An interference coating shifts its spectrum to shorter wavelengths when tilted. The ' + (s.type === 'shortpass'
        ? 'short-pass edge only reaches the 365 nm LED at very large angles, so most of the wide-angle light still passes.'
        : 'long-wavelength edge passes below 365 nm at oblique incidence. Half transmission occurs at approximately ' + acceptanceDeg().toFixed(0) + '°.');
    el.innerHTML = `
      <span>Filter</span><strong>${escHtml(filterLabel(s))}</strong>
      <span>At normal incidence (assumed)</span><strong>${(100 * f.normal).toFixed(0)} %</strong>
      <span>Half-transmission angle</span><strong>${acceptanceDeg().toFixed(0)}°</strong>
      <span>On the LEDs (cover window)</span><strong class="${f.led < .6 ? 'is-bad' : ''}">${(100 * f.led).toFixed(0)} % · ${(P * f.led).toFixed(2)} W in the line (−${(P * (1 - f.led)).toFixed(2)} W)</strong>
      <span>After the reflector (exit window)</span><strong>${(100 * f.exit).toFixed(0)} % · ${(P * f.exit).toFixed(2)} W in the line (−${(P * (1 - f.exit)).toFixed(2)} W)</strong>
      ${f.U != null ? `<span>Uniformity with the filter</span><strong>${(100 * f.U).toFixed(0)} % (±3 % sampling)</strong>` : ''}
      <span class="filter-facts__sub">Same optic, same ${(100 * s.t0).toFixed(0)} % at 0°</span><strong></strong>
      ${alt}
      <p>The ${(100 * s.t0).toFixed(0)} % assumed transmission holds at normal incidence only. Each traced ray is weighted at its own angle of incidence. ${why} The model uses n<sub>eff</sub> ${s.nEff}, LED 365 nm / 9 nm FWHM. Confirm with the supplier's curves versus angle.</p>
      ${s.type==='bandpass' ? `<p>Phase 2 · The half-maximum band at normal incidence runs from ${365-s.fwhm/2} to ${365+s.fwhm/2} nm. ${s.fwhm<60?'395 nm is outside this band. ':''}The power estimates apply to 365 nm only.</p>` : ''}`;
  }

  function renderStudyTab({canvasOnly = false} = {}) {
    if (!state.data) return;
    const preset = getPreset();
    const choice = getChoice();
    const beltMm = getBeltWidthMm();
    const m = computeEffectiveMetrics(preset, choice, state.band, beltMm);
    if (!preset || !choice || !m) return;
    if (canvasOnly) {
      renderHeatmapCanvas(preset,m,beltMm); renderKpis(preset,m);
      renderProfiles(m,beltMm);
      return;
    }
    const tr = state.data.trace || {};
    const g = preset.geometry;
    const glassRule = tr.glass_clearance_mm ? ` · glass ≥ ${tr.glass_clearance_mm} mm` : '';
    $('lab-plane').textContent = `Lowest part ${g.clearance_mm.toFixed(2)} mm above the mean flour · flour ±${((tr.flour_pv_mm ?? 5) / 2).toFixed(1)} mm` +
      (g.mount_lift_mm > .01 ? ` · head raised ${g.mount_lift_mm.toFixed(2)} mm${glassRule}` : ` · mirrors trimmed at ${(g.mirror_trim_z_mm ?? 3.5).toFixed(1)} mm`) +
      (tr.n_per_band ? ` · ${(tr.n_per_band / 1e6).toFixed(2)} M rays per band` : '') +
      ` · ${getChoice()?.P_el_W ?? 20} W per head (set in Thermal)` +
      (state.band === 'nir' ? ` · NIR source assumed: 26 × 980 nm LEDs in the same 3.5 mm package, 42 % wall-plug (no datasheet yet), ${(getChoice()?.nir_flux_W ?? 8.4).toFixed(1)} W optical` : '');
    if (dom.studyBeltBadge) dom.studyBeltBadge.textContent = `Belt ${beltMm} × 4 mm`;
    if (dom.studyTitle) dom.studyTitle.textContent = preset.label || preset.short;
    $('lab-rank-title').textContent = state.band==='nir'?'NIR in target':state.filter?'UV after filter':'UV in target';
    if (dom.mapSub) dom.mapSub.textContent = `${preset.short} · ${state.band.toUpperCase()}`;
    renderKpis(preset, m);
    renderFilterFacts();
    renderHeatmapCanvas(preset, m, beltMm);
    renderProfiles(m,beltMm);
    renderComparisonBars(beltMm);
    if (dom.studyKeepoutBox && state.data.camera_keepout) {
      const ck = state.data.camera_keepout;
      dom.studyKeepoutBox.innerHTML = `
        <strong>KinoCam 16 mm f/4 Keep-Out Verification:</strong> ${escHtml(ck.verdict)}
        <div class="study-ko-meta">
          <span>Keep-out slot: <code>${escHtml(ck.claude_formula)}</code></span>
          <span>16 mm f/4 cone: <code>${escHtml(ck.kinocam_16mm_f4_cone)}</code></span>
          <span>Conveyor rail top: <code>Z = ${ck.conveyor_rail_top_z_mm} mm</code></span>
        </div>`;
    }
  }

  function renderProfiles(m,beltMm) {
    const stroke = state.band === 'nir' ? '#ef4444' : '#8b5cf6';
    const t = state.band==='uv' && state.filter ? state.filterT?.led ?? 1 : 1;
    renderProfileSvg(dom.studyAlongSvg,m.along_y_mm,m.along_E_W_cm2.map(v=>v*t),{targetMin:-beltMm/2,targetMax:beltMm/2,color:stroke});
    renderProfileSvg(dom.studyAcrossSvg,m.across_x_mm,m.across_E_W_cm2.map(v=>v*t),{targetMin:-2,targetMax:2,color:stroke});
  }

  /** KPI tiles; with the excitation filter on, target power and irradiance include its loss. */
  function renderKpis(preset, m) {
    if (!dom.studyKpis) return;
    const ko = preset.geometry.keepout;
    const t = state.filter && state.band === 'uv' && state.filterT ? state.filterT.led : 1;
    const tag = t < 1 ? ` <small title="Mean transmission through the excitation filter">· T ${(100*t).toFixed(0)}%</small>` : '';
    const U = t < 1 && state.filterT?.U != null ? state.filterT.U : m.U_minmax;
    dom.studyKpis.innerHTML = `
      <div class="lab-kpi"><span class="lab-kpi__lbl">Target Power</span><strong class="lab-kpi__val ${m.rejected ? 'is-bad' : ''}">${(m.P_target_W * t).toFixed(2)} W${tag}</strong></div>
      <div class="lab-kpi"><span class="lab-kpi__lbl">Irradiance</span><strong class="lab-kpi__val">${(m.E_mean_W_cm2 * t).toFixed(2)} W/cm²</strong></div>
      <div class="lab-kpi"><span class="lab-kpi__lbl">Uniformity</span><strong class="lab-kpi__val">${m.P_target_W > 0 ? (U * 100).toFixed(1)+'%' : '—'}${t < 1 ? ' <small>(filtered)</small>' : ''}</strong></div>
      <div class="lab-kpi"><span class="lab-kpi__lbl">Cam Margin</span><strong class="lab-kpi__val ${ko.camera_clear ? 'is-ok' : 'is-bad'}">${ko.camera_clear ? '+' + ko.min_margin_to_16mm_f4_cone_mm.toFixed(1) + ' mm' : 'BLOCKED'}</strong></div>`;
  }

  function populateDropdowns() {
    if (!state.data) return;
    if (dom.tabPill) dom.tabPill.textContent = String(state.data.presets.length);
  }

  async function selectPreset(id) {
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

  function selectChoice(id) {
    const c = getChoice(id);
    if (!c) return;
    state.ledChoiceId = c.id;
    if (dom.studySelChoice) dom.studySelChoice.value = c.id;
    renderStudyTab();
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
      const min = dom.mapWin.classList.toggle('is-min');
      $('btn-map-win-min').textContent = min ? '+' : '–';
      $('btn-map-win-min').setAttribute('aria-label', min ? 'Restore map window' : 'Minimise map window');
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
    const specInputs = () => {
      const t = $('filter-type')?.value || 'bandpass';
      for (const el of document.querySelectorAll('[data-filter-only]')) el.hidden = el.dataset.filterOnly !== t;
    };
    const onSpec = () => {
      setFilterSpec({type: $('filter-type').value, t0: Number($('filter-t0').value) / 100,
        fwhm: Number($('filter-fwhm').value), spEdge: Number($('filter-edge').value)});
      const s = getFilterSpec();
      $('filter-t0').value = String(Math.round(100 * s.t0)); $('filter-fwhm').value = String(s.fwhm); $('filter-edge').value = String(s.spEdge);
      specInputs();
      state.filterT = null; state._weight = null; state.filterRank.clear();
      applyFilter3D();
      sync3DScene();
      renderStudyTab();
      rankWithFilter();
    };
    for (const id of ['filter-type', 'filter-t0', 'filter-fwhm', 'filter-edge']) $(id)?.addEventListener('change', onSpec);
    specInputs();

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
        jumpCameraPreset?.('led');
        $('btn-lab-closeup').classList.add('is-active');
        $('btn-lab-overview').classList.remove('is-active');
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
        state.ledChoiceId = state.data.default_led_choice || 'nichia_20w';
        populateDropdowns();
        renderReferenceTables();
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
    leaveAdvanced() { if (state.drawer === 'data') openDrawer('optics'); },
    onSceneReady() {
      applyFilter3D();
      sync3DScene({ swapMesh: state.presetId !== state.loadedGlbId });
    },
    onEnterLab() {
      renderStudyTab();
      sync3DScene({ swapMesh: state.presetId !== state.loadedGlbId });
    },
    onLeaveLab() {},
    onBeltWidthChange() {
      renderStudyTab();
      sync3DScene({ swapMesh: false });
    },
    getCyclesExtras(isRaytracedWindow = false) {
      const p = getPreset();
      return {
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
    getChoice: () => getChoice(),
    getState: () => state,
    /** The drive power changed in the Thermal tab: light scales with it. */
    onPowerChange() {
      renderStudyTab();
      sync3DScene({ swapMesh: false });
    },
    /** Per-optic transmission of the current filter, for the reports (null when unknown). */
    filterFor: id => state.filterRank.get(id + ':' + getBeltWidthMm() / 2 + ':' + specKey()) ?? null,
    getFilterSpec,
    rankWithFilter,
  };
}
