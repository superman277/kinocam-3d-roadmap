// Exposed faces of the solved voxels (bar frame x, u, w in mm), for the 3D heat view.
// iCut: keep only voxel columns i < iCut (a cut that shows the inside); withPlate adds the side plate.
export function voxelSurface(info, nodeOf, mat, {iCut = Infinity, withPlate = true, nodeU = null, nodeW = null, plateT = 5} = {}) {
  const {nx, nu, nw, h, uMin, wMin} = info;
  const nxc = Math.min(nx, iCut);
  const id = (i, j, k) => (k * nu + j) * nx + i;
  const solid = (i, j, k) => i >= 0 && i < nxc && j >= 0 && j < nu && k >= 0 && k < nw && nodeOf[id(i, j, k)] >= 0;
  let count = 0, plateFrom;
  for (let pass = 0; pass < 2; pass++) {
    var pos = pass ? new Float32Array(count * 12) : null, node = pass ? new Int32Array(count) : null, mt = pass ? new Uint8Array(count) : null;
    let f = 0;
    const quad = (a, b, c, d, n, m) => {
      if (pass) { pos.set(a, f * 12); pos.set(b, f * 12 + 3); pos.set(c, f * 12 + 6); pos.set(d, f * 12 + 9); node[f] = n; mt[f] = m; }
      f++;
    };
    for (let k = 0; k < nw; k++) for (let j = 0; j < nu; j++) for (let i = 0; i < nxc; i++) {
      const q = id(i, j, k), n = nodeOf[q];
      if (n < 0) continue;
      const m = mat[q];
      const X0 = i * h, X1 = X0 + h, U0 = uMin + j * h, U1 = U0 + h, W0 = wMin + k * h, W1 = W0 + h;
      if (!solid(i + 1, j, k)) quad([X1, U0, W0], [X1, U1, W0], [X1, U1, W1], [X1, U0, W1], n, m);
      if (i > 0 && !solid(i - 1, j, k)) quad([X0, U0, W0], [X0, U0, W1], [X0, U1, W1], [X0, U1, W0], n, m);
      if (!solid(i, j + 1, k)) quad([X0, U1, W0], [X0, U1, W1], [X1, U1, W1], [X1, U1, W0], n, m);
      if (!solid(i, j - 1, k)) quad([X0, U0, W0], [X1, U0, W0], [X1, U0, W1], [X0, U0, W1], n, m);
      if (!solid(i, j, k + 1)) quad([X0, U0, W1], [X1, U0, W1], [X1, U1, W1], [X0, U1, W1], n, m);
      if (!solid(i, j, k - 1)) quad([X0, U0, W0], [X0, U1, W0], [X1, U1, W0], [X1, U0, W0], n, m);
    }
    plateFrom = f;
    if (withPlate && nodeU) {
      const xa = info.xEnd, xb = info.xEnd + plateT;
      for (let p = info.plateStart; p < info.nNodes; p++) {
        const U0 = nodeU[p] - h / 2, U1 = U0 + h, W0 = nodeW[p] - h / 2, W1 = W0 + h;
        quad([xb, U0, W0], [xb, U1, W0], [xb, U1, W1], [xb, U0, W1], p, 6);
        quad([xa, U0, W0], [xa, U0, W1], [xa, U1, W1], [xa, U1, W0], p, 6);
      }
    }
    count = f;
  }
  return {pos, node, mat: mt, n: count, plateFrom};
}
