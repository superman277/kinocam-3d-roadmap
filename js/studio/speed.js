/** How fast this computer calculates: measured once, corrected by every run, remembered. It is what the estimated times are made of. */
import {sheets, kernel} from './gpu.js';

const STORE = 'kinocam.sim.speed.v3';
/** base: ms that one round of a solver costs at least, cell: ms per point and round, look: ms for a look at how far it is, shot: ms to read a million cells, normal, full: how much longer runs of the heat solver take than all that adds up to, light: rays per s, air: ms per cell and step. */
const USUAL = {base: .15, cell: 8.6e-6, look: 8, shot: 90, normal: 1.3, full: 1.1, light: 1.3e7, air: 1.75e-4, measured: false};
export function speeds() { try { return {...USUAL, ...JSON.parse(localStorage.getItem(STORE))}; } catch { return {...USUAL}; } }
export function learn(patch) { const s = {...speeds(), ...patch}; try { localStorage.setItem(STORE, JSON.stringify(s)); } catch { /* works without */ } return s; }
/** Name of the graphics chip, as far as the browser tells it. */
export function chipName(renderer) {
  const gl = renderer.getContext(), ext = gl.getExtension('WEBGL_debug_renderer_info'), raw = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER)); const m = raw.match(/ANGLE \([^,]*,\s*(.*?)(?:\s*\(0x[0-9a-f]+\))?(?:\s*(?:Direct3D|OpenGL|Vulkan|Metal)[^)]*)?(?:,[^)]*)?\)$/i); return (m ? m[1] : raw).replace(/\((R|TM)\)/gi, '').replace(/\s+/g, ' ').replace(/^ANGLE Metal Renderer: /, '').trim();
}
let asked = null;
/** Two short test loads, together a tenth of a second or less. */
export function measure(renderer) {
  return asked ??= (async () => {
    const old = speeds(), name = chipName(renderer); if (old.measured === name) return old;
    const uniforms = {t: {value: null}}, load = kernel('speed', 'uniform sampler2D t; void main() { ivec2 p = ivec2(gl_FragCoord.xy); vec4 s = vec4(0.); for (int i = 0; i < 18; i++) s += texelFetch(t, (p + ivec2(i * 7, i * 13)) & 1023, 0) * .05; o0 = s + 1e-3; }', uniforms), a = sheets(1024, 1024, ['f4']), b = sheets(1024, 1024, ['f4']), c = sheets(16, 16, ['f4']), px = new Float32Array(4), wait = async t => { const j = renderer.readRenderTargetPixelsAsync(t, 0, 0, 1, 1, px); renderer.setRenderTarget(null); await j; };
    uniforms.t.value = a.texture; load.run(renderer, b); await wait(b); let t = performance.now(), n = 0; do { for (let i = 0; i < 4; i++, n++) { uniforms.t.value = (n % 2 ? b : a).texture; load.run(renderer, n % 2 ? a : b); } await wait(n % 2 ? a : b); } while (performance.now() - t < 45 && n < 64); const wide = (performance.now() - t) / n;
    uniforms.t.value = a.texture; t = performance.now(); for (let i = 0; i < 120; i++) load.run(renderer, c); await wait(c); const small = (performance.now() - t) / 120; for (const x of [a, b, c]) x.dispose(); load.dispose();
    const cell = Math.max(2e-8, (wide - small) / 1048576), k = cell / CELL; return learn({measured: name, wide, small, base: Math.max(.06, small * 9), cell: USUAL.cell * k, light: USUAL.light / Math.max(.004, k), air: USUAL.air * Math.max(.004, k)});
  })().catch(e => { asked = null; console.warn('KinoCam: speed test', e); return speeds(); });
}
/** What the test load costs per point on the laptop where the usual values were taken. */
const CELL = 6.9e-6;
