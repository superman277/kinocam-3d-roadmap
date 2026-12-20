// node tests/rod.mjs with Node >=22.12. GPT's Ø8 rod solver against its CUDA references (no GPU or DOM).
import assert from 'node:assert/strict';
import {prepare, profiles, trace, envelope} from '../js/rod_trace.js';
import {thermal} from '../js/rod_heat.js';
const near = (a, b, t) => assert.ok(Math.abs(a - b) < t, a + ' vs ' + b);
assert.throws(() => prepare({g: 2.66}));
assert.throws(() => prepare({span: 55}));
let count = 0;
for (const [input, ref] of [
  [{}, [.134602, 57.930, 76.381]],
  [{t: 1}, [.15073, 57.690, 67.273]],
  [{sink: 'compact', ...profiles.compact}, [.134602, 70.091, 87.688]],
  [{sink: 'wide', ...profiles.wide}, [.089123, 54.951, 73.617]],
  [{sink: 'eff', ...profiles.eff}, [.033642, 54.965, 73.996]],
  [{n: 5, layout: 'edge', Ta: 25, I: .5}],
  [{n: 4, sink: 'eff', ...profiles.eff, mount: 'gap', span: 80}],
  [{n: 6, t: 1, span: 100, fins: 11}],
  [{n: 7, g: 4, Ta: 25, I: 1, deg: 33, h: 2.5}],
]) {
  const d = prepare(input), op = trace(d), r = thermal(d, op), s = r.hist.at(-1);
  assert.ok(op.paths.length > 0 && op.exit >= op.eta && op.eta >= op.eta40);
  assert.ok(envelope(d).every(Number.isFinite));
  near(op.heat.reduce((a, v) => a + v, 0) * 2, op.absorb, 1e-8);
  near(op.im.slice(14, 114).reduce((t, row) => t + row.slice(40, 56).reduce((a, v) => a + v, 0), 0), op.eta, 1e-7);
  for (const path of op.paths) {
    const [, u, w] = path.at(-1);
    near((d.L - w) * Math.cos(d.deg * Math.PI / 180) - u * Math.sin(d.deg * Math.PI / 180), d.h, 1e-6);
    for (const [, y, z] of path.slice(3, 5)) near(y * y + (z - d.g - 4) ** 2, 16, 1e-6);
  }
  if (ref) { near(op.eta, ref[0], .0015); near(s[5], ref[1], .1); near(s[3], ref[2], .6); }
  assert.ok(r.info.energyError < .0002 && r.hist.every(row => row.every(Number.isFinite)));
  assert.ok(s[5] > s[4] && s[4] > s[2]);
  assert.equal(r.hist[0][3], d.Ta);
  count++;
}
console.log(count, 'solver configurations and 5 CUDA comparisons passed.');
