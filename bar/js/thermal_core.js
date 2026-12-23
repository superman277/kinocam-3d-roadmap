/**
 * KinoCam UV line light, rod-lens bar: 3D heat propagation on a 0.5 mm voxel grid. No DOM.
 * Runs in a Web Worker (thermal_worker.js) and in Node for the design report.
 *
 * Half of one bar is meshed (x >= 0, symmetry at x = 0) in the bar frame (x along the bar,
 * u across it, w along the optical axis from the LED face toward the line). Solid voxels are the
 * unknowns; air is not meshed: each solid face that meets air loses heat by natural convection
 * and radiation, with film coefficients that follow the local temperature (laminar vertical
 * plate, Bar-Cohen & Rohsenow channels between fins, still air inside the optical channel).
 * The head side plate (shared with bar B, which is the mirror image) is a 2D conduction plate
 * of thickness tPlate in the (u, w) plane, bolted to the bar's end faces.
 * Thin layers are interface resistances between voxels: thermal paste under the board,
 * PTFE tape under the filter, the MCPCB dielectric under each LED (lumped with copper spreading).
 * Steady state: Picard iterations on the film coefficients, each a preconditioned CG solve.
 * Transient: backward Euler, film coefficients and LED droop updated every step.
 */

export const MAT = Object.freeze({
  0: {name: 'air'},
  1: {name: 'Al 6061 holder', k: 167, rho: 2700, c: 896, eps: 0.85},
  2: {name: 'Al MCPCB', k: 138, rho: 2690, c: 910, eps: 0.85},
  3: {name: 'Al 6063 heatsink', k: 201, rho: 2700, c: 900, eps: 0.85},
  4: {name: 'ZWB2 glass', k: 1.0, rho: 2500, c: 800, eps: 0.9},
  5: {name: 'Fused quartz rod', k: 1.38, rho: 2200, c: 740, eps: 0.9},
});
const SIGMA = 5.670374e-8;
const R_PASTE = 4e-5; // 0.1 mm, nominal k 2.5 W/(m K)
const R_GLASS = 2.0e-4;      // m^2 K/W, filter glass lying flat on machined aluminium (dry, light clamp)
const R_DRY = 1.0e-4;        // m^2 K/W, bolted dry aluminium faces
const R_BOLT = 3.0e-4;       // m^2 K/W, bolted dry aluminium end faces to the side plate
const R_DIEL = 3.4e-5;       // m^2 K/W, 75 um MCPCB dielectric (2.2 W/m K) under each LED pad
const H_CAVITY = 2.5;        // W/m^2 K, still air inside the optical channel

/** Natural convection between vertical parallel plates (Bar-Cohen & Rohsenow). */
function hChannel(dT, gap, height, Tf) {
  if (dT <= 0.05) return 1.2;
  const nu = 1.6e-5 * (Tf / 300) ** 1.75, alpha = 2.25e-5 * (Tf / 300) ** 1.75, kAir = 0.0263 * (Tf / 300) ** 0.8;
  const ra = 9.81 / Tf * dT * gap ** 3 / (nu * alpha);
  const el = ra * gap / height;
  const nuS = (576 / (el * el) + 2.873 / Math.sqrt(el)) ** -0.5;
  return nuS * kAir / gap;
}
const hOpen = (dT, len) => (dT <= 0.05 ? 1.5 : 1.42 * (dT / len) ** 0.25);
const hRad = (eps, Ts, Ta, view = 1) => eps * SIGMA * (Ts * Ts + Ta * Ta) * (Ts + Ta) * view;

/**
 * Takes out cells of a material that hang in the air: a fin that is thinner than a cell somewhere loses its tip. Such a tip gets no
 * heat, stays at room temperature and would show up as a cold spot that does not exist.
 */
function dropIslands(mat, nx, nu, nw, m) {
  const seen = new Uint8Array(mat.length), stack = [], parts = [], layer = nx * nu;
  for (let q0 = 0; q0 < mat.length; q0++) {
    if (mat[q0] !== m || seen[q0]) continue;
    const part = []; let held = false; seen[q0] = 1; stack.push(q0);
    while (stack.length) {
      const q = stack.pop(), i = q % nx, j = Math.floor(q / nx) % nu, k = Math.floor(q / layer); part.push(q);
      for (const [ok, t] of [[i > 0, q - 1], [i < nx - 1, q + 1], [j > 0, q - nx], [j < nu - 1, q + nx], [k > 0, q - layer], [k < nw - 1, q + layer]]) {
        if (!ok || !mat[t]) continue;
        if (mat[t] !== m) held = true;                       // touches the board or the holder
        else if (!seen[t]) { seen[t] = 1; stack.push(t); }
      }
    }
    parts.push({part, held});
  }
  const most = Math.max(0, ...parts.map(p => p.part.length));
  for (const {part, held} of parts) if (!held && part.length < most) for (const q of part) mat[q] = 0;
}

/**
 * Build the voxel model.
 * g: geometry in mm (see defaultGeometry in lens_config.js). Returns the model with
 * node arrays, CSR conductance matrix (W/K), capacities (J/K) and the face lists.
 */
export function buildModel(g) {
  const h = g.h ?? 0.5, hm = h * 1e-3;
  const bb = g.bounds;                                   // {u0, u1, w0, w1} of the bar in mm
  const uMin = bb.u0 - 1, uMax = bb.u1 + 1, wMin = bb.w0 - 1, wMax = bb.w1 + 1;
  const nx = Math.ceil(g.xEnd / h), nu = Math.ceil((uMax - uMin) / h), nw = Math.ceil((wMax - wMin) / h);
  const xc = i => (i + 0.5) * h, uc = j => uMin + (j + 0.5) * h, wc = k => wMin + (k + 0.5) * h;
  const mat = new Uint8Array(nx * nu * nw);
  const id = (i, j, k) => (k * nu + j) * nx + i;
  const pitch = 2 * g.xm / g.nLed;
  const ledX = [];
  const ledW = [];
  for (let n = 0; n < g.nLed; n++) { const x = -g.xm + pitch * (n + 0.5); if (x > 1e-6) { ledX.push(x); ledW.push(1); } else if (x > -1e-6) { ledX.push(0); ledW.push(0.5); } }
  // parts are painted in order: box {x0,x1,u0,u1,w0,w1,mat}, cyl {uc,wc,R,x1,mat}, fins {pitch,t,u0,u1,w0,w1,mat}
  for (const p of g.parts) {
    for (let k = 0; k < nw; k++) {
      const w = wc(k);
      if (w < (p.w0 ?? p.wc - p.R) || w >= (p.w1 ?? p.wc + p.R)) continue;
      for (let j = 0; j < nu; j++) {
        const u = uc(j);
        if (p.type !== 'cyl' && (u < p.u0 || u > p.u1)) continue;
        if(p.type==='section'){
          let hit=false;const poly=p.outline;
          for(let a=0,b=poly.length-1;a<poly.length;b=a++){
            const [x0,y0]=poly[a],[x1,y1]=poly[b];
            if((y0>w)!==(y1>w)&&u<x0+(x1-x0)*(w-y0)/(y1-y0))hit=!hit;
          }
          if(!hit)continue;
        }
        if(p.half && Math.abs(u)>p.half)continue;
        if (p.type === 'cyl' && (u - p.uc) ** 2 + (w - p.wc) ** 2 > p.R * p.R) continue;
        for (let i = 0; i < nx; i++) {
          const x = xc(i);
          if (x > (p.x1 ?? 1e9) || x < (p.x0 ?? -1e9)) continue;
          if (p.type === 'fins') {
            const r = ((x - p.pitch / 2) % p.pitch + p.pitch) % p.pitch;
            if (!(r <= p.t / 2 + 1e-9 || r >= p.pitch - p.t / 2 - 1e-9)) continue;
          }
          mat[id(i, j, k)] = p.mat;
        }
      }
    }
  }
  dropIslands(mat, nx, nu, nw, 3);
  // ---------------- nodes
  const nodeOf = new Int32Array(nx * nu * nw).fill(-1);
  let nNodes = 0;
  for (let q = 0; q < mat.length; q++) if (mat[q]) nodeOf[q] = nNodes++;
  // side plate: 2D cells (u, w) on bar A's half of the head, outside the camera keep-out |Y| < 1.5 + 0.06 Z
  const st = Math.sin(g.tilt * Math.PI / 180), ctt = Math.cos(g.tilt * Math.PI / 180);
  const world = (u, w) => [g.yAim + (g.L - w) * st + u * ctt, (g.L - w) * ctt - u * st];
  const P = g.plate;
  const plateNode = new Int32Array(nu * nw).fill(-1);
  const plateStart = nNodes;
  // plate extends in its own (u,w) window: wider than the bar grid on the outer side
  for (let k = 0; k < nw; k++) for (let j = 0; j < nu; j++) {
    const [Y, Z] = world(uc(j), wc(k));
    if (Y >= 2.0 + 0.06 * Z && Y <= P.yMax && Z >= P.zMin && Z <= P.zMax) plateNode[k * nu + j] = nNodes++;   // clear of the camera keep-out
  }
  const nPlate = nNodes - plateStart;

  // ---------------- conductances (CSR built from an edge list)
  const ei = [], ej = [], eg = [];
  const kOf = m => MAT[m].k;
  const contactR = (a, b) => {
    const s = a < b ? a * 10 + b : b * 10 + a;
    if (s === 23) return R_PASTE;          // board - heatsink (thermal paste)
    if (s === 12) return R_DRY;            // slot plate bolted on the board
    if (s === 13) return R_DRY;            // holder bolted on the heatsink
    if (s === 14) return g.rGlass ?? R_GLASS;   // filter lying on the slot plate / against the rails
    if (s === 15 || s === 45 || s === 25 || s === 35) return 1e-2;   // glass touching metal elsewhere: point contacts
    return 0;
  };
  const A = hm * hm;
  for (let k = 0; k < nw; k++) for (let j = 0; j < nu; j++) for (let i = 0; i < nx; i++) {
    const q = id(i, j, k), m = mat[q];
    if (!m) continue;
    for (let e = 0; e < 3; e++) {
      const a = e === 0 ? i + 1 : i, b = e === 1 ? j + 1 : j, c = e === 2 ? k + 1 : k;
      if (a >= nx || b >= nu || c >= nw) continue;
      const q2 = id(a, b, c), m2 = mat[q2];
      if (!m2) continue;
      const R = hm / (2 * kOf(m)) + hm / (2 * kOf(m2)) + contactR(m, m2) + (m===3 && m2===3 && k!==c && Math.abs(wc(k)+h/2+7.03)<h*.51?R_PASTE:0);
      ei.push(nodeOf[q]); ej.push(nodeOf[q2]); eg.push(A / R);
    }
  }
  // plate in-plane conduction
  const kp = MAT[1].k, tp = P.t * 1e-3;
  for (let k = 0; k < nw; k++) for (let j = 0; j < nu; j++) {
    const p = plateNode[k * nu + j]; if (p < 0) continue;
    if (j + 1 < nu && plateNode[k * nu + j + 1] >= 0) { ei.push(p); ej.push(plateNode[k * nu + j + 1]); eg.push(kp * tp); }
    if (k + 1 < nw && plateNode[(k + 1) * nu + j] >= 0) { ei.push(p); ej.push(plateNode[(k + 1) * nu + j]); eg.push(kp * tp); }
  }
  // bar end faces (x = xEnd) bolted to the plate; the glass parts end at the mirrors and do not touch
  for (let k = 0; k < nw; k++) for (let j = 0; j < nu; j++) {
    const q = id(nx - 1, j, k), m = mat[q], p = plateNode[k * nu + j];
    if (!m || p < 0 || m === 4 || m === 5) continue;
    const R = hm / (2 * kOf(m)) + R_BOLT + tp / (2 * kp);
    ei.push(nodeOf[q]); ej.push(p); eg.push(A / R);
  }

  // ---------------- capacities
  const cap = new Float64Array(nNodes);
  for (let q = 0; q < mat.length; q++) if (mat[q]) { const M = MAT[mat[q]]; cap[nodeOf[q]] = M.rho * M.c * hm ** 3; }
  for (let p = plateStart; p < nNodes; p++) cap[p] = MAT[1].rho * MAT[1].c * hm * hm * tp;

  // ---------------- faces to air, with their kind
  // kind 0 open, 1 fin channel, 2 optical channel (still air), 3 open glass
  const fNode = [], fKind = [], fArea = [], fEps = [], fLen = [], fMat = [];
  const fz = g.finZone, cz = g.cavity;
  const finZone = (u, w) => u >= fz.u0 && u <= fz.u1 && w >= fz.w0 && w < fz.w1;
  const cavity = (x, u, w) => w > cz.w0 - 1e-9 && w < cz.w1 && Math.abs(u) < cz.uHalf;
  const dirs = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
  for (let k = 0; k < nw; k++) for (let j = 0; j < nu; j++) for (let i = 0; i < nx; i++) {
    const q = id(i, j, k), m = mat[q];
    if (!m) continue;
    for (const [a, b, c] of dirs) {
      const i2 = i + a, j2 = j + b, k2 = k + c;
      if (i2 < 0) continue;                                   // symmetry plane
      if (i2 >= nx && nPlate) continue;                                 // end face: on the plate or the mirror
      if (i2 >= nx || j2 < 0 || j2 >= nu || k2 < 0 || k2 >= nw || !mat[id(i2, j2, k2)]) {
        const x = xc(i) + a * h / 2, u = uc(j) + b * h / 2, w = wc(k) + c * h / 2;
        let kind = 0;
        if (finZone(uc(j), wc(k)) && b !== 0 && u>fz.u0+.1 && u<fz.u1-.1) kind = 1;
        if(g.fan && m===3 && w<fz.w1+.5) {
          if(a!==0 || c<0 || u<=fz.u0+.1 || u>=fz.u1-.1)continue;
          kind=1;
        }
        else if (cavity(x, u, w)) kind = 2;
        else if (m === 4 || m === 5) kind = 3;
        fNode.push(nodeOf[q]); fKind.push(kind); fArea.push(A); fEps.push(MAT[m].eps); fMat.push(m);
        fLen.push(kind === 1 ? g.finLen * 1e-3 : 0.03);
      }
    }
  }
  // plate faces: both sides open to the room
  for (let p = plateStart; p < nNodes; p++) {
    fNode.push(p); fKind.push(0); fArea.push(2 * A); fEps.push(0.85); fLen.push(P.zMax * 1e-3);
  }

  // CSR assembly
  const deg = new Int32Array(nNodes);
  for (let e = 0; e < ei.length; e++) { deg[ei[e]]++; deg[ej[e]]++; }
  const rowPtr = new Int32Array(nNodes + 1);
  for (let n = 0; n < nNodes; n++) rowPtr[n + 1] = rowPtr[n] + deg[n];
  const colIdx = new Int32Array(rowPtr[nNodes]), gval = new Float64Array(rowPtr[nNodes]);
  const fill = rowPtr.slice(0, nNodes);
  for (let e = 0; e < ei.length; e++) {
    const a = ei[e], b = ej[e];
    colIdx[fill[a]] = b; gval[fill[a]++] = eg[e];
    colIdx[fill[b]] = a; gval[fill[b]++] = eg[e];
  }
  const gsum = new Float64Array(nNodes);
  for (let n = 0; n < nNodes; n++) for (let p = rowPtr[n]; p < rowPtr[n + 1]; p++) gsum[n] += gval[p];

  // LED pads: board-top voxels under each LED in the half model
  const ledNodes = ledX.map(x0 => {
    const list = [];
    for (let j = 0; j < nu; j++) for (let i = 0; i < nx; i++) {
      if (Math.abs(xc(i) - x0) > g.pad / 2 || Math.abs(uc(j)) > g.pad / 2) continue;
      const k = Math.floor((g.boardTopW - h / 2 - wMin) / h);
      const q = id(i, j, k);
      if (mat[q] === 2) list.push(nodeOf[q]);
    }
    return list;
  });
  // nodes of each heat-absorbing part (for optical heat)
  const partNodes = {filter: [], rod: [], channel: []};
  for (let k = 0; k < nw; k++) for (let j = 0; j < nu; j++) for (let i = 0; i < nx; i++) {
    const q = id(i, j, k), m = mat[q];
    if (m === 4) partNodes.filter.push(nodeOf[q]);
    if (m === 5) partNodes.rod.push(nodeOf[q]);
  }
  // stray light (apertures, Fresnel returns) ends on the black holder and the board inside the channel, not on the glass
  for (let f2 = 0; f2 < fNode.length; f2++) if (fKind[f2] === 2 && (fMat[f2] === 1 || fMat[f2] === 2)) partNodes.channel.push(fNode[f2]);

  const nodeX = new Float32Array(nNodes).fill(NaN), nodeU = new Float32Array(nNodes).fill(NaN), nodeW = new Float32Array(nNodes).fill(NaN);
  for (let k = 0; k < nw; k++) for (let j = 0; j < nu; j++) for (let i = 0; i < nx; i++) {
    const nd = nodeOf[id(i, j, k)]; if (nd >= 0) { nodeX[nd] = xc(i); nodeU[nd] = uc(j); nodeW[nd] = wc(k); }
  }
  for (let k = 0; k < nw; k++) for (let j = 0; j < nu; j++) { const p = plateNode[k * nu + j]; if (p >= 0) { nodeX[p] = g.xEnd + P.t / 2; nodeU[p] = uc(j); nodeW[p] = wc(k); } }
  if (ledNodes.some(l=>!l.length)) throw Error("No board cells at an LED");
  return {g, h, nx, nu, nw, uMin, wMin, mat, nodeOf, nNodes, nodeX, nodeU, nodeW, plateStart, nPlate, plateNode, cap,
    rowPtr, colIdx, gval, gsum, faces: {node: Int32Array.from(fNode), kind: Uint8Array.from(fKind),
      area: Float64Array.from(fArea), eps: Float64Array.from(fEps), len: Float64Array.from(fLen)},
    ledX, ledW, ledNodes, partNodes, finGap: g.finGap * 1e-3, xc, uc, wc};
}

/** Ambient conductance (W/K) of every node from the current temperatures (°C). */
export function ambientConductance(model, T, Ta) {
  const {faces, nNodes, finGap} = model;
  const gA = new Float64Array(nNodes);
  const TaK = Ta + 273.15;
  for (let f = 0; f < faces.node.length; f++) {
    const n = faces.node[f], Ts = T[n] + 273.15, dT = Math.max(0, T[n] - Ta), Tf = (Ts + TaK) / 2;
    let hc;
    switch (faces.kind[f]) {
      case 1: hc = model.g.fan ? model.g.fan.effective : hChannel(dT, finGap, faces.len[f], Tf) + hRad(faces.eps[f], Ts, TaK, 0.25); break;
      case 2: hc = H_CAVITY; break;
      default: hc = hOpen(dT, faces.len[f]) + hRad(faces.eps[f], Ts, TaK, 1);
    }
    gA[n] += hc * faces.area[f];
  }
  return gA;
}

/** Neighbours before and after every node, once per model: both sweeps of the preconditioner run over plain arrays. */
function sweeps(model) {
  const {rowPtr, colIdx, gval, nNodes: n} = model, lp = new Int32Array(n + 1), up = new Int32Array(n + 1);
  for (let i = 0; i < n; i++) { let a = 0; for (let p = rowPtr[i]; p < rowPtr[i + 1]; p++) if (colIdx[p] < i) a++; lp[i + 1] = lp[i] + a; up[i + 1] = up[i] + rowPtr[i + 1] - rowPtr[i] - a; }
  const lc = new Int32Array(lp[n]), lg = new Float64Array(lp[n]), uc = new Int32Array(up[n]), ug = new Float64Array(up[n]), later = new Float64Array(n);
  for (let i = 0, a = 0, b = 0; i < n; i++) for (let p = rowPtr[i]; p < rowPtr[i + 1]; p++) if (colIdx[p] < i) { lc[a] = colIdx[p]; lg[a++] = gval[p]; } else { uc[b] = colIdx[p]; ug[b++] = gval[p]; later[i] += gval[p]; }
  const v = () => new Float64Array(n);
  return {lp, lc, lg, up, uc, ug, later, diag: v(), D: v(), r: v(), z: v(), p: v(), Ap: v()};
}
/**
 * Conjugate gradient on (G + diag(d)) T = b with a modified incomplete Cholesky preconditioner (no fill, only its diagonal is
 * worked out). Same solution as with the plain diagonal, in a small part of the steps. Nothing is allocated between the steps.
 */
function pcg(model, d, b, x, tol = 1e-7, maxIt = 6000) {
  const {gsum, nNodes: n} = model, {lp, lc, lg, up, uc, ug, later, diag, D, r, z, p, Ap} = model.sweeps ??= sweeps(model);
  for (let i = 0; i < n; i++) {
    let v = diag[i] = gsum[i] + d[i];
    for (let q = lp[i]; q < lp[i + 1]; q++) { const j = lc[q], g = lg[q]; v -= g / D[j] * (g + .96 * (later[j] - g)); }
    D[i] = v > .05 * diag[i] ? v : diag[i];
  }
  const mul = (v, out) => {
    for (let i = 0; i < n; i++) {
      let s = diag[i] * v[i];
      for (let q = lp[i]; q < lp[i + 1]; q++) s -= lg[q] * v[lc[q]];
      for (let q = up[i]; q < up[i + 1]; q++) s -= ug[q] * v[uc[q]];
      out[i] = s;
    }
  };
  const precondition = () => {
    for (let i = 0; i < n; i++) { let s = r[i]; for (let q = lp[i]; q < lp[i + 1]; q++) s += lg[q] * z[lc[q]]; z[i] = s / D[i]; }
    for (let i = n - 1; i >= 0; i--) { let s = 0; for (let q = up[i]; q < up[i + 1]; q++) s += ug[q] * z[uc[q]]; z[i] += s / D[i]; }
  };
  mul(x, Ap);
  let rz = 0, bn = 0, rn = 0;
  for (let i = 0; i < n; i++) { r[i] = b[i] - Ap[i]; bn += b[i] * b[i]; rn += r[i] * r[i]; }
  bn = Math.sqrt(bn) || 1;
  if (Math.sqrt(rn) / bn < tol) return 0;
  precondition();
  for (let i = 0; i < n; i++) { p[i] = z[i]; rz += r[i] * z[i]; }
  let it = 0;
  for (; it < maxIt; it++) {
    mul(p, Ap);
    let pAp = 0; for (let i = 0; i < n; i++) pAp += p[i] * Ap[i];
    const alpha = rz / pAp;
    rn = 0;
    for (let i = 0; i < n; i++) { x[i] += alpha * p[i]; r[i] -= alpha * Ap[i]; rn += r[i] * r[i]; }
    if (Math.sqrt(rn) / bn < tol) break;
    precondition();
    let rz2 = 0; for (let i = 0; i < n; i++) rz2 += r[i] * z[i];
    const beta = rz2 / rz; rz = rz2;
    for (let i = 0; i < n; i++) p[i] = z[i] + beta * p[i];
  }
  return it;
}

/**
 * Heat loads. led: {model, current, n} with per-LED electrical/optical model; optics: fractions of
 * the LED optical flux absorbed in the filter, rod and channel walls (from the ray trace) and the
 * filter absorption map. Returns per-node heat (W) for a given junction temperature.
 */
export function heatVector(model, loads, TjLed) {
  const q = new Float64Array(model.nNodes);
  const pt = loads.ledPoint(TjLed);               // {pEl, pOpt} per LED
  const pHeatLed = pt.pEl - pt.pOpt;
  model.ledNodes.forEach((list, i) => { const wgt = model.ledW?.[i] ?? 1; for (const n of list) q[n] += wgt * pHeatLed / list.length; });
  // optical heat on the half model: half of the LEDs' flux
  const nHalf = model.g.nLed / 2;
  const pOptHalf = pt.pOpt * nHalf;
  const share = (list, P) => { if (list.length) for (const n of list) q[n] += P / list.length; };
  share(model.partNodes.rod, pOptHalf * loads.fRod);
  share(model.partNodes.channel, pOptHalf * loads.fChannel);
  if (loads.fMirror) { const pl = []; for (let p = model.plateStart; p < model.nNodes; p++) pl.push(p); share(pl, pOptHalf * loads.fMirror); }
  // filter: by the traced absorption map when given, else uniform
  const fl = model.partNodes.filter;
  if (fl.length) {
    const pF = pOptHalf * loads.fFilter;
    if (loads.filterWeight) {
      let s = 0; const wv = fl.map(n => { const v = loads.filterWeight(n); s += v; return v; });
      fl.forEach((n, i) => { q[n] += s > 0 ? pF * wv[i] / s : pF / fl.length; });
    } else share(fl, pF);
  }
  return {q, pHeatLed, pOpt: pt.pOpt, pEl: pt.pEl};
}

function junction(model, T, heat, loads) {
  let tSol = -1e9;
  for (const list of model.ledNodes) {
    let s = 0; for (const n of list) s += T[n]; s /= list.length;
    tSol = Math.max(tSol, s);
  }
  const padArea = ((model.g.pad + 2 * 0.7) * 1e-3) ** 2;
  const tSolder = tSol + heat.pHeatLed * R_DIEL / padArea;
  return {tSolder, tj: tSolder + loads.rthJs * loads.rthPower(heat)};
}

export function summarize(model, T, heat, loads) {
  const {mat, nodeOf} = model;
  const stats = {};
  const add = (key, v) => { const s = stats[key] || (stats[key] = {min: 1e9, max: -1e9, sum: 0, n: 0}); s.min = Math.min(s.min, v); s.max = Math.max(s.max, v); s.sum += v; s.n++; };
  const names = {1: 'holder', 2: 'board', 3: 'heatsink', 4: 'filter', 5: 'rod'};
  for (let q = 0; q < mat.length; q++) if (mat[q]) add(names[mat[q]], T[nodeOf[q]]);
  for (let p = model.plateStart; p < model.nNodes; p++) add('plate', T[p]);
  for (const k in stats) stats[k].mean = stats[k].sum / stats[k].n;
  const j = junction(model, T, heat, loads);
  return {...j, stats};
}

export function steady(model, loads, {Ta = 25, iters = 8, onProgress = null} = {}) {
  const n = model.nNodes;
  const T = new Float64Array(n).fill(Ta + 20);
  let tj = Ta + 30, heat;
  for (let it = 0; it < iters; it++) {
    heat = heatVector(model, loads, tj);
    const gA = ambientConductance(model, T, Ta);
    const b = new Float64Array(n);
    for (let i = 0; i < n; i++) b[i] = heat.q[i] + gA[i] * Ta;
    pcg(model, gA, b, T, 1e-8);
    tj = junction(model, T, heat, loads).tj;
    if (onProgress) onProgress((it + 1) / iters);
  }
  return {T, heat, ...summarize(model, T, heat, loads)};
}

/** Transient from ambient. Returns time histories and snapshots at tOut (s). */
export function transient(model, loads, {Ta = 25, tEnd = 3600, tOut = null, onProgress = null, onSnap = null, keepSnaps = true} = {}) {
  const n = model.nNodes;
  const T = new Float64Array(n).fill(Ta);
  // samples: every 30 s for the first 10 min (fast rise), then every 2 min
  const outs = tOut || [...Array.from({length: 21}, (_, i) => i * 30), ...Array.from({length: 25}, (_, i) => 720 + i * 120)].filter(v => v <= tEnd);
  const snaps = [], hist = [];
  let t = 0, dt = 2, tj = Ta, heat = heatVector(model, loads, Ta);
  const record = () => {
    const s = summarize(model, T, heat, loads);
    hist.push({t, tj: t > 0 ? s.tj : Ta, tSolder: t > 0 ? s.tSolder : Ta,      // at the moment of switching on everything is still cold
      filterMax: s.stats.filter?.max ?? null, heatsinkMean: s.stats.heatsink.mean,
      boardMax: s.stats.board.max, plateMean: s.stats.plate?.mean ?? null, pOpt: heat.pOpt});
  };
  const snap = () => { const f = Float32Array.from(T); if (keepSnaps) snaps.push(f); if (onSnap) onSnap(hist.length - 1, t, f, hist[hist.length - 1]); };
  record(); snap();
  let oi = 1;
  while (t < tEnd - 1e-6) {
    const tNext = Math.min(outs[oi] ?? tEnd, t + dt);
    const step = tNext - t;
    heat = heatVector(model, loads, tj);
    const gA = ambientConductance(model, T, Ta);
    const d = new Float64Array(n), b = new Float64Array(n);
    for (let i = 0; i < n; i++) { const c = model.cap[i] / step; d[i] = gA[i] + c; b[i] = heat.q[i] + gA[i] * Ta + c * T[i]; }
    pcg(model, d, b, T, 3e-7);
    t = tNext;
    tj = junction(model, T, heat, loads).tj;
    if (oi < outs.length && Math.abs(t - outs[oi]) < 1e-6) { record(); snap(); oi++; }
    dt = Math.min(dt * 1.3, 120);
    if (onProgress) onProgress(t / tEnd);
  }
  return {times: outs, hist, snaps};
}

/** 2D slice of a node field: plane 'uw' at x index, 'xw' at u index, 'xu' at w index. */
export function slice(model, T, plane, index) {
  const {nx, nu, nw, nodeOf} = model;
  const id = (i, j, k) => (k * nu + j) * nx + i;
  if (plane === 'uw') {
    const out = new Float32Array(nu * nw).fill(NaN);
    for (let k = 0; k < nw; k++) for (let j = 0; j < nu; j++) { const nd = nodeOf[id(index, j, k)]; if (nd >= 0) out[k * nu + j] = T[nd]; }
    return {w: nu, h: nw, data: out};
  }
  if (plane === 'xw') {
    const out = new Float32Array(nx * nw).fill(NaN);
    for (let k = 0; k < nw; k++) for (let i = 0; i < nx; i++) { const nd = nodeOf[id(i, index, k)]; if (nd >= 0) out[k * nx + i] = T[nd]; }
    return {w: nx, h: nw, data: out};
  }
  const out = new Float32Array(nx * nu).fill(NaN);
  for (let j = 0; j < nu; j++) for (let i = 0; i < nx; i++) { const nd = nodeOf[id(i, j, index)]; if (nd >= 0) out[j * nx + i] = T[nd]; }
  return {w: nx, h: nu, data: out};
}
