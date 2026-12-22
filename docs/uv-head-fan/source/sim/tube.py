"""Air and heat inside the finned tube LAM 4, metal at one temperature. One quarter of the section, 150 mm long: shorter tubes are read from the same run.
    python sim/tube.py run FLOW_M3H [CELL_MM]      one air flow, writes results/tube_FLOW_CELL.json
    python sim/tube.py table                       pressure loss, thermal resistance and comparison with the Fischer data sheet
The fan sits directly on the tube: air enters through the ring between hub and blade tips (radius 11 to 19 mm), 3 mm in front of the fins."""
import glob, json, math, os, sys, time
import numpy as np
import lam4

here = os.path.dirname(os.path.abspath(__file__)); RES = os.path.join(here, "results"); os.makedirs(RES, exist_ok=True)
RHO, CP, NU, K = 1.127, 1007.0, 1.70e-5, 0.0271                                  # air at 40 C, the mean of air and fins
AL = K / (RHO * CP); GAP, TAIL, LMAX = 3.0, 12.0, 150.0


def run(Q, cell=0.25):
    from flowgpu import Flow, FLUID, SOLID, OPEN, SLIP, INSULATED
    t0 = time.time(); n = int(round(20 / cell)); n -= n % 8; c = 20.0 / n
    e = np.linspace(0, 20, n + 1); mid = 0.5 * (e[1:] + e[:-1]); a, b = np.meshgrid(mid, mid, indexing="ij"); M = lam4.metal(a, b - 20.0 + 0.0)      # quarter: a 0..20, b -20..0
    # along the tube: fine at the entry, 1.25 mm later
    xs = [0.0]; h = 0.5
    while xs[-1] < GAP + LMAX + TAIL - 1e-6: xs.append(xs[-1] + h); h = min(1.25, h * 1.04) if xs[-1] > GAP + 2 else 0.5
    xs = np.array(xs) * (GAP + LMAX + TAIL) / xs[-1]
    while (len(xs) - 1) % 16: i = int(np.diff(xs).argmax()); xs = np.insert(xs, i + 1, 0.5 * (xs[i] + xs[i + 1]))
    x = np.r_[-0.5, xs, xs[-1] + 1.0]; y = np.r_[-c, e, 20 + c]; xm = 0.5 * (x[1:] + x[:-1]); N = (len(x) - 1, n + 2, n + 2)
    C = np.full(N, SOLID); inner = ~((a < 3) | (b < 3)); C[1:-1, 1:-1, 1:-1] = np.where(inner, FLUID, SOLID)[None]
    fins = (xm > GAP) & (xm < GAP + LMAX); C[np.ix_(fins, range(1, n + 1), range(1, n + 1))] = np.where(M, SOLID, FLUID)[None]
    tail = xm > GAP + LMAX; tail[-1] = False; C[np.ix_(tail, range(1, n + 1), range(1, n + 1))] = FLUID
    C[:, -1, 1:] = SLIP; C[:, 1:, -1] = SLIP; C[tail, 0, :] = SLIP; C[tail, :, 0] = SLIP; C[-1, 1:-1, 1:-1] = OPEN
    f = Flow(x * 1e-3, y * 1e-3, y * 1e-3, C, nu=NU, al=AL, T0=0.0); f.heat = True
    r = np.hypot(20 - a, 20 - b); ring = inner & (r > 11) & (r < 19); A = ring.sum() * (c * 1e-3) ** 2; q4 = Q / 3600 / 4; u0 = q4 / A
    U = np.zeros(f.N[0]); U[1, 1:-1, 1:-1] = np.where(ring, u0, 0.0); f.set_u(0, U)
    T = np.zeros(N); T[C == SOLID] = INSULATED; T[np.ix_(fins, range(n + 2), range(n + 2))] = np.where(C[fins] == SOLID, 1.0, 0.0); T[0] = 0.0; T[0][~np.pad(ring, 1)] = INSULATED; f.T.assign(T.astype(np.float32))
    um = q4 / ((inner & ~M).sum() * (c * 1e-3) ** 2); tf = 1e-3 * (GAP + LMAX + TAIL) / um; acc = None; k = 0; tot = 3.6 * tf
    while f.t < tot:
        f.step(cfl=0.45, tol=2e-3)
        if f.t > 2.4 * tf and f.count % 20 == 0:                                 # mean over the last third of the time
            s = [f.U[0].numpy(), f.P.numpy(), f.T.numpy()]; acc = s if acc is None else [p + q for p, q in zip(acc, s)]; k += 1
    U, P, T = (v / k for v in acc); I = slice(1, -1); dA = (c * 1e-3) ** 2; fl = C[I, I, I] == FLUID
    uc = 0.5 * (U[1:-2, I, I] + U[2:-1, I, I]); H = RHO * CP * np.where(U[1:-1, I, I] > 0, U[1:-1, I, I] * T[:-1, I, I] * (C[:-1, I, I] != SOLID), U[1:-1, I, I] * T[1:, I, I]).sum((1, 2)) * dA * 4        # W per K carried through each plane
    X = x[1:-1] - GAP; p = np.array([(P[i + 1, I, I][fl[i]]).mean() for i in range(len(xm) - 2)]) * RHO; pin = (P[1, I, I] * ring).sum() / ring.sum() * RHO
    ps = np.array([(P[i + 1, I, I] * uc[i] * fl[i]).sum() / (uc[i] * fl[i]).sum() for i in range(len(xm) - 2)]) * RHO
    L = [50, 75, 100, 125, 150]; G = [float(np.interp(v, X, H)) for v in L]; out = p[(xm[1:-1] > GAP + LMAX - 4) & (xm[1:-1] < GAP + LMAX)].mean()
    dp = [float(pin - np.interp(v - 1.5, xm[1:-1] - GAP, p) + out) for v in L]      # shorter tube: same entry, same exit
    d = dict(flow_m3h=Q, cell_mm=round(c, 4), cells=int(np.prod(N)), steps=f.count, seconds=round(time.time() - t0, 1), mean_speed=round(um, 3), top_speed=round(float(uc.max()), 2), length=L, G_WK=[round(v, 4) for v in G], dp_Pa=[round(v, 2) for v in dp],
             x_mm=[round(float(v), 2) for v in X], heat_WK=[round(float(v), 5) for v in H], p_Pa=[round(float(v), 3) for v in p], balance=round(float(U[-2, I, I].sum() * dA / q4), 5), averaged=k)
    json.dump(d, open(os.path.join(RES, f"tube_{Q:g}_{c:.3f}.json"), "w")); i = int(np.argmin(np.abs(xm - GAP - 60)))
    np.savez_compressed(os.path.join(RES, f"tube_{Q:g}_{c:.3f}.npz"), u=uc[i - 1].astype(np.float32), T=T[i, I, I].astype(np.float32), metal=M, edges=e, uy=uc[:, :, -1].astype(np.float32), Ty=T[I, I, -2].astype(np.float32), Cy=C[I, I, -2].astype(np.uint8), x=x[1:-1] - GAP)
    print(f"{Q:g} m3/h, cells {c:.3f} mm ({np.prod(N)/1e6:.2f} M), {f.count} steps, {time.time()-t0:.0f} s: 100 mm tube {G[2]:.3f} W/K = {1/G[2]:.3f} K/W, {dp[2]:.1f} Pa; 150 mm {1/G[4]:.3f} K/W, {dp[4]:.1f} Pa; outflow/inflow {d['balance']}")


def curves():
    """Pressure loss and conductance against the flow, from the runs with the standard cell size."""
    R = sorted((json.load(open(p)) for p in glob.glob(os.path.join(RES, "tube_*_0.250.json"))), key=lambda d: d["flow_m3h"]); q = np.array([d["flow_m3h"] for d in R])
    return q, np.array([d["dp_Pa"] for d in R]), np.array([d["G_WK"] for d in R]), R[0]["length"]


def interp(q, Y, Q):
    """Power law between the points: exact for pressure and heat transfer over a small range."""
    return np.exp(np.interp(np.log(Q), np.log(q), np.log(Y)))


def operate(fan, j, extra=lambda Q: 0.0):
    """Flow (m3/h) where the fan curve meets the pressure loss of tube length number j plus `extra` (filters, boxes)."""
    q, P, G, L = curves(); g = np.linspace(q[0] * 0.5, lam4.FANS[fan][0] * 0.999, 4000); need = np.array([interp(q, P[:, j], v) for v in g]) + np.array([extra(v) for v in g]); have = lam4.fan_pressure(fan, g)
    i = int(np.argmax(need > have)) if (need > have).any() else len(g) - 1; return float(g[i]), float(have[i]), float(interp(q, G[:, j], g[i]))


if __name__ == "__main__":
    if sys.argv[1] == "run": run(float(sys.argv[2]), float(sys.argv[3]) if len(sys.argv) > 3 else 0.25)
    else:
        q, P, G, L = curves(); print("section", lam4.section_data()); rows = []
        for i, v in enumerate(q): print(f"{v:5.1f} m3/h  " + "  ".join(f"{L[j]} mm: {1/G[i,j]:.3f} K/W {P[i,j]:6.1f} Pa" for j in range(5)))
        for fan, sheet in (("414 JHH", lam4.SHEET_24V), ("405", lam4.SHEET_5V)):
            for j, l in enumerate(L):
                Q, p, g = operate(fan, j); rows.append(dict(fan=fan, length=l, flow=round(Q, 2), pressure=round(p, 1), calculated=round(1 / g, 3), sheet=sheet[l], error_percent=round(100 * (1 / g / sheet[l] - 1), 1))); print(f"{fan:8s} {l:3d} mm: {Q:5.1f} m3/h at {p:5.1f} Pa, calculated {1/g:.3f} K/W, data sheet {sheet[l]:.2f} K/W, {100*(1/g/sheet[l]-1):+.0f} %")
        json.dump(rows, open(os.path.join(RES, "tube_vs_sheet.json"), "w"), indent=1)
