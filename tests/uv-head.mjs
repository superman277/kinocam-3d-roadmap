// Node checks for the new UV head: tracer parity with rod_trace.js, tuned optics
// clear of the camera and flour, and the 3D cartridge/clamp model for every optic.
// Run: node tests/uv-head.mjs
import {register} from 'node:module';
import {pathToFileURL, fileURLToPath} from 'node:url';
import path from 'node:path';
import assert from 'node:assert/strict';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const three = pathToFileURL(path.join(root, 'vendor/cdn.jsdelivr.net/npm/three@0.180.0/build/three.module.js')).href;
const addons = pathToFileURL(path.join(root, 'vendor/cdn.jsdelivr.net/npm/three@0.180.0/examples/jsm/')).href;
register('data:text/javascript,' + encodeURIComponent(`
export async function resolve(s, c, next) {
  if (s === 'three') return {url: ${JSON.stringify(three)}, shortCircuit: true};
  if (s.startsWith('three/addons/')) return {url: ${JSON.stringify(addons)} + s.slice(13), shortCircuit: true};
  return next(s, c);
}`));

const {prepare, trace} = await import('../js/rod_trace.js');
const {OPTICS, prepareHead, traceHead, envelope} = await import('../js/uv_optics.js');
const {TUNED} = await import('../js/uv_head.js');
const {buildUvHead, STEPS} = await import('../js/uv_model.js');
const {thermal} = await import('../js/rod_heat.js');
const T = await import(three);

// 1. The Ø8 rod reproduces rod_trace.js exactly at GPT's settings.
{
  const a = trace(prepare({rays: 14})), b = traceHead(prepareHead({optic: 'rod8', rays: 14, deg: 35, L: 33, g: 3.2}));
  for (const k of ['eta', 'eta40', 'exit', 'absorb', 'width']) assert.ok(Math.abs(a[k] - b[k]) < 1e-5, `rod8 ${k} ${a[k]} vs ${b[k]}`);
  let diff = 0;
  for (let i = 0; i < a.heat.length; i++) diff = Math.max(diff, Math.abs(a.heat[i] - b.heat[i]));
  assert.ok(diff < 1e-9, 'rod8 window heat grid ' + diff);
  console.log('rod8 parity with rod_trace.js: eta', b.eta.toFixed(4), 'eta40', b.eta40.toFixed(4));
}

// 2. Tuned optics are clear and traceable; the model builds for each.
for (const o of OPTICS) {
  const d = prepareHead({optic: o.id, rays: 13, ...TUNED[o.id]});
  const env = envelope(d);
  assert.ok(env.clear, `${o.id} envelope ${JSON.stringify(env)}`);
  const r = traceHead(d, {paths: 200, extra: 100});
  assert.ok(r.eta > 0 && r.eta < 1, `${o.id} eta`);
  const pairSum = r.lab.pair.reduce((s, v) => s + v, 0);
  assert.ok(pairSum > 0, `${o.id} emap`);
  const head = buildUvHead(d);
  head.root.updateMatrixWorld(true);
  let meshes = 0, bad = 0;
  const box = new T.Box3();
  head.root.traverse(m => {
    if (!m.isMesh) return;
    meshes++;
    const pos = m.geometry.attributes.position.array;
    for (const v of pos) if (!Number.isFinite(v)) bad++;
    if (!m.isInstancedMesh) box.expandByObject(m, true);
  });
  assert.equal(bad, 0, `${o.id} NaN in geometry`);
  assert.ok(meshes > 30, `${o.id} mesh count ${meshes}`);
  assert.ok(head.root.getObjectByName('LED_Optics_UV'), 'optics group for the Lighting Lab');
  // Nothing of the head reaches the flour (Z >= 3.4 mm) and the whole head stays compact.
  assert.ok(box.min.z * 1000 > 3.4, `${o.id} lowest part ${box.min.z * 1000}`);
  for (let p = 0; p <= 8; p++) head.explode(p);
  head.explode(0);
  console.log(`${o.id.padEnd(8)} eta ${r.eta.toFixed(4)} eta40 ${r.eta40.toFixed(4)} camera ${env.camera.toFixed(2)} metal ${env.metal.toFixed(2)}`
    + ` glass ${Number.isFinite(env.glass) ? env.glass.toFixed(2) : '–'} meshes ${meshes} box z ${(box.min.z * 1000).toFixed(1)}..${(box.max.z * 1000).toFixed(1)} mm`);
  head.dispose();
}
assert.equal(STEPS.length, 9);

// 3. Heat result drives the 3D heat cells.
{
  const d = prepareHead({optic: 'rod8', rays: 12, ...TUNED.rod8});
  const op = traceHead(d);
  const r = thermal(d, op);
  const head = buildUvHead(d);
  head.heatMode(true, r);
  head.setHeat(r, r.hist.length - 1, d.Ta, 130);
  let cells = 0;
  head.root.traverse(m => { if (m.name === 'UVHead_Heat_Cells') cells += m.count; });
  assert.ok(cells > 100, 'heat cells');
  head.heatMode(false);
  console.log('heat: steady Tj', r.hist.at(-1)[5].toFixed(1), '°C, cells', cells);
  head.dispose();
}
console.log('uv-head checks passed');
