"""Heat that the air takes from every piece of the surface of the head, from the mean fields of sim/room.py.   python sim/skin.py room_box_coarse [...]
Writes results/skin_NAME.npz: position, direction, area (m2), heat flow (W/m2) and heat transfer h (W/m2K, against the room air) of every cell face, used by thermal/box.py."""
import json, os, sys
import numpy as np
here = os.path.dirname(os.path.abspath(__file__)); RES = os.path.join(here, "results"); sys.path[:0] = [os.path.join(here, "..", "cad")]
import geom as G
ROOM, KAIR = 25.0, 2.42e-5 * 1.115 * 1007.0                                       # same air as in room.py
ZONES = ["roof", "sides", "sides over the plugs", "inside of the plug cover", "drawer side", "plug side", "camera opening", "underside and gaps"]


def skin(name):
    d = np.load(os.path.join(RES, name + ".npz")); e = [d[k].astype(float) for k in "xyz"]; c = [.5 * (v[1:] + v[:-1]) for v in e]; w = [np.diff(v) for v in e]; C, ids, T = d["C"], d["ids"], d["T"].astype(float); out = []
    for ax in range(3):
        for sg in (-1, 1):
            a, b = [slice(None)] * 3, [slice(None)] * 3; a[ax], b[ax] = (slice(1, None), slice(0, -1)) if sg < 0 else (slice(0, -1), slice(1, None)); m = (ids[tuple(a)] == 1) & (C[tuple(b)] == 0); k = np.argwhere(m); ka = k.copy(); kb = k.copy()
            if sg < 0: ka[:, ax] += 1
            else: kb[:, ax] += 1
            p = np.stack([c[i][ka[:, i]] for i in range(3)], 1); p[:, ax] = e[ax][ka[:, ax] + (sg > 0)]; A = np.prod([w[i][ka[:, i]] for i in range(3) if i != ax], axis=0) * 1e-6; Tw, Ta = T[tuple(ka.T)], T[tuple(kb.T)]; q = KAIR * (Tw - Ta) / (.5e-3 * w[ax][kb[:, ax]]); n = np.zeros((len(k), 3), np.int8); n[:, ax] = sg; out.append((p, n, A, q, Tw))
    p, n, A, q, Tw = (np.concatenate(v) for v in zip(*out)); X, Y, Z = p.T; ho, porch = G.HOOD_Y + G.HOOD_T, X < G.HOOD_XP; zone = np.full(len(p), 7)
    zone[(n[:, 2] > 0) & (Z > G.HOOD_TOP - .5)] = 0; zone[(np.abs(Y) > ho - .3) & (n[:, 1] != 0) & ~porch] = 1; zone[(np.abs(Y) > ho - .3) & (n[:, 1] != 0) & porch] = 2; zone[porch & (np.abs(Y) < ho - .3) & (n[:, 0] >= 0) & (Z < G.HOOD_TOP - 1)] = 3; zone[(X > 56) & (n[:, 0] > 0)] = 4; zone[(n[:, 0] < 0) & (X > -58) & (X < -57)] = 5
    zone[(X > G.LINER_X - 1) & (X < 53) & (np.abs(Y) < G.LINER_Y + .3) & (Z > 50) & (n[:, 2] == 0)] = 6; h = q / np.maximum(Tw - ROOM, 1.0)
    np.savez_compressed(os.path.join(RES, "skin_" + name + ".npz"), pos=p.astype(np.float32), n=n, A=A.astype(np.float32), q=q.astype(np.float32), h=h.astype(np.float32), T=Tw.astype(np.float32), zone=zone.astype(np.int8))
    r = {ZONES[i]: dict(area_cm2=round(1e4 * A[zone == i].sum(), 1), watts=round(float((q * A)[zone == i].sum()), 2), h=round(float((h * A)[zone == i].sum() / A[zone == i].sum()), 2)) for i in range(8) if (zone == i).any()}; r["all"] = dict(area_cm2=round(1e4 * A.sum(), 1), watts=round(float((q * A).sum()), 2)); return r


if __name__ == "__main__":
    for nm in sys.argv[1:]:
        r = skin(nm); json.dump(r, open(os.path.join(RES, "skin_" + nm + ".json"), "w"), indent=1); print(nm); [print(f"  {k:26s} {v['area_cm2']:6.1f} cm2  {v['watts']:6.2f} W" + (f"   h {v['h']:.2f} W/m2K" if "h" in v else "")) for k, v in r.items()]
