"""Air flow and LED temperature of the whole cooling path: grille, mat, box, fan, tube, box, mat, grille.   python sim/system.py
Tube and boxes come from the flow simulations. The filter mats are NOT chosen yet: they are given by their pressure loss at 1 m/s and varied.
Grilles: 67 % open, loss 1.5 times the dynamic pressure in the slots (hand value)."""
import json, os, sys
import numpy as np
here = os.path.dirname(os.path.abspath(__file__)); sys.path[:0] = [os.path.join(here, "..", "thermal"), os.path.join(here, "..", "cad")]
import lam4, tube, geom as G
RES = tube.RES; AREA = (G.BOX_W - 2 * G.BOX_WALL) * (G.BOX_H - 2 * G.BOX_WALL) * 1e-6; BOX_IN, BOX_OUT = 3.6, 0.0          # Pa at 15 m3/h (boxes.py; the outlet box gives 9 Pa back, not counted)


def loss(Q, mat_in, mat_out, L=100):
    v = Q / 3600 / AREA; q, P, g, l = tube.curves(); j = l.index(L)
    return dict(tube=float(tube.interp(q, P[:, j], Q)), boxes=(BOX_IN + BOX_OUT) * (Q / 15) ** 2, mats=(mat_in + mat_out) * v, grilles=2 * 1.5 * 0.5 * 1.15 * (v / 0.62) ** 2)


def point(fan, mat_in, mat_out, L=100, speed=1.0):
    """Flow (m3/h) and pressure (Pa) of the fan in the closed system. speed: fan speed relative to the rated one."""
    g = np.linspace(2, lam4.FANS[fan][0] * speed * .999, 3000); have = lam4.fan_pressure(fan, g / speed) * speed ** 2; need = np.array([sum(loss(v, mat_in, mat_out, L).values()) for v in g]); i = int(np.argmax(need > have)); return float(g[i]), float(have[i])


GEO = 1.401 / 1.435                                                       # rev B / rev A on the camera line, same chip temperature (optics/nominal.py)


def row(a):
    """One line of the table: fan and the two mats -> flow, pressure, LED temperatures in both rooms and both cases."""
    import revb as H
    fan, mi, mo = a; s = H.sheet_scale(); light = lambda c: (1 - .00282 * (c - 25)) / (1 - .00282 * (77.2 - 25)); Q, p = point(fan, mi, mo); r = dict(fan=fan, mat_in=mi, mat_out=mo, flow=round(Q, 1), pressure=round(p), **{k: round(v) for k, v in loss(Q, mi, mo).items()})
    for nm, B, k in (("sim", H.Bar(), 1.0), ("safe", H.Bar(r_pad=H.R_BAD), s)):
        for room in (25.0, 35.0): t = H.settle(B, Q, Tamb=room, scale=k); r[f"{nm}{room:.0f}"] = (round(t["chip"], 1), round(t["worst"], 1)); r[f"{nm}{room:.0f}_flange"] = round(room + t["flange"], 1)
    r["light"] = (round(100 * (GEO * light(r["sim25"][0]) - 1), 1), round(100 * (GEO * light(r["safe25"][0]) - 1), 1)); return r


def hose(L, far=15.0):
    """Option A8: L metres of hose, 38 mm inside, on the intake instead of mat and grille. far: Pa of the bigger filter at its end (at 16 m3/h). Hand values: 1.5 dynamic pressures at the 33 mm collar, friction 0.05 for a corrugated hose."""
    import math, revb as H
    v = lambda d, q: q / 3600 / (math.pi / 4 * d * d); q = np.linspace(2, 37, 3000); need = np.array([(lambda l: l["tube"] + l["boxes"] + l["mats"] + l["grilles"] / 2)(loss(k, 0, 20)) + 1.5 * .585 * v(.033, k) ** 2 + .05 * L / .038 * .585 * v(.038, k) ** 2 + far * k / 16 for k in q])
    i = int(np.argmax(need > lam4.fan_pressure("9WPA0424P3G001", q))); Q, s = float(q[i]), H.sheet_scale(); a, b = H.Bar(), H.Bar(r_pad=H.R_BAD); t = {f"{n}{r}": [round(z[k], 1) for k in ("chip", "worst")] for r in (25, 35) for n, z in (("sim", H.settle(a, Q, Tamb=float(r))), ("safe", H.settle(b, Q, Tamb=float(r), scale=s)))}
    return dict(length=L, flow=round(Q, 1), **t)


if __name__ == "__main__" and "hose" in sys.argv:
    from concurrent.futures import ProcessPoolExecutor
    with ProcessPoolExecutor(3) as ex: out = list(ex.map(hose, (1, 2, 4)))
    json.dump(out, open(os.path.join(RES, "hose.json"), "w"), indent=1); [print(r) for r in out]
elif __name__ == "__main__":
    from concurrent.futures import ProcessPoolExecutor
    print(f"mat area {AREA*1e4:.1f} cm2. Light on the camera line relative to rev A (chip 77.2 C): geometry alone {100*(GEO-1):+.1f} %")
    J = [(f, a, b) for f in ("9WPA0424H3001", "9WPA0424P3G001") for a, b in ((0, 0), (25, 15), (50, 20), (100, 20), (200, 20), (400, 20))]
    with ProcessPoolExecutor(6) as ex: rows = list(ex.map(row, J))
    for r in rows: print(f"{r['fan']:15s} mats {r['mat_in']:3d}/{r['mat_out']:2d} Pa: {r['flow']:4.1f} m3/h at {r['pressure']:3.0f} Pa (tube {r['tube']}, boxes {r['boxes']}, mats {r['mats']}, grilles {r['grilles']})  chip 25 C room: {r['sim25'][0]:.0f}/{r['sim25'][1]:.0f} C, safe case {r['safe25'][0]:.0f}/{r['safe25'][1]:.0f};  35 C room: {r['sim35'][0]:.0f}/{r['sim35'][1]:.0f}, safe {r['safe35'][0]:.0f}/{r['safe35'][1]:.0f}   light {r['light'][0]:+.1f} / {r['light'][1]:+.1f} %")
    json.dump(dict(area_cm2=AREA * 1e4, geometry=GEO, rows=rows), open(os.path.join(RES, "system.json"), "w"), indent=1)
