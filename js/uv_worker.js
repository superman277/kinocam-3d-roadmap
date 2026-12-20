// UV head calculation off the page: full trace + heat for the fitted optic,
// a quick trace of the other optics for the ranking. Posts progress messages.
import {prepareHead, traceHead, flourPaths, envelope, opticById} from './uv_optics.js';
import {thermal} from './rod_heat.js';

// Share of the run spent in each phase (measured on a laptop CPU, 2^18 rays).
const W = {trace: .62, heat: .24, others: .14};

function pack(paths) {
  let total = 0;
  for (const p of paths) total += p.length;
  const data = new Float32Array(total), lens = new Uint16Array(paths.length), fate = new Uint8Array(paths.length);
  let k = 0;
  paths.forEach((p, i) => { data.set(p, k); k += p.length; lens[i] = p.length; fate[i] = p.extra ? 3 : p.fate; });
  return {data, lens, fate};
}

self.onmessage = ({data: job}) => {
  const {id, main, others = [], quickRays = 15} = job;
  const t0 = performance.now();
  let last = 0;
  const post = (p, phase) => {
    const now = performance.now();
    if (now - last < 60 && p < 1) return;
    last = now;
    self.postMessage({id, progress: Math.min(1, p), phase, elapsed: now - t0});
  };
  try {
    const name = opticById(main.optic).short;
    const d = prepareHead(main);
    const op = traceHead(d, {paths: 6000, extra: 4000, progress: f => post(W.trace * f, 'Tracing ' + name + ' · ' + (2 ** d.rays).toLocaleString('en-US') + ' rays')});
    const tTrace = performance.now() - t0;
    const r = thermal(d, op, f => post(W.trace + W.heat * f, 'Solving heat · 2 h warm-up'));
    const tHeat = performance.now() - t0 - tTrace;
    const rank = [];
    others.forEach((p, k) => {
      try {
        const q = prepareHead({...p, rays: quickRays});
        const o = traceHead(q, {progress: f => post(W.trace + W.heat + W.others * (k + f) / others.length, 'Ranking the other optics')});
        rank.push({optic: q.optic, eta: o.eta, eta40: o.eta40, u50: o.u50, width: o.width, exit: o.exit, absorb: o.absorb,
          env: envelope(q), deg: q.deg, L: q.L, along: o.lab.along, across50: o.lab.across50, across40: o.lab.across40});
      } catch (e) { rank.push({optic: p.optic, error: e.message}); }
    });
    const paths = pack(flourPaths(d, op.lab.rec));
    const env = envelope(d);
    const {pair, across50, across40, along} = op.lab;
    delete op.heat; delete op.lab;
    const {geo, ...plain} = d;
    r.d = plain;
    r.op = op;
    r.env = env;
    r.lab = {pair, across50, across40, along};
    r.paths = paths;
    r.rank = rank;
    r.timing = {trace: tTrace, heat: tHeat, total: performance.now() - t0, rays: 2 ** d.rays, quick: others.length * 2 ** quickRays};
    self.postMessage({id, result: r}, [r.values.buffer, pair.buffer, paths.data.buffer, paths.lens.buffer, paths.fate.buffer]);
  } catch (e) {
    self.postMessage({id, error: e.message || String(e)});
  }
};
