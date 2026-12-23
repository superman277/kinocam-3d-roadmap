"""Checks flowgpu.py against cases with a known answer.   python sim/verify.py duct | cavity | sink | draught | plate
duct   : square duct, laminar. Friction f Re = 56.91, peak / mean speed 2.096, Nusselt number at constant wall temperature 2.976 (Shah and London 1978)
cavity : square box, one side warm, one side cold, Ra = 1e6. Nusselt number 8.80 (de Vahl Davis 1983)
sink   : suction through a small square in a wall, air from all sides. Speed at distance r = Q / (2 pi r^2)
draught: air moves through a box that is open at both ends, without friction and without a drive. Incoming air has to start from rest, so u(t) = u0 / (1 + u0 t / 2L)
plate  : a thin hot plate, 75 mm high, stands upright in open air, 37 K warmer. Mean Nusselt number after Churchill and Chu 1975. Three cell sizes at the wall: those of the room model with refinement 1, 1.3 and 1.7"""
import json, math, os, sys, time
import numpy as np
from flowgpu import *

here = os.path.dirname(os.path.abspath(__file__)); RES = os.path.join(here, "results"); os.makedirs(RES, exist_ok=True)


def border(v):
    """Adds one border cell at each end."""
    v = np.asarray(v, float); return np.r_[2 * v[0] - v[1], v, 2 * v[-1] - v[-2]]


def report(name, rows, t0, extra=None):
    out = [dict(what=a, calculated=round(float(b), 4), known=c, error_percent=round(100 * (float(b) / c - 1), 2)) for a, b, c in rows]
    for r in out: print(f"{name:7s} {r['what']:46s} calculated {r['calculated']:9.4f}   known {r['known']:9.4f}   {r['error_percent']:+6.2f} %")
    json.dump(dict(case=name, rows=out, seconds=round(time.time() - t0, 1), **(extra or {})), open(os.path.join(RES, f"verify_{name}.json"), "w"), indent=1); print(f"{name}: {time.time() - t0:.0f} s")


def duct(n=32):
    t0 = time.time(); D, nu, Re = 0.01, 1.6e-5, 100.0; um = Re * nu / D; al = nu / 0.71
    x = border(np.linspace(0, 12 * D, 97)); y = border(np.linspace(0, D, n + 1)); z = y.copy()
    C = np.full((98, n + 2, n + 2), SOLID); C[1:-1, 1:-1, 1:-1] = FLUID; C[-1, 1:-1, 1:-1] = OPEN
    f = Flow(x, y, z, C, nu=nu, al=al, T0=1.0); f.heat = True
    U = np.zeros(f.N[0]); U[1, 1:-1, 1:-1] = um; f.set_u(0, U)                       # border cell at the inlet is a body that blows at speed um with temperature 1
    T = np.zeros(f.n); T[0] = 1.0; T[1:-1, 1:-1, 1:-1] = 1.0; T[-1] = 1.0; f.T.assign(T.astype(np.float32))
    while f.t < 3.0 * 12 * D / um: f.step(cfl=0.4, tol=1e-4)
    U, P, T = f.U[0].numpy()[:, 1:-1, 1:-1], f.P.numpy()[1:-1, 1:-1, 1:-1], f.T.numpy()[1:-1, 1:-1, 1:-1]; xc = 0.5 * (x[2:-1] + x[1:-2])
    a, b = 60, 88; dpdx = -(P[b].mean() - P[a].mean()) / (xc[b] - xc[a]); fre = dpdx * D / (0.5 * um * um) * Re
    ub = 0.5 * (U[1:-2] + U[2:-1]); Tb = (ub * T).sum((1, 2)) / ub.sum((1, 2)); h = -np.diff(np.log(Tb[[a, b]]))[0] / (xc[b] - xc[a]) * um * D * D / (4 * D) * D / al
    report("duct", [("friction factor times Reynolds number", fre, 56.91), ("peak speed / mean speed", U[85].max() / um, 2.096), ("Nusselt number, constant wall temperature", h, 2.976), ("mass balance, outflow / inflow", U[-2].mean() / um, 1.0)], t0, dict(cells=int(np.prod(f.n)), steps=f.count))


def cavity(n=64, Ra=1e6):
    t0 = time.time(); H, Pr, nu = 0.1, 0.71, 1.6e-5; al = nu / Pr; gb = Ra * nu * al / H ** 3
    s = np.linspace(0, 1, n + 1); g = H * (0.5 + 0.5 * np.tanh(1.2 * (2 * s - 1)) / math.tanh(1.2)); x = border(g); z = x.copy(); y = border(np.linspace(0, 0.4 * H, 5))
    C = np.full((n + 2, 6, n + 2), SOLID); C[1:-1, 1:-1, 1:-1] = FLUID; C[:, 0] = C[:, -1] = SLIP; C[1:-1, :, 0] = C[1:-1, :, -1] = SOLID
    f = Flow(x, y, z, C, nu=nu, al=al, gbeta=gb, T0=0.0)
    T = np.zeros(f.n); T[:, :, 0] = T[:, :, -1] = INSULATED; T[0], T[-1] = 0.5, -0.5; f.T.assign(T.astype(np.float32)); nus = []
    while f.t < 20.0:                                                         # the flow has settled after about 15 s
        f.step(cfl=0.45, tol=2e-3)
        if f.t > 17.0 and f.count % 50 == 0:
            T = f.T.numpy(); q = (0.5 - T[1, 1:-1, 1:-1]) / (0.5 * f.d[0][1]); nus.append(float((q * f.d[2][1:-1]).sum() / (q.shape[0])) )
    report("cavity", [("Nusselt number, warm wall", np.mean(nus), 8.80)], t0, dict(drift=round(nus[-1] - nus[0], 4), cells=int(np.prod(f.n)), steps=f.count, time_s=round(f.t, 1)))


def stretch(a, b, h, grow, far0, far1):
    """Cell borders: size h between a and b, then growing by the factor `grow` out to far0 and far1."""
    n = int(round((b - a) / h)); m = np.linspace(a, b, n + 1)
    def out(L):
        if L < 1e-9: return np.array([])
        s, d, r = 0.0, h, []
        while s < L: d *= grow; s += d; r.append(s)
        return np.array(r) * (L / s)
    return np.r_[a - out(a - far0)[::-1], m, b + out(far1 - b)]


def even(v, k=16):
    """Splits the largest cells until the number of cells is a multiple of k (needed by the multigrid)."""
    v = list(v)
    while (len(v) - 1) % k: d = np.diff(v); i = int(d.argmax()); v.insert(i + 1, 0.5 * (v[i] + v[i + 1]))
    return np.array(v)


def sink():
    t0 = time.time(); Q = 14 / 3600.0; h = 2.5e-3
    x = border(even(stretch(-0.05, 0.05, h, 1.12, -0.5, 0.5))); y = x.copy(); z = border(even(stretch(0.0, 0.06, h, 1.12, 0.0, 0.5)))
    n = (len(x) - 1, len(y) - 1, len(z) - 1); C = np.full(n, OPEN); C[1:-1, 1:-1, 1:-1] = FLUID; C[:, :, 0] = SOLID
    f = Flow(x, y, z, C); W = np.zeros(f.N[2]); xc, yc = 0.5 * (x[1:] + x[:-1]), 0.5 * (y[1:] + y[:-1]); m = (np.abs(xc)[:, None] < 0.02) & (np.abs(yc)[None] < 0.02)
    A = (np.diff(x)[:, None] * np.diff(y)[None])[m].sum(); W[:, :, 1][m] = -Q / A; f.set_u(2, W)
    while f.t < 1.2: f.step(cfl=0.45, tol=2e-3, dtmax=2e-3)
    U, V, W = (u.numpy() for u in f.U); zc = 0.5 * (z[1:] + z[:-1]); rows = []
    i0, j0 = int(np.argmin(np.abs(xc))), int(np.argmin(np.abs(yc)))
    for r in (0.10, 0.20, 0.30):
        k = int(np.argmin(np.abs(zc - r))); w = -0.5 * (W[i0, j0, k] + W[i0, j0, k + 1]); rows.append((f"speed {1e3*zc[k]:.0f} mm in front of the opening, mm/s", 1e3 * w, round(1e3 * Q / (2 * math.pi * zc[k] ** 2), 3)))
    report("sink", rows, t0, dict(cells=int(np.prod(f.n)), steps=f.count))


def draught():
    L, u0, n = 0.9, 0.5, 46; b = lambda v: border(np.asarray(v)); x, y = b(np.linspace(0, L, n + 1)), b(np.linspace(0, .16, 9)); C = np.full((n + 2, 10, 10), SLIP); C[1:-1, 1:-1, 1:-1] = FLUID; C[0, 1:-1, 1:-1] = C[-1, 1:-1, 1:-1] = OPEN
    f = Flow(x, y, y, C, nu=1.6e-5); f.heat = False; U = np.zeros(f.N[0]); U[1:-1, 1:-1, 1:-1] = u0; f.set_u(0, U); t0, rows = time.time(), []
    for t in (2.0, 5.0, 10.0):
        while f.t < t: f.step(cfl=.4, tol=1e-4, dtmax=min(5e-3, max(t - f.t, 1e-6)))
        c, k = float(f.U[0].numpy()[n // 2, 4, 4]), u0 / (1 + u0 * f.t / (2 * L)); rows.append((f"draught of 0.5 m/s after {t:.0f} s, m/s", c, k))
    report("draught", rows, t0, dict(cells=int(C.size), steps=f.count))


def plate():
    """Warm air that rises along an upright plate, the same air data as in room.py. Half model: mirror plane in the middle of the plate."""
    t0 = time.time(); nu, al, gb, H, dT = 1.72e-5, 2.42e-5, 9.81 / 316.0, .075, 37.0; Ra = gb * dT * H ** 3 / (nu * al); Pr = nu / al; known = .68 + .670 * Ra ** .25 / (1 + (.492 / Pr) ** (9 / 16)) ** (4 / 9); rows, cells = [], 0
    for h in (1.5e-3, 1.95e-3, 2.55e-3):
        t = 1.5e-3; x = border(even(np.r_[0.0, stretch(t, t + 8 * h, h, 1.14, t, .30)], 8)); y = border(np.linspace(0, .02, 5)); z = border(even(stretch(0, H, H / round(H / 3.5e-3), 1.14, -.12, .40), 8)); n = (len(x) - 1, len(y) - 1, len(z) - 1); C = np.full(n, FLUID); C[0] = C[:, 0] = C[:, -1] = SLIP; C[-1] = C[:, :, 0] = C[:, :, -1] = OPEN; C[0, :, 0] = C[0, :, -1] = SLIP; C[:, 0], C[:, -1] = SLIP, SLIP
        xc, zc = .5 * (x[1:] + x[:-1]), .5 * (z[1:] + z[:-1]); hot = (xc[:, None] > 0) & (xc[:, None] < t) & (zc[None] > 0) & (zc[None] < H); C[np.broadcast_to(hot[:, None], n)] = SOLID; T = np.zeros(n, np.float32); T[C == SOLID] = dT; f = Flow(x, y, z, C, nu=nu, al=al, gbeta=gb, T0=0.0); f.T.assign(T); q = []; k = int(np.argmax(xc > t)); r = (zc > 0) & (zc < H)
        while f.t < 5.0:
            f.step(cfl=.45, tol=2e-3, dtmax=4e-3)
            if f.t > 3.0 and f.count % 40 == 0: q.append(float((((dT - f.T.numpy()[k, 2, r]) / (.5 * f.d[0][k])) * f.d[2][r]).sum() / H / dT * H))
        rows.append((f"mean Nusselt number, cells of {1e3*h:.2f} mm at the wall", np.mean(q), round(known, 3))); cells = max(cells, int(np.prod(n)))
    report("plate", rows, t0, dict(cells=cells, Ra=round(Ra), h_textbook=round(known * al * 1.115 * 1007 / H, 2)))


if __name__ == "__main__": dict(duct=duct, cavity=cavity, sink=sink, draught=draught, plate=plate)[sys.argv[1]]()
