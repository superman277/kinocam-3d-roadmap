// 0.5 mm voxel heat model of one bar (half, x >= 0) off the main thread: build, steady state, then 60 min warm-up.
import {buildModel, steady, transient} from './thermal_core.js?v=box1';
import {thermalGeometry} from './lens_config.js?v=box1';
import {makeLoads} from './loads.js?v=box1';

import {quickHeat} from './quick_heat.js?v=box1';

let kept = null;
/** The model of a bar is kept: another room temperature or more air only changes how the heat leaves it. */
function modelOf(design, h) {
  const {fan, ...shape} = thermalGeometry(design, h), key = JSON.stringify([shape, Boolean(fan)]);
  if (kept?.key === key) kept.model.g.fan = fan; else kept = {key, model: buildModel({...shape, fan})};
  return kept.model;
}

self.onmessage = (e) => {
  const {id, design, trace, h, tEnd = 3600} = e.data;
  try {
    const t0 = performance.now();
    const model = modelOf(design, h);
    const loads = makeLoads(design, trace, model);
    const nodeInfo = {nx: model.nx, nu: model.nu, nw: model.nw, h: model.h, uMin: model.uMin, wMin: model.wMin,
      nNodes: model.nNodes, plateStart: model.plateStart, ledX: model.ledX, xEnd: model.g.xEnd};
    const nodeOf = Int32Array.from(model.nodeOf), matArr = Uint8Array.from(model.mat);
    const nodeU = Float32Array.from(model.nodeU), nodeW = Float32Array.from(model.nodeW);
    self.postMessage({id, stage: 'model', nodeInfo, nodeOf, mat: matArr, nodeU, nodeW, plateT: model.g.plate.t, buildMs: performance.now() - t0},
      [nodeOf.buffer, matArr.buffer, nodeU.buffer, nodeW.buffer]);
    if (e.data.quick) {
      const {steady:computed,snaps}=quickHeat(model,loads,design.ambient);
      self.postMessage({id, stage:'quick', steady:computed, snaps},
        [computed.T.buffer,...snaps.map(s=>s.T.buffer)]);
      return;
    }
    const s = steady(model, loads, {Ta: design.ambient, onProgress: (p) => self.postMessage({id, stage: 'progress', phase: 'steady', p})});
    const Ts = Float32Array.from(s.T);
    self.postMessage({id, stage: 'steady', T: Ts, tj: s.tj, tSolder: s.tSolder, stats: s.stats,
      heat: {pEl: s.heat.pEl, pOpt: s.heat.pOpt, pHeatLed: s.heat.pHeatLed}}, [Ts.buffer]);
    let sent = 0;
    transient(model, loads, {Ta: design.ambient, tEnd, keepSnaps: false,
      onProgress: (p) => self.postMessage({id, stage: 'progress', phase: 'transient', p}),
      onSnap: (i, t, T, hist) => { self.postMessage({id, stage: 'snap', i, t, T, hist}, [T.buffer]); sent++; }});
    self.postMessage({id, stage: 'done', n: sent, ms: performance.now() - t0});
  } catch (err) { self.postMessage({id, stage: 'error', error: String(err && err.stack || err)}); }
};
