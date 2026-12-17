/**
 * The industrial PC: live screen and required specification.
 *
 * Screen: a canvas texture on the monitor showing what the acquisition
 * software would show. Each camera frame of the simulation adds one line of
 * the push-broom image, sampled from exactly the pattern on the belt (flour
 * or test card) under the VIS slit: N pixels across the imaged line (pitch
 * dx = line length / N) and the frame's footprint along the belt (dy: slit
 * width image + travel during the exposure, line pitch = travel per frame).
 * The monitor uses two-point quadrature on each axis of the sampling model.
 * The larger motion preview integrates the full line-spread function.
 *
 * The monitor and computer menu share the same cropped USB stream.
 */
import * as T from 'three';

const W = 1024, H = 626;                       // logical screen layout (monitor aspect ~1.64)
const SCALE = 1.6;                             // 600 * 1.6 = 960 device px -> exact 1:1 sensor pixel mapping across X
const MAX_LINES = 1600;
const MM = .001;

/** Requirements of the acquisition PC for the current settings. */
export function pcRequirements(m, pc = {}, spatialPx = m.spatial_px ?? 960) {
  const sx = spatialPx, sy = m.spectral_rows ?? pc.roi_px?.[1] ?? 1080;
  const px = sx * sy, bits = pc.bit_depth || 12, cams = 2;
  const fps = Math.min(1 / Math.max(m.period_s, 1e-6), m.cam_max_fps || 1e9);
  const design = m.readout_fps ?? pc.design_fps ?? 60;
  const rate = f => px * f * bits / 8 / 1e6;             // MB/s per camera, packed
  const perCam = rate(fps), total = perCam * cams, perCamDesign = rate(design);
  const bands = Math.round(sy / 4);                      // 4x spectral binning in software after USB transfer
  const cube = spatialPx * bands * 2 * fps * cams / 1e6; // MB/s of calibrated cube lines (uint16)
  const gflops = px * fps * cams * 30 / 1e9;             // dark, flat, smile/keystone remap, binning
  const delay = 160 / Math.max(m.speed_mm_s, 1e-6);      // s between VIS and NIR seeing the same flour
  const link = 'USB 3.0';
  return {px, bits, fps, design, perCam, total, perCamDesign, totalDesign: perCamDesign * cams, bands, cube, gflops, delay,
    // Ring buffers (2 s raw per camera) + VIS/NIR registration buffer + OS, app and GPU staging.
    link, ramMinGB: Math.max(16, Math.ceil((total * 2 + cube * Math.max(delay, 1) + 6000) / 1000 / 8) * 8),
    storageMBs: total, recordMin: 2e6 / Math.max(total, 1e-6) / 60, spatialPx, roi: [sx, sy]};
}

function flourShade(x, u, out) {
  // Same harmonics and powder scales as the 3D flour (no exact phase needed).
  const k = 2 * Math.PI / 568;
  const h = Math.sin(5 * k * u + .02 * x) + .65 * Math.sin(9 * k * u - .05 * x) + .4 * Math.sin(16 * k * u + .069 * x) + .24 * Math.sin(27 * k * u - .11 * x);
  const slope = Math.cos(5 * k * u + .02 * x) + .9 * Math.cos(9 * k * u - .05 * x) + 1.1 * Math.cos(16 * k * u + .069 * x);
  const hash = (a, b) => { const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return s - Math.floor(s); };
  const n = (hash(Math.floor(x * 2.7), Math.floor(u * 2.7)) - .5) * .12 + (hash(Math.floor(x * 8), Math.floor(u * 8)) - .5) * .07;
  const v = .8 + .05 * h + .06 * slope + n;
  out[0] = .91 * v; out[1] = .823 * v; out[2] = .68 * v;
  return out;
}

export function createPcScreen({getMetrics, getTarget, getSpatialPx}) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(W * SCALE); canvas.height = Math.round(H * SCALE);
  const ctx = canvas.getContext('2d');
  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  texture.anisotropy = 8;
  const off = document.createElement('canvas'), octx = off.getContext('2d');
  const offN = document.createElement('canvas'), octxN = offN.getContext('2d');
  let view = null, mesh = null, belt = null, pcInfo = null, spacing = 160;
  let lines = [], nirLines = [], lineN = 0, lastFrame = -1, lastDraw = 0, frames = 0, pulse = 0;
  const tmp = [0, 0, 0];

  function attach(v) {
    view = v;
    const monitor = v.scene.getObjectByName('PC_Monitor_Hypercube');
    const d = v.getConfig();
    pcInfo = d.pc_indus;
    spacing = d.station_spacing_mm;
    belt = v.getBelt?.();
    if (!monitor || mesh) return;
    const w = (pcInfo.monitor_width_mm - 13) * MM, h = (pcInfo.monitor_height_mm - 13) * MM;
    const geo = new T.PlaneGeometry(w, h);
    geo.rotateX(Math.PI / 2);                    // width along X, height along Z
    geo.rotateZ(Math.PI / 2);                    // width along Y, facing +X (the monitor front)
    mesh = new T.Mesh(geo, new T.MeshBasicMaterial({map: texture, toneMapped: false}));
    mesh.name = 'PC_Live_Screen';
    mesh.position.x = (pcInfo.monitor_depth_mm * .55 + 1.4) * MM;
    monitor.add(mesh);
    draw(getMetrics());
  }

  function sampleLine(m, travel, yStation, nir) {
    const N = getSpatialPx(), fov = m.fov_x_mm, dx = fov / N;
    const halfBelt = m.belt_width_mm / 2;
    const target = getTarget();
    const row = new Uint8ClampedArray(N * 4);
    const u0 = belt ? belt.beltCoord(yStation, travel) : yStation - travel;
    if (target?.sampleBox) {
      for (let i = 0; i < N; i++) {
        const x = -fov / 2 + (i + .5) * dx;
        if (Math.abs(x) > halfBelt) { row[4 * i + 3] = 255; continue; }
        target.sampleBox(x, u0, dx, m.dy_slit_mm, m.dy_mm, tmp);
        let r = tmp[0], g = tmp[1], b = tmp[2];
        if (nir) {
          const v = Math.min(1, .25 * r + .3 * g + .15 * b + .35 * Math.max(r, g, b));
          r = g = b = v;
        }
        row[4 * i] = 255 * r; row[4 * i + 1] = 255 * g; row[4 * i + 2] = 255 * b; row[4 * i + 3] = 255;
      }
      return row;
    }
    // Independent rectangular apertures for the slit and shutter travel (procedural flour).
    const q = 1 / Math.sqrt(12), slit = m.dy_slit_mm * q, motion = m.dy_mm * q;
    for (let i = 0; i < N; i++) {
      let r = 0, g = 0, b = 0;
      for (let sx = -1; sx <= 1; sx += 2) for (let k = 0; k < 4; k++) {
        const x = -fov / 2 + (i + .5 + sx * q) * dx;
        const u = u0 + (k & 1 ? slit : -slit) + (k & 2 ? motion : -motion);
        if (Math.abs(x) > halfBelt) continue;
        if (target) target.sample(x, u, tmp); else flourShade(x, u, tmp);
        r += tmp[0]; g += tmp[1]; b += tmp[2];
      }
      r /= 8; g /= 8; b /= 8;
      if (!nir && !target) {
        // Flour seen through the VIS camera under 365 nm: blue-white fluorescence.
        const v = (r + g + b) / 2.4;
        r = .58 * v; g = .68 * v; b = Math.min(1, 1.02 * v);
      }
      if (nir) {
        // NIR camera: monochrome reflectance at 980 nm (organic dyes go bright, carbon stays dark).
        const v = Math.min(1, .25 * r + .3 * g + .15 * b + .35 * Math.max(r, g, b));
        r = g = b = v;
      }
      row[4 * i] = 255 * r; row[4 * i + 1] = 255 * g; row[4 * i + 2] = 255 * b; row[4 * i + 3] = 255;
    }
    return row;
  }

  /** Pre-fill visible VIS & NIR strips immediately on target/parameter reset so paused screens are never blank. */
  function prefill(s) {
    if (!s || !s.fov_x_mm || !(s.step_mm > 0)) return;
    const lineH = Math.max(.25, s.step_mm * 600 / s.fov_x_mm);
    const count = Math.min(360, MAX_LINES, Math.max(1, Math.ceil(420 / lineH) + 2));
    const latest = s.slices?.length ? (s.slices[s.slices.length - 1].lead_mm + s.slices[s.slices.length - 1].trail_mm) / 2 : (s.belt_mm || 0);
    lines = []; nirLines = []; lineN = getSpatialPx();
    for (let k = 0; k < count; k++) {
      const tr = latest - k * s.step_mm;
      lines.push(sampleLine(s, tr, 0, false));
      nirLines.push(sampleLine(s, tr, spacing, true));
    }
    lastFrame = s.frame_index ?? -1;
  }

  /** Called with every simulation frame (physics snapshot). */
  function onFrame(s) {
    if (!view || !mesh) return;
    frames++;
    pulse = (pulse + 1) % 120;
    if (lineN !== getSpatialPx()) { lines = []; nirLines = []; lineN = getSpatialPx(); }
    // Sample completed exposures at their actual centres, independent of display FPS.
    if (s.frame_index < lastFrame) { lines = []; nirLines = []; lastFrame = -1; }
    for (const slice of s.slices) {
      if (slice.frame_index <= lastFrame) continue;
      const travel = (slice.lead_mm + slice.trail_mm) / 2;
      lines.unshift(sampleLine(s, travel, 0, false));
      nirLines.unshift(sampleLine(s, travel, spacing, true));
      lastFrame = slice.frame_index;
    }
    if (lines.length > MAX_LINES) { lines.length = MAX_LINES; nirLines.length = MAX_LINES; }
    const now = performance.now();
    if (now - lastDraw > 50) { lastDraw = now; draw(s); }
  }

  function blit(c, cx, list, N, count) {
    c.width = N; c.height = Math.max(1, count);
    const img = cx.createImageData(N, c.height);
    for (let j = 0; j < Math.min(count, list.length); j++) img.data.set(list[j], j * N * 4);
    cx.putImageData(img, 0, 0);
  }

  function draw(s) {
    if (!s) return;
    if (!lines.length && view && mesh) prefill(s);
    const N = getSpatialPx(), fov = s.fov_x_mm, req = pcInfo ? pcRequirements(s, pcInfo, N) : null;
    const target = getTarget();
    ctx.setTransform(SCALE, 0, 0, SCALE, 0, 0);
    ctx.fillStyle = '#0b0d12'; ctx.fillRect(0, 0, W, H);
    // Header
    ctx.fillStyle = '#121620'; ctx.fillRect(0, 0, W, 42);
    ctx.fillStyle = '#e8ebf1'; ctx.font = '600 17px "Segoe UI", sans-serif'; ctx.textBaseline = 'middle';
    ctx.fillText('KinoCam  ·  Live hyperspectral cube', 18, 21);
    ctx.fillStyle = pulse < 60 ? '#34d399' : '#1d7a59';
    ctx.beginPath(); ctx.arc(W - 156, 21, 5, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#9aa3b2'; ctx.font = '500 13px "Consolas", monospace';
    ctx.fillText(`SIMULATED  ${req ? req.fps.toFixed(0) : '–'} fps`, W - 144, 21);
    ctx.fillText(target ? 'TARGET · ' + target.id.toUpperCase() : 'FLOUR', 400, 21);
    // VIS push-broom image with exact 1:1 sensor pixel mapping across X (600 * 1.6 = 960 px), newest line on top.
    const px0 = 16, py0 = 66, pw = 600, ph = 420;
    const lineH = Math.max(.25, s.step_mm * pw / fov);  // logical px per line (physical aspect)
    const count = Math.min(lines.length, Math.ceil(ph / lineH));
    blit(off, octx, lines, N, count);
    ctx.fillStyle = '#000'; ctx.fillRect(px0, py0, pw, ph);
    ctx.imageSmoothingEnabled = lineH * SCALE < 1 || pw * SCALE < N - 0.5;
    ctx.imageSmoothingQuality = 'high';
    const rows = Math.min(count, ph / lineH);
    if (rows > 0) ctx.drawImage(off, 0, 0, N, rows, px0, py0, pw, rows * lineH);
    ctx.imageSmoothingEnabled = true;
    ctx.strokeStyle = '#2a3140'; ctx.lineWidth = 1; ctx.strokeRect(px0 + .5, py0 + .5, pw - 1, ph - 1);
    ctx.fillStyle = '#c9d1dd'; ctx.font = '600 13px "Segoe UI", sans-serif';
    ctx.fillText(s.phase===2 ? 'VIS · 4 UV · interleaved' : 'VIS · 365 nm', px0, 54);
    ctx.fillStyle = '#8b95a5'; ctx.font = '12px Consolas, monospace';
    ctx.fillText(`${count} lines  ·  Δx ${(fov / N * 1000).toFixed(0)} µm  ·  Δy ${(s.step_mm * 1000).toFixed(0)} µm`, px0 + 310, 54);
    // 10 mm scale bar and pixel inset
    const bar = 10 * pw / fov;
    ctx.fillStyle = 'rgba(0,0,0,.55)'; ctx.fillRect(px0 + 8, py0 + ph - 30, bar + 16, 22);
    ctx.fillStyle = '#f4f4f6'; ctx.fillRect(px0 + 16, py0 + ph - 14, bar, 3);
    ctx.font = '11px Consolas, monospace'; ctx.fillText('10 mm', px0 + 16, py0 + ph - 22);
    // Right column: NIR strip, spectrum, data rates
    const rx = 636, rw = 372;
    ctx.fillStyle = '#c9d1dd'; ctx.font = '600 13px "Segoe UI", sans-serif';
    ctx.fillText('NIR 980 nm  ·  160 mm downstream', rx, 54);
    const nh = 120, nCount = Math.min(nirLines.length, Math.ceil(nh / (lineH * rw / pw)));
    blit(offN, octxN, nirLines, N, nCount);
    ctx.fillStyle = '#000'; ctx.fillRect(rx, py0, rw, nh);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    const nirH = lineH * rw / pw, nRows = Math.min(nCount, nh / nirH);
    if (nRows > 0) ctx.drawImage(offN, 0, 0, N, nRows, rx, py0, rw, nRows * nirH);
    ctx.imageSmoothingEnabled = true;
    ctx.strokeStyle = '#2a3140'; ctx.strokeRect(rx + .5, py0 + .5, rw - 1, nh - 1);
    // Spectra of the centre pixel of the newest lines. VIS: fluorescence of
    // the flour (or the card's inks) excited at 365 nm, only inside 400-650 nm;
    // the 365 nm excitation itself is blocked before the sensor. NIR: the
    // 980 nm LED band reflected by the product (no fluorescence there).
    const sy0 = py0 + nh + 34, sh = 112, half = (rw - 12) / 2;
    ctx.fillStyle = '#c9d1dd'; ctx.font = '600 13px "Segoe UI", sans-serif';
    ctx.fillText('Spectra  ·  centre pixel', rx, sy0 - 12);
    const mid = N >> 1;
    const pix = (list, k) => list[0] ? list[0][4 * mid + k] / 255 : .5;
    const c = [pix(lines, 0), pix(lines, 1), pix(lines, 2)], nirV = pix(nirLines, 0);
    const band = l => l < 400 || l > 650 ? 0 : Math.min(1, (l - 400) / 12) * Math.min(1, (650 - l) / 25);
    const flu = l => band(l) * (target
      ? .9 * c[2] * Math.exp(-(((l - 455) / 32) ** 2)) + .8 * c[1] * Math.exp(-(((l - 530) / 34) ** 2)) + .75 * c[0] * Math.exp(-(((l - 605) / 30) ** 2))
      : (.95 * Math.exp(-(((l - 445) / 42) ** 2)) + .35 * Math.exp(-(((l - 520) / 55) ** 2))) * (c[0] + c[1] + c[2]) / 2.2);
    const nirS = l => nirV * Math.exp(-(((l - 980) / 24) ** 2));
    const plot = (x0, w, l0, l1, f, stops, label, tick) => {
      ctx.fillStyle = '#10141b'; ctx.fillRect(x0, sy0, w, sh);
      const g = ctx.createLinearGradient(x0, 0, x0 + w, 0);
      for (const [t, col] of stops) g.addColorStop(t, col);
      let peak = .05;
      for (let k = 0; k <= 100; k++) peak = Math.max(peak, f(l0 + (l1 - l0) * k / 100));
      ctx.beginPath();
      for (let k = 0; k <= 100; k++) {
        const l = l0 + (l1 - l0) * k / 100, x = x0 + w * k / 100, y = sy0 + sh - 6 - (sh - 22) * f(l) / Math.max(peak, .35);
        k ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
      }
      ctx.lineTo(x0 + w, sy0 + sh); ctx.lineTo(x0, sy0 + sh); ctx.closePath();
      ctx.globalAlpha = .35; ctx.fillStyle = g; ctx.fill(); ctx.globalAlpha = 1;
      ctx.strokeStyle = g; ctx.lineWidth = 2; ctx.stroke();
      ctx.fillStyle = '#8b95a5'; ctx.font = '11px Consolas, monospace';
      ctx.fillText(label, x0 + 6, sy0 + 13);
      ctx.fillStyle = '#6b7383';
      ctx.fillText(String(l0), x0 + 1, sy0 + sh + 12);
      ctx.textAlign = 'right'; ctx.fillText(l1 + ' nm', x0 + w - 1, sy0 + sh + 12); ctx.textAlign = 'left';
      tick?.(x0, w, l0, l1);
    };
    plot(rx, half, 380, 720, flu, [[0, '#4c1d95'], [.06, '#6d28d9'], [.25, '#2563eb'], [.45, '#16a34a'], [.62, '#eab308'], [.8, '#dc2626'], [1, '#7f1d1d']],
      'VIS fluorescence · 365 nm exc.', (x0, w, l0, l1) => {
        const x = x0 + w * (365 - l0) / (l1 - l0);
        ctx.strokeStyle = 'rgba(167,139,250,.55)'; ctx.setLineDash([3, 3]); ctx.beginPath();
        ctx.moveTo(Math.max(x0 + 1, x), sy0 + 18); ctx.lineTo(Math.max(x0 + 1, x), sy0 + sh); ctx.stroke(); ctx.setLineDash([]);
      });
    plot(rx + half + 12, half, 700, 1100, nirS, [[0, '#7f1d1d'], [.5, '#991b1b'], [.7, '#ef4444'], [1, '#3f3f46']], 'NIR reflectance · 980 nm LED');
    // Data rates
    if (req) {
      let y = sy0 + sh + 36;
      ctx.fillStyle = '#c9d1dd'; ctx.font = '600 13px "Segoe UI", sans-serif'; ctx.fillText('Acquisition', rx, y); y += 20;
      const rows = [
        ['Camera links', `${req.total.toFixed(0)} MB/s`, req.total / 760],
        ['Cube engine (GPU)', `${req.gflops.toFixed(1)} GFLOP/s`, req.gflops / 2400],
        ['Cube out → client', `${req.cube.toFixed(0)} MB/s`, req.cube / 290],
      ];
      ctx.font = '12px Consolas, monospace';
      for (const [k, v, f] of rows) {
        ctx.fillStyle = '#8b95a5'; ctx.fillText(k, rx, y);
        ctx.fillStyle = '#e8ebf1'; ctx.textAlign = 'right'; ctx.fillText(v, rx + rw, y); ctx.textAlign = 'left';
        ctx.fillStyle = '#1b2230'; ctx.fillRect(rx, y + 8, rw, 5);
        ctx.fillStyle = f > .85 ? '#ef4444' : f > .6 ? '#f59e0b' : '#34d399'; ctx.fillRect(rx, y + 8, rw * Math.min(1, f), 5);
        y += 26;
      }
    }
    // Footer: frame counter and cube band strip
    ctx.fillStyle = '#121620'; ctx.fillRect(0, H - 36, W, 36);
    for (let k = 0; k < 24; k++) { ctx.fillStyle = `hsl(${270 - k * 11}, 75%, ${45 + (k % 3) * 6}%)`; ctx.fillRect(18 + k * 9, H - 26, 7, 16); }
    ctx.fillStyle = '#9aa3b2'; ctx.font = '12px Consolas, monospace';
    ctx.fillText(`VIS + NIR · line ${s.frame_index.toLocaleString('en-US')} · belt ${(s.speed_mm_s / 10).toFixed(2)} cm/s`, 250, H - 18);
    texture.needsUpdate = true;
    view?.invalidate?.();
  }

  return {
    texture, attach, onFrame,
    reset() {
      const s = getMetrics();
      lines = []; nirLines = []; lastDraw = 0;
      if (view && mesh && s) { prefill(s); draw(s); }
      else lastFrame = (s?.frame_index ?? 0) - 1;
    },
    redraw() { draw(getMetrics()); },
  };
}
