/**
 * Heat of the UV line head. The temperature fields come from the 3D heat calculation of the design (8 LEDs, 1.1 A, 25 °C room,
 * assets/uvhead/heat.*). They are scaled here: everything above the mean fin temperature grows with the heat, the fin temperature
 * follows still-air convection between the fins plus radiation. Warm-up: seven masses per bar. Nothing has been measured yet.
 * Head with fans (assets/uvhead-fan): the tube follows the thermal resistance calculated for the chosen air flow, simulated or, as the
 * safe case, only as good as the data sheet of the tube with poor contacts.
 * Head without fan (assets/uvhead-box): the hood gives the heat to rising air (temperature difference to the power 1.25) and as radiation.
 * Water-cooled head (assets/uvhead-water): the water follows the small cooling unit, everything above it the flow. Both simulated or pessimistic.
 * NIR station (d.led 'nir'): the same metal with the heat of the 980 nm LEDs. No filter takes up light, so the lens is as warm as its rails.
 */
import {turbo} from './colormaps.js';
import {HEAD_ASSETS} from './uvhead_optics.js';
import {LEDS, ledAt, headLed} from './leds.js';
export {ledAt};

const at = (file, kind) => new URL('../assets/' + HEAD_ASSETS[kind] + '/' + file + '?v=box1', import.meta.url).href;
export const HEAD_T_END = 7200;                         // the big heatsinks need more than an hour
/** Length of the warm-up curve in s: the small tubes with fans and the water are warm after about 20 minutes. */
export const headEnd = kind => kind === 'rodfan' || kind === 'rodwater' ? 3600 : HEAD_T_END;
export const R_JS = 3.9, R_JS_WORST = 5.7, R_BOARD = 1.7;      // K/W: LED typical / worst, board layer under one LED
export const PAD_DROP = .4, LOST = .576, LOST_NIR = .433;      // K over the graphite pad at the reference heat; share of the UV and of the NIR light that stays in the head
export const WATER = 66.2;                              // W/K that one l/min of coolant carries

const store = new Map();
export function loadHeat(kind = 'rodlens') {
  if (!store.has(kind)) store.set(kind, Promise.all([fetch(at('heat.json', kind)).then(r => r.json()), fetch(at('heat.bin', kind)).then(r => r.arrayBuffer())]).then(([m, b]) => unpackHeat(m, b)).catch(e => { store.delete(kind); throw e; }));
  return store.get(kind);
}
export function unpackHeat(meta, buffer) {
  const nb = meta.body.shape.reduce((a, v) => a * v), ng = meta.glass.shape.reduce((a, v) => a * v);
  if (buffer.byteLength !== nb + ng) throw Error('Heat data incomplete');
  return {...meta, bodyData: new Uint8Array(buffer, 0, nb), glassData: new Uint8Array(buffer, nb, ng)};
}

/** Still air at one heatsink, SK 47 200 x 40 mm with upright fins of length H (m), at a mean rise dT. W/m2K between the fins and at their tips, W per m2 of radiation. */
export function finFilm(dT, room, H = .15) {
  const Tk = room + dT / 2 + 273.15, k = .0241 * (Tk / 273.15) ** .9, mu = 1.716e-5 * (Tk / 273.15) ** 1.5 * (273.15 + 111) / (Tk + 111);
  const nu = mu / (1.1839 * 298.15 / Tk), Pr = .71, beta = 1 / Tk, s = 7.25e-3;
  const El = 9.81 * beta * dT * s ** 3 / nu ** 2 * Pr * s / H, h = (576 / El ** 2 + 2.873 / Math.sqrt(El)) ** -.5 * k / s;
  return {h, tips: .59 * (9.81 * beta * dT * H ** 3 / nu ** 2 * Pr) ** .25 * k / H, rad: .85 * 5.67e-8 * ((room + dT + 273.15) ** 4 - (room + 273.15) ** 4)};
}
/** Heat (W) that this heatsink gives away. */
export function finHeat(dT, room, H = .15) {
  if (dT <= 0) return 0; const hf = .03, {h, tips, rad} = finFilm(dT, room, H), m = Math.sqrt(2 * h / (200 * 2.7e-3)) * hf, eta = Math.tanh(m) / m;
  return 2 * (h * 9 * (2 * hf + 6e-3) * H * eta * dT + tips * (8 * 1.5e-3 + 2 * 5e-3) * H * dT + rad * .1 * H);
}
/** Heat (W) of one bar that the hood of the head without fan gives away at a mean rise T. t: one of the two calculated cases. */
export function hoodHeat(T, room, t) {
  if (T <= 0) return 0;
  const r4 = (a, b) => (a + 273.15) ** 4 - (b + 273.15) ** 4;
  return t.conv * (T / t.S) ** 1.25 + t.rad * r4(room + T, room) / r4(25 + t.S, 25);
}
/** Rise at which a cooler gives away P. */
function riseFor(P, give) {
  let lo = 0, hi = 150;
  for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (give(m) < P) lo = m; else hi = m; }
  return (lo + hi) / 2;
}

/** Straight line between the calculated air flows. */
export function between(q, v, x) { let i = 0; while (i + 2 < q.length && q[i + 1] < x) i++; const t = Math.max(0, Math.min(1, (x - q[i]) / (q[i + 1] - q[i]))); return v[i] + (v[i + 1] - v[i]) * t; }
/** What the cooler of this head does (a run of the Simulation menu brings its own fin temperature): rise of its mean temperature for a heat in W, heat it gives away at a rise, and K above it at the reference heat. */
function cooler(D, d) {
  if (D.solved) { const {S, P} = D.solved, n = D.fan ? 1 : .8; return {rise: q => S * (q / P) ** n, give: T => P * (Math.max(0, T) / S) ** (1 / n), board: D.board, leg: D.leg, carrier: D.carrier, probe: D.leg, air: D.solved.air ?? 0, flow: D.solved.flow, warms: D.solved.warms}; }
  if (D.box) { const t = d.safe ? D.box.safe : D.box.sim, give = T => hoodHeat(T, d.ambient, t); return {rise: P => riseFor(P, give), give, board: t.board, leg: t.leg, carrier: t.carrier, probe: t.probe}; }
  if (D.water) {                                             // both bars, the pump and perhaps the NIR lamp warm the same water
    const W = D.water, t = d.safe ? W.safe : W.sim, UA = d.safe ? W.unitWorst : W.unit, flow = (d.flow ?? W.q0) * (d.safe ? W.worse : 1), own = (W.pump + (d.nirOn ? W.nir : 0)) / UA, warms = 1 / (WATER * flow), k = 2 / UA + warms, v = x => between(W.q, t[x], flow);
    return {rise: P => k * P + own, give: T => (T - own) / k, board: v('board'), leg: v('leg'), carrier: v('carrier'), probe: v('probe'), flow, warms};
  }
  if (!D.fan) { const give = T => finHeat(T, d.ambient); return {rise: P => riseFor(P, give), give, board: D.board, leg: D.leg, carrier: D.carrier}; }
  const t = d.safe ? D.fan.safe : D.fan.sim, v = k => between(D.fan.q, t[k], d.airQ ?? D.fan.q0), R = v('R');
  return {R, rise: P => P * R, give: T => T / R, board: v('board'), leg: v('leg'), carrier: v('carrier'), probe: v('probe'), air: v('air')};
}

/** Steady state and warm-up of one bar. d: {nLed, current, ambient}, with fans also {airQ, safe}, without fan {safe}, with water {flow, nirOn, safe}. */
export function headHeat(D, d) {
  const a = d.current, n = d.nLed, room = d.ambient, ref = D.heat, K = cooler(D, d), tEnd = D.fan || D.water ? 3600 : HEAD_T_END;
  // nothing is known yet about the spread of the NIR LEDs: the hottest one counts like the others
  const nir = d.led === 'nir', stays = nir ? LOST_NIR : LOST, Rjs = nir ? LEDS.nir.rthJs : R_JS, Rworst = nir ? LEDS.nir.rthJs : R_JS_WORST;
  let chip = room + 50, e, led, lost, P, S, f;
  for (let i = 0; i < 12; i++) {
    e = headLed(d.led, a, chip); led = n * (e.pEl - e.pOpt); lost = n * e.pOpt * stays; P = led + lost; S = K.rise(P); f = P / (ref.led + ref.lost);
    chip = room + S + K.board * f + PAD_DROP * led / ref.led + (led / n) * (Rjs + R_BOARD);
  }
  const g = lost / ref.lost, q = led / n, seat = room + S + K.board * f, board = seat + PAD_DROP * led / ref.led, leg = room + S + K.leg * f;
  const st = {room, a, n, S, f, g, q, led, lost, P, seat, board, leg, fins: room + S, chip, worst: board + q * (Rworst + R_BOARD), carrier: room + S + K.carrier * f, K, kc: K.carrier / D.carrier, airOut: D.fan ? room + K.air * P : null, probe: K.probe === undefined ? null : room + S + K.probe * f, waterOut: D.water ? room + S + K.warms * P : null, flow: K.flow ?? null,
    rails: leg + D.rails * g, rod: leg + D.rod * g, filter: nir ? null : leg + D.filter * g, filterEdge: nir ? null : leg + D.filterEdge * g, lens: leg + (nir ? D.rails : D.lens) * g, pEl: n * e.pEl, pOpt: n * e.pOpt};
  // ---- warm-up: heatsink, carrier, board, rails, rod, filter, lens
  const J = D.J, Pf = nir ? 0 : ref.filter * g, Pl = .45 * Pf, Tc = st.carrier - room;
  const G = {cs: P / Math.max(Tc - S, .01), bc: led / Math.max(board - room - Tc, .01), rc: lost / Math.max(st.rails - room - Tc, .01), fr: nir ? 0 : Pf / Math.max(st.filter - st.rails, .01), lr: nir ? .45 * ref.filter / (D.lens - D.rails) : Pl / Math.max(st.lens - st.rails, .01), or: J.rod / 160};
  const T = {s: 0, c: 0, b: 0, r: 0, o: 0, f: 0, l: 0}, hist = [], dt = .25, Q = Float64Array.from({length: 151}, (_, i) => K.give(i));
  const lose = x => { const i = Math.min(149, Math.max(0, x | 0)); return Q[i] + (x - i) * (Q[i + 1] - Q[i]); };
  let next = 0;
  for (let k = 0, t = 0; t <= tEnd + .01; k++, t = k * dt) {
    if (t >= next - 1e-6) {
      hist.push({t, S: T.s, c: T.c, b: T.b, r: T.r, o: T.o, f: T.f, l: T.l, tj: room + T.b + (t > .5 ? q * (Rjs + R_BOARD) : t > 0 ? q * Rjs : 0)});
      next += t < 60 ? 2 : t < 900 ? 15 : 60;
    }
    const qc = G.cs * (T.c - T.s), qb = G.bc * (T.b - T.c), qr = G.rc * (T.r - T.c), qf = G.fr * (T.f - T.r), ql = G.lr * (T.l - T.r);
    T.s += dt * (qc - lose(T.s)) / J.sink; T.c += dt * (qb + qr - qc) / J.carrier; T.b += dt * (led - qb) / J.board;
    T.r += dt * (lost - Pf - Pl + qf + ql - qr) / J.rails; T.f += dt * (Pf - qf) / J.filter; T.l += dt * (Pl - ql) / J.lens; T.o += dt * G.or * (T.r - T.o) / J.rod;
  }
  const end = hist.at(-1), share = (x, y) => y > .01 ? Math.min(1, Math.max(0, x / y)) : 1;
  // the factors that turn the steady fields into the fields at a time t (Infinity = steady)
  const pale = nir ? D.rails / D.lens : 1;                     // the field of the lens was solved with a filter lying on it
  function at(t) {
    if (!(t < Infinity)) return {t: Infinity, S, body: 1, rails: 1, rod: 1, filter: 1, lens: pale, chip, board, fins: st.fins, carrier: st.carrier, filterMax: st.filter, lensMax: st.lens, worst: st.worst};
    let i = 0; while (i + 1 < hist.length && hist[i + 1].t <= t) i++;
    const p = hist[i], w = hist[Math.min(i + 1, hist.length - 1)], x = w.t > p.t ? (t - p.t) / (w.t - p.t) : 0, h = {}; for (const key in p) h[key] = p[key] + x * (w[key] - p[key]);
    const body = share(h.c - h.S, st.carrier - room - S), legNow = room + h.S + K.leg * f * body, k = (v, full) => share(room + v - legNow, full);
    const rails = k(h.r, st.rails - leg), filter = nir ? 1 : k(h.f, st.filter - leg), lens = k(h.l, st.lens - leg);
    return {t, S: h.S, body, rails, rod: k(h.o, st.rod - leg), filter, lens: lens * pale, chip: h.tj, board: room + h.b, fins: room + h.S, carrier: room + h.c, filterMax: nir ? null : legNow + D.filter * g * filter, lensMax: legNow + D.lens * g * lens * pale, worst: h.tj + (st.worst - chip) * (t > .5 ? 1 : 0)};
  }
  const target = room + .95 * (chip - room), t95 = hist.find(h => h.tj >= target)?.t ?? null;
  const snaps = hist.map(h => { const s = at(h.t); return {t: h.t, hist: {t: h.t, tj: s.chip, filterMax: s.filterMax, boardMax: s.board, heatsinkMean: s.fins, pOpt: e.pOpt}}; });
  return {data: D, steady: st, at, snaps, t95, tj: chip, end, field: s => fieldAt(D, st, s)};
}

/**
 * A warm-up solved by the Simulation menu, with the same answers as headHeat. shots: one per step of time, their fields hold K above the room:
 * {t, body, glass (bytes), D (their shapes and ranges), S, chip, board, carrier, leg, rails, rod, filter, filterEdge, lens, led, lost, pEl, pOpt, airOut}.
 */
export function solvedHeat(H, shots) {
  const last = shots[shots.length - 1], {room, n, a} = H.steady, q = last.led / n, up = v => room + v, scratch = {};
  const st = {...H.steady, S: 0, f: 1, g: 1, kc: 1, K: {...H.steady.K, leg: 0, carrier: 1, board: 0}, q, led: last.led, lost: last.lost, P: last.led + last.lost, seat: up(last.seat), board: up(last.board), leg: up(last.leg), fins: up(last.S), chip: last.chip, worst: last.chip + q * (R_JS_WORST - R_JS), carrier: up(last.carrier), rails: up(last.rails), rod: up(last.rod), filter: up(last.filter), filterEdge: up(last.filterEdge), lens: up(last.lens), pEl: n * last.pEl, pOpt: n * last.pOpt};
  if (H.steady.airOut !== null) st.airOut = room + last.air; if (H.steady.probe !== null) st.probe = up(last.leg); if (H.steady.waterOut !== null) st.waterOut = up(last.S) + H.steady.K.warms * (last.led + last.lost);
  /** The field between two shots, in bytes again. */
  function blend(p, w, k) {
    const out = {...p.D, body: {...p.D.body}, glass: {...p.D.glass}}; for (const [bytes, part, ch] of [['bodyData', 'body', 2], ['glassData', 'glass', 4]]) {
      const A = p[bytes], B = w[bytes], range = p.D[part].range.map((r, c) => r.map((v, i) => v + (w.D[part].range[c][i] - v) * k)), size = r => r[1] - r[0], a = range.map((r, c) => (1 - k) * size(p.D[part].range[c]) / Math.max(1e-9, size(r))), b = range.map((r, c) => k * size(w.D[part].range[c]) / Math.max(1e-9, size(r)));
      const o = scratch[bytes]?.length === A.length ? scratch[bytes] : scratch[bytes] = new Uint8Array(A.length); for (let c = 0; c < ch; c++) for (let i = c; i < A.length; i += ch) o[i] = a[c] * A[i] + b[c] * B[i] + .5; out[part].range = range; out[bytes] = o;
    }
    return out;
  }
  function at(t) {
    let i = 0; while (i + 1 < shots.length && shots[i + 1].t <= t) i++; const p = shots[i], w = shots[Math.min(i + 1, shots.length - 1)], k = Number.isFinite(t) && w.t > p.t ? Math.max(0, Math.min(1, (t - p.t) / (w.t - p.t))) : 0, v = key => p[key] + (w[key] - p[key]) * k;
    return {t, S: 0, body: 1, rails: 1, rod: 1, filter: 1, lens: 1, chip: v('chip'), board: up(v('board')), fins: up(v('S')), carrier: up(v('carrier')), filterMax: up(v('filter')), lensMax: up(v('lens')), worst: v('chip') + v('led') / n * (R_JS_WORST - R_JS) * (t > .5 ? 1 : 0), D: k > .002 ? blend(p, w, k) : {...p.D, bodyData: p.bodyData, glassData: p.glassData}};
  }
  const snaps = shots.map(s => ({t: s.t, hist: {t: s.t, tj: s.chip, filterMax: up(s.filter), boardMax: up(s.board), heatsinkMean: up(s.S), pOpt: s.pOpt}})), t95 = snaps.find(s => s.hist.tj >= room + .95 * (last.chip - room))?.t ?? null;
  return {data: H.data, geo: H.geo, steady: st, at, snaps, t95, tj: last.chip, end: snaps[snaps.length - 1].hist, field: s => fieldAt(s.D, st, s)};
}

/** Temperature (°C) at a point of the assembled head, by part. Y, Z: head frame (mirror image for the other bar); u, w: bar frame. */
function fieldAt(D, st, s) {
  const B = D.body, [nz, ny, nx, nc] = B.shape, G = D.glass, [nw, nu, ng] = G.shape, along = G.nx ?? 1, top = B.top ?? 46.5, base = st.room + s.S, legNow = base + st.K.leg * st.f * s.body;
  const lerp = (a, i, j, t) => a[i] + (a[j] - a[i]) * t, clamp = (v, n) => Math.max(0, Math.min(n - 1, v));
  function body(ch, x, y, z) {
    const X = clamp(((B.full ? x : Math.abs(x)) - B.x0) / B.dx - .5, nx), Y = clamp((Math.abs(y) - B.y0) / B.dy - .5, ny), Z = clamp((z - B.z0) / B.dz - .5, nz);
    const i = X | 0, j = Y | 0, k = Z | 0, i1 = Math.min(nx - 1, i + 1), j1 = Math.min(ny - 1, j + 1), k1 = Math.min(nz - 1, k + 1), a = D.bodyData, id = (p, q, r) => ((r * ny + q) * nx + p) * nc + ch;
    const v00 = lerp(a, id(i, j, k), id(i1, j, k), X - i), v10 = lerp(a, id(i, j1, k), id(i1, j1, k), X - i), v01 = lerp(a, id(i, j, k1), id(i1, j, k1), X - i), v11 = lerp(a, id(i, j1, k1), id(i1, j1, k1), X - i);
    const v0 = v00 + (v10 - v00) * (Y - j), v1 = v01 + (v11 - v01) * (Y - j), [lo, hi] = B.range[ch];
    return base + (lo + (v0 + (v1 - v0) * (Z - k)) / 255 * (hi - lo)) * st.f * s.body * (ch ? 1 : st.kc);
  }
  function glass(ch, u, w, x = 0) {
    const U = clamp((Math.abs(u) - G.u0) / G.d - .5, nu), W = clamp((w - G.w0) / G.d - .5, nw), i = U | 0, j = W | 0, i1 = Math.min(nu - 1, i + 1), j1 = Math.min(nw - 1, j + 1), a = D.glassData, X = along > 1 ? clamp(Math.abs(x) / G.dx - .5, along) : 0, l = X | 0, l1 = Math.min(along - 1, l + 1), id = (p, q) => ((l * nw + q) * nu + p) * ng + ch, far = (l1 - l) * nw * nu * ng;
    const near = o => { const v0 = a[id(i, j) + o] + (a[id(i1, j) + o] - a[id(i, j) + o]) * (U - i), v1 = a[id(i, j1) + o] + (a[id(i1, j1) + o] - a[id(i, j1) + o]) * (U - i); return v0 + (v1 - v0) * (W - j); }, here = near(0), value = far ? here + (near(far) - here) * (X - l) : here;
    const [lo, hi] = G.range[ch], k = [s.rails, s.rod, s.filter, s.lens][ch];
    return legNow + (lo + value / 255 * (hi - lo)) * st.g * k;
  }
  return {carrier: (x, y, z) => body(0, x, y, z), sink: (x, y, z) => body(1, x, B.full ? y : Math.min(Math.abs(y), top), z), along: along > 1, finDrop: B.top ? 0 : .3, rail: (u, w, x) => glass(0, u, w, x), rod: (u, w, x) => glass(1, u, w, x), filter: (u, w, x) => glass(2, u, w, x), lens: (u, w, x) => glass(3, u, w, x), board: s.board, chip: s.chip};
}

/* ------------------------------------------------------------------ drawings of the solved sections */
const RAD = Math.PI / 180, STANDARD = {L: 45.25, tilt: 31}, turns = new WeakMap();
const turn = g => { let t = turns.get(g); if (!t) turns.set(g, t = {SI: Math.sin(g.tilt * RAD), CO: Math.cos(g.tilt * RAD), LL: g.L}); return t; };
/** Bar frame (u, w) to the head frame (y, z). g: outlines of the head (geo in uvhead.json); the standard head without it. */
export const headYZ = (u, w, g = STANDARD) => { const {SI, CO, LL} = turn(g); return [(LL - w) * SI + u * CO, (LL - w) * CO - u * SI]; };
const headUW = (y, z, g) => { const {SI, CO, LL} = turn(g); return [y * CO - z * SI, LL - (y * SI + z * CO)]; };
function within(pts, y, z) { let on = false; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) { const [a, b] = pts[i], [c, d] = pts[j]; if (b > z !== d > z && y < (c - a) * (z - b) / (d - b) + a) on = !on; } return on; }

/** One picture per part, clipped to the true outline: sharp edges at any size. */
function paintPart(ctx, path, box, value, lo, hi, res) {
  const [x0, y0, x1, y1] = box, w = Math.max(1, Math.ceil((x1 - x0) / res)), h = Math.max(1, Math.ceil((y1 - y0) / res)), img = new ImageData(w, h), k = 1 / Math.max(1e-6, hi - lo);
  let hot = -Infinity, at = null;
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const x = x0 + (i + .5) * res, y = y0 + (j + .5) * res, v = value(x, y), c = turbo(Math.max(0, Math.min(1, (v - lo) * k))), o = (j * w + i) * 4;
    img.data[o] = 255 * c[0]; img.data[o + 1] = 255 * c[1]; img.data[o + 2] = 255 * c[2]; img.data[o + 3] = 255;
    if (v > hot + 1e-6 || v > hot - 1e-6 && Math.abs(x) < Math.abs(at[0])) { hot = v; at = [x, y]; }      // of equal ones the most central
  }
  const off = new OffscreenCanvas(w, h); off.getContext('2d').putImageData(img, 0, 0);
  ctx.save(); ctx.clip(path, 'evenodd'); ctx.imageSmoothingEnabled = true; ctx.drawImage(off, x0, y0, w * res, h * res); ctx.restore();
  return {hot, at};
}
const poly = pts => { const p = new Path2D(); pts.forEach(([x, y], i) => i ? p.lineTo(x, y) : p.moveTo(x, y)); p.closePath(); return p; };
const boxOf = pts => [Math.min(...pts.map(p => p[0])), Math.min(...pts.map(p => p[1])), Math.max(...pts.map(p => p[0])), Math.max(...pts.map(p => p[1]))];
const arc = (cu, cw, r, a0, a1, n) => Array.from({length: n + 1}, (_, i) => { const a = a0 + (a1 - a0) * i / n; return [cu + r * Math.cos(a), cw + r * Math.sin(a)]; });

/**
 * Section across the line at an LED. The context has to be scaled to mm with x = Y and y = -Z.
 * bars: [1, -1] for both. Returns the hottest point.
 */
export function sectionAcross(ctx, H, s, lo, hi, {bars = [1, -1], x = 3.16, res = .5, line = .18, fins = true, glass = true, edge = 'rgba(6,8,12,.55)', neutral = '#343a46'} = {}) {
  const g = H.geo, T = H.field(s); let best = {hot: -Infinity};
  for (const b of bars) {
    const P = (u, w) => { const [y, z] = headYZ(u, w, g); return [b * y, -z]; }, out = [], uw = pts => pts.map(p => P(...p));
    const add = (pts, value, r = res) => out.push([pts, value, r]);
    const k = g.sink, tube = k.kind === 'tube', hood = k.kind === 'hood', water = k.kind === 'water', plain = !k.kind, y0 = k.y, z0 = k.z0, z1 = k.z0 + k.len, rect = (ya, yb, za, zb) => [[b * ya, -za], [b * yb, -za], [b * yb, -zb], [b * ya, -zb]], inBar = f => (X, Y) => { const [u, w] = headUW(b * X, -Y, g); return f(u, w, x); };
    if (tube) {                                              // closed tube, the fins are inside
      const p = poly(rect(y0, y0 + k.h, z0, z1)); p.addPath(poly(k.hole.map(([y, z]) => [b * y, -z]))); out.push([rect(y0, y0 + k.h, z0, z1), (X, Y) => T.sink(x, Math.abs(X), -Y), .5, p]);
    } else if (hood) {                                       // roof, bend and side wall; the cut runs through the opening for the camera
      add(hoodOutline(k).map(([y, z]) => [b * y, -z]), (X, Y) => T.sink(x, Math.abs(X), -Y), .5);
    } else if (plain) {
    if (fins) add(rect(y0 + k.base, y0 + k.h, z0, z1), (X, Y) => T.sink(x, X, -Y) - T.finDrop, 1);
    add(rect(y0, y0 + k.base, z0, z1), (X, Y) => T.sink(x, X, -Y), 1);
    }
    const body = g.carrier.map(([y, z]) => [b * y, -z]);
    if (water) {                                             // the channel is a hole in the carrier, filled with water
      const ring = arc(b * k.y, -k.z, k.d / 2, 0, 2 * Math.PI, 40), p = poly(body); p.addPath(poly(ring)); out.push([body, (X, Y) => T.carrier(x, X, -Y), 1, p]);
      add(ring, () => s.fins, .4);
    } else add(body, (X, Y) => T.carrier(x, X, -Y), 1);
    if (glass) {
    add(uw([[-12.3, -2.33], [12.3, -2.33], [12.3, -.73], [-12.3, -.73]]), () => T.board, 1);
    add(uw([[-1.75, -.68], [1.75, -.68], [1.75, .55], [-1.75, .55]]), () => T.chip, 1);
    for (const m of [1, -1]) {
      add(uw(g.rail.map(([u, w]) => [m * u, w])), inBar(T.rail));
      add(uw(arc(m * g.cord[0], g.cord[1], g.cord[2] / 2, 0, 2 * Math.PI, 20)), inBar(T.rail), .3);
    }
    add(uw(arc(0, g.rodW, g.rodD / 2, 0, 2 * Math.PI, 56)), inBar(T.rod), .4);
    const f = g.filtWidth / 2; if (H.steady.filter !== null) add(uw([[-f, g.filtW0], [f, g.filtW0], [f, g.filtW0 + g.filtT], [-f, g.filtW0 + g.filtT]]), inBar(T.filter), .25);
    add(uw(lensOutline(g)), inBar(T.lens), .3);
    }
    // housing: no heat calculated, only its outline
    ctx.fillStyle = neutral;
    for (const r of hood ? [rect(10.6, 12.1, 52, 87.9)] : water ? [rect(10.6, 12.1, 52, 75.9), rect(38.7, 40.2, 8, 30.9), rect(10.4, 38.4, 76.5, 78.4)] : tube ? [rect(10.6, 12.1, 52, 92.9), rect(38.7, 40.2, 8, 30.9), rect(10.4, 38.65, 93.5, 95), rect(37.15, 38.65, 80.8, 95)] : [rect(12.6, 14.1, 57, 130.3), rect(38.7, 40.2, 8, 30.9), rect(12.4, 36.6, 131.9, 133.4)]) ctx.fill(poly(r));
    for (const [pts, value, r, own] of out) {
      const path = own ?? poly(pts), h = paintPart(ctx, path, boxOf(pts), value, lo, hi, r); if (h.hot > best.hot) best = h;
      ctx.strokeStyle = edge; ctx.lineWidth = line; ctx.stroke(path);
    }
    if (fins && plain) { ctx.strokeStyle = 'rgba(6,8,12,.35)'; ctx.lineWidth = line; ctx.beginPath(); ctx.moveTo(b * (y0 + k.base), -z0); ctx.lineTo(b * (y0 + k.base), -z1); ctx.stroke(); }
  }
  return best;
}
/** Hood of the head without fan at a cut through the opening for the camera: roof, bend, side wall (Y, Z), one side. */
function hoodOutline(k) {
  const c = k.y - k.r, zc = k.zi - k.r, turn = (r, a0, a1) => arc(c, zc, r, a0, a1, 10), q = Math.PI / 2;
  return [[k.open[1] / 2, k.zi], [k.open[1] / 2, k.top], ...turn(k.r + k.t, q, 0), [k.y + k.t, k.z0], [k.y, k.z0], ...turn(k.r, 0, q)];
}
export const lensOutline = g => { const c = g.lensW0 + g.lensCT - g.lensR, h = g.lensWidth / 2, a = Math.asin(h / g.lensR); return [[-h, g.lensW0], [h, g.lensW0], ...arc(0, c, g.lensR, Math.PI / 2 - a, Math.PI / 2 + a, 24)]; };

/** Section along the line through the light axis. Context in mm, x along the line, y = -(distance above the flour along the axis). */
export function sectionAlong(ctx, H, s, lo, hi, {top = 112, line = .18, res = .5} = {}) {
  const g = H.geo, {SI, LL} = turn(g), T = H.field(s), Yw = w => -(LL - w), k = g.sink; let best = {hot: -Infinity};
  const yz = w => headYZ(0, w, g), wOf = y => LL - y / SI;                       // the axis leaves the carrier and enters the heatsink here
  const wBack = wOf(k.back ?? 37), w0 = wOf(k.y), w1 = wOf(k.y + (k.base ?? k.t ?? 0)), wt = LL - top, add = (x0, x1, wa, wb, value, r = res) => {
    const pts = [[x0, Yw(wa)], [x1, Yw(wa)], [x1, Yw(wb)], [x0, Yw(wb)]], path = poly(pts), h = paintPart(ctx, path, boxOf(pts), value, lo, hi, r); if (h.hot > best.hot) best = h;
    ctx.strokeStyle = 'rgba(6,8,12,.5)'; ctx.lineWidth = line; ctx.stroke(path);
  }, W = Y => LL + Y;
  if (k.kind === 'tube') {                                   // the axis runs up through the closed tube: its walls and fins are bars along the line
    const metal = w => { const [y, z] = yz(w); return y > k.y && y < k.y + k.h && z > k.z0 && z < k.z0 + k.len && !within(k.hole, y, z); };
    let from = null; for (let w = w0; w > wt; w -= .1) { const on = metal(w); if (on && from === null) from = w; if (from !== null && (!on || w - .1 <= wt)) { add(k.x0, k.x1, w, from, (X, Y) => { const [y, z] = yz(W(Y)); return T.sink(X, y, z); }, 1); from = null; } }
  } else if (k.kind === 'hood') {                            // only the side wall of the hood lies behind the carrier
    add(k.x0, k.x1, w1, w0, (X, Y) => { const [y, z] = yz(W(Y)); return T.sink(X, y, z); }, 1);
  } else if (!k.kind) {
  for (let i = 0; i < 18; i++) { const c = -85 + 10 * i; add(c - 1.35, c + 1.35, wt, w1, (X, Y) => { const [y, z] = yz(W(Y)); return T.sink(X, y, z) - T.finDrop; }, 1); }
  for (const m of [-1, 1]) add(m > 0 ? 92.6 : -100, m > 0 ? 100 : -92.6, wt, w1, (X, Y) => { const [y, z] = yz(W(Y)); return T.sink(X, y, z) - T.finDrop; }, 1);
  add(-100, 100, w1, w0, (X, Y) => { const [y, z] = yz(W(Y)); return T.sink(X, y, z); }, 1);
  }
  add(-g.carLen / 2, g.carLen / 2, wBack, -2.5, (X, Y) => { const [y, z] = yz(W(Y)); return T.carrier(X, y, z); }, 1);
  ctx.fillStyle = '#343a46'; for (const m of [-1, 1]) ctx.fillRect(m > 0 ? 25.25 : -27.25, Yw(1), 2, 39);
  add(g.pcb[0], g.pcb[1], -2.33, -.73, () => T.board, 1);
  const pitch = 50.5 / H.steady.n;
  for (let i = 0; i < H.steady.n; i++) { const c = (i - (H.steady.n - 1) / 2) * pitch; add(c - 1.75, c + 1.75, -.68, .55, () => T.chip, 1); }
  add(-25, 25, 1.15, 11.15, (X, Y) => T.rod(0, W(Y), X), .5);
  if (H.steady.filter !== null) add(-25, 25, g.filtW0, g.filtW0 + g.filtT, (X, Y) => T.filter(0, W(Y), X), .5);
  add(-25, 25, g.lensW0, g.lensW0 + g.lensCT, (X, Y) => T.lens(0, W(Y), X), .5);
  return best;
}

/** The ZWB2 filter seen along the light. along: relative absorbed light per mm of x (from the ray trace). Context in mm, y = -u. */
export function sectionFilter(ctx, H, s, lo, hi, along, {line = .1} = {}) {
  const T = H.field(s), wm = H.geo.filtW0 + H.geo.filtT / 2; let best = {hot: -Infinity};
  const edge = T.filter(6, wm), pts = [[-25, -6], [25, -6], [25, 6], [-25, 6]], path = poly(pts);
  for (const m of [1, -1]) { const q = [[-25.25, -m * 6], [25.25, -m * 6], [25.25, -m * 8.4], [-25.25, -m * 8.4]], h = paintPart(ctx, poly(q), boxOf(q), (X, Y) => T.rail(Math.abs(Y), wm, X), lo, hi, .5); if (h.hot > best.hot) best = h; }
  const h = paintPart(ctx, path, boxOf(pts), (X, Y) => T.along ? T.filter(Y, wm, X) : edge + (T.filter(Y, wm) - edge) * along(X), lo, hi, .25); if (h.hot > best.hot) best = h;
  ctx.strokeStyle = 'rgba(6,8,12,.6)'; ctx.lineWidth = line; ctx.stroke(path);
  return best;
}
/** Absorbed light along the filter, smoothed over the reach of heat in the glass (about 4 mm), 1 in the middle. */
export function filterProfile(trace) {
  const {filtMap, nfx, nfu, fx} = trace, half = nfx * fx / 2, row = new Float64Array(nfx);
  for (let j = 0; j < nfu; j++) for (let i = 0; i < nfx; i++) row[i] += filtMap[j * nfx + i];
  const sm = row.map((_, i) => { let s = 0, w = 0; for (let k = -16; k <= 16; k++) { let j = i + k; if (j < 0) j = -1 - j; if (j >= nfx) j = 2 * nfx - 1 - j; const g = Math.exp(-((k * fx / 4) ** 2)); s += g * row[j]; w += g; } return s / w; });
  let mid = 0, c = 0; for (let i = 0; i < nfx; i++) if (Math.abs((i + .5) * fx - half) < 10) { mid += sm[i]; c++; } mid /= c || 1;
  return x => { const p = Math.max(0, Math.min(nfx - 1.001, (x + half) / fx - .5)), i = p | 0; return (sm[i] + (sm[Math.min(nfx - 1, i + 1)] - sm[i]) * (p - i)) / (mid || 1); };
}
