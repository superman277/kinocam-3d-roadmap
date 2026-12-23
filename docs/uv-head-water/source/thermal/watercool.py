"""Heat of one light bar of the water-cooled head, version 2: LED board -> carrier -> water in its channel.  3D finite volumes 0.5 mm, geometry from cad/geom.py.
New light level: 1.5 W/cm2 for hours, 2.0 W/cm2 for short. New small cooling unit: 1.5 l/min instead of 3.
The water side comes from the flow simulation (sim/results/channel.json) or, as the pessimistic case, from the textbook formula for calm (laminar) flow in a smooth tube.

    python thermal/watercool.py table       temperatures for several flows and both light levels, both cases, 25 and 35 C room
    python thermal/watercool.py grid        1.0 / 0.5 mm cells, heat balance
    python thermal/watercool.py warmup      temperature and light against time after switching on"""
import json, math, os, sys
import numpy as np, scipy.sparse as sp, scipy.sparse.linalg as sl
from shapely import contains_xy
from shapely.geometry import Polygon
here = os.path.dirname(os.path.abspath(__file__)); sys.path[:0] = [os.path.join(here, "..", "cad"), os.path.join(here, "..", "sim")]
import geom as G, circuit as C
RES = C.RES; K_CAR = 160.0
GOOD = dict(flow=1.5, film="simulated", unit=C.UNIT, pad=0.4)            # design point (sim/circuit.py, 2 x 5 m of tube): l/min, water side, W/K of the cooling unit, K across the graphite pad
BAD = dict(flow=0.7, film="laminar", unit=C.UNIT_BAD, pad=1.6)           # half the water, calm flow, radiator more than half blocked, poor pad
UV_FULL, B_FULL = 23.26, 4.0                                             # W of UV from both bars that give 4.0 W/cm2 in the middle of the line (docs/figures.py light, filter 75 %)


def power(B, chip=65.0, filt=0.75, n=8):
    """For B W/cm2 in the middle of the line, W per bar: current, electrical, UV out of the LEDs, heat in the LEDs, UV lost inside the head (42.4 % leave the lens)."""
    uv = UV_FULL * B / B_FULL * 0.75 / filt / 2; a = uv / (n * 1.45 * (1 - .00282 * (chip - 25))); el = n * a * (3.85 + .33 * (a - 1)); return a, el, uv, el - uv, uv * .576


def amps(a, chip=65.0, n=8): uv = n * 1.45 * a * (1 - .00282 * (chip - 25)); el = n * a * (3.85 + .33 * (a - 1)); return a, el, uv, el - uv, uv * .576


def laminar(Q, T, L=G.CAR_LEN + 2 * G.BOSS_L):
    """Mean heat transfer (W/m2K) of a smooth tube with calm flow that starts at the inlet: Hausen, constant wall temperature."""
    f = C.fluid(T); D = G.BORE_D * 1e-3; Re = Q / 6e4 / (math.pi / 4 * D) / f["nu"]; gz = Re * f["Pr"] * D / (L * 1e-3); return (3.66 + .0668 * gz / (1 + .04 * gz ** (2 / 3))) * f["k"] / D


def film(kind, Q, T, x):
    """Heat transfer along the channel, x = mm from the inlet end."""
    if kind == "laminar": return np.full(len(x), laminar(Q, T))
    J = json.load(open(os.path.join(RES, "channel.json"))); R = sorted((r for r in J["rows"] if r["case"] == "straight"), key=lambda r: r["flow"]); q = np.log([r["flow"] for r in R]); v = np.array([np.interp(x, r["x_mm"], r["h"]) for r in R])
    lo = np.exp([np.interp(math.log(Q), q, np.log(v[:, i])) for i in range(len(x))]); a, b = C.fluid(T), C.fluid(J["temperature"]); return lo * (a["k"] / b["k"]) * (a["Pr"] / b["Pr"]) ** .4 * (b["nu"] / a["nu"]) ** .6        # other temperature: usual exponents


class Bar:
    def __init__(self, h=0.5, hx=2.0):
        L2 = G.CAR_LEN / 2 + G.BOSS_L; X = np.arange(-60, 60, hx) + hx / 2; Y = np.arange(5, 39, h) + h / 2; Z = np.arange(23, 78, h) + h / 2; self.X, self.Y, self.Z, self.h, self.hx = X, Y, Z, h, hx; yy, zz = np.meshgrid(Y, Z, indexing="ij"); yb, zb = G.BORE_YZ
        car = contains_xy(Polygon(G.carrier_profile()), yy.ravel(), zz.ravel()).reshape(yy.shape); r = np.hypot(yy - yb, zz - zb); bore = r < G.BORE_D / 2; M = np.zeros((len(X), *yy.shape), bool)
        M[np.abs(X) < G.CAR_LEN / 2] = car & ~bore; M[(np.abs(X) > G.CAR_LEN / 2) & (np.abs(X) < L2)] = (r < G.BOSS_D / 2) & ~bore; on = M; self.on = on; self.idx = -np.ones(M.shape, int); self.idx[on] = np.arange(on.sum()); self.N = N = int(on.sum()); hm, hxm = h * 1e-3, hx * 1e-3; I, J, V = [], [], []; D = np.zeros(N)
        for ax in range(3):
            p = [slice(None)] * 3; q = [slice(None)] * 3; p[ax] = slice(0, -1); q[ax] = slice(1, None); p, q = tuple(p), tuple(q); m = on[p] & on[q]; g = K_CAR * (hm * hm / hxm if ax == 0 else hxm); ia, ib = self.idx[p][m], self.idx[q][m]; I += [ia, ib]; J += [ib, ia]; V += [np.full(len(ia), -g)] * 2; np.add.at(D, ia, g); np.add.at(D, ib, g)
        self.A0 = sp.csr_matrix((np.concatenate(V), (np.concatenate(I), np.concatenate(J))), shape=(N, N)); self.D = D
        nb = np.zeros(M.shape); w3 = np.broadcast_to(bore, M.shape)                                       # metal cells beside the water, with their share of the round wall
        for ax, s in ((1, 1), (1, -1), (2, 1), (2, -1)): nb += on & np.roll(w3, s, ax)
        self.wx = {i: np.nonzero(nb[i] > 0) for i in range(len(X)) if (nb[i] > 0).any()}; self.sh = {i: nb[i][self.wx[i]] / nb[i].sum() for i in self.wx}; self.order = sorted(self.wx); self.area = math.pi * G.BORE_D * 1e-3 * hxm
        u, w = G.UW(yy, zz); face = car & (w > -4.2) & (w < -2.2) & (np.abs(u) < 6); legs = car & (w > 0) & (np.abs(u) > 12.4); self.led = np.zeros_like(on); self.led[np.abs(X) < 27] = face; self.leg = np.zeros_like(on); self.leg[np.abs(X) < 43] = legs; self.led &= on; self.leg &= on; self.cap = np.full(N, 2700 * 896.0 * hxm * hm * hm)
        self.stat = on & (np.abs(X)[:, None, None] < 27) & (np.abs(X)[:, None, None] > 5) & ((Y > G.SHELF_Y) & (Y < G.Y_NECK))[None, :, None] & ((Z > G.SHELF_Z - 1.6) & (Z < G.SHELF_Z))[None, None]; self.ntc = on & ((np.abs(X) > 31) & (np.abs(X) < 35))[:, None, None] & (np.abs(Y - G.STAT_Y) < 2)[None, :, None] & ((Z > 48) & (Z < G.SHELF_Z))[None, None]

    def solve(self, Q, P_led, P_leg, T=25.0, kind="simulated", flip=False, dt=None, T0=None, still=None, outer=0.0):
        """Temperature rise above the water that comes in. flip: water enters at the other end (second bar). still: W/K to nothing but the outside (pump stopped)."""
        f = C.fluid(T); m = max(Q, 1e-9) / 6e4 * f["rho"] * f["cp"]; q = np.zeros(self.N); q[self.idx[self.led]] += P_led / self.led.sum(); q[self.idx[self.leg]] += P_leg / self.leg.sum(); d = self.D + outer / self.N; order = self.order[::-1] if flip else self.order; L2 = G.CAR_LEN / 2 + G.BOSS_L
        x = np.array([L2 - self.X[i] if flip else L2 + self.X[i] for i in order]); g = film(kind, Q, T, x) * self.area if still is None else np.zeros(len(order)); ids = [self.idx[i][self.wx[i]] for i in order]; w = [self.sh[i] for i in order]
        for k in range(len(order)): np.add.at(d, ids[k], g[k] * w[k])
        if dt: d = d + self.cap / dt
        A = self.A0 + sp.diags(d); Mi = sp.diags(1 / A.diagonal()); U = np.full(self.N, 10.0) if T0 is None else T0.copy(); old = U.copy()
        for _ in range(40):
            tb, Tw = 0.0, []
            for k in range(len(order)): e = g[k] / m; tw = float((U[ids[k]] * w[k]).sum()); tn = (tb * (1 - e / 2) + e * tw) / (1 + e / 2); Tw.append(0.5 * (tb + tn)); tb = tn
            b = q.copy()
            for k in range(len(order)): np.add.at(b, ids[k], g[k] * w[k] * Tw[k])
            if dt: b += self.cap / dt * old
            Un, _ = sl.cg(A, b, x0=U, rtol=1e-7, maxiter=8000, M=Mi); e = np.abs(Un - U).max(); U = Un
            if e < 0.005: break
        F = np.full(self.on.shape, np.nan); F[self.on] = U; self.U = U
        wall = float(np.mean([(U[i] * s).sum() for i, s in zip(ids, w)])); return dict(T=F, seat_max=float(F[self.led].max()), seat=float(F[self.led].mean()), legs=float(F[self.leg].mean()), stat=float(F[self.stat].mean()), ntc=float(F[self.ntc].mean()), wall=wall, out=tb, balance=m * tb / (P_led + P_leg) if still is None else 0.0, h=float(np.mean(g) / self.area))

    def unit(self, Q, T, kind):
        self.memo = getattr(self, "memo", {}); key = (round(Q, 3), round(T, 1), kind)
        if key not in self.memo: self.memo[key] = (self.solve(Q, 10.0, 0.0, T, kind), self.solve(Q, 0.0, 10.0, T, kind))
        return self.memo[key]


KEYS = ("seat_max", "legs", "stat", "ntc", "wall", "out")


def settle(bar, case, room=25.0, B=1.5, second=False, amp=None, filt=0.75, nir=0.0):
    """Repeats until light, heat, chip and water temperature fit together. second: the bar that gets the water already warmed by the first. amp: fixed current. nir: heat of the NIR lamp on the same unit, W."""
    c, Q = 50.0, case["flow"]
    for _ in range(8):
        a_, el, uv, led, lost = amps(amp, c) if amp else power(B, c, filt); f = C.fluid(room + 2); inlet = room + (2 * (led + lost) + C.PUMP_W + nir) / case["unit"] + ((led + lost) / (Q / 6e4 * f["rho"] * f["cp"]) if second else 0.0); a, b = bar.unit(Q, room + 3, case["film"]); mix = {k: inlet + (a[k] * led + b[k] * lost) / 10 for k in KEYS}; q = led / 8; c = mix["seat_max"] + case["pad"] + q * (3.9 + 1.7)
    return dict(chip=c, worst=mix["seat_max"] + case["pad"] + q * (5.7 + 1.7), inlet=inlet, amps=a_, el=el, uv=uv, led=led, lost=lost, h=a["h"], balance=(a["balance"] + b["balance"]) / 2, T=inlet + (a["T"] * led + b["T"] * lost) / 10, **mix)


def table_part(a):
    """Rows of the table for one room and one case. The simulated film ends at 1 l/min, below that only the textbook counts."""
    room, nm = a; k = dict(simulated=GOOD, pessimistic=BAD)[nm]; rows = []; b = Bar()
    for Q, B in ((0.7, 1.5), (1.0, 1.5), (1.5, 1.5), (2.0, 1.5), (k["flow"], 2.0)):
        if nm == "simulated" and Q < 1: continue
        r = settle(b, dict(k, flow=Q), room, B); rows.append(dict(room=room, flow=Q, light=B, case=nm, **{a: round(float(r[a]), 3) for a in ("chip", "worst", "inlet", "seat_max", "legs", "stat", "ntc", "wall", "out", "h", "amps", "led", "lost", "uv", "el", "balance")})); print(f"room {room:.0f}, {Q:.1f} l/min, {B} W/cm2, {nm:11s}: {r['amps']:.2f} A, LED {r['chip']:.1f} / {r['worst']:.1f}, water in {r['inlet']:.1f}, wall {r['wall']:.1f}, shelf {r['stat']:.1f}, probe {r['ntc']:.1f}, legs {r['legs']:.1f} C, h {r['h']:.0f} W/m2K, balance {r['balance']:.4f}", flush=True)
    return rows


if __name__ == "__main__":
    job = sys.argv[1] if len(sys.argv) > 1 else "table"
    if job == "grid":
        for h, hx in ((1.0, 4.0), (0.5, 2.0), (0.5, 1.0)): B = Bar(h, hx); r = settle(B, dict(GOOD, film=sys.argv[2] if len(sys.argv) > 2 else "simulated")); print(f"cells {h} x {hx} mm, {B.N/1e3:.0f} k: chip {r['chip']:.2f}, seat {r['seat_max']:.2f}, wall of the channel {r['wall']:.2f}, probe {r['ntc']:.2f} C, balance {r['balance']:.4f}", flush=True)
    if job == "table":                                                       # one process per room and case, about a minute
        from concurrent.futures import ProcessPoolExecutor
        with ProcessPoolExecutor(4) as ex: rows = sum(ex.map(table_part, [(room, nm) for room in (25.0, 35.0) for nm in ("simulated", "pessimistic")]), [])
        json.dump(rows, open(os.path.join(RES, "heat_table.json"), "w"), indent=1)
    if job == "warmup":
        b = Bar(1.0, 4.0); out = {}
        for nm, k in (("simulated", GOOD), ("pessimistic", BAD)):
            end = settle(b, k, 25.0); a15 = end["amps"]; f = C.fluid(27.0); Cw = C.TANK * 1e-3 * f["rho"] * f["cp"] + 900.0; T, t, dt, w, c, rows = np.zeros(b.N), 0.0, 1.0, 0.0, 28.0, [(0.0, 25.0, 25.0, round(100 / (1 - .00282 * (end["chip"] - 25)), 2))]      # w: water above the room; 900 J/K: copper of the radiator
            while t < 5400:
                a_, el, uv, led, lost = amps(a15, c); q = led / 8; r = b.solve(k["flow"], led, lost, 27.0, k["film"], dt=dt, T0=T - w); T = b.U + w; w += dt * (2 * (led + lost) + C.PUMP_W - k["unit"] * w) / Cw; t += dt; c = 25 + float(np.max(T[b.idx[b.led]])) + k["pad"] + q * 5.6 * (1 - math.exp(-t / 5)); rows.append((round(t, 1), round(c, 2), round(25 + w, 2), round(100 * uv / end["uv"], 2))); dt = min(60.0, dt * 1.15)
            e_ = rows[-1][1]; i = next(i for i, v in enumerate(rows) if v[1] - 25 > .95 * (e_ - 25)); out[nm] = dict(rows=rows, amps=round(a15, 3), t95_min=round(rows[i][0] / 60, 1), end=e_, light_after_10_s=round(float(np.interp(10, [v[0] for v in rows], [v[3] for v in rows])), 1)); print(f"{nm}: 95 % of the warm-up after {rows[i][0]/60:.1f} min, end {e_:.1f} C, light after 10 s {out[nm]['light_after_10_s']} % of the end value")
        json.dump(out, open(os.path.join(RES, "warmup.json"), "w"))
