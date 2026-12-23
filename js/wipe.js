/**
 * Shows and hides a part of the machine along its height: it builds itself up from the floor behind a glowing line and
 * dissolves the same way back. The shadow goes along. Units: metres, Z up.
 *
 *   const w = createWipe({low: -.09, high: () => .45, onEnd: on => {...}});
 *   w.dress(object);            // once per object, again when its meshes were replaced
 *   w.set(false);               // starts, w.shown stays true until it has gone
 *   if (w.step(dt)) redraw();
 *
 * Only while something moves are the parts drawn with the cut (define WIPE in look.js), so a finished machine costs nothing extra.
 */
import * as T from 'three';

const calm = matchMedia('(prefers-reduced-motion: reduce)'), FAR = 1e3;

/** edge: height of the glowing line. */
export function createWipe({low, high, seconds = .75, tint = 0xff6b3d, edge = .009, onEnd}) {
  const uniforms = {uWipe: {value: new T.Vector4(FAR, 0, edge, 0)}, uWipeTint: {value: new T.Color(tint)}}, level = uniforms.uWipe.value;
  const dressed = new Set(), variants = new Map();
  let on = true, moving = false, k = 1;
  function variant(m) {
    if (!m.isMeshStandardMaterial) return m;
    if (!variants.has(m)) { const c = m.clone(); c.defines = {...m.defines, WIPE: 1}; c.userData = {...m.userData, wipe: uniforms}; variants.set(m, c); }
    return variants.get(m);
  }
  // the shadow is drawn with one material for all: tell it where this part ends, and take that back afterwards
  const before = (r, s, c, g, m) => { if (m.uniforms?.uTop) { m.uniforms.uTop.value = level.x; m.uniformsNeedUpdate = true; } }, after = (r, s, c, g, m) => { if (m.uniforms?.uTop) { m.uniforms.uTop.value = FAR; m.uniformsNeedUpdate = true; } };
  function put(cutting) {
    for (const o of [...dressed]) {
      if (cutting && !o.userData.whole) { o.userData.whole = o.material; o.userData.wipedBy = uniforms; o.material = Array.isArray(o.material) ? o.material.map(variant) : variant(o.material); o.onBeforeRender = before; o.onAfterRender = after; }
      else if (!cutting && o.userData.wipedBy === uniforms) { o.material = o.userData.whole; delete o.userData.whole; delete o.userData.wipedBy; delete o.onBeforeRender; delete o.onAfterRender; }
    }
  }
  return {
    /** Visible, or still on its way out. */
    get shown() { return on || moving; },
    get moving() { return moving; },
    /** 0 gone, 1 complete. */
    get amount() { return k; },
    dress(object) {
      for (const o of dressed) { let p = o; while (p.parent) p = p.parent; if (!p.isScene) dressed.delete(o); }      // parts that were replaced
      object?.traverse(o => { if (o.isMesh && !o.userData.welded && !o.userData.isHole) dressed.add(o); });
      if (moving) put(true);
      return object;
    },
    /** One mesh with every kind of cut material, so they can be compiled before they are needed. */
    samples() { return [...new Set([...dressed].flatMap(o => o.material))].map(variant); },
    /** instant: no movement, for pictures and for the first frame. */
    set(next, instant = false) {
      next = Boolean(next);
      if (next === on && !(instant && moving)) return;
      on = next;
      if (instant || calm.matches) { moving = false; k = on ? 1 : 0; level.x = on ? FAR : low; level.y = 0; put(false); onEnd?.(on); return; }
      moving = true; put(true);
    },
    step(dt) {
      if (!moving) return false;
      k = T.MathUtils.clamp(k + (on ? 1 : -1) * Math.min(dt, .06) / seconds, 0, 1);
      const e = k * k * (3 - 2 * k), top = high();
      level.x = low + (top - low) * e;
      level.y = 5 * Math.min(1, 6 * k * (1 - k));
      if (k === (on ? 1 : 0)) { moving = false; level.y = 0; if (on) level.x = FAR; put(false); onEnd?.(on); }
      return true;
    },
  };
}
