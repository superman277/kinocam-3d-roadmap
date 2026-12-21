// Shared direct band solver for the instrument and modular-head cross sections.
export function choleskyBand(diag, offY, offZ, nx, N) {
  const b = nx, w = b + 1, L = new Float64Array(N * w);
  for (let i = 0; i < N; i++) {
    L[i * w] = diag[i];
    if ((i % nx) < nx - 1 && i + 1 < N) L[i * w + 1] = -offY[i];
    if (i + nx < N) L[i * w + b] = -offZ[i];
  }
  return factorBand(L,b,N);
}

// In-place Cholesky of symmetric positive definite A, stored by upper diagonals.
export function factorBand(L,b,N){
  const w = b + 1;
  for (let i = 0; i < N; i++) {
    const ri = i * w;
    let dsum = L[ri];
    const k0 = Math.max(0, i - b);
    for (let k = k0; k < i; k++) { const u = L[k * w + (i - k)]; if (u) dsum -= u * u; }
    const dd = Math.sqrt(dsum);
    L[ri] = dd;
    const jmax = Math.min(N - 1, i + b);
    for (let j = i + 1; j <= jmax; j++) {
      let s = L[ri + (j - i)];
      const kk = Math.max(0, j - b);
      for (let k = kk; k < i; k++) {
        const a = L[k * w + (i - k)];
        if (a) s -= a * L[k * w + (j - k)];
      }
      L[ri + (j - i)] = s / dd;
    }
  }
  return L;
}
export function solveBand(L, rhs, nx, N, out) {
  const b = nx, w = b + 1;
  for (let i = 0; i < N; i++) {
    let s = rhs[i];
    for (let k = Math.max(0, i - b); k < i; k++) s -= L[k * w + (i - k)] * out[k];
    out[i] = s / L[i * w];
  }
  for (let i = N - 1; i >= 0; i--) {
    let s = out[i];
    const jmax = Math.min(N - 1, i + b);
    for (let j = i + 1; j <= jmax; j++) s -= L[i * w + (j - i)] * out[j];
    out[i] = s / L[i * w];
  }
  return out;
}
