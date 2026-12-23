/**
 * Applies the settings of the Studio menu to one 3D view: lamps, surfaces, High Rendering, path tracing, camera. The machine view and the light heads
 * each have one of these. Nothing here is loaded or built before it is asked for, and everything is given back when the standard picture is chosen.
 */
import * as T from 'three';
import {U, extra, createStudioLight, chooseLight, currentLight} from '../look.js';
import {createPass} from '../stage.js';
import {CURVES, PICTURE} from './settings.js';

/**
 * v: {renderer, camera, stage, up, unit (units per mm), flour, bench: {light, z, mesh}, backdrop, areas(), bloom(), exact(), plane(), focus() distance in units,
 *   programs(target) builds what can be seen, dirty(), light(lamps, dir) new key light, more(settings or null) the view's own extras, still()}
 */
export function createStudioView(v) {
  const {renderer, stage, camera} = v, home = {deep: v.backdrop.uniforms.deep.value.clone(), glow: v.backdrop.uniforms.glow.value.clone()}; let high = null, surfaces = null, tracer = null, now = {...PICTURE}, ticket = 0, lamps = '', cube = null, wanted = null, busy = false, state = 'off', told = null, shot = null;
  const tell = s => { state = s; told?.(s); };

  /** quick: a coarse version while a slider moves. */
  function light(s, quick = false) {
    const own = s.engine === 'raster' ? PICTURE : s, key = [own.light, own.lightPower, own.lightTurn, own.warmth, own.hard, quick].join(); if (key === lamps) return; const first = lamps === '' && own.light === 'studio' && own.lightPower === 1 && !own.lightTurn && !own.warmth && own.hard === .5; lamps = key; if (first) return;
    const l = chooseLight(own.light, {power: own.lightPower, turn: own.lightTurn, warmth: own.warmth, hard: own.hard}), old = cube; cube = createStudioLight(renderer, quick ? {size: 32, effort: .5} : {size: 128, effort: s.engine === 'raster' ? 1 : 1.5}); old?.dispose();
    const dir = new T.Vector3(...l.sun.dir).applyMatrix3(new T.Matrix3().copy(U.uFrame.value).transpose()).normalize(); v.light(l, dir); const b = v.backdrop.uniforms; if (l.back) { b.deep.value.setRGB(...l.back.deep); b.glow.value.setRGB(...l.back.glow); } else { b.deep.value.copy(home.deep); b.glow.value.copy(home.glow); } stage.touch(true); v.dirty();
  }
  /** Things that can be changed at once, without building anything. */
  function tune(s) {
    if (!high) return; high.set({bounce: s.bounce, mirror: s.mirror, bloom: s.bloom, exposure: s.exposure, vignette: s.vignette, grain: s.grain, fringe: s.fringe, curve: CURVES[s.curve], taa: s.taa, relief: 1.5 * s.relief});
    stage.setQuality({passes: s.stills, lens: s.blur > 0 ? at => { const d = at ?? v.focus(); return {focus: d, radius: d * .012 * s.blur}; } : null});
    v.more(s);
  }
  async function build(s) {
    const mine = ++ticket;
    if (s.engine === 'raster') { if (tracer) { stage.setTracer(null); tracer = null; } if (high) { stage.setHigh(null); high.dispose(); high = null; } surfaces?.dispose(); surfaces = null; stage.setQuality({passes: 0, lens: null}); stage.setSharp?.(1); light(s); v.more(null); await v.models?.(false); v.dirty(); tell('off'); return; }
    if (!high || high.samples !== s.msaa) {
      tell('loading'); const [{createHigh}, {createSurfaces}] = await Promise.all([import('../high.js'), import('./textures.js')]); if (mine !== ticket) return;
      surfaces ??= createSurfaces(renderer); surfaces.set(s, s.textures);
      const h = createHigh({renderer, createPass, up: v.up, flour: v.flour, bench: v.bench, areas: v.areas, bloom: v.bloom, exact: v.exact, surfaces, samples: s.msaa}), first = !high, back = renderer.getRenderTarget(), was = extra.on; extra.on = true; renderer.setRenderTarget(h.sheet); const built = v.programs(); renderer.setRenderTarget(back); extra.on = was;
      await built; if (mine !== ticket) { h.dispose(true); if (high) extra.on = true; return; }
      if (stage.dissolve) stage.dissolve(.5); extra.on = true; const old = high; high = h; stage.setHigh(h); old?.dispose(true); if (!first) stage.renew();
    } else if (surfaces.set(s, s.textures)) { stage.dissolve(.3); stage.touch(); tracer?.restart(); }
    tune(s); light(s); v.models?.(s.detail);
    if (s.engine === 'path' && !tracer) {
      const {createTracer} = await import('./tracer.js'); if (mine !== ticket) return; const bench = v.bench.mesh.material.uniforms, up = new T.Vector3(0, v.up === 'z' ? 0 : 1, v.up === 'z' ? 1 : 0);
      const t = createTracer({renderer, surfaces, areas: () => now.bounce ? v.areas() : [], floor: () => ({normal: up, level: v.bench.z(), colour: bench.base.value, middle: v.bench.mesh.position, reach: bench.reach.value}), backdrop: () => { const b = v.backdrop.uniforms; return {deep: b.deep.value, glow: b.glow.value, at: b.at.value, aspect: b.aspect.value}; }});
      tell('loading'); await t.warm(); if (mine !== ticket) { t.dispose(); return; } tracer = t;
      stage.setTracer(t, () => ({samples: now.samples, bounces: now.bounces, budget: shot ? 60 : [6, 12, 34][now.power], clean: now.denoise ? 1 : 0, plane: v.plane(), scale: shot || now.scale > 1 ? 1 : now.scale, off: false, still: Boolean(shot), live: now.live && !shot, ...shot}));
    } else if (s.engine !== 'path' && tracer) { stage.setTracer(null); tracer = null; }
    if (mine !== ticket) return; stage.setSharp?.(s.scale); v.dirty(); tell('ready');
  }
  return {
    get settings() { return now; }, get state() { return state; }, get high() { return high; }, get surfaces() { return surfaces; }, get tracer() { return tracer; },
    onState(f) { told = f; },
    /** Takes new settings. Small changes are there with the next picture; a change of the engine is built in the background first. */
    async apply(s, {quick = false} = {}) {
      const old = now; now = {...PICTURE, ...s}; const same = old.engine === now.engine && old.msaa === now.msaa && state === (now.engine === 'raster' ? 'off' : 'ready');
      if (same && now.engine !== 'raster') { if (['housing', 'metal', 'belt', 'flour', 'bench', 'textures'].some(k => old[k] !== now[k])) { stage.dissolve(.3); if (surfaces.set(now, now.textures)) stage.touch(); } tune(now); light(now, quick); if (old.scale !== now.scale) stage.setSharp(now.scale); if (old.detail !== now.detail) v.models?.(now.detail); if (!old.live && now.live) stage.pinLive?.(null); stage.restart(); tracer?.restart(); v.dirty(); return; }
      if (same) return; wanted = now; if (busy) return; busy = true;
      try { while (wanted) { const next = wanted; wanted = null; await build(next); } } catch (e) { console.error('KinoCam: the picture settings could not be applied', e); tell('failed'); } finally { busy = false; }
    },
    info: () => { const i = stage.info(); return {state, engine: now.engine, trace: stage.traceInfo(), memory: surfaces?.bytes ?? 0, ms: 1000 * i.pace, size: i.w + ' × ' + i.h, high: i.high}; },
    /**
     * A photograph of what is on screen, path traced at any size. width: points, or 1 for the size of the view. tell(share, seconds left), alive(): false stops it.
     * v.shoot(true, W, H) prepares the view for it, v.shoot(false) puts it back.
     */
    async photo(s, width, tell, alive) {
      const before = now, [cw, ch, dpr] = v.frame(), most = renderer.capabilities.maxTextureSize, W = Math.min(most, width > 1 ? width : Math.round(cw * dpr)), H = Math.round(W * ch / cw), t0 = performance.now(), goal = Math.min(s.samples, 4096); if (before.engine !== 'path') await this.apply({...s, engine: 'path'}); if (!tracer) throw Error('Path tracing is not available here');
      shot = {samples: goal}; v.shoot(true, W, H); stage.retake(); let blob = null;
      try {
        while (alive()) { stage.draw(1 / 60, true); const i = stage.traceInfo(); tell(Math.min(.999, i.samples / goal), (goal - i.samples) * i.msPerSample / 1000); if (i.samples >= goal && i.shown) { for (let k = 0; k < 60; k++) stage.draw(1 / 20, true); blob = await new Promise(done => renderer.domElement.toBlob(done, 'image/png')); break; } await new Promise(r => setTimeout(r, 0)); }
      } finally { shot = null; v.shoot(false); stage.retake(); if (before.engine !== 'path') await this.apply(before); v.dirty(); }
      if (!blob) return null; tell(1, 0); const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `KinoCam_${W}x${H}.png`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 20000); return {w: W, h: H, samples: goal, seconds: (performance.now() - t0) / 1000};
    },
    dispose() { ticket++; tracer = null; high?.dispose(); surfaces?.dispose(); cube?.dispose(); },
  };
}
