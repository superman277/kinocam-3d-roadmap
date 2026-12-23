"""Heat of the whole box without fan: LEDs -> carriers -> graphite pad -> roof and sides of the hood -> air and radiation. 3D finite volumes, shapes from cad/geom.py.
The air side comes from the flow simulation (sim/room.py, sim/skin.py): one value for every piece of the surface. Where warmth rises by itself, it grows with the temperature difference to the power 0.25.

    python thermal/box.py table [SKIN]      temperatures for all cases -> results/heat_table.json, wall temperatures for sim/room.py -> results/walls.npz
    python thermal/box.py grid [SKIN]       two cell sizes, heat balance
    python thermal/box.py time [SKIN]       warm-up, 10 minutes at full light, light during the warm-up -> results/warmup.json
    python thermal/box.py skin [SKIN]       coloured surface for the picture 'heatpath' -> build/heat_skin.npz, maps for the report -> results/heat_map.npz
SKIN: name of the flow result, default skin_room_box_coarse"""
import json, math, os, sys
import numpy as np, scipy.sparse as sp, scipy.sparse.linalg as sl
from scipy.spatial import cKDTree
from shapely import contains_xy
from shapely.geometry import Polygon
here = os.path.dirname(os.path.abspath(__file__)); sys.path[:0] = [os.path.join(here, "..", "cad"), os.path.join(here, "..", "sim")]
import geom as G
RES = os.path.join(here, "..", "sim", "results"); SIG = 5.670e-8; K_CAR, K_SHEET, K_PLATE = 160.0, 190.0, 130.0         # W/mK: carriers 6082, hood 5005, side plates 5754
# joint: heat transfer through the graphite pad under the roof and through the dry joints of the side plates (W/m2K). led: K across the graphite pad under the LED board. air: share of the simulated air side. eps: radiation
GOOD = dict(name="simulated", pad=1.7e4, dry=2000.0, led=0.4, air=0.94, eps=0.88, filt=0.75)          # air 0.94: on a plain plate the flow program gives 6 % more than the textbook (sim/verify.py plate)
BAD = dict(name="pessimistic", pad=3.3e3, dry=300.0, led=1.6, air=0.75, eps=0.80, filt=0.75)            # poor joints, a layer of flour on the box, weaker radiation. A poor filter glass (63 %) is a case of its own
UV_FULL, B_FULL = 23.26, 4.0                                                       # W of UV from both bars that give 4.0 W/cm2 in the middle of the line (docs/figures.py light, filter 75 %)
SHARE_LOST = 0.576                                                                 # part of the UV that stays in the head (42.4 % leave the lens)


def power(B, chip, filt=0.75):
    """For B W/cm2 in the middle of the line: current per string, and W of one bar: electric, UV out of the LEDs, heat in the LEDs, UV lost in the head."""
    uv = UV_FULL * B / B_FULL * 0.75 / filt / 2; a = uv / (8 * 1.45 * (1 - .00282 * (chip - 25))); el = 8 * a * (3.85 + .33 * (a - 1)); return a, el, uv, el - uv, uv * SHARE_LOST


def amps(a, chip):
    uv = 8 * 1.45 * a * (1 - .00282 * (chip - 25)); el = 8 * a * (3.85 + .33 * (a - 1)); return a, el, uv, el - uv, uv * SHARE_LOST


class Box:
    def __init__(self, skin="skin_room_box_coarse", hx=2.0, h=1.0):
        self.hx = hx; ho = G.HOOD_Y + G.HOOD_T; gx = np.arange(math.floor(G.HOOD_X0) - hx, G.HOOD_X1 + 3.5 + hx, hx); X = .5 * (gx[1:] + gx[:-1]); half = np.r_[np.arange(0, 41, h), 41.0, 41.5, 43.0, 44.5]; half = np.unique(np.round(half, 3)); gy = np.r_[-half[::-1][:-1], half]
        top = np.unique(np.round(np.r_[np.arange(4, G.CAR_TOP - .3, h), G.CAR_TOP, G.HOOD_ZI, G.HOOD_ZI + 1.5, G.HOOD_TOP], 3)); gz = top; Y, Z = .5 * (gy[1:] + gy[:-1]), .5 * (gz[1:] + gz[:-1]); self.g, self.c = (gx, gy, gz), (X, Y, Z)
        yy, zz = np.meshgrid(Y, Z, indexing="ij"); ins = lambda p: contains_xy(Polygon(p), yy.ravel(), zz.ravel()).reshape(yy.shape); prof = G.carrier_profile(); car = ins(prof) | ins([(-y, z) for y, z in prof]); xa = np.abs(X); M = np.zeros((len(X), *yy.shape), np.uint8)      # 0 air, 1 carrier, 2 hood, 3 side plate, 4 graphite pad
        M[xa < G.CAR_LEN / 2] = car; plate = (np.abs(yy) < G.SP_HW) & (zz > G.SP_Z0) & (zz < G.CAR_TOP); notch = np.zeros_like(plate)
        n = [(-u, w) for u, w in reversed(G.NOTCH_HALF) if u > 1e-9]; n = list(G.NOTCH_HALF) + n
        for s in (-1, 1): notch |= ins([(s * G.YZ(u, w)[0], G.YZ(u, w)[1]) for u, w in n])
        notch |= (np.abs(yy) < 9) & (zz < 34); front = np.zeros_like(plate); f = list(G.FRONT_HALF) + [(-u, w) for u, w in reversed(G.FRONT_HALF) if u > 1e-9]
        for s in (-1, 1): front |= ins([(s * G.YZ(u, w)[0], G.YZ(u, w)[1]) for u, w in f])
        r = (X > G.SP_X) & (X < G.SP_X1); l = (X < -G.SP_X) & (X > -G.SP_X1); M[r] = np.where(plate & ~notch, 3, 0); hole = np.zeros_like(plate)
        for y, z in G.M12_YZ: hole |= np.hypot(yy - y, zz - z) < 7.3
        M[l] = np.where(plate & ~hole, 3, 0); M[(X > G.SP_X1) & (X < G.SP_X1 + G.FRONT_T)] = np.where(front, 3, 0)
        roof = zz > G.HOOD_ZI; side = np.abs(yy) > G.HOOD_Y; inx = (X > G.HOOD_X0) & (X < G.HOOD_X1); M[inx] = np.where(roof, 2, M[inx]); M[(X > G.HOOD_XP) & inx] = np.where(side & (zz > G.HOOD_Z0), 2, M[(X > G.HOOD_XP) & inx]); M[(X < G.HOOD_XP) & inx] = np.where(side & (zz > G.HOOD_ZP), 2, M[(X < G.HOOD_XP) & inx])
        s = np.ix_(xa < G.COVER_OPEN[0] / 2, np.abs(Y) < G.COVER_OPEN[1] / 2, Z > G.HOOD_ZI); M[s] = 0; pl, pw, py = G.HOOD_PAD; padz = (zz > G.CAR_TOP) & (zz < G.HOOD_ZI); M[xa < pl / 2] = np.where(padz & (np.abs(np.abs(yy) - py) < pw / 2), 4, M[xa < pl / 2])
        self.M = M; on = M > 0; self.on = on; self.idx = -np.ones(M.shape, int); self.idx[on] = np.arange(on.sum()); self.N = int(on.sum()); d = [np.diff(v) * 1e-3 for v in self.g]; self.d = d; self.vol = (d[0][:, None, None] * d[1][None, :, None] * d[2][None, None, :])[on]
        self.cap = np.where(M[on] == 4, 0.0, 2700 * 896.0) * self.vol; u, w = G.UW(np.abs(yy), zz); face = car & (w > -4.4) & (w < -2.2) & (np.abs(u) < 6); legs = car & (w > 0) & (np.abs(u) > 12.4); V = d[0][:, None, None] * d[1][None, :, None] * d[2][None, None, :]
        self.led = on & (xa < 27)[:, None, None] & face[None] & (M == 1); self.leg = on & (xa < 25.3)[:, None, None] & legs[None] & (M == 1); self.ql, self.qg = (V * self.led)[on], (V * self.leg)[on]; self.ql /= self.ql.sum(); self.qg /= self.qg.sum()              # shares over both bars
        self.stat = on & ((xa > 5) & (xa < 27))[:, None, None] & (M == 1) & ((np.abs(yy) > G.SHELF_Y) & (np.abs(yy) < G.Y_NECK) & (zz > G.SHELF_Z - 2.1) & (zz < G.SHELF_Z))[None]; self.ntc = on & ((xa > 31) & (xa < 35))[:, None, None] & (M == 1) & ((np.abs(np.abs(yy) - G.STAT_Y) < 2) & (zz > 48) & (zz < G.SHELF_Z))[None]
        self.skin = np.load(os.path.join(RES, skin + ".npz")) if os.path.exists(os.path.join(RES, skin + ".npz")) else None; self.dT_sim = float(np.average(self.skin["T"], weights=self.skin["A"]) - 25.0) if self.skin is not None else 37.0; self._surface(); self.memo = {}

    def _surface(self):
        """Every metal face that looks into the air: area, cell, air-side value of the flow simulation at the same place and in the same direction, and how much of the room it sees."""
        P, A, I, Hc, F, Nn, E = [], [], [], [], [], [], []; X, Y, Z = self.c; ho = G.HOOD_Y + G.HOOD_T; sk = self.skin
        for ax in range(3):
            for sg in (-1, 1):
                m = np.zeros_like(self.on); a, b = [slice(None)] * 3, [slice(None)] * 3; a[ax], b[ax] = (slice(1, None), slice(0, -1)) if sg < 0 else (slice(0, -1), slice(1, None)); m[tuple(a)] = self.on[tuple(a)] & ~self.on[tuple(b)]; e = [slice(None)] * 3; e[ax] = 0 if sg < 0 else -1; m[tuple(e)] = self.on[tuple(e)]; k = np.argwhere(m & (self.M != 4)); p = np.stack([self.c[i][k[:, i]] for i in range(3)], 1); p[:, ax] = self.g[ax][k[:, ax] + (sg > 0)]; ar = np.prod([self.d[i][k[:, i]] for i in range(3) if i != ax], axis=0); n = np.zeros((len(k), 3)); n[:, ax] = sg
                if sk is None: h = np.full(len(k), 5.0); d = np.zeros(len(k))
                else: q = sk["n"][:, ax] == sg; d, j = cKDTree(sk["pos"][q]).query(p); h = np.maximum(sk["h"][q][j], 0.0)
                h = np.where(d < 5.0, h, 0.0); P.append(p); A.append(ar); I.append(self.idx[tuple(k.T)]); Hc.append(h); Nn.append(n); E.append(np.stack([self.d[i][k[:, i]] * 1e3 * (i != ax) for i in range(3)], 1))
        p, n = np.concatenate(P), np.concatenate(Nn); x, y, z = p.T; out = (np.abs(y) > ho - .01) | (z > G.HOOD_TOP - .01) | ((x > G.SP_X1 - .55 * self.hx) & (n[:, 0] > 0)); porch = (x < -G.SP_X1 + .55 * self.hx) & ~out; f = np.where(out, 1.0, np.where(porch, .35, 0.0))      # inner faces of the plug cover see the room through the open end only; everything between the bars sees metal of the same temperature
        f = np.where((n[:, 2] < 0) & (z < 33), .5, f); self.P, self.nrm, self.A, self.I, self.h, self.F, self.out, self.ext, self.porch = p, n, np.concatenate(A), np.concatenate(I), np.concatenate(Hc), f, out, np.concatenate(E), porch; self.near = (y > ho - .01) & (n[:, 1] > 0)             # this side looks at the second station (40 C in a room of 25 C) for about 45 % of its view

    def matrix(self, k):
        """Conduction with the joints of one case."""
        key = (k["pad"], k["dry"])
        if key not in self.memo:
            M, on, idx, d = self.M, self.on, self.idx, self.d; K = np.array([0, K_CAR, K_SHEET, K_PLATE, k["pad"] * G.PAD_T * 1e-3]); I, J, V, D = [], [], [], np.zeros(self.N)
            for ax in range(3):
                a, b = [slice(None)] * 3, [slice(None)] * 3; a[ax], b[ax] = slice(0, -1), slice(1, None); a, b = tuple(a), tuple(b); m = on[a] & on[b]; q = np.argwhere(m); w = d[ax]; i0 = q[:, ax]; o = [i for i in range(3) if i != ax]; ar = d[o[0]][q[:, o[0]]] * d[o[1]][q[:, o[1]]]; ma, mb = M[a][m], M[b][m]; r = .5 * w[i0] / K[ma] + .5 * w[i0 + 1] / K[mb]
                pair = lambda s, t: ((ma == s) & (mb == t)) | ((ma == t) & (mb == s)); r = r + np.where(pair(1, 3), 1 / k["dry"], 0.0) + np.where(pair(1, 2) | pair(2, 3), 1 / 60.0, 0.0)
                if ax == 0: r = r + np.where((ma == 3) & (mb == 3) & (self.c[0][i0] < G.SP_X1) & (self.c[0][i0 + 1] > G.SP_X1), 1 / 200.0, 0.0)       # hood beside carrier and side plates: 0.5 mm of air; drawer front only touches H1
                g = ar / r; ia, ib = idx[a][m], idx[b][m]; I += [ia, ib]; J += [ib, ia]; V += [-g, -g]; np.add.at(D, ia, g); np.add.at(D, ib, g)
            self.memo[key] = (sp.csr_matrix((np.concatenate(V), (np.concatenate(I), np.concatenate(J))), shape=(self.N, self.N)), D)
        return self.memo[key]

    def linear(self, A, b, x):
        """Conjugate gradients. Preconditioner: diagonal plus a coarse grid of about 1500 blocks, solved exactly."""
        if not hasattr(self, "Pm"): k = np.argwhere(self.on); g = np.stack([(self.c[i][k[:, i]] - self.c[i][0]) // 9 for i in range(3)], 1).astype(int); _, j = np.unique(np.c_[g, self.M[self.on]], axis=0, return_inverse=True); j = j.ravel(); self.Pm = sp.csr_matrix((np.ones(self.N), (np.arange(self.N), j)))
        P = self.Pm; di = 1 / A.diagonal(); lu = sl.splu((P.T @ A @ P).tocsc()); M = sl.LinearOperator(A.shape, lambda r: di * r + P @ lu.solve(P.T @ r)); n = [0]; x, info = sl.cg(A, b, x0=x, rtol=1e-7, maxiter=3000, M=M, callback=lambda _: n.__setitem__(0, n[0] + 1)); self.its = n[0]; assert info == 0; return x

    def film(self, T, room, k):
        """W/K of every face to the room and the heat from the second station, for the surface temperatures T."""
        t = T[self.I]; dT = np.maximum(t - room, 0.5); mean = np.average(dT[self.out], weights=self.A[self.out]); hc = k["air"] * self.h * (mean / self.dT_sim) ** .25; a, b = t + 273.15, room + 273.15; hr = k["eps"] * SIG * self.F * (a * a + b * b) * (a + b); s = np.where(self.near, .45 * k["eps"] * SIG * ((b + 15) ** 4 - b ** 4), 0.0); return hc * self.A, hr * self.A, s * self.A

    def step(self, led, lost, room, k, T, old=None, dt=None):
        """One solution with the air side taken from the temperatures T. dt: step in time from the temperatures old."""
        A0, D0 = self.matrix(k); gc, gr, s = self.film(T, room, k); d = D0.copy(); np.add.at(d, self.I, gc + gr); b = 2 * (led * self.ql + lost * self.qg); np.add.at(b, self.I, (gc + gr) * room + s)
        if dt: d = d + self.cap / dt; b = b + self.cap / dt * old
        self.T = self.linear((A0 + sp.diags(d)).tocsr(), b, T); return self.T

    def read(self, room, k, heat=None):
        F = np.full(self.on.shape, np.nan); F[self.on] = self.T; gc, gr, s = self.film(self.T, room, k); t = self.T[self.I] - room; conv, rad = float((gc * t).sum()), float((gr * t - s).sum()); m = lambda q: float(F[q].mean())
        return dict(F=F, seat=float(np.sort(F[self.led])[-40:].mean()), legs=m(self.leg), stat=m(self.stat), ntc=m(self.ntc), hood=float(np.average(self.T[self.I][self.out], weights=self.A[self.out])), hood_max=float(np.nanmax(np.where(self.M == 2, F, np.nan))), conv=conv, rad=rad, balance=(conv + rad) / heat if heat else 0.0)


def leds(r, led, k): q = led / 8; c = r["seat"] + k["led"] + q * (3.9 + 1.7); return c, c + q * 1.8


def settle(b, k, room, B=1.5, amp=None, start=None):
    """Repeats until light, heat, air side and LED temperature fit together. amp: fixed current instead of a fixed light."""
    c, T = room + 45, np.full(b.N, room + 38.0) if start is None else start.copy()
    for it in range(14):
        a, el, uv, led, lost = amps(amp, c) if amp else power(B, c, k["filt"]); Tn = b.step(led, lost, room, k, T); e = np.abs(Tn - T).max(); T = Tn; r = b.read(room, k, 2 * (led + lost)); n, w = leds(r, led, k); e = max(e, abs(n - c)); c = n
        if e < .02: break
    return dict(chip=c, worst=w, amps=a, el=el, uv=uv, led=led, lost=lost, B=B_FULL * 2 * uv / UV_FULL * k["filt"] / .75, rounds=it + 1, **r)


KEYS = ("chip", "worst", "amps", "el", "uv", "led", "lost", "B", "seat", "legs", "stat", "ntc", "hood", "hood_max", "conv", "rad", "balance")


def time_part(a):
    """Cold start at the current for 1.5 W/cm2, then 30 minutes at 2.0 W/cm2 from the warm state."""
    skin, i, room = a; k = (GOOD, BAD)[i]; b = Box(skin, 3.0, 1.5); end = settle(b, k, room); a15, TE = end["amps"], b.T.copy(); full = settle(b, k, room, 2.0); b.cap = b.cap * (1 + .31 * 896 / b.cap.sum()); T, t, dt, rows, c = np.full(b.N, room), 0.0, 10.0, [], room + 5                    # drawers, tunnel, boards and plugs: 0.31 kg more
    while t < 4 * 3600: a_, el, uv, led, lost = amps(a15, c); T = b.step(led, lost, room, k, T, T, dt); r = b.read(room, k); t += dt; c, w = leds(r, led, k); rows.append((round(t, 1), round(c, 2), round(w, 2), round(r["hood"], 2), round(100 * uv / end["uv"], 2))); dt = min(400.0, dt * 1.3)
    go = next(v for v in rows if v[1] - room > .95 * (end["chip"] - room)); T, t, dt, c, peak = TE.copy(), 0.0, 10.0, end["chip"], [(0.0, *(round(end[q], 2) for q in ("chip", "worst", "hood", "legs", "stat")))]
    while t < 1800 - 1: a_, el, uv, led, lost = power(2.0, c, k["filt"]); T = b.step(led, lost, room, k, T, T, dt); r = b.read(room, k); t += dt; c, w = leds(r, led, k); peak.append((round(t, 1), round(c, 2), round(w, 2), round(r["hood"], 2), round(r["legs"], 2), round(r["stat"], 2))); dt = min(60.0, dt * 1.3, max(1800 - t, 1e-3))
    P = np.array(peak); ten = {n: round(float(np.interp(600, P[:, 0], P[:, j + 1])), 1) for j, n in enumerate(("chip", "worst", "hood", "legs", "stat"))}; ten["amps"] = round(a_, 3); limit = next((round(v[0] / 60, 1) for v in peak if v[2] > 90), None)
    print(f"{k['name']} room {room:.0f}: 95 % warm after {go[0]/60:.0f} min, light after 10 s {rows[0][4]:.1f} % of the end value; 10 min at 2.0 W/cm2: LED {ten['chip']} / {ten['worst']}, hood {ten['hood']}, shelf {ten['stat']} C; 90 C after {limit} min; for hours {full['worst']:.1f}; stores {b.cap.sum():.0f} J/K", flush=True)
    return f"{k['name']} {room:.0f}", dict(amps=round(a15, 3), rows=rows, t95_min=round(go[0] / 60, 1), light_start=rows[0][4], full=peak, after_10_min=ten, minutes_to_90=limit, full_for_hours=round(full["worst"], 1), stores=round(float(b.cap.sum())))


def table_part(a):
    skin, i, room = a; k = (GOOD, BAD)[i]; b = Box(skin); rows = []
    if i == 0 and room == 25: print(f"{b.N/1e3:.0f} k cells of metal, surface that sees the room {1e4*b.A[b.out].sum():.0f} cm2, mean air side of the flow run {np.average(b.h[b.out], weights=b.A[b.out]):.2f} W/m2K at {b.dT_sim:.0f} K", flush=True)
    for B in (1.5, 2.0):
        r = settle(b, k, room, B); rows.append(dict(case=k["name"], room=room, light=B, **{q: round(float(r[q]), 3) for q in KEYS})); print(f"{k['name']:11s} room {room:.0f}, {B} W/cm2 for hours: {r['amps']:.2f} A, {2*r['el']:.1f} W electric, heat {2*(r['led']+r['lost']):.1f} W (air {r['conv']:.1f}, radiation {r['rad']:.1f}) | LED {r['chip']:.1f} / {r['worst']:.1f}, legs {r['legs']:.1f}, shelf {r['stat']:.1f}, probe {r['ntc']:.1f}, hood {r['hood']:.1f}, max {r['hood_max']:.1f} | balance {r['balance']:.4f}, {r['rounds']} rounds of about {b.its}", flush=True)
        if i == 0 and room == 25 and B == 1.5: np.savez_compressed(os.path.join(RES, "walls.npz"), pos=b.P.astype(np.float32), T=b.T[b.I].astype(np.float32))
    return rows


if __name__ == "__main__":
    job = sys.argv[1] if len(sys.argv) > 1 else "table"; skin = next((a for a in sys.argv[2:] if a.startswith("skin")), "skin_room_box_coarse")
    if job == "table":                                                      # one process per case and room
        from concurrent.futures import ProcessPoolExecutor
        with ProcessPoolExecutor(4) as ex: rows = sum(ex.map(table_part, [(skin, i, room) for i in (0, 1) for room in (25.0, 35.0)]), [])
        json.dump(rows, open(os.path.join(RES, "heat_table.json"), "w"), indent=1)
    if job == "grid":
        out = {}
        for hx, h in ((3.0, 1.5), (2.0, 1.0)): b = Box(skin, hx, h); r = settle(b, GOOD, 35.0); out[f"{hx:g} x {h:g}"] = dict(cells=b.N, chip=round(r["chip"], 2), worst=round(r["worst"], 2), hood=round(r["hood"], 2), balance=round(r["balance"], 4)); print(hx, h, out[f"{hx:g} x {h:g}"], flush=True)
        json.dump(out, open(os.path.join(RES, "grid_check.json"), "w"), indent=1)
    if job == "skin":
        b = Box(skin); r = settle(b, GOOD, 25.0); m = (b.out | b.porch | ((b.nrm[:, 2] < 0) & (b.P[:, 2] < 33))) & (b.P[:, 0] < G.SP_X1 + .3); p, n, e, T = b.P[m], b.nrm[m], b.ext[m], b.T[b.I[m]]; ax = np.abs(n).argmax(1); q = np.zeros((len(p), 4, 3))
        for a in range(3):
            i = ax == a; u, v = [k for k in range(3) if k != a]; U, V = np.zeros((i.sum(), 3)), np.zeros((i.sum(), 3)); U[:, u], V[:, v] = e[i, u] / 2, e[i, v] / 2; c = p[i]; q[i] = np.stack([c - U - V, c + U - V, c + U + V, c - U + V], 1)
        H_ = r["F"]; k = int(np.argmin(np.abs(b.c[2] - (G.HOOD_ZI + 2)))); j = int(np.argmin(np.abs(b.c[1] - (G.HOOD_Y + 2)))); i = int(np.argmin(np.abs(b.c[0] - 3))); np.savez_compressed(os.path.join(RES, "heat_map.npz"), gx=b.g[0], gy=b.g[1], gz=b.g[2], roof=H_[:, :, k].astype(np.float32), side=H_[:, j].astype(np.float32), cut=H_[i].astype(np.float32))
        np.savez_compressed(os.path.join(here, "..", "build", "heat_skin.npz"), v=q.reshape(-1, 3).astype(np.float32), f=np.arange(4 * len(q)).reshape(-1, 4), T=T.astype(np.float32), lo=np.floor(np.quantile(T, .02)), hi=np.ceil(np.quantile(T, .995))); print(f"{len(q)} faces, {T.min():.1f} to {T.max():.1f} C, LED {r['chip']:.1f}")
    if job == "time":
        from concurrent.futures import ProcessPoolExecutor
        with ProcessPoolExecutor(4) as ex: out = dict(ex.map(time_part, [(skin, i, room) for i in (0, 1) for room in (25.0, 35.0)]))
        json.dump(out, open(os.path.join(RES, "warmup.json"), "w"))
