"""The two air boxes of rev B: pressure loss without the mat, and how evenly the air passes the mat.
    python sim/boxes.py in|out MAT      MAT = pressure loss of the filter mat in Pa at 1 m/s (0 = no mat), at 15 m3/h
in : air from the room -> grille side open -> mat -> plenum -> fan opening, 38 mm.    out: tube end -> plenum -> mat -> room
The slots of the grille are not resolved, their loss is added by hand (system.py). Coordinates: x into the box, y across, z up from the lower edge of the box."""
import json, math, os, sys, time
import numpy as np
from flowgpu import *
import lam4
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "cad")); import geom as G
RES = os.path.join(os.path.dirname(os.path.abspath(__file__)), "results"); RHO, NU, Q = 1.15, 1.6e-5, 15 / 3600.0


def run(kind, mat):
    t0 = time.time(); h = 0.75; W, H, L = G.BOX_W - 2 * G.BOX_WALL, G.BOX_H - 2 * G.BOX_WALL, G.BOX_P + G.BOX_L                  # 36 x 56 x 32
    far = [0.0]; d = h
    while far[-1] < 60: d *= 1.12; far.append(far[-1] + d)
    x = np.r_[np.linspace(0, L, int(round(L / h)) + 1), L + np.array(far[1:])]; y0 = np.linspace(-W / 2, W / 2, 48 + 1); z0 = np.linspace(0, H, 16 * int(round(H / h / 16)) + 1)
    side = lambda v: np.r_[v[0] - np.array(far[1:])[::-1], v, v[-1] + np.array(far[1:])]
    def even(v, k):
        v = list(v)
        while (len(v) - 1) % k: e = np.diff(v); i = int(e.argmax()); v.insert(i + 1, .5 * (v[i] + v[i + 1]))
        return np.array(v)
    x, y, z = even(x, 16), even(side(y0), 16), even(side(z0), 16); b = lambda v: np.r_[2 * v[0] - v[1], v, 2 * v[-1] - v[-2]]; x, y, z = b(x), b(y), b(z); xc, yc, zc = (0.5 * (v[1:] + v[:-1]) for v in (x, y, z))
    C = np.full((len(xc), len(yc), len(zc)), OPEN); C[1:-1, 1:-1, 1:-1] = FLUID; box = (xc < L)[:, None, None] & ~((np.abs(yc) < W / 2)[:, None] & (zc > 0) & (zc < H))[None]; C[np.broadcast_to(box, C.shape)] = SOLID; C[0] = SOLID
    f = Flow(x * 1e-3, y * 1e-3, z * 1e-3, C, nu=NU); f.heat = False
    zf = G.TUBE_ZC - G.BOX_Z0 - G.BOX_WALL; yy, zz = np.meshgrid(yc, zc - zf, indexing="ij"); dA = np.diff(y)[:, None] * np.diff(z)[None] * 1e-6
    port = (np.hypot(yy, zz) < 19) & (np.abs(yy) < W / 2) if kind == "in" else (~lam4.metal(yy + 20, zz) & (np.abs(yy) < 17) & (np.abs(zz) < 17)); A = dA[port].sum(); v = Q / A * (-1 if kind == "in" else 1)
    U = np.zeros(f.N[0]); U[1][port] = v; f.set_u(0, U)
    if mat > 0: D = np.zeros(C.shape, np.float32); m = (xc > L - G.MAT_T) & (xc < L); D[m] = mat / (RHO * G.MAT_T * 1e-3); D[C != FLUID] = 0; f.drag = wp.array(D, dtype=F, device=f.dev)
    acc, k = None, 0
    while f.t < 0.10:
        f.step(cfl=0.45, tol=2e-3)
        if f.t > 0.05 and f.count % 10 == 0: s = [u.numpy() for u in f.U] + [f.P.numpy()]; acc = s if acc is None else [p + q for p, q in zip(acc, s)]; k += 1
    U, V, Wz, P = (a / k for a in acc); i = int(np.argmin(np.abs(x - (L - G.MAT_T / 2)))); inn = (np.abs(yy) < W / 2) & (zc > 0) & (zc < H); face = np.abs(U[i][inn]); w = dA[inn]; mean = (face * w).sum() / w.sum()
    p = (P[1][port] * dA[port]).sum() / A * RHO; loss = -p if kind == "in" else p; dyn = 0.5 * RHO * v * v
    pm = mat * mean if mat > 0 else 0.0; s = np.sqrt(((face - mean) ** 2 * w).sum() / w.sum()) / mean
    out = dict(kind=kind, mat_Pa_at_1ms=mat, flow_m3h=15.0, face_speed=round(float(mean), 3), spread_percent=round(100 * float(s), 1), top_speed=round(float(face.max()), 2), static_Pa=round(float(loss), 2), dynamic_Pa=round(float(dyn), 2), mat_Pa=round(float(pm), 2), box_Pa=round(float(loss - pm), 2), cells=int(np.prod(C.shape)), seconds=round(time.time() - t0, 1))
    json.dump(out, open(os.path.join(RES, f"box_{kind}_{mat:g}.json"), "w"), indent=1); uc = lambda a, ax: 0.5 * (np.take(a, range(0, a.shape[ax] - 1), ax) + np.take(a, range(1, a.shape[ax]), ax)); j = int(np.argmin(np.abs(yc)))
    np.savez_compressed(os.path.join(RES, f"box_{kind}_{mat:g}.npz"), u=uc(U, 0)[:, j].astype(np.float32), w=uc(Wz, 2)[:, j].astype(np.float32), solid=C[:, j] == SOLID, x=x, z=z, face=np.where(inn, U[i], np.nan).astype(np.float32), y=y)
    print(f"{kind:3s} box, mat {mat:g} Pa at 1 m/s: mean speed through the mat {mean:.2f} m/s, spread {100*s:.0f} %, highest {face.max():.2f}; loss without mat {out['box_Pa']:.1f} Pa, mat {pm:.1f} Pa   ({time.time()-t0:.0f} s)")


if __name__ == "__main__": run(sys.argv[1], float(sys.argv[2]))
