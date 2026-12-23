/**
 * Ray tree: finds quickly which triangle a ray hits. Built once per shape in a worker, read by the shaders of tracer.js.
 *
 * Every node holds the boxes of its two children, so one step of a ray costs four neighbouring texels:
 *   lo0.xyz, first0 | hi0.xyz, count0 | lo1.xyz, first1 | hi1.xyz, count1      count 0: first is a node, else the first of count triangles
 */
const BINS = 16, LEAF = 4;

/** pos: 9 numbers per triangle. Returns {nodes: Float32Array(16 * n), order: Uint32Array}: triangle i of the leaves was order[i] before. */
export function buildBVH(pos) {
  const n = pos.length / 9, box = new Float32Array(6 * n), mid = new Float32Array(3 * n), order = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    order[i] = i;
    for (let k = 0; k < 3; k++) { const a = pos[9 * i + k], b = pos[9 * i + 3 + k], c = pos[9 * i + 6 + k], lo = Math.min(a, b, c), hi = Math.max(a, b, c); box[6 * i + k] = lo; box[6 * i + 3 + k] = hi; mid[3 * i + k] = (lo + hi) / 2; }
  }
  let nodes = new Float32Array(16 * Math.max(1, n)), used = 1;
  const bounds = (from, to) => { const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]; for (let i = from; i < to; i++) { const t = 6 * order[i]; for (let k = 0; k < 3; k++) { if (box[t + k] < b[k]) b[k] = box[t + k]; if (box[t + 3 + k] > b[3 + k]) b[3 + k] = box[t + 3 + k]; } } return b; };
  const count = new Int32Array(BINS), lo = new Float64Array(3 * BINS), hi = new Float64Array(3 * BINS), right = new Float64Array(BINS);
  const area = (x, y, z) => x * y + y * z + z * x;
  /** Best place to divide the triangles from..to: the two halves should be hit by as few rays as possible. Returns the first index of the second half. */
  function split(from, to) {
    const c0 = [Infinity, Infinity, Infinity], c1 = [-Infinity, -Infinity, -Infinity];
    for (let i = from; i < to; i++) { const t = 3 * order[i]; for (let k = 0; k < 3; k++) { const v = mid[t + k]; if (v < c0[k]) c0[k] = v; if (v > c1[k]) c1[k] = v; } }
    let best = Infinity, axis = -1, at = 0;
    for (let k = 0; k < 3; k++) {
      const wide = c1[k] - c0[k]; if (!(wide > 1e-12)) continue; const s = BINS * .9999 / wide;
      count.fill(0); lo.fill(Infinity); hi.fill(-Infinity);
      for (let i = from; i < to; i++) { const t = order[i], b = (mid[3 * t + k] - c0[k]) * s | 0, o = 3 * b, q = 6 * t; count[b]++; for (let j = 0; j < 3; j++) { if (box[q + j] < lo[o + j]) lo[o + j] = box[q + j]; if (box[q + 3 + j] > hi[o + j]) hi[o + j] = box[q + 3 + j]; } }
      let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity, m = 0;
      for (let b = BINS - 1; b > 0; b--) { const o = 3 * b; if (lo[o] < x0) x0 = lo[o]; if (lo[o + 1] < y0) y0 = lo[o + 1]; if (lo[o + 2] < z0) z0 = lo[o + 2]; if (hi[o] > x1) x1 = hi[o]; if (hi[o + 1] > y1) y1 = hi[o + 1]; if (hi[o + 2] > z1) z1 = hi[o + 2]; m += count[b]; right[b] = m ? m * area(x1 - x0, y1 - y0, z1 - z0) : 0; }
      x0 = y0 = z0 = Infinity; x1 = y1 = z1 = -Infinity; m = 0;
      for (let b = 0; b < BINS - 1; b++) { const o = 3 * b; if (lo[o] < x0) x0 = lo[o]; if (lo[o + 1] < y0) y0 = lo[o + 1]; if (lo[o + 2] < z0) z0 = lo[o + 2]; if (hi[o] > x1) x1 = hi[o]; if (hi[o + 1] > y1) y1 = hi[o + 1]; if (hi[o + 2] > z1) z1 = hi[o + 2]; m += count[b]; if (!m || m === to - from) continue; const cost = m * area(x1 - x0, y1 - y0, z1 - z0) + right[b + 1]; if (cost < best) { best = cost; axis = k; at = b; } }
    }
    if (axis < 0) return (from + to) >> 1;                 // all in one spot
    const s = BINS * .9999 / (c1[axis] - c0[axis]), base = c0[axis]; let i = from, j = to - 1;
    while (i <= j) { if (((mid[3 * order[i] + axis] - base) * s | 0) <= at) i++; else { const t = order[i]; order[i] = order[j]; order[j] = t; j--; } }
    return i > from && i < to ? i : (from + to) >> 1;
  }
  const todo = [[0, 0, n]];
  while (todo.length) {
    const [node, from, to] = todo.pop(), cut = to - from < 2 ? to : split(from, to), o = 16 * node;
    [[from, cut], [cut, to]].forEach(([a, b], side) => {
      const q = o + 8 * side, B = b > a ? bounds(a, b) : [1e30, 1e30, 1e30, 1e30, 1e30, 1e30]; nodes[q] = B[0]; nodes[q + 1] = B[1]; nodes[q + 2] = B[2]; nodes[q + 4] = B[3]; nodes[q + 5] = B[4]; nodes[q + 6] = B[5];
      if (b - a <= LEAF) { nodes[q + 3] = a; nodes[q + 7] = b - a; if (b === a) nodes[q + 7] = 1; if (b === a) nodes[q + 3] = Math.max(0, n - 1); }
      else { nodes[q + 3] = used; nodes[q + 7] = 0; todo.push([used++, a, b]); }
    });
  }
  return {nodes: nodes.slice(0, 16 * used), order};
}

/** Hit of a ray with the tree, for tests: {t, tri} or null. */
export function castRay({nodes, order}, pos, o, d) {
  let best = Infinity, tri = -1; const inv = d.map(v => 1 / v), stack = [0];
  while (stack.length) {
    const q = 16 * stack.pop();
    for (const s of [0, 8]) {
      let t0 = 0, t1 = best; for (let k = 0; k < 3; k++) { const a = (nodes[q + s + k] - o[k]) * inv[k], b = (nodes[q + s + 4 + k] - o[k]) * inv[k]; t0 = Math.max(t0, Math.min(a, b)); t1 = Math.min(t1, Math.max(a, b)); }
      if (t0 > t1) continue; const first = nodes[q + s + 3], count = nodes[q + s + 7]; if (!count) { stack.push(first); continue; }
      for (let i = first; i < first + count; i++) { const t = hitTriangle(pos, order[i], o, d); if (t < best) { best = t; tri = order[i]; } }
    }
  }
  return tri < 0 ? null : {t: best, tri};
}
export function hitTriangle(pos, i, o, d) {
  const p = 9 * i, e1 = [0, 1, 2].map(k => pos[p + 3 + k] - pos[p + k]), e2 = [0, 1, 2].map(k => pos[p + 6 + k] - pos[p + k]), s = [0, 1, 2].map(k => o[k] - pos[p + k]);
  const cr = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], dt = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const h = cr(d, e2), a = dt(e1, h); if (Math.abs(a) < 1e-20) return Infinity; const f = 1 / a, u = f * dt(s, h); if (u < 0 || u > 1) return Infinity; const q = cr(s, e1), v = f * dt(d, q); if (v < 0 || u + v > 1) return Infinity; const t = f * dt(e2, q); return t > 1e-9 ? t : Infinity;
}
