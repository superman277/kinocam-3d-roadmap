/**
 * KinoCam UV line light, cylinder-lens version: Monte Carlo ray trace of one LED bar.
 * No DOM. Runs in a Web Worker (optics_worker.js) and in Node for checks.
 *
 * Bar frame: x along the bar, u across it (+u = outer side, away from the camera), w along the
 * optical axis from the LED emitting face (w = 0) toward the line. Every surface is invariant
 * Finite length with absorbing end stops. No virtual extension of the rod.
 * Side returns use a specular elliptical cross-section.
 * World frame (repo): X along the line, Y along belt travel, Z up, origin on the mean flour under
 * the camera. Bar A sits on +Y: P(u, w) = (yAim + (L - w) sin(tilt) + u cos(tilt),
 *                                          (L - w) cos(tilt) - u sin(tilt)).
 * Elements, in order of w:
 *   {type:'plate', w0, t, h, n, alpha, name}          flat glass (the ZWB2 filter), free aperture |u| <= h
 *   {type:'pcx', w0, ct, R, H, n, alpha, flatFirst}   plano-convex cylinder lens
 *   {type:'rod', wc, R, n, alpha}                     cylindrical rod lens
 */

export const GLASS = Object.freeze({
  bk7: {label: 'N-BK7 / K9', n: 1.53627, tau10: 0.988},        // SCHOTT N-BK7 at 365 nm
  fs: {label: 'Fused quartz', n: 1.4746, tau10: 0.999},
  zwb2: {label: 'ZWB2 (UG1 type)', n: 1.54, tau1: 0.83},
});

function mulberry32(a) {
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

/** Refract the direction (dx,du,dw) at a surface of normal (0,nu,nw). Returns T or -1 for TIR. */
function refract(r, nu, nw, n1, n2) {
  let c = r.du * nu + r.dw * nw;
  if (c > 0) { nu = -nu; nw = -nw; c = -c; }
  const ci = -c, eta = n1 / n2;
  const st2 = eta * eta * (1 - ci * ci);
  if (st2 >= 1) return -1;
  const ct = Math.sqrt(1 - st2);
  const rs = ((n1 * ci - n2 * ct) / (n1 * ci + n2 * ct)) ** 2;
  const rp = ((n1 * ct - n2 * ci) / (n1 * ct + n2 * ci)) ** 2;
  const k = eta * ci - ct;
  let dx = eta * r.dx, du = eta * r.du + k * nu, dw = eta * r.dw + k * nw;
  const m = Math.hypot(dx, du, dw);
  r.dx = dx / m; r.du = du / m; r.dw = dw / m;
  return 1 - 0.5 * (rs + rp);
}

/** Distance along the ray to the circle (u0, w0, R) in the u-w plane; far = second root. */
function hitCircle(r, uc, wc, R, far) {
  const uu = r.u - uc, ww = r.w - wc;
  const a = r.du * r.du + r.dw * r.dw;
  if (a < 1e-14) return Infinity;
  const b = 2 * (uu * r.du + ww * r.dw), c = uu * uu + ww * ww - R * R;
  const disc = b * b - 4 * a * c;
  if (disc < 0) return Infinity;
  const s = Math.sqrt(disc);
  const t = far ? (-b + s) / (2 * a) : (-b - s) / (2 * a);
  return t;
}

function move(r, t) { r.x += t * r.dx; r.u += t * r.du; r.w += t * r.dw; }

export function traceBar(cfg, {nRays = 400000, seed = 1, keepPaths = 300, xBin = 0.5, yBin = 0.25,
  xHalf = 32, yHalf = 12, onProgress = null} = {}) {
  const rnd = mulberry32(seed);
  const {nLed, xm, emit = 1.0, mLambert = 1.0, Rend = 0.88, uWall = 6, Rwall = 0, elements = []} = cfg;
  const tilt = cfg.tilt * Math.PI / 180, st = Math.sin(tilt), ct = Math.cos(tilt);
  const L = cfg.L, yAim = cfg.yAim ?? 0, hF = cfg.hFlour ?? 0;
  const pitch = 2 * xm / nLed;
  const nx = Math.round(2 * xHalf / xBin), ny = Math.round(2 * yHalf / yBin);
  const map = new Float64Array(nx * ny);
  const fx = 0.5, fu = 0.5, nfx = Math.round(2 * xm / fx), nfu = 32;          // filter absorption map, |u| <= 8 mm
  const filtMap = new Float64Array(nfx * nfu);
  const loss = {board: 0, walls: 0, apertures: 0, edges: 0, fresnel: 0, tir: 0, endMirrors: 0, escaped: 0};
  const absorbed = {};
  const paths = [];
  const firstLens = elements.findIndex(e => e.type !== 'plate');
  const wWallEnd = firstLens >= 0 ? (elements[firstLens].type === 'rod' ? elements[firstLens].wc : elements[firstLens].w0) : 0;
  let flour = 0;
  const r = {x: 0, u: 0, w: 0, dx: 0, du: 0, dw: 1};

  for (let i = 0; i < nRays; i++) {
    if (onProgress && (i & 65535) === 0) onProgress(i / nRays);
    const k = Math.floor(rnd() * nLed);
    r.x = -25 + 50/nLed * (k + 0.5) + (rnd() - 0.5) * emit;
    r.u = (rnd() - 0.5) * emit; r.w = 0;
    const cth = Math.pow(rnd(), 1 / (mLambert + 1)), sth = Math.sqrt(1 - cth * cth), ph = 2 * Math.PI * rnd();
    r.dx = sth * Math.cos(ph); r.du = sth * Math.sin(ph); r.dw = cth;
    let wt = 1, alive = true, inWallZone = true;
    const path = i < keepPaths ? [[r.x, r.u, r.w]] : null;
    const kill = key => { loss[key] += wt; alive = false; };

    // move to the plane w = wp with side walls at |u| = uWall (only before the first lens)
    const toPlane = wp => {
      for (let it = 0; it < 12 && alive; it++) {
        if (r.w >= wp - 1e-9) return;
        if (r.dw <= 1e-9) { kill('board'); return; }
        const tw = (wp - r.w) / r.dw;
        const uu = r.u + tw * r.du;
        if (!inWallZone || Math.abs(uu) <= uWall) { move(r, tw); return; }
        const th = (Math.sign(r.du) * uWall - r.u) / r.du;
        move(r, th);
        if (path) path.push([r.x, r.u, r.w]);
        if (Rwall > 0) { loss.walls += wt * (1 - Rwall); wt *= Rwall; r.du = -r.du; }
        else { kill('walls'); return; }
      }
    };

    for (let ei = 0; ei < elements.length && alive; ei++) {
      const e = elements[ei];
      if(e.type==='stop'){
        toPlane(e.w0);if(!alive)break;
        if(Math.abs(r.u)>e.h||Math.abs(r.x)>e.x){kill('apertures');break}
        inWallZone=false;
      } else if(e.type==='ellipse'){
        const {a,b,c,end}=e;
        if(Math.abs(r.u)>b*Math.sqrt(1-((r.w-c)/a)**2)){kill('apertures');break}
        for(let bounce=0;bounce<8&&alive;bounce++){
          if(r.dw<=0){kill('board');break}
          const A=(r.du/b)**2+(r.dw/a)**2,B=r.u*r.du/b**2+(r.w-c)*r.dw/a**2,
            D=B*B-A*((r.u/b)**2+((r.w-c)/a)**2-1);
          const t=(Math.sqrt(Math.max(0,D))-B)/A, out=(end-r.w)/r.dw;
          if(t<1e-8||D<0){kill('edges');break}
          move(r,Math.min(out,t));
          if(Math.abs(r.x)>25.5){kill('edges');break}
          if(path) path.push([r.x,r.u,r.w]);
          if(t>=out)break;
          const nu=r.u/b**2,nw=(r.w-c)/a**2,dot=2*(r.du*nu+r.dw*nw)/(nu*nu+nw*nw);
          r.du-=dot*nu;r.dw-=dot*nw;
          loss.walls+=wt*(1-e.R);wt*=e.R;
          if(bounce===7)kill('walls')
        }
      } else if (e.type === 'plate') {
        toPlane(e.w0); if (!alive) break;
        if (Math.abs(r.u)>3.5 || Math.abs(r.x)>24.1) { kill('apertures'); break; }
        if (path) path.push([r.x, r.u, r.w]);
        let T = refract(r, 0, 1, 1, e.n); loss.fresnel += wt * (1 - T); wt *= T;
        const tg = e.t / r.dw;
        const xm0 = r.x + 0.5 * tg * r.dx, um0 = r.u + 0.5 * tg * r.du;
        move(r, tg);
        const a = 1 - Math.exp(-e.alpha * tg);
        const ea = wt * a; absorbed[e.name] = (absorbed[e.name] || 0) + ea; wt *= 1 - a;
        // fold x into the bar for the absorption map
        let q = Math.floor((xm0 + xm) / (2 * xm)), rr = (xm0 + xm) - q * 2 * xm;
        const xf = (q % 2 === 0 ? rr : 2 * xm - rr) - xm;
        const ix = Math.min(nfx - 1, Math.max(0, Math.floor((xf + xm) / fx)));
        const iu = Math.min(nfu - 1, Math.max(0, Math.floor((um0 + nfu * fu / 2) / fu)));
        filtMap[iu * nfx + ix] += ea;
        if(Math.abs(r.u)>e.h||Math.abs(r.x)>25){kill('edges');break;}
        if (path) path.push([r.x, r.u, r.w]);
        T = refract(r, 0, 1, e.n, 1); loss.fresnel += wt * (1 - T); wt *= T;
      } else if (e.type === 'pcx') {
        toPlane(e.w0); if (!alive) break;
        inWallZone = false;
        const H2 = e.H / 2;
        if (e.flatFirst) {
          if (Math.abs(r.u) > H2) { kill('apertures'); break; }
          if (path) path.push([r.x, r.u, r.w]);
          let T = refract(r, 0, 1, 1, e.n); loss.fresnel += wt * (1 - T); wt *= T;
          const wc = e.w0 + e.ct - e.R;
          const t1 = hitCircle(r, 0, wc, e.R, true);
          const te = Math.abs(r.du) > 1e-12 ? (Math.sign(r.du) * H2 - r.u) / r.du : Infinity;
          const edge = !(t1 < Infinity) || te < t1;
          const tt = edge ? te : t1;
          if (!(tt < Infinity)) { kill('edges'); break; }
          const a = 1 - Math.exp(-e.alpha * tt);
          absorbed[e.name || 'lens'] = (absorbed[e.name || 'lens'] || 0) + wt * a; wt *= 1 - a;
          move(r, tt);
          if (edge) { kill('edges'); break; }
          if (path) path.push([r.x, r.u, r.w]);
          const nu = r.u / e.R, nw = (r.w - wc) / e.R;
          T = refract(r, nu, nw, e.n, 1);
          if (T < 0) { kill('tir'); break; }
          loss.fresnel += wt * (1 - T); wt *= T;
        } else {
          const wc = e.w0 + e.R;
          const t0 = hitCircle(r, 0, wc, e.R, false);
          if (!(t0 < Infinity) || t0 < -1e-9) { kill('apertures'); break; }
          const uh = r.u + t0 * r.du;
          if (Math.abs(uh) > H2) { kill('apertures'); break; }
          move(r, t0);
          if (path) path.push([r.x, r.u, r.w]);
          let T = refract(r, r.u / e.R, (r.w - wc) / e.R, 1, e.n); loss.fresnel += wt * (1 - T); wt *= T;
          const tt = (e.w0 + e.ct - r.w) / r.dw;
          const a = 1 - Math.exp(-e.alpha * tt);
          absorbed[e.name || 'lens'] = (absorbed[e.name || 'lens'] || 0) + wt * a; wt *= 1 - a;
          move(r, tt);
          if (Math.abs(r.u) > H2) { kill('edges'); break; }
          if (path) path.push([r.x, r.u, r.w]);
          T = refract(r, 0, 1, e.n, 1);
          if (T < 0) { kill('tir'); break; }
          loss.fresnel += wt * (1 - T); wt *= T;
        }
      } else if (e.type === 'rod') {
        toPlane(e.wc - e.R); if (!alive) break;
        inWallZone = false;
        const t0 = hitCircle(r, 0, e.wc, e.R, false);
        if (!(t0 < Infinity) || t0 < -1e-9) { kill('apertures'); break; }
        move(r, t0);
        if (path) path.push([r.x, r.u, r.w]);
        let T = refract(r, r.u / e.R, (r.w - e.wc) / e.R, 1, e.n); loss.fresnel += wt * (1 - T); wt *= T;
        const t1 = hitCircle(r, 0, e.wc, e.R, true);
        const a = 1 - Math.exp(-e.alpha * t1);
        absorbed[e.name || 'rod'] = (absorbed[e.name || 'rod'] || 0) + wt * a; wt *= 1 - a;
        move(r, t1);
        if (path) path.push([r.x, r.u, r.w]);
        T = refract(r, r.u / e.R, (r.w - e.wc) / e.R, e.n, 1);
        if (T < 0) { kill('tir'); break; }
        loss.fresnel += wt * (1 - T); wt *= T;
      }
      if(alive && Math.abs(r.x)>(e.type==='rod'?26:25.5))kill('edges');
      if (alive && r.dw <= 0) kill('board');
    }
    let status = 'lost';
    if (alive) {
      const den = r.dw * ct + r.du * st;
      const num = (L - r.w) * ct - r.u * st - hF;
      if (den > 1e-9 && num > 0) {
        move(r, num / den);
        const Y = yAim + (L - r.w) * st + r.u * ct;
        const xf=r.x, we=wt;



        flour += we;
        const ix = Math.floor((xf + xHalf) / xBin), iy = Math.floor((Y + yHalf) / yBin);
        if (ix >= 0 && ix < nx && iy >= 0 && iy < ny) map[iy * nx + ix] += we;
        if (path) { path.push([r.x, r.u, r.w]); status = 'flour'; }
      } else { loss.escaped += wt; }
    }
    if (path) paths.push({pts: path, status, x0: path[0][0]});
  }
  for (const key in loss) loss[key] /= nRays;
  for (const key in absorbed) absorbed[key] /= nRays;
  return {nRays, map, nx, ny, xBin, yBin, xHalf, yHalf, flour: flour / nRays, loss, absorbed,
    filtMap, nfx, nfu, fx, fu, paths, cfg};
}

/** Line metrics of a head: map of one bar plus its mirror image (bar B) when bars = 2. */
export function lineMetrics(res, {bars = 2, band = 4, halfLen = 25, yCenter = 0} = {}) {
  const {map, nx, ny, xBin, yBin, xHalf, yHalf} = res;
  const head = new Float64Array(nx * ny);
  for (let iy = 0; iy < ny; iy++) {
    const jy = ny - 1 - iy;                  // mirror Y for bar B
    for (let ix = 0; ix < nx; ix++) {
      head[iy * nx + ix] = map[iy * nx + ix] + (bars === 2 ? map[jy * nx + ix] : 0);
    }
  }
  let pBand = 0;
  const prof = new Float64Array(nx), across = new Float64Array(ny);
  for (let iy = 0; iy < ny; iy++) {
    const y = -yHalf + (iy + 0.5) * yBin;
    for (let ix = 0; ix < nx; ix++) {
      const x = -xHalf + (ix + 0.5) * xBin, v = head[iy * nx + ix];
      if (Math.abs(x) <= halfLen) across[iy] += v;
      if (Math.abs(y - yCenter) <= band / 2) { prof[ix] += v; if (Math.abs(x) <= halfLen) pBand += v; }
    }
  }
  // FWHM across the line
  let mx = 0; for (const v of across) mx = Math.max(mx, v);
  let lo = -1, hi = -1;
  for (let iy = 0; iy < ny; iy++) if (across[iy] >= mx / 2) { if (lo < 0) lo = iy; hi = iy; }
  const fwhm = lo >= 0 ? (hi - lo + 1) * yBin : 0;
  // uniformity along x inside the central 46 mm (1 mm bins)
  const bins = [];
  for (let xb = -23; xb < 23; xb += 1) {
    let s = 0;
    for (let ix = 0; ix < nx; ix++) { const x = -xHalf + (ix + 0.5) * xBin; if (x >= xb && x < xb + 1) s += prof[ix]; }
    bins.push(s);
  }
  const U = Math.min(...bins) / Math.max(...bins);
  // band fraction is per bar of LED flux (both bars counted separately)
  return {etaBand: pBand / bars / res.nRays, fwhm, U, head, across, prof};
}
