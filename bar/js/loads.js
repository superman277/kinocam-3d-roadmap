// Build thermal loads from a ray trace result and a design (shared by Node tools and the worker).
import {LEDS, ledPoint} from './lens_config.js';
export function makeLoads(d, tr, model) {
  const led = LEDS[d.led];
  const L = tr.loss, A = tr.absorbed;
  const fChannel = (L.walls + L.apertures + L.edges + L.board + L.tir + L.fresnel);
  const loads = {
    ledPoint: Tj => ledPoint(d, Tj),
    fFilter: A.filter || 0, fRod: (A.rod || 0) + (A.lens || 0) + (A.lens2 || 0), fChannel, fMirror: L.endMirrors,
    rthJs: led.rthJs, rthPower: heat => (led.rthBasis === 'electrical' ? heat.pEl : heat.pHeatLed),
  };
  if (tr.filtMap && model) {
    const {filtMap, nfx, nfu, fx, fu, cfg} = tr;
    loads.filterWeight = n => {
      const x = model.nodeX[n], u = model.nodeU[n];
      const ix = Math.min(nfx - 1, Math.max(0, Math.floor((x + cfg.xm) / fx)));
      const iu = Math.min(nfu - 1, Math.max(0, Math.floor((u + nfu * fu / 2) / fu)));
      // the half model holds x >= 0; the map is folded over the whole bar, so add the mirror bin
      const ix2 = Math.min(nfx - 1, Math.max(0, Math.floor((-x + cfg.xm) / fx)));
      return filtMap[iu * nfx + ix] + filtMap[iu * nfx + ix2];
    };
  }
  return loads;
}
