/**
 * Runs the solvers of the Simulation menu for the light head that is on screen: heat, light and air, all on the graphics chip of this page.
 * The menu itself lives in the main page (js/studio/sim_panel.js) and only talks to what createSimulation returns.
 */
import {createSolver} from '../../js/studio/heat3d.js';
import {LEG_CONTACT, sizeOf} from '../../js/studio/heat_grid.js';
import {createLightTracer} from '../../js/studio/light3d.js';
import {createAir, airSize, hasAir, RHO_C} from '../../js/studio/air3d.js';
import {createAirMesh, MODES} from '../../js/studio/air_view.js';
import {stopwatch} from '../../js/studio/gpu.js';
import {speeds, learn} from '../../js/studio/speed.js';
import {ledAt, finFilm, finHeat, hoodHeat, headHeat, solvedHeat, R_JS, R_BOARD, PAD_DROP, LOST} from './uvhead_heat.js';
import {coolerOf} from './head_films.js';
import {HEADS, filterAlpha, traceHead} from './uvhead_optics.js';
import {lineMetrics} from './optics_core.js';
import {lutTexture} from './heat_look.js';
import {COVER} from './density.js';

const pause = ms => new Promise(r => setTimeout(r, ms));
/** Air below the head: W/m2K and K above the room, as in the design calculation of the drawer. */
const BELOW = [12, 6];
/** Steps of a warm-up in s: short at first, a sixth longer each time. */
function times(end) { const out = []; let t = 0, dt = 1; while (t < end - 1e-6) { let d = Math.min(dt, end - t); if (end - t - d < d * .4) d = end - t; out.push(d); t += d; dt *= 1.16; } return out; }
/** Rounds of the solver that one step of dt seconds usually takes: metal with cells of h mm (it starts from a good guess), and the glass drawer, where the heat creeps. */
const inMetal = (dt, h, kind) => (Number.isFinite(dt) ? {tube: 68, hood: 50, water: 18}[kind] ?? 34 : 300) * 2 / h, inGlass = (dt, h) => (Number.isFinite(dt) ? Math.min(270, 64 * dt ** .26) : 290) * .5 / h;

export function createHeatRun(renderer) {
  let job = 0, worker = null, A = null, B = null, info = {state: 'idle'}, held = null, speed = speeds(), chunk = 16;
  /** Time of one round: a part that every round costs, and one per cell. */
  const roundMs = texels => speed.base + speed.cell * texels;
  /** Expected time of a run in ms, step by step. How far off that was the last time, on this computer and with this share of the chip, is made good. */
  function plan({geo, body, drawer, mode, end, power = 1}) {
    if (info.state !== 'running') speed = speeds(); const s = sizeOf(geo, body, drawer), last = mode === 'final', steps = last ? [Infinity, Infinity, Infinity, Infinity, Infinity] : times(end), k = last ? .55 : 1, part = power === 2 ? 90 : 18, off = speed[power === 2 ? 'full' : 'normal'], looks = ms => 1.6 + ms / part, one = (rounds, texels) => { const ms = k * rounds * roundMs(texels); return off * (ms + looks(ms) * speed.look); };
    const cost = steps.map(dt => one(inMetal(dt, body, geo.sink.kind), s.body) + one(inGlass(dt, drawer), s.drawer) + off * (last ? .2 : 1) * speed.shot * (s.body + s.drawer) / 1e6); return {steps, cost, total: cost.reduce((a, b) => a + b, 0), sizes: s};
  }

  /** Rounds until so little is missing that the temperatures no longer change. */
  async function relax(solver, limit, alive, tick) {
    let most = solver.pace ?? 8, r = Infinity, all = 0; const usual = solver.usual ?? 60;
    for (let k = 0; k < 4000; k++) {                         // looks at it when it is about time: most of the rounds that the step before took at once, then a few at a time
      const n = Math.max(4, Math.min(most, k ? Math.max(16, Math.round(usual * .2)) : usual)); if (!await alive()) return false; const t = performance.now(); solver.iterate(n); r = await solver.rest(); const ms = performance.now() - t; all += n;
      const each = ms / n; if (n >= 8 || n === most) most = solver.pace = Math.max(4, Math.min(600, Math.round(most * Math.max(.4, Math.min(2.5, chunk / Math.max(2, each * most)))))); tick(ms);
      if (!(r > limit)) break; await pause(0);
    }
    solver.usual = all;
    if (!Number.isFinite(r)) throw Error('The solver lost its way: this graphics card calculates too coarsely for it'); return true;
  }
  function grids(msg) { return new Promise((ok, no) => { worker ??= new Worker(new URL('../../js/studio/heat_worker.js?v=box1', import.meta.url), {type: 'module'}); worker.onmessage = e => e.data.error ? no(Error(e.data.error)) : ok(e.data); worker.onerror = e => { worker = null; no(Error(e.message || 'The grid could not be made')); }; worker.postMessage(msg); }); }

  /** Solved cells to means over blocks, one channel per part. */
  function condense(show, px, keep) { const {to, share, fill} = show, out = new Float32Array(share.length); for (let i = 0; i < to.length; i++) { const k = to[i]; if (k >= 0) out[k] += px[i] * share[k]; } for (let i = 0; i < fill.length; i += 2) out[fill[i + 1]] = out[fill[i]]; return out; }
  function pack(a, channels, minus) { const range = [], bytes = new Uint8Array(a.length); for (let c = 0; c < channels; c++) { let lo = Infinity, hi = -Infinity; for (let i = c; i < a.length; i += channels) { if (a[i] < lo) lo = a[i]; if (a[i] > hi) hi = a[i]; } hi = Math.max(hi, lo + 1e-3); const k = 255 / (hi - lo); for (let i = c; i < a.length; i += channels) bytes[i] = (a[i] - lo) * k + .5; range.push([lo - minus, hi - minus]); } return [bytes, range]; }

  /**
   * o: {D: stored heat data, geo, d: design, trace: {map, nx, nu, fx, fu} light that stays in the filter, body, drawer: cell sizes in mm, mode: 'warm' or 'final', end: s, power: 1 or 2}.
   * show(H, t, done) gets the result so far.
   */
  async function start(o, show) {
    const id = ++job, {D, geo, d} = o, began = performance.now(); let waited = 0, spent = 0; held = null; chunk = o.power === 2 ? 90 : 18;
    const alive = async () => { if (id !== job) return false; if (held) { const t = performance.now(); info.state = 'paused'; await held.wait; waited += performance.now() - t; if (id === job) info.state = 'running'; } return id === job; };
    const P = plan(o), ref = D.heat, room = d.ambient, n = d.nLed, cooler = coolerOf(geo, D, d), {wet, extra} = cooler;
    info = {state: 'running', phase: 'Making the grid', k: 0, left: P.total / 1000, mode: o.mode, t: 0, end: o.mode === 'final' ? Infinity : o.end, hist: [], cells: P.sizes.body + P.sizes.drawer, rounds: 0, seconds: 0, balance: null, now: null};
    try {
      const g = await grids({id, geo, body: o.body, drawer: o.drawer, absorbed: o.trace, poor: Boolean(d.safe), most: Math.min(16384, renderer.capabilities.maxTextureSize)}); if (id !== job) return null;
      A ??= createSolver(renderer); B ??= createSolver(renderer); info.phase = 'Building the solver'; await Promise.all([A.warm(), B.warm()]); if (id !== job) return null;
      A.load(g.body); B.load(g.drawer); const a = g.body, b = g.drawer, symA = a.sym, hold = [a.show, b.show]; info.cells = a.cells + b.cells; info.symmetry = [symA, 4]; for (const m of [a, b]) m.G = m.S = m.Q = m.W = null;
      const final = o.mode === 'final', first = final ? headHeat(D, d).steady : null, s = {S: final ? first.S : 0, water: 0, legs: final ? first.leg - room : 0, seat: 0, chip: final ? first.chip : room, toLegs: 0, stored: 0}; A.start(s.S); B.start(final ? first.rails - room : 0);
      const shots = []; let t = 0, done = 0, wants = 0, out = null, r0 = 0;
      const tick = ms => { spent += ms; const seconds = (performance.now() - began - waited) / 1000, goal = P.cost[info.step] ?? 1, part = Math.min(.95, (spent - r0) / goal), k = (done + part * goal) / P.total; info.seconds = seconds; info.rounds = A.rounds + B.rounds - rounds0; info.k = Math.min(.995, k); const own = done > 0 ? spent / Math.max(1, wants) : 1, rest = P.total - done - part * goal; info.left = Math.max(0, rest * own * (seconds * 1000 / Math.max(1, spent)) / 1000); info.perSecond = info.rounds * info.cells / Math.max(.1, seconds); }, rounds0 = A.rounds + B.rounds;
      if (!final) shots.push(await shot(0));
      for (let i = 0; i < P.steps.length; i++) {
        const dt = P.steps[i], ra = A.rounds, rb = B.rounds; info.step = i; r0 = spent; info.phase = final ? 'Final state, pass ' + (i + 1) : 'Warm-up'; const e = ledAt(d.current, s.chip), led = n * (e.pEl - e.pOpt), lost = n * e.pOpt * LOST, filt = lost * ref.filter / ref.lost; if (i === 0) s.toLegs = final ? lost * .75 : 0;
        // ---- carrier and cooler
        const {film, air} = cooler.film(a, s, led, dt);
        // the metal conducts so well that it warms up almost as one piece: that much is known before, and what the balance still lacks afterwards is spread over all of it
        const into = led + s.toLegs, lose = symA * (film[0] * a.area[0] + film[1] * a.area[1]), airs = symA * film[0] * a.area[0] * (air[0] + air[2] * a.lean), hold2 = Number.isFinite(dt) ? symA * a.heat / dt : 0, was = s.fa ?? [s.S * a.area[0], s.S * a.area[1], s.S * a.heat], before = symA * (film[0] * was[0] + film[1] * was[1]) - airs;
        A.begin({dt, film, air, power: [led / symA, s.toLegs / symA], shift: (into - before) / (lose + hold2)}); if (!await relax(A, (led + lost) * (final && i < 2 ? 1.1e-3 : 3.3e-4), alive, tick)) return null;
        let fa = await A.flows(); const lack = into - (symA * (film[0] * fa[0] + film[1] * fa[1]) - airs) - (hold2 ? symA * (fa[2] - was[2]) / dt : 0), more = lack / (lose + hold2); A.lift(more); fa = fa.map((v, c) => v + more * [a.area[0], a.area[1], a.heat, 0][c]); s.fa = fa;
        const m = await A.measure(); if (!wet) s.S = m[0]; s.seat = m[1]; s.legs = m[2]; s.carrier = m[3];
        // ---- glass drawer, its foot stands in the carrier
        B.begin({dt, film: [LEG_CONTACT, BELOW[0]], air: [s.legs, Math.min(BELOW[1], s.legs)], power: [filt / 4, (lost - filt) / 4]}); if (!await relax(B, lost * (final && i < 2 ? 2e-3 : 5.5e-4), alive, tick)) return null;
        const fb = await B.flows(), toLegs = 4 * LEG_CONTACT * (fb[0] - b.area[0] * s.legs), down = 4 * BELOW[0] * (fb[1] - b.area[1] * Math.min(BELOW[1], s.legs)); s.toLegs = final && i ? (s.toLegs + 2 * toLegs) / 3 : toLegs;
        // ---- where the heat went: out through the films, into the metal
        const away = symA * (film[0] * (fa[0] - a.area[0] * (air[0] + air[2] * a.lean)) + film[1] * fa[1]), stored = symA * fa[2] + 4 * fb[2], kept = Number.isFinite(dt) ? (stored - s.stored) / dt : 0; s.stored = stored; info.balance = (away + down + kept) / (led + lost); info.flows = {fins: away, below: down, stored: kept, in: led + lost};
        s.led = led; s.lost = lost; s.pEl = e.pEl; s.pOpt = e.pOpt; s.chip = s.seat + (PAD_DROP / ref.led + extra) * led + led / n * (R_JS + R_BOARD) + room;
        done += P.cost[i]; wants = done; t += Number.isFinite(dt) ? dt : 0; info.t = t;
        if (final && i < P.steps.length - 1) { info.now = {led: s.chip, fins: room + s.S, filter: info.now?.filter}; if (i > 1 && Math.abs(s.S - s.before) < .02) i = P.steps.length - 2; s.before = s.S; continue; }
        const p = await shot(final ? Infinity : t); if (id !== job) return null; shots.push(p); info.now = {led: p.chip, fins: room + p.S, filter: room + p.filter, board: room + p.board, lens: room + p.lens, rails: room + p.rails}; info.hist.push({t, led: p.chip, fins: room + p.S, filter: room + p.filter, dt, rounds: [A.rounds - ra, B.rounds - rb]});
        out = final ? finish(p) : solvedHeat(o.H, shots); show(out, t, false);
      }
      info.state = 'done'; info.k = 1; info.left = 0; info.phase = 'Finished'; info.seconds = (performance.now() - began - waited) / 1000; { const key = o.power === 2 ? 'full' : 'normal'; learn({[key]: Math.max(.3, Math.min(6, speed[key] * (info.seconds * 1000 / P.total) ** .7))}); }
      show(out, t, true); return out;

      /** Reads both grids and keeps what the drawings need. */
      async function shot(time) {
        const pa = await A.read(), pb = await B.read(); if (id !== job) return null; let seat = 0, edge = 0, cnt = 0; const top = [0, 0, 0, 0, 0, 0, 0, 0], sum = [0, 0, 0, 0, 0, 0, 0, 0], many = [0, 0, 0, 0, 0, 0, 0, 0], kb = hold[1].kind; for (let i = 0; i < kb.length; i++) { const m = kb[i]; if (!m) continue; const v = pb[i]; if (v > top[m]) top[m] = v; sum[m] += v; many[m]++; }
        let hot = 0; const ka = hold[0].kind; for (let i = 0; i < ka.length; i++) if (ka[i] === 1 && pa[i] > hot) hot = pa[i]; seat = Math.min(hot, Math.max(s.seat, hot));      // the hottest place of the carrier lies under the middle LEDs
        const ca = condense(hold[0], pa), cb = condense(hold[1], pb), glass = hold[1], rows4 = glass.n[0] * glass.n[1] * glass.n[2]; for (let z = 0; z < glass.n[2]; z++) { const u = Math.min(glass.n[1] - 1, Math.floor(5.9 / (b.h * glass.q[1]))), w = b.w0 + (z + .5) * b.h * glass.q[2]; if (w > geo.filtW0 + .3 && w < geo.filtW0 + geo.filtT - .3) { edge += cb[4 * ((z * glass.n[1] + u) * glass.n[0]) + 2]; cnt++; } }
        // glass: x becomes the slowest index, so that a drawing without it stays a plain table
        const gl = new Float32Array(cb.length), [gx, gu, gw] = glass.n; for (let x = 0; x < gx; x++) for (let w = 0; w < gw; w++) for (let u = 0; u < gu; u++) for (let c = 0; c < 4; c++) gl[4 * ((x * gw + w) * gu + u) + c] = cb[4 * ((w * gu + u) * gx + x) + c];
        if (wet) for (let i = 1; i < ca.length; i += 2) ca[i] = s.S;      // fittings and tubes have the temperature of the water
        const e = ledAt(d.current, s.chip), led = n * (e.pEl - e.pOpt); seat += extra * led; const chip = time > 0 ? room + seat + PAD_DROP * led / ref.led + led / n * (R_JS + R_BOARD) : room, minus = final ? [s.S, s.legs] : [0, 0], [bytes, range] = pack(ca, 2, minus[0]), [bytesG, rangeG] = pack(gl, 4, minus[1]), [nx, ny, nz] = hold[0].n;
        s.chip = chip; const shape = {body: {shape: [nz, ny, nx, 2], x0: a.x0, y0: a.y0, z0: a.z0, dx: a.h * hold[0].q[0], dy: a.h * hold[0].q[1], dz: a.h * hold[0].q[2], full: symA === 1, range, top: 1e3}, glass: {shape: [gw, gu, 4], nx: gx, dx: b.h * glass.q[0], u0: 0, w0: b.w0, d: b.h * glass.q[1], range: rangeG}};
        return {t: time, bodyData: bytes, glassData: bytesG, D: shape, S: s.S, seat, board: seat + PAD_DROP * led / ref.led, leg: s.legs, carrier: s.carrier ?? 0, rails: many[1] ? sum[1] / many[1] : 0, rod: top[2], filter: top[3], filterEdge: cnt ? edge / cnt : 0, lens: top[4], chip, led, lost: s.lost ?? n * e.pOpt * LOST, pEl: e.pEl, pOpt: e.pOpt, air: s.air ?? 0};
      }
      /** Final state only: the solved fields take the place of the stored ones, the warm-up curve still comes from the masses. */
      function finish(p) {
        const P1 = p.led + p.lost, data = {...D, ...p.D, bodyData: p.bodyData, glassData: p.glassData, amp: d.current, room, n, heat: {led: p.led, lost: p.lost, filter: p.lost * ref.filter / ref.lost, rails: p.lost * ref.rails / ref.lost}, sink: p.S, board: p.seat - p.S, carrier: p.carrier - p.S, leg: p.leg - p.S, rails: p.rails - p.leg, rod: p.rod - p.leg, filter: p.filter - p.leg, filterEdge: p.filterEdge - p.leg, lens: p.lens - p.leg, solved: {S: p.S, P: P1, air: p.air / P1, flow: wet?.flow, warms: wet?.warms}};
        const H = headHeat(data, d); H.geo = geo; return H;
      }
    } catch (e) { if (id !== job) return null; info.state = 'failed'; info.error = String(e.message || e); console.error('KinoCam: heat', e); return null; }
  }
  return {
    start, plan, get info() { return info; },
    hold(on) { if (on && !held) { let go; const wait = new Promise(r => { go = r; }); held = {wait, go}; } else if (!on && held) { held.go(); held = null; } },
    stop() { job++; held?.go(); held = null; if (info.state === 'running' || info.state === 'paused') info = {...info, state: 'stopped'}; },
    set power(v) { chunk = v === 2 ? 90 : 18; },
    free() { this.stop(); A?.dispose(); B?.dispose(); A = B = null; worker?.terminate(); worker = null; },
  };
}

/** Light: millions of rays per picture until so many are counted. show(res, lm, done) gets the light map so far. */
export function createLightRun(renderer) {
  let job = 0, tracer = null, kind = '', info = {state: 'idle'}, held = null, target = 22;
  const rate = () => speeds().light;
  return {
    get info() { return info; }, forecast: goal => goal / rate(), set power(v) { target = v === 2 ? 110 : 22; },
    /** o: {optic, nLed, hFlour, bars, goal, power}. */
    async start(o, show) {
      const id = ++job, began = performance.now(); let waited = 0, last = 0; held = null; this.power = o.power; info = {state: 'running', phase: 'Building the shaders', k: 0, rays: 0, goal: o.goal, left: o.goal / rate(), hist: [], perSecond: 0};
      try {
        const H = HEADS[o.optic], cfg = {kind: 'head', head: o.optic, nLed: o.nLed, hFlour: o.hFlour, xm: H.mirrorX, tilt: H.tilt, L: H.L}; if (kind !== o.optic) { tracer?.dispose(); tracer = createLightTracer(renderer, H); kind = o.optic; await tracer.warm(); if (id !== job) return null; }
        let n = 1, side = 512; tracer.begin({nLed: o.nLed, hFlour: o.hFlour, alpha: filterAlpha(H.filter.T)}, {side}); info.phase = 'Following rays'; const t0 = performance.now(); let res = null, lm = null;
        while (tracer.rays < o.goal) {
          if (held) { const t = performance.now(); info.state = 'paused'; await held.wait; waited += performance.now() - t; if (id !== job) return null; info.state = 'running'; }
          const t = performance.now(); tracer.step(Math.min(n, Math.max(1, Math.ceil((o.goal - tracer.rays) / tracer.perPass)))); await tracer.collect(); if (id !== job) return null; const ms = performance.now() - t; n = Math.max(1, Math.min(400, Math.round(n * Math.max(.4, Math.min(2.5, target / Math.max(2, ms))))));
          const s = (performance.now() - t0 - waited) / 1000; info.rays = tracer.rays; info.seconds = s; info.perSecond = tracer.rays / Math.max(.05, s); info.k = tracer.rays / o.goal; info.left = (o.goal - tracer.rays) / info.perSecond;
          if (performance.now() - last > (last ? 420 : 0) || tracer.rays >= o.goal) { last = performance.now(); res = tracer.result(cfg); lm = lineMetrics(res, {bars: o.bars ?? 2}); info.share = res.share; info.error = res.error; info.hist.push([tracer.rays, res.share, res.error]); show(res, lm, tracer.rays >= o.goal); }
          await pause(0);
        }
        info.state = 'done'; info.k = 1; info.left = 0; info.phase = 'Finished'; learn({light: info.perSecond}); return res;
      } catch (e) { if (id !== job) return null; info.state = 'failed'; info.error2 = String(e.message || e); console.error('KinoCam: light', e); return null; }
    },
    hold(on) { if (on && !held) { let go; const wait = new Promise(r => { go = r; }); held = {wait, go}; } else if (!on && held) { held.go(); held = null; } },
    stop() { job++; held?.go(); held = null; if (['running', 'paused'].includes(info.state)) info = {...info, state: 'stopped'}; },
  };
}

/** Air: runs along with the pictures, at most as fast as real air. */
export function createAirRun(app) {
  let air = null, view = null, made = '', off = null, hood = null, info = {state: 'idle'}, share = 9, n = 1, cost = 0, debt = 0, asking = 0, busy = false; const watch = stopwatch(app.renderer);
  const drop = () => { off?.(); off = null; if (view) { app.scene.setAirVolume(null); view.dispose(); view = null; } air?.dispose(); air = null; made = ''; };
  /** Temperatures of the head at this moment: those of the heat run while it is going, else the ones on screen. */
  function follow() { const h = app.heatNow(); if (!h) return; const fan = air.fan; Object.assign(air.set, {fins: fan ? 0 : h.fins - h.room, room: h.room, blow: fan ? air.blowFor(h.airQ) : 0, out: fan ? Math.max(0, (h.airOut ?? h.room) - h.room) : 0, walls: hood ? 2 * hood.conv * (Math.max(0, h.fins - h.room) / hood.S) ** 1.25 : 0}); info.room = h.room; info.fins = h.fins; if (fan) info.blown = {flow: h.airQ, heat: 2 * h.airQ / 3600 * RHO_C * air.set.out}; const top = Math.max(3, fan ? air.set.out * 1.1 : air.set.fins * (hood ? .4 : .85)); view.uniforms.uTop.value += (top - view.uniforms.uTop.value) * .1; info.scale = view.uniforms.uTop.value; }
  function beat(dt) {
    if (info.state !== 'running' || !air) return false; watch.poll(); follow(); const real = Math.min(dt, .1); debt = Math.min(.25, debt + real); let went = 0, k = 0;
    // as many steps as the time of one picture allows, and never ahead of real time
    if (debt > 0) { watch.start(ms => { cost += (ms / Math.max(1, k || n) - cost) * (cost ? .2 : 1); }); const most = Math.max(1, Math.min(24, Math.floor(share / Math.max(.05, cost || 8)))); while (debt > 0 && k < most) { const s = air.step(); debt -= s; went += s; k++; } watch.stop(); if (!watch.able) cost += ((dt * 1000 > 24 ? cost * 1.15 + .2 : Math.max(.2, cost * .97)) - cost) * .3; if (k === most) debt = Math.min(debt, .02); }
    air.light(app.scene.lampWay(view.uniforms.uSunWay ??= new app.Vector3())); info.t = air.time; info.steps = air.steps; info.speed = (info.speed ?? 0) + (went / Math.max(.001, real) - (info.speed ?? 0)) * .06; info.ms = cost; info.k = Math.min(1, air.time / info.settle); info.left = info.settle > air.time ? (info.settle - air.time) / Math.max(.02, info.speed) : 0;
    const U = view.uniforms; U.uShow.value = Math.min(1, U.uShow.value + dt / .8); if (info.numbers) U.uFast.value += (Math.max(.15, info.numbers.top * .85) - U.uFast.value) * .05; info.fast = U.uFast.value;
    const now = performance.now(); if (!busy && now - asking > 350) { busy = true; asking = now; const mine = air; air.numbers().then(m => { busy = false; if (mine !== air) return; if (!m.ok) { air.clear(); info.again = (info.again ?? 0) + 1; return; } info.numbers = m; info.hist.push([air.time, m.heat, m.top]); if (info.hist.length > 400) info.hist.splice(0, 100); }, () => { busy = false; }); } return true;
  }
  return {
    get info() { return info; }, /** Does the cooler of this head warm the air? */ get able() { return hasAir(app.geo()); }, cells(h) { const geo = app.geo(); return geo ? airSize(geo, h) : 0; }, get on() { return Boolean(air); },
    /** Seconds of air that one second of real time brings with cells of h mm. */
    forecast(h) { const geo = app.geo(); if (!geo) return null; const s = speeds(), step = 3 + s.air * airSize(geo, h), dt = geo.sink.kind === 'tube' ? 2 * h / 3400 : Math.min(.025, 2 * h / 700), fit = Math.max(1, Math.floor(share / step)); return Math.min(1, fit * dt / Math.max(.0167, fit * step / 1000 * 1.25)); },
    set power(v) { share = v === 2 ? 26 : 9; }, set mode(v) { info.mode = v; if (view) view.uniforms.uMode.value = MODES[v] ?? 0; }, set dense(v) { info.dense = v; if (view) view.uniforms.uDense.value = v; }, set slices(v) { info.slices = v; if (view) view.slices = v; }, set smoke(v) { if (air) air.set.smoke = v; },
    /** o: {h, mode, power, dense, slices}. */
    async start(o) {
      drop(); const {key, geo, d, D} = app.design(); hood = D.box ? d.safe ? D.box.safe : D.box.sim : null; const id = made = key + '/' + o.h + '/' + performance.now(); info = {state: 'building', phase: 'Building the grid', hist: [], t: 0, speed: 0, mode: o.mode, h: o.h, key, settle: geo.sink.kind === 'tube' ? 4 : 7, k: 0}; await pause(30);
      try {
        air = createAir(app.renderer, geo, o.h); info.cells = air.cells; await air.warm(); if (made !== id) return; air.clear(); this.power = o.power; view = createAirMesh(air, {lut: lutTexture(), cover: COVER}); view.uniforms.uSunWay = null; view.uniforms.uMode.value = MODES[o.mode] ?? 0; view.uniforms.uDense.value = o.dense ?? 1; view.slices = o.slices ?? 64; view.uniforms.uTop.value = 20; app.scene.setAirVolume(view.mesh); cost = 0; debt = 0; asking = performance.now(); off = app.scene.beat(beat); info.state = 'running'; info.phase = 'Moving';
      } catch (e) { drop(); info = {state: 'failed', error: String(e.message || e)}; console.error('KinoCam: air', e); }
    },
    hold(on) { if (info.state === 'running' && on) info.state = 'paused'; else if (info.state === 'paused' && !on) info.state = 'running'; },
    stop() { if (air && cost > 0) learn({air: Math.max(1e-7, (cost - 3) / airSize(air.geo, air.h))}); drop(); info = {state: 'idle'}; },
    /** Heat that the formula of the design gives to the air for these fins, both bars, W. For the hood that is what goes in here, and shine: what leaves it as radiation. */
    get given() { return Boolean(hood); }, get shine() { const h = app.heatNow(); return h && hood ? 2 * hoodHeat(h.fins - h.room, h.room, hood) - air.set.walls : 0; },
    expected() { const h = app.heatNow(); if (!h || !air || air.fan) return null; const dT = h.fins - h.room; if (hood) return air.set.walls; return dT > 1 ? 2 * (finHeat(dT, h.room) - finFilm(dT, h.room).rad * .03) : 0; },
  };
}

/** app: {renderer, scene, key(), geo(), design(), heat(run, t, done), light(res, lm, done), rays(paths), heatNow()} of the page (app.js). */
export function createSimulation(app) {
  const IDLE = {state: 'idle'}, over = i => ['done', 'failed', 'stopped'].includes(i.state), heat = createHeatRun(app.renderer), light = createLightRun(app.renderer), air = createAirRun(app); let run = null, running = '', lit = null, lightKey = '', liveRays = 0;
  return {
    heat: {
      get info() { return over(heat.info) && running !== app.key() ? IDLE : heat.info; }, plan(o) { const geo = app.geo(); return geo ? heat.plan({geo, ...o}) : null; }, hold: on => heat.hold(on), stop: () => { heat.stop(); app.scene.setQuiet(false); }, set power(v) { heat.power = v; },
      /** o: {body, drawer, mode, end, power}. */
      async start(o) {
        const {d, key, D, geo, H, trace} = app.design(); running = key; app.scene.setQuiet(o.power === 2); const made = {key, H: null, use: true, o};
        await heat.start({...o, D, geo, d, H, trace: {map: Float64Array.from(trace.filtMap), nx: trace.nfx, nu: trace.nfu, fx: trace.fx, fu: trace.fu}}, (h, t, done) => { made.H = h; made.cells = heat.info.cells; made.seconds = heat.info.seconds; made.done = done; run = made; app.heat(made, t, done); }); app.scene.setQuiet(false);
      },
      /** The last run, and whether its result is on screen instead of the design calculation. */
      get run() { return run && run.key === app.key() ? run : null; }, use(on) { if (!run) return; run.use = on; app.heat(run, Infinity, true); },
      /** Temperatures of the design calculation for the same setting. */
      get design() { const s = app.design().H.steady; return {led: s.chip, fins: s.fins, filter: s.filter}; },
    },
    light: {
      get info() { return over(light.info) && lightKey !== app.key() ? IDLE : light.info; }, forecast: goal => light.forecast(goal), hold: on => light.hold(on), stop: () => light.stop(), set power(v) { light.power = v; },
      /** o: {goal, power, rays: show the rays while they are followed}. */
      async start(o) {
        const {d, key} = app.design(); lightKey = key; const cfg = {head: d.optic, nLed: d.nLed, hFlour: d.hFlour}; if (lit?.key !== key) this.design = {key, eta: app.design().lm.etaBand, rays: app.design().trace.nRays}; lit = null; let seed = 1;
        const res = await light.start({optic: d.optic, nLed: d.nLed, hFlour: d.hFlour, bars: d.bars, goal: o.goal, power: o.power}, (r, lm, done) => { lit = {key, rays: r.nRays, error: r.error, share: r.share, done}; app.light(r, lm, done); if (this.live && !done) app.rays(traceHead(cfg, {nRays: 1400, seed: ++seed * 7919, keepPaths: 1400}).paths); }); app.rays(null); return res;
      },
      live: false, design: null, get result() { return lit && lit.key === app.key() ? lit : null; }, get lm() { return app.design().lm; },
    },
    air,
    /** The head was changed: runs for the old one make no sense any more. */
    changed(key) { const on = i => ['running', 'paused', 'building'].includes(i.state); if (key !== running && on(heat.info)) this.heat.stop(); if (key !== lightKey && on(light.info)) light.stop(); if (air.on && air.info.key !== key) { const [a, b] = [air.info.key, key].map(k => JSON.parse(k).optic); if (a !== b) air.stop(); else air.info.key = key; } },
  };
}
