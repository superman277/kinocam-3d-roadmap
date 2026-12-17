/**
 * Test targets printed on a card laid on the belt, instead of the flour:
 * colour matrix, dual-axis resolution bars (Δx and Δy with mm widths),
 * Siemens star, 2 mm grid, leaf, or any image.
 *
 * Each target is a repeating 50 × 50 mm square tile drawn at 40 px/mm
 * (25 µm/px — finer than the camera's across-belt pixel pitch at all working
 * heights, and an exact integer multiple of every bar width). All patterns
 * are centered at (x = 0, y = 25 mm) inside the safe ±16.6 × ±10 mm optical
 * field so nothing is clipped on a 40 mm belt or at 20 cm camera height.
 *
 * The same canvas textures the 3D belt and feeds both the PC live screen
 * (with exact analytical slit + motion RGB integration) and the Motion tab
 * line-scan preview.
 */
export const TILE_MM = Object.freeze([50, 50]);
const PX_PER_MM = 40;

// 4-point Gauss-Legendre nodes and weights on [-0.5, +0.5] for convolving
// the shorter of {slit, motion} against the exact analytical integral of the longer.
const GL4_T = [-0.4305681557970263, -0.1699905217924281, 0.1699905217924281, 0.4305681557970263];
const GL4_W = [0.1739274225687269, 0.3260725774312731, 0.3260725774312731, 0.1739274225687269];

function makeCanvas() {
  const c = document.createElement('canvas');
  c.width = TILE_MM[0] * PX_PER_MM;
  c.height = TILE_MM[1] * PX_PER_MM;
  return c;
}
// Canvas y grows down; belt u (downstream) maps to canvas y. X maps to canvas x (x = -25 mm at left).
const px = mm => mm * PX_PER_MM;
const X = x => px(x + TILE_MM[0] / 2);

function colorMatrix(single = false) {
  const c = makeCanvas(), g = c.getContext('2d');
  g.fillStyle = '#141414'; g.fillRect(0, 0, c.width, c.height);
  // 6 columns centered within x ∈ [-16.5, +16.5] mm so every swatch stays
  // intact on both 40 mm and 50 mm belts and at 20 cm camera height (34.5 mm FOV).
  const cols = 6, rows = single ? 4 : 8;
  const colW = 5.5, rowH = single ? 4.65 : TILE_MM[1] / rows, gap = single ? 0.70 : 0.85;
  const totalW = cols * colW, totalH = rows * rowH;
  const xStart = -totalW / 2;
  const yStart = single ? (TILE_MM[1] - totalH) / 2 : 0;
  const palette = [];
  for (let k = 0; k < 48; k++) {
    if (k % 6 === 5) {
      const v = Math.round(255 * (1 - Math.floor(k / 6) / (rows - 1 || 1)));
      palette.push(`rgb(${v},${v},${v})`);
      continue;
    }
    palette.push(`hsl(${(k * 47) % 360}, ${56 + (k % 3) * 18}%, ${38 + (k % 4) * 11}%)`);
  }
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
    g.fillStyle = palette[(j * cols + i) % palette.length];
    g.fillRect(X(xStart + i * colW + gap / 2), px(yStart + j * rowH + gap / 2), px(colW - gap), px(rowH - gap));
  }
  // Subtle framing border/ticks on the matte card edges
  g.strokeStyle = '#383b44'; g.lineWidth = px(0.15);
  if (single) {
    g.strokeRect(X(-totalW / 2 - 0.55), px(yStart - 0.55), px(totalW + 1.1), px(totalH + 1.1));
  } else {
    for (const s of [-1, 1]) {
      g.beginPath();
      g.moveTo(X(s * 17.5), 0); g.lineTo(X(s * 17.5), c.height);
      g.stroke();
    }
  }
  return c;
}

// Paired 3-bar widths (mm): every width is an exact integer number of pixels at 40 px/mm
// (56, 40, 28, 20, 14, 10, 6, 4 px) spanning motion-limited Δy down to Nyquist Δx.
const BAR_WIDTHS = [1.4, 1.0, 0.7, 0.5, 0.35, 0.25, 0.15, 0.10];

function drawBarsBlock(g, cy, single = false) {
  const vSpans = BAR_WIDTHS.map(w => 5 * w);
  const hSpans = BAR_WIDTHS.map(w => Math.min(Math.max(5 * w, 2.2), 7.0));
  const gapX = 0.62;
  const slots = BAR_WIDTHS.map((_, i) => Math.max(vSpans[i], hSpans[i], 2.45) + gapX);
  const centers = [];
  let cursor = 0;
  for (let i = 0; i < BAR_WIDTHS.length; i++) {
    centers.push(cursor + slots[i] / 2);
    cursor += slots[i];
  }
  // Center the exact rendered ink span [inkLeft, inkRight] around x = 0 so left & right margins match.
  const inkLeft = centers[0] - Math.max(vSpans[0], hSpans[0]) / 2;
  const inkRight = centers[centers.length - 1] + Math.max(vSpans[vSpans.length - 1], hSpans[hSpans.length - 1]) / 2;
  const xShift = -(inkLeft + inkRight) / 2;
  const ruleLeft = inkLeft + xShift, ruleW = inkRight - inkLeft;

  if (!single) {
    // Faint card separator rule midway between 25 mm periodic repeats on the scrolling belt
    g.fillStyle = '#cfcdc4';
    g.fillRect(X(-18.5), Math.round(px(cy - 12.5)), px(37), Math.max(1, Math.round(px(0.16))));
  }

  // Axis headers symmetrically placed around y = cy (fits cleanly inside ±10.35 mm at H = 20 cm)
  g.fillStyle = '#2b2e36';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = `600 ${px(1.18)}px "Segoe UI", sans-serif`;
  g.fillText('↔ Δx  ·  across belt (mm)', X(0), px(cy - 8.35));
  g.fillText('↕ Δy  ·  along belt (mm)', X(0), px(cy + 8.50));

  // Center dividing rule between vertical (Δx) and horizontal (Δy) bar groups
  g.fillStyle = '#b9b6ac';
  g.fillRect(X(ruleLeft), Math.round(px(cy + 0.05)), px(ruleW), Math.max(1, Math.round(px(0.12))));

  const vTop = Math.round(px(cy - 7.05));
  const vH = Math.round(px(4.85));
  const lblY = px(cy - 0.90);
  const hMid = cy + 3.95;

  for (let idx = 0; idx < BAR_WIDTHS.length; idx++) {
    const w = BAR_WIDTHS[idx], cx = centers[idx] + xShift;
    const bw = Math.round(px(w)); // exact integer px at 40 px/mm

    // Upper band: 3 vertical bars (test across-belt Δx)
    g.fillStyle = '#0c0d10';
    const vx0 = Math.round(X(cx - 2.5 * w));
    for (let k = 0; k < 3; k++) {
      g.fillRect(vx0 + 2 * k * bw, vTop, bw, vH);
    }

    // Shared bar-width label in mm (centered cleanly between Δx and Δy bars)
    const label = w >= 1 ? w.toFixed(1) : w === 0.1 ? '0.10' : String(w);
    g.fillStyle = '#14161b';
    g.font = `700 ${px(1.14)}px "Segoe UI", sans-serif`;
    g.fillText(label, X(cx), lblY);

    // Lower band: 3 horizontal bars (test along-belt Δy) directly below the matching mm label
    const hW = hSpans[idx];
    const hx0 = Math.round(X(cx - hW / 2));
    const hWpx = Math.round(px(hW));
    const hy0 = Math.round(px(hMid - 2.5 * w));
    g.fillStyle = '#0c0d10';
    for (let k = 0; k < 3; k++) {
      g.fillRect(hx0, hy0 + 2 * k * bw, hWpx, bw);
    }
  }
}

function bars(single = false) {
  const c = makeCanvas(), g = c.getContext('2d');
  g.fillStyle = '#f4f2ec'; g.fillRect(0, 0, c.width, c.height);
  // Single centered block for the Motion line-scan preview (no edge wrap artifacts at any height);
  // 25 mm periodic repeat for the continuously scrolling 3D belt & PC live monitor.
  for (const cy of (single ? [25] : [0, 25, 50])) drawBarsBlock(g, cy, single);
  return c;
}

function drawStar(g, cy, r = 8.4, n = 36) {
  g.fillStyle = '#0d0e12';
  for (let k = 0; k < n; k++) {
    const a0 = 2 * Math.PI * k / n, a1 = a0 + Math.PI / n;
    g.beginPath(); g.moveTo(X(0), px(cy));
    g.arc(X(0), px(cy), px(r), a0, a1); g.closePath(); g.fill();
  }
  g.strokeStyle = '#0d0e12'; g.lineWidth = px(0.12);
  for (const rr of [r * 0.25, r * 0.5, r * 0.75, r]) {
    g.beginPath(); g.arc(X(0), px(cy), px(rr), 0, Math.PI * 2); g.stroke();
  }
  // Axis alignment hairlines outside the star (Δx horizontal, Δy vertical)
  g.strokeStyle = '#6f737d'; g.lineWidth = px(0.14);
  for (const s of [-1, 1]) {
    g.beginPath();
    g.moveTo(X(s * (r + 0.55)), px(cy)); g.lineTo(X(s * (r + 2.1)), px(cy));
    g.moveTo(X(0), px(cy + s * (r + 0.45))); g.lineTo(X(0), px(cy + s * (r + 1.3)));
    g.stroke();
  }
}

function star(single = false) {
  const c = makeCanvas(), g = c.getContext('2d');
  g.fillStyle = '#f4f2ec'; g.fillRect(0, 0, c.width, c.height);
  for (const cy of (single ? [25] : [0, 25, 50])) drawStar(g, cy, 8.4, 36);
  return c;
}

function drawSampleCard(g, cy) {
  const cardW = 33, cardH = 19.0;
  const x0 = X(-cardW / 2), y0 = px(cy - cardH / 2);
  g.save();
  g.beginPath();
  g.rect(x0, y0, px(cardW), px(cardH));
  g.clip();

  const sky = g.createLinearGradient(0, y0, 0, y0 + px(cardH));
  sky.addColorStop(0, '#255bc0');
  sky.addColorStop(0.49, '#9bc6ef');
  sky.addColorStop(0.50, '#3a8444');
  sky.addColorStop(1, '#c49d52');
  g.fillStyle = sky; g.fillRect(x0, y0, px(cardW), px(cardH));

  // Sun
  g.fillStyle = '#ffd166';
  g.beginPath(); g.arc(X(10.2), px(cy - 5.8), px(2.3), 0, Math.PI * 2); g.fill();

  // Layered pines along the horizon (y = cy)
  for (let k = 0; k < 9; k++) {
    const tx = -14.0 + k * 3.5;
    const h = 4.7 + (k % 3) * 1.3;
    g.fillStyle = `hsl(${122 + k * 8}, 46%, ${22 + (k % 4) * 4}%)`;
    g.beginPath();
    g.moveTo(X(tx - 1.65), px(cy));
    g.lineTo(X(tx), px(cy - h));
    g.lineTo(X(tx + 1.65), px(cy));
    g.closePath();
    g.fill();
  }

  // High-contrast geometric colour & sharp-edge blocks below horizon
  g.fillStyle = '#e04622'; g.fillRect(X(-13.6), px(cy + 1.1), px(7.2), px(4.0));
  g.fillStyle = '#7c3aed';
  g.beginPath(); g.arc(X(10.2), px(cy + 3.1), px(2.1), 0, Math.PI * 2); g.fill();
  for (let r = 0; r < 2; r++) for (let col = 0; col < 4; col++) {
    g.fillStyle = (r + col) % 2 ? '#111' : '#f4f4f6';
    g.fillRect(X(-3.5 + col * 1.75), px(cy + 1.4 + r * 1.75), px(1.75), px(1.75));
  }

  // Crisp centered typography
  g.fillStyle = '#ffffff';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = `700 ${px(2.9)}px "Segoe UI", sans-serif`;
  g.fillText('KinoCam', X(0), px(cy + 6.7));
  g.font = `600 ${px(1.06)}px "Segoe UI", sans-serif`;
  g.fillText('push-broom · 365 nm + 980 nm', X(0), px(cy + 8.55));
  g.restore();

  g.strokeStyle = '#3d424e'; g.lineWidth = px(0.16);
  g.strokeRect(x0, y0, px(cardW), px(cardH));
}

function sampleImage(single = false) {
  const c = makeCanvas(), g = c.getContext('2d');
  g.fillStyle = '#16181e'; g.fillRect(0, 0, c.width, c.height);
  for (const cy of (single ? [25] : [0, 25, 50])) drawSampleCard(g, cy);
  return c;
}

function imageTile(img, single = false) {
  const c = makeCanvas(), g = c.getContext('2d');
  g.fillStyle = '#16181e'; g.fillRect(0, 0, c.width, c.height);
  g.imageSmoothingQuality = 'high';
  // Contain-fit inside the centered 33 × 19 mm optical window so any user photo
  // stays 100% uncropped & centered in both the preview and the live PC monitor.
  const boxW = px(33), boxH = px(19);
  const s = Math.min(boxW / img.width, boxH / img.height);
  const dw = img.width * s, dh = img.height * s;
  for (const cy of (single ? [25] : [0, 25, 50])) {
    g.drawImage(img, X(0) - dw / 2, px(cy) - dh / 2, dw, dh);
  }
  return c;
}

function gridCard() {
  const c = makeCanvas(), g = c.getContext('2d');
  g.fillStyle = '#ebece9'; g.fillRect(0, 0, c.width, c.height);
  g.translate(X(0), px(25)); g.strokeStyle = '#14191b';
  for (let i = -13; i <= 13; i++) {
    const d = px(2 * i);
    g.lineWidth = px(i % 5 ? 0.10 : 0.22);
    g.beginPath();
    g.moveTo(d, -px(25)); g.lineTo(d, px(25));
    g.moveTo(-px(25), d); g.lineTo(px(25), d);
    g.stroke();
  }
  g.beginPath(); g.arc(0, 0, px(0.45), 0, 2 * Math.PI); g.fillStyle = '#14191b'; g.fill();
  return c;
}

function leafCard() {
  // Draw onto a transparent buffer first, then blit its exact visual bounding box dead-center.
  const tmp = makeCanvas(), tg = tmp.getContext('2d');
  tg.translate(X(0), px(25)); tg.scale(PX_PER_MM * 0.60, PX_PER_MM * 0.60); tg.rotate(-0.97);
  const blade = new Path2D('M0 16 C-8 12 -14 3 0 -18 C3 -10 17 2 0 16Z');
  const fill = tg.createLinearGradient(-9, 0, 9, 0);
  for (const [x, k] of [[0, '#1c4024'], [0.49, '#78a641'], [0.5, '#3b6735'], [1, '#93b754']]) fill.addColorStop(x, k);
  tg.fillStyle = fill; tg.fill(blade);
  tg.strokeStyle = '#c0d182'; tg.lineWidth = 0.27;
  tg.beginPath(); tg.moveTo(-0.5, 20); tg.lineTo(0, -17); tg.stroke();
  tg.clip(blade);
  for (let k = 0; k < 22; k++) for (const sign of [-1, 1]) {
    const y = 15 - k * 1.35;
    tg.lineWidth = k % 3 ? 0.066 : 0.14;
    tg.beginPath(); tg.moveTo(0, y); tg.quadraticCurveTo(6 * sign, y - 3, 9 * sign, y - 10); tg.stroke();
  }
  const W = tmp.width, H = tmp.height;
  const pxData = tg.getImageData(0, 0, W, H).data;
  let x0 = W, x1 = 0, y0 = H, y1 = 0;
  for (let y = 0; y < H; y += 2) for (let x = 0; x < W; x += 2) {
    if (pxData[(y * W + x) * 4 + 3] > 20) {
      if (x < x0) x0 = x; if (x > x1) x1 = x;
      if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
  }
  const c = makeCanvas(), g = c.getContext('2d');
  g.fillStyle = '#efeee7'; g.fillRect(0, 0, W, H);
  if (x1 > x0 && y1 > y0) {
    const dx = Math.round(W / 2 - (x0 + x1) / 2);
    const dy = Math.round(H / 2 - (y0 + y1) / 2);
    g.drawImage(tmp, dx, dy);
  } else {
    g.drawImage(tmp, 0, 0);
  }
  return c;
}

function buildColumnSums(pixels, W, H) {
  const stride = H + 1;
  const r = new Int32Array(W * stride);
  const g = new Int32Array(W * stride);
  const b = new Int32Array(W * stride);
  for (let x = 0; x < W; x++) {
    let sr = 0, sg = 0, sb = 0;
    const base = x * stride;
    for (let y = 0; y < H; y++) {
      const o = (y * W + x) * 4;
      sr += pixels[o]; sg += pixels[o + 1]; sb += pixels[o + 2];
      r[base + y + 1] = sr;
      g[base + y + 1] = sg;
      b[base + y + 1] = sb;
    }
  }
  return { stride, r, g, b };
}

function colPrefix(arr, base, H, y) {
  const k = Math.floor(y / H);
  const rem = y - k * H;
  const j = Math.floor(rem);
  const f = rem - j;
  return k * arr[base + H] + arr[base + j] + f * (arr[base + j + 1] - arr[base + j]);
}

export function createTargetLibrary() {
  const cache = new Map();
  const previewCache = new Map();
  let userImage = null;
  // Keep only the active target's 1D RGB prefix-sum tables in memory (~48 MB max).
  let activeSums = null;

  function make(id, single = false) {
    if (id === 'leaf') return leafCard();
    if (id === 'grid') return gridCard();
    if (id === 'colors') return colorMatrix(single);
    if (id === 'bars') return bars(single);
    if (id === 'star') return star(single);
    if (id === 'image') return userImage ? imageTile(userImage, single) : sampleImage(single);
    return null;
  }

  function getPreview(id) {
    if (id === 'flour') return null;
    if (!previewCache.has(id)) {
      const canvas = make(id, true);
      if (!canvas) return null;
      const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
      previewCache.set(id, { id, canvas, pixels: data, sizeMM: TILE_MM, pxPerMm: PX_PER_MM });
    }
    return previewCache.get(id);
  }

  function get(id) {
    if (id === 'flour') return null;
    if (!cache.has(id)) {
      const canvas = make(id);
      const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
      const W = canvas.width, H = canvas.height;
      const sumsFor = () => {
        if (activeSums?.id !== id) activeSums = { id, ...buildColumnSums(data, W, H) };
        return activeSums;
      };
      cache.set(id, {
        id, canvas, pixels: data, sizeMM: TILE_MM, pxPerMm: PX_PER_MM,
        /** Reflectance at (x mm across, u mm along the belt), nearest texel. */
        sample(x, u, out) {
          const i = Math.max(0, Math.min(W - 1, Math.floor((x + TILE_MM[0] / 2) * PX_PER_MM)));
          const v = (u % TILE_MM[1] + TILE_MM[1]) % TILE_MM[1];
          const j = Math.min(H - 1, Math.floor(v * PX_PER_MM));
          const o = (j * W + i) * 4;
          out[0] = data[o] / 255; out[1] = data[o + 1] / 255; out[2] = data[o + 2] / 255;
          return out;
        },
        /**
         * Anti-aliased RGB reflectance averaged over sensor pixel width dx_mm
         * and convolved along-belt over slit width dySlit_mm and travel dyMotion_mm.
         * Uses exact analytical integration along the wider vertical kernel and
         * 4-point Gauss-Legendre along the narrower kernel (zero fake bar aliasing).
         */
        sampleBox(x, u, dxMm, dySlitMm, dyMotionMm, out) {
          const sums = sumsFor();
          const { stride, r: sr, g: sg, b: sb } = sums;
          const x0 = Math.max(0, Math.min(W, (x - dxMm / 2 + TILE_MM[0] / 2) * PX_PER_MM));
          const x1 = Math.max(x0 + 1e-6, Math.min(W, (x + dxMm / 2 + TILE_MM[0] / 2) * PX_PER_MM));
          const c0 = Math.max(0, Math.min(W - 1, Math.floor(x0)));
          const c1 = Math.max(c0, Math.min(W - 1, Math.floor(x1 - 1e-6)));
          const yc = u * PX_PER_MM;
          const a = Math.max(0.02, dySlitMm * PX_PER_MM);
          const b = Math.max(0, dyMotionMm * PX_PER_MM);
          const wide = Math.max(a, b), narrow = Math.min(a, b);
          const halfWide = wide * 0.5;
          const useGL = narrow > 0.05;
          let accR = 0, accG = 0, accB = 0, wSum = 0;
          for (let col = c0; col <= c1; col++) {
            const wx = Math.min(col + 1, x1) - Math.max(col, x0);
            if (wx <= 0) continue;
            const base = col * stride;
            let cr = 0, cg = 0, cb = 0;
            if (useGL) {
              for (let k = 0; k < 4; k++) {
                const yMid = yc + GL4_T[k] * narrow;
                const yA = yMid - halfWide, yB = yMid + halfWide;
                const wk = GL4_W[k];
                cr += wk * (colPrefix(sr, base, H, yB) - colPrefix(sr, base, H, yA));
                cg += wk * (colPrefix(sg, base, H, yB) - colPrefix(sg, base, H, yA));
                cb += wk * (colPrefix(sb, base, H, yB) - colPrefix(sb, base, H, yA));
              }
            } else {
              const yA = yc - halfWide, yB = yc + halfWide;
              cr = colPrefix(sr, base, H, yB) - colPrefix(sr, base, H, yA);
              cg = colPrefix(sg, base, H, yB) - colPrefix(sg, base, H, yA);
              cb = colPrefix(sb, base, H, yB) - colPrefix(sb, base, H, yA);
            }
            accR += wx * cr; accG += wx * cg; accB += wx * cb; wSum += wx;
          }
          const inv = 1 / (255 * wide * Math.max(1e-6, wSum));
          out[0] = accR * inv; out[1] = accG * inv; out[2] = accB * inv;
          return out;
        },
      });
    }
    return cache.get(id);
  }

  return {
    get,
    getPreview,
    async setImage(file) {
      const url = URL.createObjectURL(file);
      try {
        const img = new Image();
        img.src = url;
        await img.decode();
        userImage = img;
        cache.delete('image');
        previewCache.delete('image');
        if (activeSums?.id === 'image') activeSums = null;
      } finally { URL.revokeObjectURL(url); }
    },
  };
}
