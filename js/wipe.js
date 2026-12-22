/**
 * Shows and hides a part of the machine along its height: it builds itself up from the floor behind a glowing line and
 * dissolves the same way back. The shadow goes along. Units: metres, Z up.
 *
 *   const w = createWipe({low: -.09, high: () => .45, onEnd: on => {...}});
 *   w.dress(object);            // own materials with the cut, once per object
 *   w.set(false);               // starts, w.shown stays true until it has gone
 *   if (w.step(dt)) redraw();
 */
import * as T from 'three';

const calm = matchMedia('(prefers-reduced-motion: reduce)');
const FAR = 1e3, plainShade = new T.MeshDepthMaterial({depthPacking: T.RGBADepthPacking});
let count = 0;

/** edge: height of the glowing line. */
export function createWipe({low, high, seconds = .75, tint = 0xff6b3d, edge = .009, onEnd}) {
  const level = {value: FAR}, glow = {value: 0}, colour = {value: new T.Color(tint)};
  const id = 'wipe' + ++count, z = 'v' + id, copies = new Map(), done = new WeakSet();   // a part can belong to two wipes
  let on = true, moving = false, k = 1;

  function cut(material, lit) {
    const before = material.onBeforeCompile, key = material.customProgramCacheKey?.call(material) ?? '';
    material.onBeforeCompile = (shader, renderer) => {
      before?.call(material, shader, renderer);
      Object.assign(shader.uniforms, {[id + 'Level']: level, [id + 'Glow']: glow, [id + 'Tint']: colour});
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\nvarying float ${z};`)
        .replace('#include <project_vertex>', `#include <project_vertex>\n${z}=(modelMatrix*vec4(transformed,1.)).z;`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\nvarying float ${z};\nuniform float ${id}Level;\nuniform float ${id}Glow;\nuniform vec3 ${id}Tint;`)
        .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>\nif(${z}>${id}Level)discard;`);
      if (lit) shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>\ntotalEmissiveRadiance+=${id}Tint*${id}Glow*(1.-smoothstep(0.,${edge.toFixed(4)},${id}Level-${z}));`);
    };
    material.customProgramCacheKey = () => key + '|' + id + (lit ? 'a' : 'b');
    material.needsUpdate = true;
    done.add(material);
    return material;
  }
  function copy(material, lit = true) {
    if (done.has(material)) return material;
    if (!copies.has(material)) {
      const m = material.clone();
      // clone() leaves these two behind
      if (Object.hasOwn(material, 'onBeforeCompile')) m.onBeforeCompile = material.onBeforeCompile;
      if (Object.hasOwn(material, 'customProgramCacheKey')) m.customProgramCacheKey = material.customProgramCacheKey;
      copies.set(material, cut(m, lit));
    }
    return copies.get(material);
  }
  return {
    /** Visible, or still on its way out. */
    get shown() { return on || moving; },
    get moving() { return moving; },
    /** 0 gone, 1 complete. */
    get amount() { return k; },
    dress(object) {
      object?.traverse(o => {
        if (!o.isMesh) return;
        if (o.userData.ownMaterial && !Array.isArray(o.material)) { if (!done.has(o.material)) cut(o.material, true); }
        else o.material = Array.isArray(o.material) ? o.material.map(m => copy(m)) : copy(o.material);
        if (o.castShadow) o.customDepthMaterial = copy(o.customDepthMaterial || plainShade, false);
      });
      return object;
    },
    /** instant: no movement, for pictures and for the first frame. */
    set(next, instant = false) {
      next = Boolean(next);
      if (next === on && !(instant && moving)) return;
      on = next;
      if (instant || calm.matches) { moving = false; k = on ? 1 : 0; level.value = on ? FAR : low; glow.value = 0; onEnd?.(on); return; }
      moving = true;
    },
    step(dt) {
      if (!moving) return false;
      k = T.MathUtils.clamp(k + (on ? 1 : -1) * Math.min(dt, .06) / seconds, 0, 1);
      const e = k * k * (3 - 2 * k), top = high();
      level.value = low + (top - low) * e;
      glow.value = 5 * Math.min(1, 6 * k * (1 - k));
      if (k === (on ? 1 : 0)) { moving = false; glow.value = 0; if (on) level.value = FAR; onEnd?.(on); }
      return true;
    },
  };
}
