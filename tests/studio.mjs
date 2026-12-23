// node tests/studio.mjs. What the Studio menu calculates with: ray tree, grids of the heat solver, warm-up answers, settings. No graphics chip needed.
import assert from 'node:assert/strict';
import {readFileSync as read} from 'node:fs';
import {buildBVH, castRay, hitTriangle} from '../js/studio/bvh.js';
import {bodyGrid, drawerGrid, showBody, showDrawer, sizeOf, LEG_CONTACT} from '../js/studio/heat_grid.js';
import {PICTURE, PRESETS, withPreset, presetOf, clean} from '../js/studio/settings.js';
import {unpackHeat, headHeat, solvedHeat, finFilm, finHeat, ledAt, PAD_DROP, LOST, R_JS, R_BOARD} from '../bar/js/uvhead_heat.js';
import {coolerOf} from '../bar/js/head_films.js';
import {traceHead, sameLight, HEAD_ASSETS} from '../bar/js/uvhead_optics.js';
import {UV_DESIGN, UV_FAN_DESIGN, UV_BOX_DESIGN, UV_WATER_DESIGN} from '../bar/js/lens_config.js';
const near = (a, b, tol, name) => assert.ok(Math.abs(a - b) <= tol, `${name}: ${a} instead of ${b} ± ${tol}`), json = f => JSON.parse(read(new URL(f, import.meta.url), 'utf8'));
const bytes = f => { const b = read(new URL(f, import.meta.url)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };

// ---- ray tree: the same triangle as trying them all
{
  let seed = 7; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647, n = 1500, pos = new Float32Array(9 * n); for (let i = 0; i < n; i++) { const c = [rnd() * 10, rnd() * 10, rnd() * 10]; for (let k = 0; k < 9; k++) pos[9 * i + k] = c[k % 3] + (rnd() - .5) * 2; }
  const tree = buildBVH(pos); assert.equal(new Set(tree.order).size, n); let hits = 0;
  for (let r = 0; r < 300; r++) { const o = [rnd() * 10, rnd() * 10, -4], d = [rnd() - .5, rnd() - .5, 1]; let best = Infinity; for (let i = 0; i < n; i++) best = Math.min(best, hitTriangle(pos, i, o, d)); const h = castRay(tree, pos, o, d); if (best === Infinity) assert.equal(h, null); else { hits++; near(h.t, best, 1e-9, 'nearest triangle'); } } assert.ok(hits > 150);
}

// ---- heat of all four heads: both grids solved here with conjugate gradients, the way heat3d.js does it on the graphics chip
const load = optic => { const dir = '../bar/assets/' + HEAD_ASSETS[optic] + '/'; return {geo: json(dir + 'uvhead.json').geo, D: unpackHeat(json(dir + 'heat.json'), bytes(dir + 'heat.bin'))}; };
/** Pieces of a grid that have no connection with each other, each with the heat of the LEDs and of the drawer that it gets. */
function pieces(g) {
  const [nx, ny, nz] = g.n, {across, w} = g.at, at = (x, y, z) => (Math.floor(z / across) * ny + y) * w + z % across * nx + x, seen = new Uint8Array(nx * ny * nz), out = [];
  for (let q0 = 0; q0 < seen.length; q0++) {
    const p0 = [q0 % nx, Math.floor(q0 / nx) % ny, Math.floor(q0 / (nx * ny))]; if (seen[q0] || !(g.G[4 * at(...p0) + 3] > 0)) continue; const piece = {cells: 0, led: 0, legs: 0}, todo = [p0]; seen[q0] = 1;
    while (todo.length) { const [x, y, z] = todo.pop(), o = at(x, y, z); piece.cells++; piece.led += g.Q[4 * o]; piece.legs += g.Q[4 * o + 1]; const go = (X, Y, Z, k) => { const q = (Z * ny + Y) * nx + X; if (k > 0 && !seen[q]) { seen[q] = 1; todo.push([X, Y, Z]); } }; go(x + 1, y, z, g.G[4 * o]); go(x, y + 1, z, g.G[4 * o + 1]); go(x, y, z + 1, g.G[4 * o + 2]); if (x) go(x - 1, y, z, g.G[4 * at(x - 1, y, z)]); if (y) go(x, y - 1, z, g.G[4 * at(x, y - 1, z) + 1]); if (z) go(x, y, z - 1, g.G[4 * at(x, y, z - 1) + 2]); }
    out.push(piece);
  }
  return out;
}
function solver(g) {
  const [nx, ny, nz] = g.n, {across, w} = g.at, at = (x, y, z) => (Math.floor(z / across) * ny + y) * w + z % across * nx + x, number = new Int32Array(g.G.length / 4).fill(-1), cells = [], along = []; for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) { const o = at(x, y, z); if (g.G[4 * o + 3] > 0) { number[o] = cells.length; cells.push(o); along.push((x + .5) / nx - .5); } }
  // the cells that count, one after the other, and their couplings: once per pair, both ways
  const n = cells.length, I = [], J = [], K = []; for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) { const o = at(x, y, z); for (let a = 0; a < 3; a++) { const k = g.G[4 * o + a]; if (k > 0) { I.push(number[o]); J.push(number[at(x + (a === 0), y + (a === 1), z + (a === 2))]); K.push(k); } } }
  const from = Int32Array.from(I), to = Int32Array.from(J), much = Float64Array.from(K), m = much.length, take = (F, c) => Float64Array.from(cells, o => F[4 * o + c]), total = take(g.G, 3), S = [0, 1, 2].map(c => take(g.S, c)), Q = [0, 1].map(c => take(g.Q, c)), W = [0, 1, 2, 3].map(c => take(g.W, c)), T = new Float64Array(n), own = new Float64Array(n);
  for (let e = 0; e < m; e++) { own[from[e]] += much[e]; own[to[e]] += much[e]; } let off = 0; for (let i = 0; i < n; i++) off = Math.max(off, Math.abs(own[i] / total[i] - 1)); assert.ok(off < 1e-4, 'sum of the conductances of a cell'); const sum = F => { let s = 0; for (let i = 0; i < n; i++) s += T[i] * F[i]; return s; };
  return {T, solve({film, air, power}) {
    const d = new Float64Array(n), r = new Float64Array(n), p = new Float64Array(n), q = new Float64Array(n), A = (x, y) => { for (let i = 0; i < n; i++) y[i] = d[i] * x[i]; for (let e = 0; e < m; e++) { const i = from[e], j = to[e], k = much[e]; y[i] -= k * x[j]; y[j] -= k * x[i]; } };
    for (let i = 0; i < n; i++) d[i] = total[i] + S[0][i] * film[0] + S[1][i] * film[1]; A(T, q); let s = 0, first = 0; for (let i = 0; i < n; i++) { const b = Q[0][i] * power[0] + Q[1][i] * power[1] + S[0][i] * film[0] * (air[0] + (air[2] ?? 0) * along[i]) + S[1][i] * film[1] * air[1]; r[i] = b - q[i]; p[i] = r[i] / d[i]; s += r[i] * p[i]; first += b * b / d[i]; }
    const stop = first * 1e-10 + 1e-14; let k = 0; for (; k < 3000 && s > stop; k++) { A(p, q); let pq = 0; for (let i = 0; i < n; i++) pq += p[i] * q[i]; const a = s / pq; let t = 0; for (let i = 0; i < n; i++) { T[i] += a * p[i]; r[i] -= a * q[i]; t += r[i] * r[i] / d[i]; } const b = t / s; s = t; for (let i = 0; i < n; i++) p[i] = r[i] / d[i] + b * p[i]; } return k;
  }, mean: c => sum(W[c]), film: c => sum(S[c]), top: () => T.reduce((a, v) => Math.max(a, v), 0)};
}
const {geo, D} = load('rodlens'), design = UV_DESIGN, light = {}, absorbedBy = optic => { const l = light[sameLight(optic)] ??= traceHead({head: optic, nLed: 8}, {nRays: 60000, keepPaths: 0}); return {map: l.filtMap, nx: l.nfx, nu: l.nfu, fx: l.fx, fu: l.fu}; };
const body = bodyGrid(geo, 2, 8192), glass = drawerGrid(geo, .5, absorbedBy('rodlens'), 8192);
near(body.area[0] * 2, 18 * 2 * .03 * .15 + .16 * .15, .012, 'area between the fins, m2'); near(body.heat * 2 / 896, 2 * .85, .45, 'kg of metal in carrier and heatsink'); for (const F of [body.Q, body.W, glass.Q, glass.W]) for (let c = 0; c < 4; c++) { let t = 0; for (let o = c; o < F.length; o += 4) t += F[o]; assert.ok(t === 0 || Math.abs(t - 1) < 1e-3, 'shares add up'); }
/** What this solver finds in the final state (°C), and by how much the design calculation, which is on the safe side, may lie above it. */
const EXPECTED = [[UV_DESIGN, 72.8, 51.9, 91, 8], [UV_FAN_DESIGN, 55.9, 35.1, 82.3, 4], [UV_BOX_DESIGN, 56.7, 47.4, 62.5, 6], [UV_WATER_DESIGN, 36, 26.7, 47.3, 3]];
for (const [d, wantLed, wantCooler, wantFilter, apart] of EXPECTED) {
  const {geo, D} = load(d.optic), name = d.optic, ref = headHeat(D, d).steady, room = d.ambient, cooler = coolerOf(geo, D, d);
  // whatever the size of the cells: one piece of metal, or some of the heat would have nowhere to go
  for (const h of [2, 1]) { const g = bodyGrid(geo, h, 8192), all = pieces(g), big = all.sort((a, b) => b.cells - a.cells)[0]; near(big.led, 1, 1e-6, name + ': heat of the LEDs reaches the cooler, cells of ' + h); near(big.legs, 1, 1e-6, name + ': heat of the drawer reaches the cooler, cells of ' + h); near(sizeOf(geo, h, .5).body / (g.n[0] * g.n[1] * g.n[2]), 1, .1, name + ': size known before'); }
  const grid = bodyGrid(geo, 2, 8192), drawer = drawerGrid(geo, .5, absorbedBy(d.optic), 8192), a = solver(grid), b = solver(drawer); a.T.fill(ref.S); b.T.fill(ref.rails - room); const s = {S: ref.S, water: 0, toLegs: ref.lost * .75}; let chip = ref.chip, out, down, led, lost;
  for (let i = 0; i < 4; i++) {
    const e = ledAt(d.current, chip); led = 8 * (e.pEl - e.pOpt); lost = 8 * e.pOpt * LOST; const filt = lost * D.heat.filter / D.heat.lost, {film, air} = cooler.film(grid, s, led); a.solve({film, air, power: [led / grid.sym, s.toLegs / grid.sym]}); s.fa = [0, 1, 2].map(a.film); if (!cooler.wet) s.S = a.mean(0);
    out = grid.sym * (film[0] * (s.fa[0] - grid.area[0] * (air[0] + air[2] * grid.lean)) + film[1] * s.fa[1]); const legs = a.mean(2), below = Math.min(6, legs); b.solve({film: [LEG_CONTACT, 12], air: [legs, below], power: [filt / 4, (lost - filt) / 4]}); const gets = 4 * LEG_CONTACT * (b.film(0) - drawer.area[0] * legs); s.toLegs = i ? (s.toLegs + 2 * gets) / 3 : gets; down = 48 * (b.film(1) - drawer.area[1] * below);
    chip = room + a.top() + (PAD_DROP / D.heat.led + cooler.extra) * led + led / 8 * (R_JS + R_BOARD);
  }
  const filter = room + b.top(), fins = room + s.S; near((out + down) / (led + lost), 1, .006, name + ': heat out over heat in');
  near(chip, wantLed, 1, name + ': LED'); near(fins, wantCooler, .8, name + ': cooler'); near(filter, wantFilter, 2, name + ': filter'); assert.ok(chip < ref.chip + .5 && ref.chip - chip < apart, name + ': LED close to the design calculation, which is on the safe side');
  console.log(`${name}: LED ${chip.toFixed(1)} (design ${ref.chip.toFixed(1)}), cooler ${fins.toFixed(1)} (${ref.fins.toFixed(1)}), filter ${filter.toFixed(1)} (${ref.filter.toFixed(1)}) °C, ${out.toFixed(1)} W through the cooler, ${down.toFixed(1)} W below`);
}
// the film as numbers gives the same heat as the formula of the design
{ const {h, tips, rad} = finFilm(30, 25), m = Math.sqrt(2 * h / (200 * 2.7e-3)) * .03; near(2 * (h * 9 * .066 * .15 * Math.tanh(m) / m * 30 + tips * .022 * .15 * 30 + rad * .015), finHeat(30, 25), 1e-9, 'fin film'); near(finHeat(30, 25), 29.55, .1, 'W at 30 K'); }

// ---- what is shown of a run: every solved cell counts once, a warm-up answers like the design calculation
{
  for (const s of [showBody(body), showDrawer(glass)]) { const seen = new Float64Array(s.share.length); for (const k of s.to) if (k >= 0) seen[k] += s.share[k]; assert.ok(seen.every(v => v === 0 || Math.abs(v - 1) < 1e-5)); const known = new Set(s.to); for (let i = 0; i < s.fill.length; i += 2) { assert.ok(known.has(s.fill[i])); known.add(s.fill[i + 1]); } }
  const H = headHeat(D, design); H.geo = geo; const shape = (lo, hi) => ({body: {shape: [2, 2, 2, 2], x0: 0, y0: 0, z0: 0, dx: 100, dy: 40, dz: 100, range: [[lo, hi], [lo, hi]], top: 1e3}, glass: {shape: [2, 2, 4], nx: 2, dx: 14, u0: 0, w0: 0, d: 20, range: [[lo, hi], [lo, hi], [lo, hi], [lo, hi]]}});
  const shot = (t, v) => ({t, D: shape(0, v), bodyData: new Uint8Array(16).fill(255), glassData: new Uint8Array(32).fill(255), S: v * .6, seat: v * .7, board: v * .75, leg: v * .7, carrier: v * .68, rails: v, rod: v, filter: v * 1.4, filterEdge: v, lens: v, chip: 25 + v, led: 23, lost: 6, pEl: 4.27, pOpt: 1.4, air: 0});
  const R = solvedHeat(H, [shot(0, 1e-3), shot(100, 20), shot(200, 40)]), mid = R.at(150), F = R.field(mid); near(mid.chip, 55, 1e-6, 'LED between two shots'); near(F.carrier(10, 30, 60), 55, .2, 'carrier between two shots'); near(F.filter(1, 10, 5), 55, .2, 'filter between two shots'); near(R.at(Infinity).fins, 49, 1e-6, 'fins at the end'); assert.equal(R.snaps.length, 3); near(R.tj, 65, 1e-6, 'LED at the end');
}

// ---- settings: a preset is recognised again, taste stays, nonsense is replaced
for (const name in PRESETS) assert.equal(presetOf(withPreset(PICTURE, name)), name);
{ const mine = {...withPreset(PICTURE, 'max'), light: 'daylight', housing: 'grey'}; assert.equal(presetOf(mine), 'max'); assert.equal(withPreset(mine, 'high').light, 'daylight'); assert.equal(presetOf({...mine, samples: 256}), 'custom'); const c = clean({engine: 'magic', samples: NaN, belt: 'velvet', exposure: 1}, {belt: {pu: 1}}); assert.equal(c.engine, 'raster'); assert.equal(c.samples, PICTURE.samples); assert.equal(c.belt, 'pu'); assert.equal(c.exposure, 1); }
console.log('Studio: ray tree, heat grids, warm-up and settings passed.');
