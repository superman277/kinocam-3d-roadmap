/**
 * The two grids of a UV line head for the heat solver, made from its true outlines (geo in uvhead.json): carrier with its cooler (heatsink, tube with fan,
 * hood or water channel) in the frame of the head, and the glass drawer with rails, rod, filter, lens and end plates in the frame of the bar.
 * No three.js here: this runs in a worker. Conductivities, contacts and films are those of the design calculations (docs/uv-head*, source/thermal).
 */
const inside = (pts, x, y) => { let on = false; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) { const [a, b] = pts[i], [c, d] = pts[j]; if (b > y !== d > y && x < (c - a) * (y - b) / (d - b) + a) on = !on; } return on; };
export const ALU_CARRIER = 160, ALU_SINK = 200, PAD = 6e-5, PAD_BAD = 2e-4, LEG_CONTACT = 750, TAPE = 1e-4 / .25;
const HEAT_ALU = 2700 * 896;

/** Cells of a grid side by side in a flat picture: layer beside layer. */
export function lay([nx, ny, nz], most) { const across = Math.max(1, Math.min(nz, Math.floor(most / nx), Math.ceil(Math.sqrt(nz * ny / nx)))), down = Math.ceil(nz / across); if (down * ny > most) throw Error('This grid is too fine for the graphics card'); return {across, w: across * nx, h: down * ny}; }

/**
 * Turns a grid of material numbers into the numbers of the solver, four per cell, in the order of the flat picture:
 * G: conductance to the next cell in x, y, z and the sum over all neighbours (W/K). S: film areas of two classes (m2), heat capacity (J/K). Q: share of the two
 * heat sources. W: weights of four means. h in mm, k: W/mK and c: J/m3K by material, joint(m, m2, axis, x, y, z): extra resistance (m2K/W) between two materials,
 * film(m, x, y, z, axis, dir): [class, share of the area] of a free face, or two such pairs, or null.
 */
function assemble({n, h, mat, k, c, joint, film, source, weigh, most, walls = [true, true, true]}) {
  const [nx, ny, nz] = n, at = lay(n, most), N = at.w * at.h, hm = h * 1e-3, A = hm * hm, G = new Float32Array(4 * N), S = new Float32Array(4 * N), Q = new Float32Array(4 * N), W = new Float32Array(4 * N), step = [1, nx, nx * ny], half = k.map(v => v ? hm / 2 / v : 0); let cells = 0, lean = 0;
  const place = (x, y, z) => 4 * ((Math.floor(z / at.across) * ny + y) * at.w + z % at.across * nx + x);
  for (let z = 0, q = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++, q++) {
    const m = mat[q]; if (!m) continue; const o = place(x, y, z); let sum = 0;
    for (let a = 0; a < 3; a++) for (let d = 1; d > -2; d -= 2) {
      const e = (a === 0 ? x : a === 1 ? y : z) + d; if (e < 0 && walls[a]) continue;      // the grid starts on a plane of symmetry
      const m2 = e < 0 || e >= n[a] ? 0 : mat[q + d * step[a]];
      if (m2) { const g = A / (half[m] + half[m2] + (m === m2 ? 0 : joint(m, m2, a, x, y, z))); if (d > 0) G[o + a] = g; sum += g; } else { const f = film(m, x, y, z, a, d); if (f) for (let i = 0; i < f.length; i += 2) S[o + f[i]] += A * f[i + 1]; }
    }
    if (!(sum > 0)) { mat[q] = 0; S[o] = S[o + 1] = 0; continue; }      // a cell that touches nothing would stop the solver
    cells++; lean += S[o] * ((x + .5) / nx - .5); G[o + 3] = sum; S[o + 2] = c[m] * hm ** 3; source(Q, o, m, x, y, z); weigh(W, o, m, x, y, z);
  }
  const area = [0, 0]; let heat = 0; for (let o = 0; o < S.length; o += 4) { area[0] += S[o]; area[1] += S[o + 1]; heat += S[o + 2]; }
  for (const F of [Q, W]) for (let ch = 0; ch < 4; ch++) { let s = 0; for (let o = ch; o < F.length; o += 4) s += F[o]; if (s > 0) for (let o = ch; o < F.length; o += 4) F[o] /= s; }      // shares and means add up to one
  return {n, h, at, mat, G, S, Q, W, cells, area, heat, lean: area[0] ? lean / area[0] : 0};      // lean: how far the first film lies from the middle of the grid along x, as a share of its length
}

/**
 * Outline of the carrier as cells. free(j, k): cells it may take. Where a neck is so thin that two cells only touch at a corner, the better covered of the
 * two beside them is filled too, or no heat would pass there.
 */
function carrierCells(outline, Y, Z, ny, nz, h, free = () => true) {
  const plan = new Uint8Array(ny * nz), covered = (j, k) => { let c = 0; for (let a = -2; a < 3; a++) for (let b = -2; b < 3; b++) if (inside(outline, Y(j) + a * h / 5, Z(k) + b * h / 5)) c++; return free(j, k) ? c : -1; };
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) if (free(j, k) && inside(outline, Y(j), Z(k))) plan[k * ny + j] = 1;
  for (let k = 0; k + 1 < nz; k++) for (let j = 0; j + 1 < ny; j++) for (const [p, q] of [[j, j + 1], [j + 1, j]]) if (plan[k * ny + p] && plan[(k + 1) * ny + q] && !plan[k * ny + q] && !plan[(k + 1) * ny + p]) plan[covered(q, k) >= covered(p, k + 1) ? k * ny + q : (k + 1) * ny + p] = 1;
  return plan;
}
/** Frame of the head to that of the bar (u, w), and where the board with the LEDs and the feet of the drawer touch the carrier. */
const barOf = geo => { const SI = Math.sin(geo.tilt * Math.PI / 180), CO = Math.cos(geo.tilt * Math.PI / 180); return (y, z) => [y * CO - z * SI, geo.L - (y * SI + z * CO)]; };
const seatAt = h => (x, u, w) => x < 27 && Math.abs(u) < 6 && w > -2.5 - 1.6 * h && w < -2.2, legAt = (x, u, w) => x < 50.5 && w > 0 && Math.abs(u) > 12.4;

/** Carrier and cooler of one bar (x along the line, y along the belt, z up). poor: contacts of the pessimistic case. */
export const bodyGrid = (geo, h, most, poor = false) => ({hood: hoodGrid, water: waterGrid}[geo.sink.kind] ?? finGrid)(geo, h, most, poor);

/** Heatsink with fins or closed tube. The standard head is symmetric to x = 0, so half of it is enough. */
function finGrid(geo, h, most, poor) {
  const s = geo.sink, tube = s.kind === 'tube', full = tube, pad = poor ? PAD_BAD : PAD, half = geo.carLen / 2, x0 = tube ? s.x0 : 0, x1 = tube ? Math.max(s.x1, half) : s.w / 2, y0 = 4, yEnd = 37.17, z0 = 22, z1 = Math.max(s.z0 + s.len, 90);
  // the joint between carrier and cooler lies on a face of the grid
  const below = Math.round((yEnd - y0) / h), yStart = yEnd - below * h, n = [Math.round((x1 - x0) / h), below + Math.round(s.h / h), Math.round((z1 - z0) / h)], [nx, ny, nz] = n, mat = new Uint8Array(nx * ny * nz);
  const X = i => x0 + (i + .5) * h, Y = j => yStart + (j + .5) * h, Z = k => z0 + (k + .5) * h, bar = barOf(geo);
  const isFin = x => { const a = Math.abs(x); return a > 92.6 || Math.abs(a % 10 - 5) < 1.35; }, base = Math.max(1, Math.round((s.base ?? 3) / h)), wall = Math.max(1, Math.round(3 / h));
  let seen = 0, got = 0; if (!tube) for (let i = 0; i < nx; i++) if (X(i) < 90) { got += h; if (isFin(X(i))) seen += h; }
  const kFin = tube || !seen ? ALU_SINK : ALU_SINK * (2.7 / 10) / (seen / got);      // cells are thicker or thinner than a fin: what it conducts and stores stays right
  const plan = carrierCells(geo.carrier, Y, Z, ny, nz, h, (j, k) => j < below || Z(k) < s.z0);      // below the tube the carrier reaches a little further out than the joint
  for (let k = 0, q = 0; k < nz; k++) for (let j = 0; j < ny; j++) {
    const z = Z(k), car = plan[k * ny + j], inSink = j >= below && z > s.z0 && z < s.z0 + s.len, jj = j - below, kk = Math.round((z - s.z0) / h - .5), nk = Math.round(s.len / h);
    for (let i = 0; i < nx; i++, q++) { const x = X(i); if (car) { if (Math.abs(x) < half) mat[q] = 1; } else if (inSink) { if (tube) { if (x > s.x0 && x < s.x1 && (jj < wall || j >= ny - wall || kk < wall || kk >= nk - wall)) mat[q] = 2; } else if (jj < base) mat[q] = 2; else if (isFin(x)) mat[q] = 3; } }
  }
  const inner = (j, k, a, d) => { const jj = j - below, z = Z(k); return a === 1 ? (d > 0 ? jj < wall : j >= ny - wall) && z > s.z0 + 3 && z < s.z0 + s.len - 3 : a === 2 ? (d > 0 ? z < s.z0 + 3 + h * .1 : z > s.z0 + s.len - 3 - h * .1) && jj >= wall && j < ny - wall : false; };
  const seat = seatAt(h), leg = legAt;
  const g = assemble({n, h, mat, most, walls: [!full, true, true], k: [0, ALU_CARRIER, ALU_SINK, kFin], c: [0, HEAT_ALU, HEAT_ALU, HEAT_ALU * kFin / ALU_SINK], joint: (a, b) => a === 1 || b === 1 ? pad : 0,
    /** Class 0: between the fins, or inside the tube. Class 1: tips of the fins, which also shine at the room. The outside is the housing: closed, as in the design calculation. */
    film: (m, i, j, k, a, d) => { if (m === 1) return null; if (tube) return inner(j, k, a, d) ? [0, 1] : null; if (a === 0) return m === 3 && !(X(i) > 90 && d > 0) ? [0, 1] : null; if (a === 1 && d > 0) return j === ny - 1 ? [1, 1] : m === 2 ? [0, 1] : null; return null; },
    source: (Q, o, m, i, j, k) => { if (m !== 1) return; const [u, w] = bar(Y(j), Z(k)), x = Math.abs(X(i)); if (seat(x, u, w)) Q[o] = 1; if (leg(x, u, w)) Q[o + 1] = 1; },
    weigh: (W, o, m, i, j, k) => { if (m > 1) { if (tube ? true : j - below === base - 1) W[o] = 1; return; } const [u, w] = bar(Y(j), Z(k)), x = Math.abs(X(i)); if (seat(x, u, w)) W[o + 1] = 1; if (leg(x, u, w)) W[o + 2] = 1; W[o + 3] = 1; }});
  return Object.assign(g, {kind: 'body', x0, y0: yStart, z0, tube, sym: full ? 1 : 2, below});
}

/** Openings and drawer front of the head without fan, in the frame of the bar (half, u >= 0). */
const NOTCH = [[0, .4], [15.3, 1], [15.3, 5.1], [12.9, 5.1], [12.9, 15.3], [8.3, 26.7], [6.9, 29.2], [6.5, 30.6], [6.5, 60], [0, 60]], FRONT = [[0, -11.5], [5.5, -11.5], [13, 0], [16.5, .6], [16.5, 15.5], [9.5, 28.4], [5.6, 34.8], [1, 38.8], [0, 38.8]];
/**
 * How well the air takes heat from the faces of this head, by region, against its outer side: means of the flow simulation of the design
 * (docs/uv-head-no-fan/source/sim/results/skin_room_box_coarse.npz: 6.3, 3.4, 6.5, 6.2, 3.4, 1.9 and 2.3 W/m2K).
 */
export const HOOD_AIR = {side: 1, roof: .54, face: 1.03, under: .97, porch: .53, slit: .29, inner: .36};
/**
 * Head without fan: one bar with its half of the hood, symmetric to y = 0. The sheet is 3 mm thick, the plates 5 and 3: whatever number of cells they get,
 * they conduct and store what they really do. Film 0: air, film 1: heat radiation.
 */
function hoodGrid(geo, h, most, poor) {
  const s = geo.sink, half = geo.carLen / 2, [p0, p1] = geo.side, high = Math.max(...geo.carrier.map(p => p[1])), back = (s.back + s.y) / 2, lid = (high + s.zi) / 2, thick = Math.max(1, Math.round(s.t / h)), x0 = s.x0;      // both joints lie on faces of the grid
  const below = Math.round(back / h), up = Math.round((lid - 5) / h), y0 = back - below * h, z0 = lid - up * h, n = [Math.round((p1 + 3 - x0) / h), below + thick, up + thick], [nx, ny, nz] = n, X = i => x0 + (i + .5) * h, Y = j => y0 + (j + .5) * h, Z = k => z0 + (k + .5) * h, bar = barOf(geo), mat = new Uint8Array(nx * ny * nz);
  const plan = carrierCells(geo.carrier, Y, Z, ny, nz, h, (j, k) => j < below && k < up), layers = (a, b) => { let c = 0; for (let i = 0; i < nx; i++) if (X(i) > a && X(i) < b) c++; return Math.max(1, c); }, plate = 5 / (layers(p0, p1) * h), front = 3 / (layers(p1, 1e3) * h), sheet = s.t / (thick * h), [padX, padY, padAt] = s.pad;
  for (let k = 0, q = 0; k < nz; k++) for (let j = 0; j < ny; j++) {
    const y = Y(j), z = Z(k), [u, w] = bar(y, z), a = Math.abs(u), out = j >= below || k >= up, cut = inside(NOTCH, a, w) || y < 9 && z < 34, hole = Math.hypot(y - 10.7, z - 70) < 7.3, face = inside(FRONT, a, w);
    for (let i = 0; i < nx; i++, q++) {
      const x = X(i), b = Math.abs(x); if (out) { if (x < s.x1 && (k >= up || z > (x > s.xp ? s.z0 : s.zp)) && !(k >= up && b < s.open[0] / 2 && y < s.open[1] / 2)) mat[q] = 2; } else if (b < half) mat[q] = plan[k * ny + j]; else if (x > p1) { if (face) mat[q] = 4; } else if (b > p0 && b < p1 && z > 8 && !(x > 0 ? cut : hole)) mat[q] = 3;
    }
  }
  const seat = seatAt(h), touch = poor ? 1 / 3300 : 1 / 17000, dry = poor ? 1 / 300 : 1 / 2000;
  const g = assemble({n, h, mat, most, walls: [false, true, false], k: [0, ALU_CARRIER, 190 * sheet, 130 * plate, 130 * front], c: [0, HEAT_ALU, HEAT_ALU * sheet, HEAT_ALU * plate, HEAT_ALU * front],
    /** Graphite pad under the roof, thin air beside it, half a millimetre of air behind the carrier, dry joints of the side plates. */
    joint: (a, b, axis, i, j) => { const m = Math.min(a, b), M = Math.max(a, b); return m === 1 && M === 2 ? axis === 2 ? Math.abs(X(i)) < padX / 2 && Math.abs(Y(j) - padAt) < padY / 2 ? touch : 1 / 170 : 1 / 60 : m === 1 ? dry : M === 4 ? 1 / 200 : 1 / 60; },
    film: (m, i, j, k, a, d) => {
      const x = X(i), z = Z(k), porch = x < -p1; if (m === 2 && (a === 1 && d > 0 && j === ny - 1 || a === 2 && d > 0 && k === nz - 1)) return [0, a === 1 ? HOOD_AIR.side : HOOD_AIR.roof, 1, 1]; if (a === 0 && d > 0 && x > p0) return [0, HOOD_AIR.face, 1, 1];
      if (a === 2 && d < 0 && z < 33) return [0, HOOD_AIR.under, 1, .5]; if (porch) return [0, HOOD_AIR.porch, 1, .35]; return [0, Y(j) < 24 && Math.abs(x) < 53 ? HOOD_AIR.slit : HOOD_AIR.inner];
    },
    source: (Q, o, m, i, j, k) => { if (m !== 1) return; const [u, w] = bar(Y(j), Z(k)), x = Math.abs(X(i)); if (seat(x, u, w)) Q[o] = 1; if (legAt(x, u, w)) Q[o + 1] = 1; },
    weigh: (W, o, m, i, j, k) => { if (m === 2) W[o] = 1; if (m !== 1) return; const [u, w] = bar(Y(j), Z(k)), x = Math.abs(X(i)); if (seat(x, u, w)) W[o + 1] = 1; if (legAt(x, u, w)) W[o + 2] = 1; W[o + 3] = 1; }});
  return Object.assign(g, {kind: 'body', x0, y0, z0, sym: 1, below});
}
/** Water-cooled head: carrier with its round ends and the channel through it. Film 0: the wall of the channel; wall: its true area in m2, the cells make it longer. The outside is closed, as in the design calculation. */
function waterGrid(geo, h, most) {
  const s = geo.sink, half = geo.carLen / 2, end = half + 5.5, nx = Math.round(2 * end / h), from = (at, low) => at - (Math.ceil((at - low) / h) + .5) * h, x0 = -nx * h / 2, y0 = from(s.y, 5.5), z0 = from(s.z, 23.5);      // one row of cells lies in the middle of the channel
  const n = [nx, Math.ceil((39 - y0) / h), Math.ceil((s.top + .6 - z0) / h)], [, ny, nz] = n, X = i => x0 + (i + .5) * h, Y = j => y0 + (j + .5) * h, Z = k => z0 + (k + .5) * h, bar = barOf(geo), wet = (j, k) => Math.hypot(Y(j) - s.y, Z(k) - s.z) < s.d / 2, mat = new Uint8Array(nx * ny * nz), plan = carrierCells(geo.carrier, Y, Z, ny, nz, h);
  for (let k = 0, q = 0; k < nz; k++) for (let j = 0; j < ny; j++) { const hole = wet(j, k), round = Math.hypot(Y(j) - s.y, Z(k) - s.z) < 7, car = plan[k * ny + j]; for (let i = 0; i < nx; i++, q++) if (!hole && (Math.abs(X(i)) < half ? car : round)) mat[q] = 1; }
  const seat = seatAt(h), g = assemble({n, h, mat, most, walls: [false, false, false], k: [0, ALU_CARRIER], c: [0, HEAT_ALU], joint: () => 0, film: (m, i, j, k, a, d) => a === 1 && wet(j + d, k) || a === 2 && wet(j, k + d) ? [0, 1] : null,
    source: (Q, o, m, i, j, k) => { const [u, w] = bar(Y(j), Z(k)), x = Math.abs(X(i)); if (seat(x, u, w)) Q[o] = 1; if (legAt(x, u, w)) Q[o + 1] = 1; },
    weigh: (W, o, m, i, j, k) => { const [u, w] = bar(Y(j), Z(k)), x = Math.abs(X(i)); if (seat(x, u, w)) W[o + 1] = 1; if (legAt(x, u, w)) W[o + 2] = 1; W[o + 3] = 1; }});
  return Object.assign(g, {kind: 'body', x0, y0, z0, sym: 1, wall: Math.PI * s.d * 2 * end * 1e-6});
}

const PLATE = [[0, 1], [5.5, 1], [5.5, 1.4], [12.3, 1.4], [12.3, 15], [7.3, 26.2], [6.8, 27.9], [5.6, 28.8], [5.6, 35.6], [4.2, 38], [1, 40], [0, 40]];
/** Materials of the drawer. */
export const RAIL = 1, ROD = 2, FILTER = 3, LENS = 4, END = 5, AIR = 6, CORD = 7;
/** Glass drawer of one bar, a quarter: symmetric to x = 0 and u = 0. absorbed: {map, nx, nu, fx, fu} light that stays in the filter, by place. */
export function drawerGrid(geo, h, absorbed, most) {
  const X1 = 27.25, low = geo.filtW0 - Math.round((geo.filtW0 + .5) / h) * h, w0 = low, n = [Math.round(X1 / h), Math.round(15 / h), Math.round((40.4 - w0) / h)], [nx, ny, nz] = n, mat = new Uint8Array(nx * ny * nz), W = k => w0 + (k + .5) * h, len = geo.glassLen / 2, lensC = geo.lensW0 + geo.lensCT - geo.lensR;
  const filtEnd = Math.round((geo.filtW0 + geo.filtT - w0) / h), filtFrom = Math.round((geo.filtW0 - w0) / h);      // the filter fills whole cells, the lens starts right above it
  for (let k = 0, q = 0; k < nz; k++) for (let j = 0; j < ny; j++) {
    const u = (j + .5) * h, w = W(k), rail = inside(geo.rail, u, w), rod = u * u + (w - geo.rodW) ** 2 < 25, filt = u < geo.filtWidth / 2 && k >= filtFrom && k < filtEnd, lens = u < geo.lensWidth / 2 && k >= filtEnd && w < lensC + Math.sqrt(Math.max(0, geo.lensR ** 2 - u * u)), plate = inside(PLATE, u, w), cord = u > 5 && (u - geo.cord[0]) ** 2 + (w - geo.cord[1]) ** 2 < 1, air = u < 5.6 && w > geo.rodW + 3 && w < geo.filtW0;
    for (let i = 0; i < nx; i++, q++) { const x = (i + .5) * h; if (x > geo.mirrorX) { if (plate) mat[q] = END; } else if (filt && x < len) mat[q] = FILTER; else if (rail) mat[q] = RAIL; else if (x < len) mat[q] = rod ? ROD : lens ? LENS : cord ? CORD : air ? AIR : 0; }
  }
  const glass = m => m >= ROD && m <= LENS, foot = (u, w) => u > 12.6 && w > 1.4 && w < 4.8, light = (x, u) => { const {map, nx: a, nu: b, fx, fu} = absorbed, i = Math.min(a - 1, Math.floor(x / fx + a / 2)), j = Math.min(b - 1, Math.floor(u / fu + b / 2)); return map[j * a + i] + map[j * a + a - 1 - i] + map[(b - 1 - j) * a + i] + map[(b - 1 - j) * a + a - 1 - i]; };
  const g = assemble({n, h, mat, most, k: [0, 160, 1.4, 1.0, 1.1, 160, .029 + 6.5 * .0085, .25], c: [0, HEAT_ALU, 2200 * 740, 2500 * 800, 2510 * 858, HEAT_ALU, 1.1 * 1006, 1200 * 1400],
    /** Air gaps and contacts as drawn: 0.1 mm PTFE tape around the edges of the filter, 0.1 mm air between filter and lens, 0.4 mm below the filter, 0.15 mm beside filter and lens. The lens rests on the edge of the rail along a line. */
    joint: (a, b, axis, i, j) => { const m = Math.min(a, b), M = Math.max(a, b); if (m === RAIL && M === END) return 1e-4; if (glass(m) && M === END) return 2e-3; if (m === FILTER && M === LENS) return (j + .5) * h > 5 ? TAPE : 1e-4 / .029; if (m === RAIL && M === FILTER) return axis === 2 ? TAPE + 3e-4 / .029 : TAPE + 1.5e-4 / .029; if (m === RAIL && M === ROD) return 1.5e-3; if (m === RAIL && M === LENS) return axis === 2 ? h * 1e-3 / .8 : 1.5e-4 / .029; return 0; },
    /** Class 0: the foot of the rail in the slot of the carrier, whose temperature is known. Class 1: the air below the head. */
    film: (m, i, j, k, a, d) => { const u = (j + .5) * h, w = W(k); if (m === AIR || m === ROD || m === CORD || m === FILTER) return null; if (m === RAIL && foot(u, w)) return a === 2 && d > 0 ? [0, 1] : a === 1 && d > 0 ? [0, 97 / LEG_CONTACT] : a === 2 ? [0, 193 / LEG_CONTACT] : null; if (m === RAIL && a === 1 && d > 0 && w < 6.5) return [0, 72 / LEG_CONTACT]; if (w > 6.6 && (m === RAIL && (a === 1 && d > 0 || a === 2 && d > 0) || m === LENS && a === 2 && d > 0 || m === END)) return [1, m === END && a === 0 ? .55 : 1]; return null; },
    source: (Q, o, m, i, j) => { if (m === FILTER) Q[o] = light((i + .5) * h, (j + .5) * h); if (m === RAIL) Q[o + 1] = 1; if (m === END) Q[o + 1] = .5; },
    weigh: (Q, o, m) => { if (m === RAIL) Q[o] = 1; if (m === ROD) Q[o + 1] = 1; if (m === FILTER) Q[o + 2] = 1; if (m === LENS) Q[o + 3] = 1; }});
  return Object.assign(g, {kind: 'drawer', w0, sym: 4});
}
/**
 * How the solved cells are shown: means over blocks of cells, one channel per part, carried on a little beyond the part so that colours can be mixed up to
 * its edge. to: value that a cell counts for (in the order of the flat picture, rows of whole fours), fill: pairs of from and to.
 */
function display(g, channel, channels, q) {
  const {n: [nx, ny, nz], at, mat} = g, m = [Math.ceil(nx / q[0]), Math.ceil(ny / q[1]), Math.ceil(nz / q[2])], size = m[0] * m[1] * m[2] * channels, wide = Math.ceil(at.w / 4) * 4, to = new Int32Array(wide * at.h).fill(-1), kind = new Uint8Array(wide * at.h), share = new Float32Array(size), id = (x, y, z, c) => ((z * m[1] + y) * m[0] + x) * channels + c;
  for (let z = 0, p = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++, p++) { if (!mat[p]) continue; const o = (Math.floor(z / at.across) * ny + y) * wide + z % at.across * nx + x, c = channel(mat[p]); kind[o] = mat[p]; if (c < 0) continue; const k = id(x / q[0] | 0, y / q[1] | 0, z / q[2] | 0, c); to[o] = k; share[k]++; }
  for (let k = 0; k < size; k++) if (share[k]) share[k] = 1 / share[k];
  const seen = Uint8Array.from(share, v => v ? 1 : 0), fill = [], step = [channels, m[0] * channels, m[0] * m[1] * channels]; let edge = []; for (let k = 0; k < size; k++) if (seen[k]) edge.push(k);
  while (edge.length) { const next = []; for (const k of edge) { const c = Math.floor(k / channels), at3 = [c % m[0], Math.floor(c / m[0]) % m[1], Math.floor(c / (m[0] * m[1]))]; for (let a = 0; a < 3; a++) for (const d of [-1, 1]) { const e = at3[a] + d; if (e < 0 || e >= m[a]) continue; const o = k + d * step[a]; if (seen[o]) continue; seen[o] = 1; fill.push(k, o); next.push(o); } } edge = next; }
  return {n: m, channels, q, to, kind, share, fill: Int32Array.from(fill), wide};
}
export const showBody = g => display(g, m => m === 1 ? 0 : 1, 2, [1, 1, 1].map(() => Math.max(1, Math.round(2 / g.h))));
export const showDrawer = g => display(g, m => m === RAIL || m === END ? 0 : m === ROD ? 1 : m === FILTER ? 2 : m === LENS ? 3 : -1, 4, [Math.max(1, Math.round(2 / g.h)), Math.max(1, Math.round(.25 / g.h)), Math.max(1, Math.round(.25 / g.h))]);

/** What a grid of this size needs, before it is made. */
export function sizeOf(geo, body, drawer) {
  const s = geo.sink, box = {tube: () => 114 * (33 + s.h) * 66, hood: () => (geo.side[1] + 3 - s.x0) * (s.y + s.t) * (s.top - 5), water: () => (geo.carLen + 11) * 34 * 54}[s.kind]?.() ?? 100 * (33 + s.h) * (Math.max(s.z0 + s.len, 90) - 22);
  return {body: Math.round(box / body ** 3), drawer: Math.round(27.25 * 15 * 41 / drawer ** 3)};
}
