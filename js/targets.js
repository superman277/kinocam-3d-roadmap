/**
 * Test targets printed on a card laid on the belt, instead of the flour:
 * colour matrix, resolution bars (along and across the line), Siemens star,
 * or any image. Each is a repeating tile, 50 mm across the belt (X) and
 * 100 mm along it (Y), drawn at 20 px/mm. sample(x_mm, u_mm) returns the
 * reflectance (r, g, b in 0..1) at a point of the card in belt coordinates,
 * used by the live camera image on the PC screen; the same canvas is the
 * texture of the belt in 3D, so both show exactly the same pattern.
 */
export const TILE_MM = Object.freeze([50, 100]);
const PX_PER_MM = 20;

function makeCanvas() {
  const c = document.createElement('canvas');
  c.width = TILE_MM[0] * PX_PER_MM;
  c.height = TILE_MM[1] * PX_PER_MM;
  return c;
}
// Canvas y grows down; belt u (downstream) maps to canvas y. X maps to canvas x (x = -25 mm at the left).
const px = mm => mm * PX_PER_MM;
const X = x => px(x + TILE_MM[0] / 2);

function colorMatrix() {
  const c = makeCanvas(), g = c.getContext('2d');
  g.fillStyle = '#141414'; g.fillRect(0, 0, c.width, c.height);
  const cols = 6, rows = 12, cell = TILE_MM[0] / cols, gap = 1.2;
  const palette = [];
  for (let k = 0; k < 48; k++) {
    if (k % 8 === 7) { const v = Math.round(255 * (1 - (k >> 3) / 6)); palette.push(`rgb(${v},${v},${v})`); continue; }
    palette.push(`hsl(${(k * 47) % 360}, ${55 + (k % 3) * 18}%, ${38 + (k % 4) * 12}%)`);
  }
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
    g.fillStyle = palette[(j * cols + i) % palette.length];
    g.fillRect(px(i * cell + gap / 2), px(j * (TILE_MM[1] / rows) + gap / 2), px(cell - gap), px(TILE_MM[1] / rows - gap));
  }
  return c;
}

const BAR_WIDTHS = [2, 1.4, 1, .7, .5, .35, .25, .18, .125];
function bars() {
  const c = makeCanvas(), g = c.getContext('2d');
  g.fillStyle = '#f4f2ec'; g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = '#111';
  g.font = `600 ${px(1.6)}px "Segoe UI", sans-serif`;
  g.textBaseline = 'middle';
  // Upper half: bars parallel to the belt (Y), spaced along X: test dx.
  let y = 4;
  for (const w of BAR_WIDTHS) {
    const h = 4.2, x0 = -20;
    for (let k = 0; k < 3; k++) g.fillRect(X(x0 + 2 * k * w), px(y), px(w), px(h));
    g.fillText(w + ' mm', X(x0 + 6 * w + 1.5), px(y + h / 2));
    y += h + 1.2;
  }
  g.fillText('↔ Δx', X(10), px(6));
  // Lower half: bars across the belt (X), spaced along Y: test dy.
  y = 54;
  let x = -22;
  for (const w of BAR_WIDTHS.slice(0, 7)) {
    for (let k = 0; k < 3; k++) g.fillRect(X(x), px(y + 2 * k * w), px(5.4), px(w));
    g.save(); g.translate(X(x + 2.7), px(y + 6 * w + 3)); g.font = `600 ${px(1.2)}px "Segoe UI", sans-serif`;
    g.textAlign = 'center'; g.fillText(String(w), 0, 0); g.restore();
    x += 6.6;
  }
  g.fillText('↕ Δy', X(12), px(52));
  g.fillRect(0, px(48.6), c.width, px(.4));
  return c;
}

function star() {
  const c = makeCanvas(), g = c.getContext('2d');
  g.fillStyle = '#f4f2ec'; g.fillRect(0, 0, c.width, c.height);
  for (const [cy, r, n] of [[28, 20, 36], [76, 14, 24]]) {
    g.fillStyle = '#111';
    for (let k = 0; k < n; k++) {
      const a0 = 2 * Math.PI * k / n, a1 = a0 + Math.PI / n;
      g.beginPath(); g.moveTo(X(0), px(cy));
      g.arc(X(0), px(cy), px(r), a0, a1); g.closePath(); g.fill();
    }
    g.strokeStyle = '#111'; g.lineWidth = px(.15);
    for (const rr of [r * .25, r * .5, r * .75]) { g.beginPath(); g.arc(X(0), px(cy), px(rr), 0, Math.PI * 2); g.stroke(); }
  }
  return c;
}

function sampleImage() {
  // Built-in sample: a calm landscape-like gradient with shapes and text,
  // varied enough to read sharpness and colour on the live image.
  const c = makeCanvas(), g = c.getContext('2d');
  const sky = g.createLinearGradient(0, 0, 0, c.height);
  sky.addColorStop(0, '#2f6fd6'); sky.addColorStop(.45, '#9cc7f0'); sky.addColorStop(.46, '#3d8b48'); sky.addColorStop(1, '#c8a45a');
  g.fillStyle = sky; g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = '#ffd166'; g.beginPath(); g.arc(X(12), px(16), px(7), 0, Math.PI * 2); g.fill();
  for (let k = 0; k < 9; k++) {
    g.fillStyle = `hsl(${120 + k * 9}, 45%, ${24 + k * 3}%)`;
    g.beginPath(); g.moveTo(X(-25 + k * 6), px(46)); g.lineTo(X(-22 + k * 6), px(30 + (k % 3) * 4)); g.lineTo(X(-19 + k * 6), px(46)); g.fill();
  }
  g.fillStyle = '#e04622'; g.fillRect(X(-18), px(60), px(14), px(10));
  g.fillStyle = '#7c3aed'; g.beginPath(); g.arc(X(10), px(66), px(6), 0, Math.PI * 2); g.fill();
  g.fillStyle = '#fff'; g.font = `700 ${px(7)}px "Segoe UI", sans-serif`; g.textAlign = 'center';
  g.fillText('KinoCam', X(0), px(86));
  g.font = `500 ${px(2.2)}px "Segoe UI", sans-serif`;
  g.fillText('push-broom · 365 nm + 980 nm', X(0), px(93));
  return c;
}

function imageTile(img) {
  const c = makeCanvas(), g = c.getContext('2d');
  g.fillStyle = '#222'; g.fillRect(0, 0, c.width, c.height);
  const s = Math.max(c.width / img.width, c.height / img.height);
  g.imageSmoothingQuality = 'high';
  g.drawImage(img, (c.width - img.width * s) / 2, (c.height - img.height * s) / 2, img.width * s, img.height * s);
  return c;
}

function gridCard() {
  const c=makeCanvas(), g=c.getContext('2d');
  g.fillStyle='#ebece9'; g.fillRect(0,0,c.width,c.height);
  g.translate(X(0),px(50)); g.strokeStyle='#14191b';
  for(let i=-25;i<=25;i++){
    const d=px(2*i);
    g.lineWidth=px(i%5 ? .115 : .24);
    g.beginPath(); g.moveTo(d,-px(50)); g.lineTo(d,px(50));
    g.moveTo(-px(25),d); g.lineTo(px(25),d); g.stroke();
  }
  g.beginPath(); g.arc(0,0,px(.55),0,2*Math.PI); g.fillStyle='#14191b'; g.fill();
  return c;
}

function leafCard() {
  const c=makeCanvas(), g=c.getContext('2d');
  g.fillStyle='#efeee7'; g.fillRect(0,0,c.width,c.height);
  g.translate(X(0),px(50)); g.scale(PX_PER_MM,PX_PER_MM); g.rotate(-.97);
  const blade=new Path2D('M0 16 C-8 12 -14 3 0 -18 C3 -10 17 2 0 16Z');
  const fill=g.createLinearGradient(-9,0,9,0);
  for(const [x,k] of [[0,'#1c4024'],[.49,'#78a641'],[.5,'#3b6735'],[1,'#93b754']]) fill.addColorStop(x,k);
  g.fillStyle=fill; g.fill(blade);
  g.strokeStyle='#c0d182'; g.lineWidth=.27;
  g.beginPath(); g.moveTo(-.5,20); g.lineTo(0,-17); g.stroke();
  g.clip(blade);
  for(let k=0;k<22;k++) for(const sign of [-1,1]){
    const y=15-k*1.35;
    g.lineWidth=k%3 ? .066 : .14;
    g.beginPath();g.moveTo(0,y);g.quadraticCurveTo(6*sign,y-3,9*sign,y-10);g.stroke();
  }
  return c;
}

export function createTargetLibrary() {
  const cache = new Map();
  let userImage = null;
  function make(id) {
    if (id === 'leaf') return leafCard();
    if (id === 'grid') return gridCard();
    if (id === 'colors') return colorMatrix();
    if (id === 'bars') return bars();
    if (id === 'star') return star();
    if (id === 'image') return userImage ? imageTile(userImage) : sampleImage();
    return null;
  }
  function get(id) {
    if (id === 'flour') return null;
    if (!cache.has(id)) {
      const canvas = make(id);
      const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
      const W = canvas.width, H = canvas.height;
      cache.set(id, {
        id, canvas, pixels:data, sizeMM: TILE_MM, pxPerMm: PX_PER_MM,
        /** Reflectance at (x mm across, u mm along the belt), nearest texel. */
        sample(x, u, out) {
          const i = Math.max(0, Math.min(W - 1, Math.floor((x + TILE_MM[0] / 2) * PX_PER_MM)));
          let v = (u % TILE_MM[1] + TILE_MM[1]) % TILE_MM[1];
          const j = Math.min(H - 1, Math.floor(v * PX_PER_MM));
          const o = (j * W + i) * 4;
          out[0] = data[o] / 255; out[1] = data[o + 1] / 255; out[2] = data[o + 2] / 255;
          return out;
        },
      });
    }
    return cache.get(id);
  }
  return {
    get,
    async setImage(file) {
      const url = URL.createObjectURL(file);
      try {
        const img = new Image();
        img.src = url;
        await img.decode();
        userImage = img;
        cache.delete('image');
      } finally { URL.revokeObjectURL(url); }
    },
  };
}
