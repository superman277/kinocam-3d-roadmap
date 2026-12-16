/**
 * KinoCam Hyperspectral — Lighting Lab controller (LED optics, Monte Carlo rays, heat)
 *
 * Integrates Claude's uv_line_sim study, re-mounted for a 5 mm peak-to-valley
 * flour bed (mirrors trimmed 3.5 mm above the mean plane), into:
 *  - the Lighting Lab icon rail + slide-out drawer (same logic as the Instrument tab)
 *  - the shared Three.js viewport (GLB swap on UV + NIR, up to 8192 traced paths,
 *    flour-draped irradiance heatmap, smooth light-field mode, keep-out wedge)
 *  - the fixed bottom-right map window (2D irradiance map, or heat propagation)
 *  - transient heat propagation through the drawn heatsink (thermal.js)
 */
import {INFERNO_LUT, infernoSample, decodeEmap, smoothField, parseRayFile} from './shaders.js';
import {buildThermalModel, simulateThermal, steadyThermal, wallPlugEfficiency, turbo, NICHIA} from './thermal.js';
import {HEATSINKS, FAN, heatsinkById} from './heatsinks.js';
import {attachThermalView} from './thermal_view.js';

const RAY_MAX = 8192;
const DRAWER_TITLES = {optics: 'Optics', rays: 'Rays', heat: 'Heat', data: 'Data'};

function escHtml(v) {
  return String(v ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}
const fmtClock = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const sliderToRays = pos => Math.max(1, Math.round(Math.exp(pos / 1000 * Math.log(RAY_MAX))));
const raysToSlider = n => Math.round(1000 * Math.log(Math.max(1, n)) / Math.log(RAY_MAX));

export function createLedOpticsController({ getSceneView, getBeltWidthMm, switchTab, jumpCameraPreset }) {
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
    smooth: false,
    loadedGlbId: 'side_ellipse_sheet', // gantry.glb ships with side_ellipse_sheet mounted by default
    drawer: 'optics', drawerCollapsed: false,
    rayFiles: new Map(),
    heat: {on: false, t: 0, playing: false, speed: 15, powerW: 20, cooling: 'passive', ambientC: 25, scale: 'absolute',
      design: 'comb', axis: 'area', compare: null, compareKey: '', compareToken: 0,
      run: null, view: null, last: 0, raf: 0, token: 0, lastPainted: -1},
  };

  const dom = {
    tabPill: $('optics-count-pill'),
    layout: $('lab-layout'),
    railBtns: Array.from(document.querySelectorAll('.rail-btn[data-lab-drawer]')),
    drawerTitle: $('lab-drawer-title'),
    panes: {optics: $('lab-drawer-optics'), rays: $('lab-drawer-rays'), heat: $('lab-drawer-heat'), data: $('lab-drawer-data')},
    chkRays: $('chk-led-rays'),
    chkMiss: $('chk-led-miss'),
    chkIrr: $('chk-led-irr'),
    chkKo: $('chk-led-ko'),
    chkHs: $('chk-led-hs'),
    chkSmooth: $('chk-led-smooth'),
    chkSmoothQuick: $('chk-led-smooth-quick'),
    chkHeat: $('chk-heat'),
    chkHeatQuick: $('chk-heat-quick'),
    studyBandBtns: Array.from(document.querySelectorAll('[data-study-band]')),
    studySelChoice: $('study-sel-choice'),
    studyBeltBadge: $('study-belt-badge'),
    studyTitle: $('study-design-title'),
    studySummary: $('study-design-summary'),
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
    mapIrr: $('map-irr'),
    mapHeat: $('map-heat'),
    heatTime: $('heat-time'),
    heatClock: $('heat-clock'),
    heatPlay: $('btn-heat-play'),
    heatPower: $('heat-power'),
    heatPowerVal: $('heat-power-val'),
    heatHeatVal: $('heat-heat-val'),
    heatAmbient: $('heat-ambient'),
    heatTmax: $('heat-tmax'),
    heatTj: $('heat-tj'),
    heatSteady: $('heat-steady'),
    heatBar: $('heat-bar'),
    heatBarLo: $('heat-bar-lo'),
    heatBarHi: $('heat-bar-hi'),
    heatChart: $('heat-chart'),
    heatNote: $('heat-note'),
    heatFacts: $('heat-facts'),
    hsList: $('hs-list'),
    hsNote: $('hs-note'),
    hsScatter: $('hs-scatter'),
    hsEffSub: $('hs-eff-sub'),
    fanFacts: $('fan-facts'),
  };

  function getPreset(id = state.presetId) {
    return state.data?.presets?.find((p) => p.id === id) || state.data?.presets?.[0] || null;
  }

  function getChoice(id = state.ledChoiceId) {
    return state.data?.led_choices?.find((c) => c.id === id) || state.data?.led_choices?.[0] || null;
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
    if (name === 'heat') { ensureComparison(); setTimeout(drawScatter, 220); }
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
      try {
        state.loadedGlbId = null;
        const source = preset.id === state.data.default_preset ? null : preset.glb;
        const lift = (preset.geometry?.mount_lift_mm ?? 0) - (getPreset(state.data.default_preset)?.geometry?.mount_lift_mm ?? 0);
        const swapped = await Promise.all(['UV', 'NIR'].map(band => view.swapLEDBar(band, source, {liftMm: lift})));
        if (!swapped.every(Boolean) || preset.id !== state.presetId) return;
        state.loadedGlbId = preset.id;
        applyHeatsink();
        if (state.heat.on) attachHeat();
      } catch (err) {
        if (state.presetId !== preset.id) return;
        $('lab-plane').textContent = 'Optical model unavailable · ' + (err?.message || preset.short);
        view.setLedOpticsOverlay?.({showRays: false, showIrradiance: false});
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
      const maximum = Math.max(1, Math.min(RAY_MAX, available(source?.hit) + (state.showMissRays ? available(source?.miss) : 0)));
      const count = Math.min(state.rayCount, maximum);
      const heatOn = state.heat.on;
      const displayed = view.setLedOpticsOverlay({
        preset, band, rayCount: count, uniformRays: state.uniformRays,
        raySet: full || null,
        smooth: state.smooth,
        showRays: state.showRays && !heatOn,
        showMissRays: state.showMissRays,
        showIrradiance: state.showIrradiance && !heatOn,
        showKeepout: state.showKeepout,
        beltWidthMm: getBeltWidthMm(),
      });
      const field = $('ray-value'), slider = $('ray-count');
      field.max = String(maximum);
      field.value = String(displayed || count);
      slider.value = String(raysToSlider(count));
      slider.style.setProperty('--fill', (Number(slider.value) / 10) + '%');
      slider.title = 'Up to ' + maximum.toLocaleString('en-US') + ' recorded paths for this selection';
      for (const chip of document.querySelectorAll('[data-ray-count]'))
        chip.classList.toggle('is-active', Number(chip.dataset.rayCount) === count);
      slider.disabled = $('ray-uniform').disabled = field.disabled = !state.showRays;
      $('ray-source').textContent = full
        ? (full.hit.length + full.miss.length).toLocaleString('en-US') + ' recorded'
        : 'loading…';
      $('ray-key').hidden = !state.showRays || heatOn;
      $('lab-spill').hidden = !state.showMissRays;
      $('lab-target').textContent = band.toUpperCase() + ' · target';
      $('lab-target').style.setProperty('--ray-color', band === 'uv' ? '#ad99ff' : '#ff7765');
      if (!full && pending) pending.then(r => { if (r && preset.id === state.presetId && band === state.band) sync3DScene(); });
    }

    applyHeatsink();
    if (view.setHeatsinksVisible) {
      view.setHeatsinksVisible(state.showHeatsinks || state.heat.on);
    }
  }

  /** Fit the selected heatsink form (and fans) to both heads. Memoised in the view. */
  function applyHeatsink() {
    const view = getSceneView?.(), preset = getPreset();
    if (!view?.setHeatsinkDesign || !preset?.thermal_model) return;
    view.setHeatsinkDesign({design: heatsinkById(state.heat.design), tm: preset.thermal_model,
      cooling: state.heat.cooling, liftMm: preset.geometry?.mount_lift_mm ?? 0});
  }

  function renderHeatmapCanvas(preset, m, beltMm) {
    const canvas = dom.studyCanvas;
    if (!canvas || !preset?.emap?.data) return;
    const e = state.band === 'nir' && preset.emap_nir ? preset.emap_nir : preset.emap;
    const nx = e.nx, ny = e.ny;
    let v = decodeEmap(e);
    if (state.smooth) v = smoothField(v, nx, ny, 1.1);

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
      const peakVal = (e.vmax_W_cm2 || m?.E_peak_W_cm2 || 0) * (m?.scale ?? 1.0);
      dom.studyLegendMax.textContent = `${peakVal.toFixed(2)} W/cm²`;
    }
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
    const rows = state.data.presets.map((p) => {
      const m = p.camera_view === 'clear' ? computeEffectiveMetrics(p, choice, state.band, beltMm) : null;
      return { p, P: m ? m.P_target_W : 0, eta: m ? m.eta : 0 };
    }).sort((a, b) => b.P - a.P);
    const maxP = Math.max(.001, ...rows.map(r => r.P));
    dom.studyCompare.innerHTML = rows.map(({ p, P, eta }) => {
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
          <span class="study-bar-val">${blocked ? '—' : P.toFixed(2) + ' W <small>(' + (eta * 100).toFixed(0) + '%)</small>'}</span>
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

  function renderStudyTab() {
    if (!state.data) return;
    const preset = getPreset();
    const choice = getChoice();
    const beltMm = getBeltWidthMm();
    const m = computeEffectiveMetrics(preset, choice, state.band, beltMm);
    if (!preset || !choice || !m) return;
    const tr = state.data.trace || {};
    const g = preset.geometry;
    $('lab-plane').textContent = `Lowest part ${g.clearance_mm.toFixed(2)} mm above the mean flour · flour ±${((tr.flour_pv_mm ?? 5) / 2).toFixed(1)} mm` +
      (g.mount_lift_mm > .01 ? ` · head raised ${g.mount_lift_mm.toFixed(2)} mm` : ` · mirrors trimmed at ${(g.mirror_trim_z_mm ?? 3.5).toFixed(1)} mm`) +
      (tr.n_per_band ? ` · ${(tr.n_per_band / 1e6).toFixed(2)} M rays per band` : '');
    if (dom.studyBeltBadge) dom.studyBeltBadge.textContent = `Belt ${beltMm} × 4 mm`;
    if (dom.studyTitle) dom.studyTitle.textContent = preset.label || preset.short;
    if (dom.studySummary) dom.studySummary.textContent = `${state.band === 'nir' ? 'NIR 980 nm' : 'UV 365 nm'} · ${choice.short}`;
    if (dom.mapSub && !state.heat.on) dom.mapSub.textContent = `${preset.short} · ${state.band.toUpperCase()}`;
    if (dom.studyKpis) {
      const ko = g.keepout;
      dom.studyKpis.innerHTML = `
        <div class="lab-kpi"><span class="lab-kpi__lbl">Target Power</span><strong class="lab-kpi__val ${m.rejected ? 'is-bad' : ''}">${m.P_target_W.toFixed(2)} W</strong></div>
        <div class="lab-kpi"><span class="lab-kpi__lbl">Irradiance</span><strong class="lab-kpi__val">${m.E_mean_W_cm2.toFixed(2)} W/cm²</strong></div>
        <div class="lab-kpi"><span class="lab-kpi__lbl">Uniformity</span><strong class="lab-kpi__val">${(m.U_minmax * 100).toFixed(1)}%</strong></div>
        <div class="lab-kpi"><span class="lab-kpi__lbl">Cam Margin</span><strong class="lab-kpi__val ${ko.camera_clear ? 'is-ok' : 'is-bad'}">${ko.camera_clear ? '+' + ko.min_margin_to_16mm_f4_cone_mm.toFixed(1) + ' mm' : 'BLOCKED'}</strong></div>`;
    }
    renderHeatmapCanvas(preset, m, beltMm);
    const stroke = state.band === 'nir' ? '#ef4444' : '#8b5cf6';
    renderProfileSvg(dom.studyAlongSvg, m.along_y_mm, m.along_E_W_cm2, {targetMin: -beltMm / 2, targetMax: beltMm / 2, color: stroke});
    renderProfileSvg(dom.studyAcrossSvg, m.across_x_mm, m.across_E_W_cm2, {targetMin: -2, targetMax: 2, color: stroke});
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
    if (state.heat.on) renderHeatFacts();
  }

  function populateDropdowns() {
    if (!state.data) return;
    const sel = dom.studySelChoice;
    if (sel) {
      sel.innerHTML = '';
      for (const c of state.data.led_choices) {
        const opt = document.createElement('option');
        opt.value = c.id;
        opt.textContent = c.id === 'nichia_20w' ? 'Nichia · 20 W per head (1 T-Light)' : c.id === 'nichia_40w' ? 'Study only · 40 W per head' : c.short;
        opt.disabled = Boolean(c.rejected);
        sel.appendChild(opt);
      }
      sel.value = state.ledChoiceId;
    }
    if (dom.tabPill) dom.tabPill.textContent = String(state.data.presets.length);
  }

  async function selectPreset(id) {
    const p = getPreset(id);
    if (!p || p.camera_view !== 'clear') return;
    state.presetId = p.id;
    renderStudyTab();
    if (state.heat.on) state.heat.run = null;
    await sync3DScene({ swapMesh: true });
    if (state.drawer === 'heat' || state.heat.on) ensureComparison();
  }

  function selectChoice(id) {
    const c = getChoice(id);
    if (!c) return;
    state.ledChoiceId = c.id;
    if (dom.studySelChoice) dom.studySelChoice.value = c.id;
    if (Number.isFinite(c.P_el_W) && !c.rejected) setHeatPower(Math.min(40, c.P_el_W), false);
    renderStudyTab();
    if (state.heat.on) resimulate();
  }

  function setSmooth(on) {
    state.smooth = Boolean(on);
    if (dom.chkSmooth) dom.chkSmooth.checked = state.smooth;
    if (dom.chkSmoothQuick) dom.chkSmoothQuick.checked = state.smooth;
    renderStudyTab();
    sync3DScene();
  }

  /* ------------------------------------------------------------------
     Heat propagation
     ------------------------------------------------------------------ */
  const heatGradient = () => 'linear-gradient(90deg,' + Array.from({length: 11}, (_, i) => {
    const [r, g, b] = turbo(i / 10);
    return `rgb(${Math.round(255 * r)},${Math.round(255 * g)},${Math.round(255 * b)})`;
  }).join(',') + ')';

  function headHeatW() {
    const p = state.heat.powerW;
    return state.band === 'nir' ? p * (1 - .42) : p * (1 - wallPlugEfficiency(p));
  }

  function setHeatPower(w, rerun = true) {
    state.heat.powerW = Math.max(0, Math.min(40, Math.round(w)));
    if (dom.heatPower) {
      dom.heatPower.value = String(state.heat.powerW);
      dom.heatPower.style.setProperty('--fill', (100 * state.heat.powerW / 40) + '%');
    }
    if (dom.heatPowerVal) dom.heatPowerVal.textContent = `${state.heat.powerW} W`;
    if (dom.heatHeatVal) dom.heatHeatVal.textContent = `${headHeatW().toFixed(1)} W (${state.band.toUpperCase()} rows)`;
    if (rerun && state.heat.on) resimulate();
    if (rerun) { clearTimeout(compareTimer); compareTimer = setTimeout(() => ensureComparison(), 160); }
  }
  let compareTimer = 0;

  function attachHeat() {
    const view = getSceneView?.();
    const preset = getPreset();
    if (!view?.getLedHardware || !preset?.thermal_model) return false;
    state.heat.view?.detach();
    state.heat.view = null;
    try {
      const model = state.heat.model = buildThermalModel(preset.thermal_model, heatsinkById(state.heat.design));
      // thermal_model.F1 is in the flour frame; the GLB vertices are in the
      // optic frame, which excludes this design's lift.
      const lift = preset.geometry?.mount_lift_mm ?? 0;
      state.heat.view = attachThermalView(view, state.band === 'nir' ? 'NIR' : 'UV', model, lift);
    } catch (err) {
      console.warn('KinoCam: heat view unavailable', err);
      return false;
    }
    if (!state.heat.run || state.heat.run.model !== state.heat.model) resimulate(true);
    else paintHeat(true);
    return true;
  }

  let resimTimer = 0;
  function resimulate(now = false) {
    clearTimeout(resimTimer);
    const go = () => {
      const model = state.heat.model;
      if (!model) return;
      const token = ++state.heat.token;
      if (dom.heatNote) dom.heatNote.textContent = 'Solving the transient conduction…';
      // Yield one frame so the note paints before the ~0.5 s solve.
      requestAnimationFrame(() => setTimeout(() => {
        if (token !== state.heat.token || !state.heat.on) return;
        state.heat.run = simulateThermal(model, {heatW: headHeatW(), cooling: state.heat.cooling,
          ambientC: state.heat.ambientC, tEnd: 3600, dt: 1, saveEvery: 5});
        ensureComparison();
        renderHeatFacts();
        paintHeat(true);
      }, 0));
    };
    if (now) go(); else resimTimer = setTimeout(go, 140);
  }

  function heatRange(run) {
    const hi = Math.max(run.ambientC + 10, Math.ceil(Math.max(run.steadyMax, run.tmax.at(-1)) / 5) * 5);
    return [Math.floor(run.ambientC / 5) * 5, hi];
  }

  function paintHeat(force = false) {
    const run = state.heat.run, hv = state.heat.view;
    if (!run) return;
    const t = state.heat.t;
    if (!force && Math.abs(t - state.heat.lastPainted) < .25) return;
    state.heat.lastPainted = t;
    const s = run.sample(t);
    let [lo, hi] = heatRange(run);
    if (state.heat.scale === 'gradient') {
      // Coolest to hottest point at this instant: shows the spread from the
      // LED board through the base into the fins, even once the sink is warm.
      let a = Infinity, b = -Infinity;
      const solid = run.model.solid;
      s.field.forEach((v, n) => { if (solid[n]) { if (v < a) a = v; if (v > b) b = v; } });
      lo = Math.floor(a * 10) / 10; hi = Math.max(lo + .2, Math.ceil(b * 10) / 10);
    }
    if (hv) { hv.setRange(lo, hi); hv.update(s.field); }
    dom.heatTime.value = String(Math.round(t));
    dom.heatTime.style.setProperty('--fill', (100 * t / 3600) + '%');
    dom.heatClock.textContent = 't = ' + fmtClock(t);
    const cls = v => v >= NICHIA.tj_max ? 'is-bad' : v >= NICHIA.tj_rated ? 'is-warn' : '';
    dom.heatTmax.textContent = s.tmax.toFixed(1) + ' °C';
    dom.heatTj.textContent = s.tj.toFixed(1) + ' °C';
    dom.heatTj.className = cls(s.tj);
    dom.heatSteady.textContent = run.steadyTj.toFixed(0) + ' °C';
    dom.heatSteady.className = cls(run.steadyTj);
    dom.heatBar.style.background = heatGradient();
    const dec = hi - lo < 10 ? 1 : 0;
    dom.heatBarLo.textContent = lo.toFixed(dec) + ' °C';
    dom.heatBarHi.textContent = hi.toFixed(dec) + ' °C';
    if (dom.mapSub) dom.mapSub.textContent = `${heatsinkById(state.heat.design).short} · ${state.heat.powerW} W · ${state.heat.cooling === 'fan' ? 'fans' : 'passive'} · t ${fmtClock(t)}`;
    drawHeatChart(run, t, heatRange(run)[0]);
  }

  function drawHeatChart(run, t, lo) {
    const c = dom.heatChart;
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
    const T0 = run.times[run.times.length - 1];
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
    for (const m of [0, 15, 30, 45, 60]) ctx.fillText(m + ' min', sx(m * 60), H - 5);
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
    line(run.tsink, 'rgba(160,170,190,.75)', 1.2);
    line(run.tmax, '#f4f4f6', 1.4);
    line(run.tj, '#ff7a45', 1.8);
    ctx.strokeStyle = 'rgba(255,255,255,.55)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(sx(t), padT); ctx.lineTo(sx(t), H - padB); ctx.stroke();
    const s = run.sample(t);
    for (const [v, col] of [[s.tj, '#ff7a45'], [s.tmax, '#f4f4f6']]) {
      ctx.fillStyle = col; ctx.beginPath(); ctx.arc(sx(t), sy(v), 2.6, 0, Math.PI * 2); ctx.fill();
    }
    // Legend in the lower right, clear of the curves once they have risen.
    const ly = H - padB - 8;
    ctx.textAlign = 'right';
    ctx.fillStyle = 'rgba(160,170,190,.9)'; ctx.fillText('fins mean', W - padR - 4, ly);
    ctx.fillStyle = '#f4f4f6'; ctx.fillText('T max', W - padR - 66, ly);
    ctx.fillStyle = '#ff7a45'; ctx.fillText('Tj', W - padR - 108, ly);
  }

  /* ---------------- heatsink forms: comparison, metrics, chart ---------------- */
  const tjClass = v => v >= NICHIA.tj_max ? 'is-bad' : v >= NICHIA.tj_rated ? 'is-warn' : 'is-ok';
  const tjColor = v => v >= NICHIA.tj_max ? '#ef4444' : v >= NICHIA.tj_rated ? '#f59e0b' : '#34d399';

  /** Steady state of every form, passive and with fans, at the current power. */
  function ensureComparison(force = false) {
    const preset = getPreset();
    if (!preset?.thermal_model) return;
    const key = [preset.id, state.band, state.heat.powerW, state.heat.ambientC].join('|');
    if (!force && state.heat.compareKey === key && state.heat.compare) return;
    state.heat.compareKey = key;
    const token = ++state.heat.compareToken, rows = [];
    const opts = {heatW: headHeatW(), ambientC: state.heat.ambientC};
    let k = 0;
    const next = () => {
      if (token !== state.heat.compareToken) return;
      if (k >= HEATSINKS.length) { state.heat.compare = rows; renderHeatsinkPanel(); return; }
      const hs = HEATSINKS[k++], model = buildThermalModel(preset.thermal_model, hs);
      rows.push({hs, model, passive: steadyThermal(model, {...opts, cooling: 'passive'}),
        fan: steadyThermal(model, {...opts, cooling: 'fan'})});
      setTimeout(next, 0);          // one form per task keeps the page responsive
    };
    setTimeout(next, 0);
  }

  function selectedRow() {
    return state.heat.compare?.find(r => r.hs.id === state.heat.design) || null;
  }

  function renderHeatsinkPanel() {
    renderHeatsinkList();
    renderHeatFacts();
    drawScatter();
  }

  function renderHeatsinkList() {
    const rows = state.heat.compare, el = dom.hsList;
    const hs = heatsinkById(state.heat.design);
    if (dom.hsNote) dom.hsNote.textContent = hs.label + ' — ' + hs.note;
    if (!el) return;
    if (!rows) { el.innerHTML = '<span class="mono-muted">Solving the six forms…</span>'; return; }
    const key = state.heat.cooling === 'fan' ? 'fan' : 'passive';
    const sorted = rows.slice().sort((a, b) => a[key].tj - b[key].tj);
    const best = Math.max(...rows.map(r => 1 / r[key].rSink));
    el.innerHTML = sorted.map(r => {
      const st = r[key], active = r.hs.id === state.heat.design;
      const pct = Math.max(3, 100 * (1 / st.rSink) / best);
      const tag = r.hs.glb ? '<span class="study-tag study-tag--cat">Drawn</span>' : '';
      return `<button type="button" role="option" aria-selected="${active}" class="study-bar-row ${active ? 'is-active' : ''}"
          data-pick-heatsink="${r.hs.id}" style="--hs-col:${tjColor(st.tj)}" title="${escHtml(r.hs.label)} · R ${st.rSink.toFixed(2)} K/W per head">
        <span class="study-bar-name">${escHtml(r.hs.short)} ${tag}</span>
        <span class="study-bar-track"><span class="study-bar-fill" style="width:${pct.toFixed(1)}%"></span></span>
        <span class="study-bar-val ${tjClass(st.tj)}">${st.tj.toFixed(0)} °C <small>${st.rSink.toFixed(1)} K/W</small></span>
      </button>`;
    }).join('');
  }

  function renderHeatFacts() {
    const row = selectedRow();
    if (!dom.heatFacts) return;
    if (!row) { dom.heatFacts.innerHTML = '<span>Solving…</span><strong></strong>'; return; }
    const fan = state.heat.cooling === 'fan';
    const run = state.heat.run && state.heat.run.model.hs.id === row.hs.id && state.heat.run.cooling === state.heat.cooling ? state.heat.run : null;
    const st = run ? run.steadyInfo : row[fan ? 'fan' : 'passive'], m = row.model;
    const area = m.area_m2, massG = m.mass_kg * 1000, vol = m.volume_cm3;
    const G = 1 / st.rSink;                                   // W/K per head
    const derate = 100 * -0.0028 * (st.tj - 25);
    const t95 = run?.t95 ?? st.t95Estimate;
    const bad = st.tj >= NICHIA.tj_max, warn = st.tj >= NICHIA.tj_rated;
    if (dom.hsEffSub) dom.hsEffSub.textContent = `${state.heat.powerW} W · ${fan ? 'fans' : 'passive'}`;
    dom.heatFacts.innerHTML = `
      <span>Steady T<sub>j</sub> / sink max</span><strong class="${tjClass(st.tj)}">${st.tj.toFixed(0)} / ${st.tmax.toFixed(0)} °C</strong>
      <span>R sink→air · R junction→air</span><strong>${st.rSink.toFixed(2)} · ${st.rJA.toFixed(2)} K/W</strong>
      <span>Surface · mass · volume (2 rows)</span><strong>${(area * 1e4).toFixed(0)} cm² · ${massG.toFixed(0)} g · ${vol.toFixed(0)} cm³</strong>
      <span title="Heat removed per kelvin and per m² of surface: how well the surface is used">Surface efficiency 1/(R·A)</span><strong>${(G / area).toFixed(1)} W/m²K</strong>
      <span title="Conductance per 100 g of aluminium">Mass efficiency</span><strong>${(G / massG * 100).toFixed(2)} W/K per 100 g</strong>
      <span title="Conductance per 100 cm³ of envelope">Volume efficiency</span><strong>${(G / vol * 100).toFixed(2)} W/K per 100 cm³</strong>
      <span>Fin efficiency</span><strong>${(100 * st.finEfficiency).toFixed(0)} %</strong>
      <span>h fins / open faces</span><strong>${st.h.channel.toFixed(1)} / ${st.h.open.toFixed(1)} W/m²K</strong>
      <span>95 % warm-up</span><strong>${run ? '' : '≈ '}${t95 ? fmtClock(t95) : '> 60:00'} min</strong>
      <span>UV flux at steady T<sub>j</sub></span><strong>${derate.toFixed(0)} %</strong>
      <p>${bad ? 'Above the NVSU233B 130 °C junction limit at this power. ' : warn ? 'Above 85 °C: faster LED ageing and drift. ' : 'Within the LED rating. '}
      ${fan ? 'Fans pull air through the fins and exhaust it upwards, away from the flour.' : 'Zero airflow over the flour.'}</p>`;
    if (dom.fanFacts) {
      dom.fanFacts.hidden = !fan;
      const f = st.fan;
      if (fan && f) dom.fanFacts.innerHTML = `
        <span>Fans</span><strong>${FAN.per_row * 2} × ${FAN.size_mm} mm per head</strong>
        <span>Airflow per row</span><strong>${(f.Q * 60000).toFixed(0)} L/min · ${(f.Q * 3600).toFixed(1)} m³/h</strong>
        <span>Between the fins</span><strong>${f.V.toFixed(2)} m/s · Δp ${f.dp.toFixed(1)} Pa · Re ${f.re.toFixed(0)}</strong>
        <span>Fan power per head</span><strong>${(f.power_w * 2).toFixed(1)} W</strong>`;
    }
    if (dom.heatNote && state.heat.on) {
      dom.heatNote.className = 'heat-note' + (bad ? ' is-bad' : '');
      dom.heatNote.textContent = `${row.hs.short} · ${headHeatW().toFixed(1)} W of heat into the ${state.band.toUpperCase()} head · ` +
        `${fan ? 'ducted fans' : 'natural convection + radiation'} · ambient ${state.heat.ambientC} °C. ` +
        (bad ? 'Junction exceeds 130 °C.' : `Junction settles at ${st.tj.toFixed(0)} °C.`);
    }
  }

  /** Steady junction temperature against surface, mass or volume, all forms. */
  function drawScatter() {
    const c = dom.hsScatter, rows = state.heat.compare;
    if (!c || !rows) return;
    const rect = c.getBoundingClientRect();
    if (rect.width < 10) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1), W = Math.round(rect.width), H = Math.round(rect.height);
    c.width = W * dpr; c.height = H * dpr;
    const ctx = c.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const axis = state.heat.axis;
    const xOf = r => axis === 'mass' ? r.model.mass_kg * 1000 : axis === 'volume' ? r.model.volume_cm3 : r.model.area_m2 * 1e4;
    const unit = axis === 'mass' ? 'g' : axis === 'volume' ? 'cm³' : 'cm²';
    const xs = rows.map(xOf), ys = rows.flatMap(r => [r.passive.tj, r.fan.tj]);
    const padL = 34, padR = 10, padT = 10, padB = 22;
    const x0 = 0, x1 = Math.max(...xs) * 1.12;
    const y0 = Math.floor(state.heat.ambientC / 10) * 10, y1 = Math.max(140, Math.ceil(Math.max(...ys) / 10) * 10 + 10);
    const sx = x => padL + (W - padL - padR) * (x - x0) / (x1 - x0);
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
      const x = sx(xOf(r)), yp = sy(r.passive.tj), yf = sy(r.fan.tj), sel = r.hs.id === state.heat.design;
      ctx.strokeStyle = sel ? 'rgba(224,70,34,.8)' : 'rgba(150,160,180,.35)'; ctx.lineWidth = sel ? 1.6 : 1;
      ctx.beginPath(); ctx.moveTo(x, yp); ctx.lineTo(x, yf); ctx.stroke();
      ctx.fillStyle = sel ? '#e04622' : '#c9ccd6';
      ctx.beginPath(); ctx.arc(x, yp, sel ? 4.2 : 3.2, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = sel ? '#e04622' : '#8fe3ff'; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.arc(x, yf, sel ? 4 : 3.2, 0, Math.PI * 2); ctx.stroke();
      // Label beside the passive point: first free slot among right, left,
      // above and below that stays inside the plot and clears other labels.
      ctx.font = (sel ? '600 ' : '') + '10px "Inter","Segoe UI",sans-serif';
      const tw = ctx.measureText(r.hs.short).width, th = 11;
      const slots = [[x + 6, yp - th / 2], [x - 6 - tw, yp - th / 2], [x - tw / 2, yp - 7 - th],
        [x - tw / 2, yp + 6], [x + 6, yp - th * 1.6], [x - 6 - tw, yp - th * 1.6], [x + 6, yp + th * .6], [x - 6 - tw, yp + th * .6]];
      const free = ([lx, ly]) => lx >= padL + 1 && lx + tw <= W - padR && ly >= padT && ly + th <= H - padB &&
        !placed.some(q => lx < q[0] + q[2] + 2 && lx + tw + 2 > q[0] && ly < q[1] + q[3] && ly + th > q[1]);
      const [lx, ly] = slots.find(free) || slots[0];
      placed.push([lx, ly, tw, th]);
      ctx.fillStyle = sel ? '#f4f4f6' : '#a6aab6';
      ctx.textAlign = 'left';
      ctx.fillText(r.hs.short, lx, ly + th - 2);
      ctx.font = '10px "JetBrains Mono", Consolas, monospace';
    }
  }

  function selectHeatsink(id) {
    state.heat.design = heatsinkById(id).id;
    state.heat.view?.detach();
    state.heat.view = null;
    state.heat.run = null;
    applyHeatsink();
    if (state.heat.on) attachHeat();
    renderHeatsinkPanel();
  }

  function setCooling(mode) {
    state.heat.cooling = mode === 'fan' ? 'fan' : 'passive';
    for (const b of document.querySelectorAll('[data-heat-cooling]')) b.classList.toggle('is-active', b.dataset.heatCooling === state.heat.cooling);
    state.heat.view?.detach();
    state.heat.view = null;
    state.heat.run = null;
    applyHeatsink();
    if (state.heat.on) attachHeat();
    renderHeatsinkPanel();
  }

  function heatLoop(now) {
    const h = state.heat;
    if (!h.playing || !h.on) { h.raf = 0; return; }
    const dt = h.last ? Math.min(.1, (now - h.last) / 1000) : 0;
    h.last = now;
    h.t = Math.min(3600, h.t + dt * h.speed);
    paintHeat();
    if (h.t >= 3600) setPlaying(false);
    else h.raf = requestAnimationFrame(heatLoop);
  }
  function setPlaying(on) {
    const h = state.heat;
    h.playing = Boolean(on) && h.on;
    if (dom.heatPlay) dom.heatPlay.textContent = h.playing ? '❚❚ Pause' : '▶ Play';
    if (h.playing && h.t >= 3600) h.t = 0;
    if (h.playing && !h.raf) { h.last = 0; h.raf = requestAnimationFrame(heatLoop); }
  }

  function setHeatMode(on) {
    const h = state.heat;
    h.on = Boolean(on);
    if (dom.chkHeat) dom.chkHeat.checked = h.on;
    if (dom.chkHeatQuick) dom.chkHeatQuick.checked = h.on;
    document.documentElement.dataset.heat = h.on ? 'on' : 'off';
    dom.mapIrr.hidden = h.on;
    dom.mapHeat.hidden = !h.on;
    dom.mapTitle.textContent = h.on ? 'Heat Propagation' : '2D Belt Irradiance Map';
    dom.mapWin.setAttribute('aria-label', h.on ? 'Heat propagation' : '2D belt irradiance map');
    if (h.on) {
      dom.mapWin.classList.remove('is-min');
      h.t = 0;
      if (!attachHeat()) { h.on = false; setHeatMode(false); return; }
      jumpCameraPreset?.('led');
      setPlaying(true);
    } else {
      setPlaying(false);
      h.view?.detach();
      h.view = null;
      renderStudyTab();
    }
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
    dom.studySelChoice?.addEventListener('change', () => selectChoice(dom.studySelChoice.value));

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
    dom.chkHeat?.addEventListener('change', () => setHeatMode(dom.chkHeat.checked));
    dom.chkHeatQuick?.addEventListener('change', () => {
      setHeatMode(dom.chkHeatQuick.checked);
      if (state.heat.on) openDrawer('heat');
    });

    dom.heatPlay?.addEventListener('click', () => {
      if (!state.heat.on) setHeatMode(true); else setPlaying(!state.heat.playing);
    });
    $('btn-heat-reset')?.addEventListener('click', () => { state.heat.t = 0; paintHeat(true); });
    dom.heatTime?.addEventListener('input', () => {
      state.heat.t = Number(dom.heatTime.value);
      setPlaying(false);
      paintHeat(true);
    });
    for (const btn of document.querySelectorAll('[data-heat-speed]')) {
      btn.addEventListener('click', () => {
        state.heat.speed = Number(btn.dataset.heatSpeed);
        for (const b of document.querySelectorAll('[data-heat-speed]')) b.classList.toggle('is-active', b === btn);
      });
    }
    for (const btn of document.querySelectorAll('[data-heat-scale]')) {
      btn.addEventListener('click', () => {
        state.heat.scale = btn.dataset.heatScale;
        for (const b of document.querySelectorAll('[data-heat-scale]')) b.classList.toggle('is-active', b === btn);
        paintHeat(true);
      });
    }
    for (const btn of document.querySelectorAll('[data-heat-cooling]'))
      btn.addEventListener('click', () => setCooling(btn.dataset.heatCooling));
    dom.hsList?.addEventListener('click', e => {
      const btn = e.target.closest('[data-pick-heatsink]');
      if (btn) selectHeatsink(btn.dataset.pickHeatsink);
    });
    for (const btn of document.querySelectorAll('[data-hs-axis]')) {
      btn.addEventListener('click', () => {
        state.heat.axis = btn.dataset.hsAxis;
        for (const b of document.querySelectorAll('[data-hs-axis]')) b.classList.toggle('is-active', b === btn);
        drawScatter();
      });
    }
    dom.heatPower?.addEventListener('input', () => setHeatPower(Number(dom.heatPower.value)));
    dom.heatAmbient?.addEventListener('change', () => {
      const v = Number(dom.heatAmbient.value);
      if (!Number.isFinite(v)) return;
      state.heat.ambientC = Math.max(5, Math.min(50, v));
      dom.heatAmbient.value = String(state.heat.ambientC);
      if (state.heat.on) resimulate();
      ensureComparison();
    });

    for (const btn of dom.studyBandBtns) {
      btn.addEventListener('click', () => {
        state.band = btn.dataset.studyBand === 'nir' ? 'nir' : 'uv';
        for (const b of dom.studyBandBtns) {
          const on = b.dataset.studyBand === state.band;
          b.classList.toggle('is-active', on);
          b.setAttribute('aria-pressed', String(on));
        }
        renderStudyTab();
        setHeatPower(state.heat.powerW, false);
        sync3DScene();
        if (state.heat.on) { state.heat.run = null; attachHeat(); }
        ensureComparison();
        jumpCameraPreset?.('led');
        $('btn-lab-closeup').classList.add('is-active');
        $('btn-lab-overview').classList.remove('is-active');
      });
    }
  }

  async function init() {
    wireEvents();
    setHeatPower(20, false);
    const candidates = ['./config/led_optics_profiles.json', '../config/led_optics_profiles.json', '/config/led_optics_profiles.json'];
    for (const url of candidates) {
      try {
        const res = await fetch(url, { cache: 'no-store' });
        if (!res.ok) continue;
        state.data = await res.json();
        state.presetId = state.data.default_preset || 'side_ellipse_sheet';
        state.ledChoiceId = state.data.default_led_choice || 'nichia_20w';
        setHeatPower(getChoice()?.P_el_W ?? 20, false);
        populateDropdowns();
        renderReferenceTables();
        renderStudyTab();
        await sync3DScene({ swapMesh: false });
        return true;
      } catch { /* try next candidate */ }
    }
    return false;
  }

  return {
    init,
    onSceneReady() {
      sync3DScene({ swapMesh: state.presetId !== state.loadedGlbId });
    },
    onEnterLab() {
      renderStudyTab();
      sync3DScene({ swapMesh: state.presetId !== state.loadedGlbId });
      setTimeout(() => { if (state.heat.on) paintHeat(true); }, 60);
    },
    onLeaveLab() {
      if (state.heat.on) setHeatMode(false);
    },
    onBeltWidthChange() {
      renderStudyTab();
      sync3DScene({ swapMesh: false });
    },
    getCyclesExtras(isRaytracedWindow = false) {
      const p = getPreset();
      return {
        led_optics: p && p.camera_view === 'clear' ? p.id : 'side_ellipse_sheet',
        show_rays: isRaytracedWindow ? state.showRays : false,
        show_irradiance: isRaytracedWindow ? state.showIrradiance : false,
        show_heatsinks: !isRaytracedWindow || state.showHeatsinks,
        lighting_lab: isRaytracedWindow, lab_band: state.band,
        ray_count: Math.min(state.rayCount, Number($('ray-value').max) || RAY_MAX), uniform_rays: state.uniformRays, show_spill: state.showMissRays,
      };
    },
    selectPreset,
    selectChoice,
    setSmooth,
    setHeatMode,
    getState: () => state,
  };
}
