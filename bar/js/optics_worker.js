// Ray trace of one bar off the main thread.
import {traceBar, lineMetrics} from './optics_core.js?v=uvh1';
import {traceHead} from './uvhead_optics.js?v=uvh1';
self.onmessage = (e) => {
  const {id, cfg, nRays, seed, keepPaths, bars} = e.data;
  try {
    let last = 0;
    const res = (cfg.kind === 'head' ? traceHead : traceBar)(cfg, {nRays, seed, keepPaths, onProgress: (p) => {
      if (p - last > 0.05) { last = p; self.postMessage({id, progress: p}); }
    }});
    const lm = lineMetrics(res, {bars});
    const head = Float32Array.from(lm.head), map = Float32Array.from(res.map), filt = Float32Array.from(res.filtMap);
    self.postMessage({id, done: true,
      res: {nRays: res.nRays, nx: res.nx, ny: res.ny, xBin: res.xBin, yBin: res.yBin, xHalf: res.xHalf, yHalf: res.yHalf,
        flour: res.flour, loss: res.loss, absorbed: res.absorbed, filtMap: filt, nfx: res.nfx, nfu: res.nfu, fx: res.fx, fu: res.fu,
        paths: res.paths, cfg: res.cfg, map},
      lm: {etaBand: lm.etaBand, fwhm: lm.fwhm, U: lm.U, head, across: Array.from(lm.across), prof: Array.from(lm.prof)}},
      [head.buffer, map.buffer, filt.buffer]);
  } catch (err) { self.postMessage({id, error: String(err && err.stack || err)}); }
};
