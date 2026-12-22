"""Heat of one light bar, rev B: LED board -> carrier -> graphite pad -> tube LAM 4 -> moving air.  3D finite volumes, geometry from cad/geom.py.
The air side comes from the flow simulation of the tube (sim/results/tube_*.json) or, as the safe case, scaled to the thermal resistance in the Fischer data sheet.

    python thermal/revb.py table            temperatures for several air flows, both cases, 25 and 35 C room
    python thermal/revb.py spot             a small heat source on the tube wall: how far does that explain the higher value in the data sheet?
    python thermal/revb.py warmup           temperature against time after switching on, old and new heatsink"""
import json, math, os, sys
import numpy as np, scipy.sparse as sp, scipy.sparse.linalg as sl
from shapely import contains_xy
from shapely.geometry import Polygon
here = os.path.dirname(os.path.abspath(__file__)); sys.path[:0] = [os.path.join(here, "..", "cad"), os.path.join(here, "..", "sim")]
import geom as G, lam4, tube
RES = os.path.join(here, "..", "sim", "results"); RHO, CP = tube.RHO, tube.CP
K_CAR, K_TUBE, R_PAD, R_BAD = 160.0, 200.0, 6e-5, 2e-4                    # W/mK; pad resistance m2K/W: normal and with a poor, uneven contact
SHEET = lam4.SHEET_24V                                                    # Fischer, 24 V fan


def power(a=1.1, n=8, chip=65.0):
    """W per bar: electrical, UV out of the LEDs, heat in the LEDs, UV lost inside the head (rev B optics: 42.4 % leave the lens)."""
    el = a * (3.85 + .33 * (a - 1)); uv = 1.45 * a * (1 - .00282 * (chip - 25)); return n * el, n * uv, n * (el - uv), n * uv * .576


def film(Q, scale=1.0):
    """Air side per mm of tube length: conductance g(x) in W/(K m) between metal and the mean air temperature at x, for the flow Q in m3/h."""
    R = sorted((json.load(open(os.path.join(RES, f))) for f in os.listdir(RES) if f.startswith("tube_") and f.endswith("_0.250.json")), key=lambda d: d["flow_m3h"])
    x = np.arange(1.0, 150.0, 2.0); q = [d["flow_m3h"] for d in R]; rows = []
    for d in R:
        H = np.interp(np.r_[x - 1, x[-1] + 1], d["x_mm"], d["heat_WK"]); m = d["flow_m3h"] / 3600 * RHO * CP; th = 0.5 * (H[1:] + H[:-1]) / m; rows.append(np.diff(H) / 2e-3 / np.maximum(1 - th, 1e-3))
    g = np.exp([np.interp(math.log(Q), np.log(q), np.log(np.maximum([r[i] for r in rows], 1.0))) for i in range(len(x))]); return x, g * scale


class Bar:
    def __init__(self, h=1.0, hx=2.0, r_pad=R_PAD, carrier=True, length=None):
        L = length or G.TUBE_LEN; self.x1 = G.TUBE_X1; self.x0 = self.x1 - L; self.L = L
        X = np.arange(min(-54, self.x0), max(54, self.x1), hx) + hx / 2; Y = np.r_[np.arange(5, 37, h), 37.17 + np.arange(0, 40, h)] + h / 2; Z = np.arange(24, 90, h) + h / 2; self.X, self.Y, self.Z = X, Y, Z; self.h, self.hx = h, hx
        yy, zz = np.meshgrid(Y, Z, indexing="ij"); a, b = yy - G.SINK_Y, zz - G.TUBE_ZC
        car = contains_xy(Polygon(G.carrier_profile()), yy.ravel(), zz.ravel()).reshape(yy.shape) & (yy < 37.0) & carrier
        heel = contains_xy(Polygon(G.carrier_profile()), yy.ravel(), zz.ravel()).reshape(yy.shape) & (yy > 37.0) & (zz < G.Z_HEEL) & carrier
        out = (a > 0) & (a < 40) & (np.abs(b) < 20); inn = (a > 3) & (a < 37) & (np.abs(b) < 17); wall = out & ~inn
        M = np.zeros((len(X), *yy.shape), np.int8); inc = np.abs(X) < G.CAR_LEN / 2; int_ = (X > self.x0) & (X < self.x1)
        M[np.ix_(inc, range(len(Y)), range(len(Z)))] = (car | heel).astype(np.int8); s = M[int_]; s[:, wall] = 2; M[int_] = s; self.M = M
        self.idx = -np.ones(M.shape, int); on = M > 0; self.idx[on] = np.arange(on.sum()); self.N = int(on.sum()); self.on = on
        k = np.where(M == 1, K_CAR, np.where(M == 2, K_TUBE, 0.0)); fins = 1 + 367.0 / 444.0; I, J, V = [], [], []; D = np.zeros(self.N); hm = h * 1e-3; hxm = hx * 1e-3
        for ax in range(3):
            p = [slice(None)] * 3; q = [slice(None)] * 3; p[ax] = slice(0, -1); q[ax] = slice(1, None); p, q = tuple(p), tuple(q); m = on[p] & on[q]; mp, mq, kp, kq = M[p][m], M[q][m], k[p][m], k[q][m]
            d, A = (hxm, hm * hm) if ax == 0 else (hm, hxm * hm); r = d / 2 / kp + d / 2 / kq; f = np.where((mp == 2) & (mq == 2) & (ax == 0), fins, 1.0)      # the fins carry heat along the tube too
            r = r + np.where(mp != mq, r_pad if ax == 1 else 1e9, 0.0); g = A * f / r; ia, ib = self.idx[p][m], self.idx[q][m]; I += [ia, ib]; J += [ib, ia]; V += [-g, -g]; np.add.at(D, ia, g); np.add.at(D, ib, g)
        self.A0 = sp.csr_matrix((np.concatenate(V), (np.concatenate(I), np.concatenate(J))), shape=(self.N, self.N)); self.D = D
        # inner wall of the tube: every cell of the wall next to the air, with its share of the perimeter
        nb = np.zeros(M.shape); w3 = np.broadcast_to(inn, M.shape)
        for ax, s in ((1, 1), (1, -1), (2, 1), (2, -1)): nb += (M == 2) & np.roll(w3, s, ax)
        self.wet = nb; per = nb.sum((1, 2)); self.wx = [np.nonzero(nb[i] > 0) for i in range(len(X))]; self.per = per
        # heat sources: LED face of the carrier (|x| < 27, |u| < 6) and light absorbed in the drawer, which comes in through the legs
        u, w = G.UW(yy, zz); face = car & (w > -4.2) & (w < -2.2) & (np.abs(u) < 6); legs = (car | heel) & (w > 0) & (np.abs(u) > 12.4); self.led = np.zeros_like(on); self.led[np.abs(X) < 27] = face; self.leg = np.zeros_like(on); self.leg[np.abs(X) < 50.5] = legs
        self.led &= on; self.leg &= on; rc = np.where(M == 1, 2700 * 896.0, np.where(M == 2, 2700 * 900.0 * fins, 0.0)); self.cap = rc[on] * hxm * hm * hm

    def air(self, Q, scale):
        """Couples the wall to the air stream. The air enters at the fan end (+x) and warms up along the tube. Returns matrix and right-hand side builder."""
        x, g = film(Q, scale); m = Q / 3600 * RHO * CP; ord_ = [i for i in range(len(self.X) - 1, -1, -1) if self.per[i] > 0]; self.ord = ord_; self.m = m
        self.gx = {i: float(np.interp(self.x1 - self.X[i], x, g)) * self.hx * 1e-3 for i in ord_}

    def solve(self, Q, P_led, P_leg, Tamb=25.0, scale=1.0, src=None, dt=None, T0=None):
        self.air(Q, scale); q = np.zeros(self.N)
        if src is None: q[self.idx[self.led]] += P_led / self.led.sum(); q[self.idx[self.leg]] += P_leg / self.leg.sum()
        else: q[self.idx[src]] += P_led / src.sum()
        d = self.D.copy(); ids = {i: self.idx[i][self.wx[i]] for i in self.ord}; w = {i: self.wet[i][self.wx[i]] / self.per[i] for i in self.ord}
        for i in self.ord: np.add.at(d, ids[i], self.gx[i] * w[i])
        if dt: d = d + self.cap / dt
        A = self.A0 + sp.diags(d); Mi = sp.diags(1 / A.diagonal()); T = np.full(self.N, 20.0) if T0 is None else T0.copy(); Told = T.copy()
        for it in range(60):
            Ta, tb = {}, 0.0
            for i in self.ord: tw = (T[ids[i]] * w[i]).sum(); e = self.gx[i] / self.m; tn = (tb * (1 - e / 2) + e * tw) / (1 + e / 2); Ta[i] = 0.5 * (tb + tn); tb = tn
            b = q.copy()
            for i in self.ord: np.add.at(b, ids[i], self.gx[i] * w[i] * Ta[i])
            if dt: b += self.cap / dt * Told
            Tn, _ = sl.cg(A, b, x0=T, rtol=1e-7, maxiter=6000, M=Mi); dmax = np.abs(Tn - T).max(); T = Tn
            if dmax < 0.01: break
        F = np.full(self.on.shape, np.nan); F[self.on] = T; tube_ = self.M == 2; self.T = T
        r = dict(T=F, tube=float(F[tube_].mean()), tube_max=float(F[tube_].max()), air_out=tb, balance=self.m * tb / (P_led + P_leg))
        if self.led.any(): r.update(seat_max=float(F[self.led].max()), seat=float(F[self.led].mean()), legs=float(F[self.leg].mean()), flange=float(np.nanmean(F[:, self.Y < 37][:, :, self.Z > 78])))
        return r

    def unit(self, Q, scale=1.0):
        """Temperature rise for 10 W in the LEDs and for 10 W in the legs: every other load is a sum of the two."""
        key = (round(Q, 3), round(scale, 4)); self.memo = getattr(self, "memo", {})
        if key not in self.memo: self.memo[key] = (self.solve(Q, 10.0, 0.0, scale=scale), self.solve(Q, 0.0, 10.0, scale=scale))
        return self.memo[key]


def chip(r, P_led, Tamb, n=8): q = P_led / n; s = Tamb + r["seat_max"] + 0.4; return s + q * (3.9 + 1.7), s + q * (5.7 + 1.7)


def sheet_scale(Q=None, L=100):
    """Factor on the air side that makes a uniformly warm tube as poor as the data sheet says (24 V fan of the sheet, flow from its fan curve)."""
    j = [50, 75, 100, 125, 150].index(L); Q, p, g = tube.operate("414 JHH", j); m = Q / 3600 * RHO * CP; ntu = -math.log(1 - g / m); want = 1 / SHEET[L]; return -math.log(1 - want / m) / ntu


def settle(bar, Q, amp=1.1, Tamb=25.0, scale=1.0):
    """Repeats the calculation until heat and chip temperature fit together (warmer LEDs give less light and more heat)."""
    a, b = bar.unit(Q, scale); c = 65.0
    for _ in range(8):
        el, uv, led, lost = power(amp, 8, c); T = (a["T"] * led + b["T"] * lost) / 10; s = float(T[bar.led].max()); q = led / 8; c = Tamb + s + .4 + q * (3.9 + 1.7)
    mix = lambda k: (a[k] * led + b[k] * lost) / 10
    return dict(T=T, seat_max=s, legs=mix("legs"), flange=mix("flange"), tube=mix("tube"), air_out=mix("air_out"), balance=(a["balance"] + b["balance"]) / 2, chip=c, worst=Tamb + s + .4 + q * (5.7 + 1.7), el=el, uv=uv, led=led, lost=lost)


def case(a):
    """One air flow, one case, both rooms (for the parallel table)."""
    Q, name, r_pad, scale = a; B = Bar(r_pad=r_pad); out = []
    for Tamb in (25.0, 35.0):
        r = settle(B, Q, Tamb=Tamb, scale=scale); out.append(dict(room=Tamb, flow=Q, case=name, **{v: round(r[v], 2) for v in ("chip", "worst", "led", "lost", "uv")}, tube=round(Tamb + r["tube"], 1), seat=round(Tamb + r["seat_max"], 1), legs=round(Tamb + r["legs"], 1), flange=round(Tamb + r["flange"], 1), air_out=round(Tamb + r["air_out"], 1), balance=round(r["balance"], 4)))
    return out


if __name__ == "__main__":
    job = sys.argv[1]
    if job == "table":
        from concurrent.futures import ProcessPoolExecutor
        s = sheet_scale(); print(f"air side scaled by {s:.2f} to match the data sheet"); jobs = [(Q, n, p, k) for Q in (6, 8, 10, 12, 15, 20) for n, p, k in (("simulation", R_PAD, 1.0), ("data sheet, poor contact", R_BAD, s))]
        with ProcessPoolExecutor(6) as ex: out = sorted((r for l in ex.map(case, jobs) for r in l), key=lambda r: (r["room"], r["case"], r["flow"]))
        for r in out: print(f"room {r['room']:.0f}, {r['flow']:2d} m3/h, {r['case']:25s} chip {r['chip']:.1f} typical / {r['worst']:.1f} worst, tube {r['tube']:.1f}, LED seat {r['seat']:.1f}, legs {r['legs']:.1f}, air leaves at {r['air_out']:.1f} C   (heat balance {r['balance']:.4f})")
        json.dump(dict(scale=s, rows=out), open(os.path.join(RES, "heat_table.json"), "w"), indent=1)
    if job == "spot":
        b = Bar(carrier=False); Q, p, g = tube.operate("414 JHH", 2); rows = []
        for l, w in ((100, 38), (40, 30), (20, 20), (15, 10)):
            yy = b.Y[None, :, None]; m = (b.M == 2) & (yy < G.SINK_Y + 1) & (np.abs(b.X - G.TUBE_X1 + 50)[:, None, None] < l / 2) & (np.abs(b.Z - G.TUBE_ZC)[None, None] < w / 2); r = b.solve(Q, 30.0, 0.0, src=m); R = float(np.nanmax(r["T"][m])) / 30; rows.append(dict(source=f"{l} x {w} mm", K_per_W=round(R, 3))); print(f"heat enters through {l} x {w} mm: hottest point {R:.3f} K/W at {Q:.1f} m3/h   (data sheet {SHEET[100]:.2f})")
        # the same two spot sizes against every point of the data sheet: two fans, five lengths
        pts = []
        for j, l in enumerate((50, 75, 100, 125, 150)):
            B = Bar(carrier=False, length=float(l))
            for fan, sheet in (("414 JHH", lam4.SHEET_24V), ("405", lam4.SHEET_5V)):
                Q = tube.operate(fan, j)[0]; v = []
                for a, w in ((20, 20), (15, 10)):
                    m = (B.M == 2) & (B.Y[None, :, None] < G.SINK_Y + 1) & (np.abs(B.X - G.TUBE_X1 + l / 2)[:, None, None] < a / 2) & (np.abs(B.Z - G.TUBE_ZC)[None, None] < w / 2); r = B.solve(Q, 30.0, 0.0, src=m); v.append(float(np.nanmax(r["T"][m])) / 30)
                pts.append(dict(fan=fan, length=l, flow=round(Q, 1), spot20=round(v[0], 3), spot15=round(v[1], 3), sheet=sheet[l])); print(f"{fan:8s} {l:3d} mm, {Q:4.1f} m3/h: spot 20 x 20 {v[0]:.2f}, spot 15 x 10 {v[1]:.2f}, data sheet {sheet[l]:.2f} K/W  ({100*(v[0]/sheet[l]-1):+.0f} / {100*(v[1]/sheet[l]-1):+.0f} %)")
        json.dump(dict(size=rows, sheet=pts), open(os.path.join(RES, "spot.json"), "w"), indent=1)
    if job == "warmup":
        b = Bar(h=1.0, hx=4.0); s = sheet_scale(); Q = float(sys.argv[2]) if len(sys.argv) > 2 else 14.0; el, uv, led, lost = power(1.1, 8, 62); T = np.zeros(b.N); t, dt, rows = 0.0, 5.0, []
        end = b.solve(Q, led, lost, scale=s)["seat_max"]
        while t < 2400: r = b.solve(Q, led, lost, scale=s, dt=dt, T0=T); T = b.T; t += dt; rows.append((t, 25 + r["seat_max"] + .4 + led / 8 * 5.6, 25 + r["tube"])); dt = min(60.0, dt * 1.15)
        i = next(i for i, v in enumerate(rows) if v[1] - 25 - .4 - led / 8 * 5.6 > 0.95 * end); print(f"95 % of the warm-up after {rows[i][0]/60:.1f} min (rev A: 55 min); heat stored by carrier and tube {b.cap.sum():.0f} J/K"); json.dump(rows, open(os.path.join(RES, "warmup.json"), "w"))
