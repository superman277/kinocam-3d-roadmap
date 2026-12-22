"""Heat fields of one bar for the KinoCam viewer.    python export_heat.py OUT_DIR
Runs the two heat calculations of the design (thermal/head3d.py for carrier and heatsink, thermal/drawer.py for the glass) at the
standard setting: 8 LEDs, 1.1 A, 25 C room. The page scales them: everything above the mean fin temperature grows with the heat,
the mean fin temperature itself follows the convection formula in thermal/sink.py."""
import json, math, os, sys, time, numpy as np
from concurrent.futures import ThreadPoolExecutor
from scipy.ndimage import distance_transform_edt, zoom
here = os.path.dirname(os.path.abspath(__file__)); sys.path[:0] = [os.path.join(here, "..", d) for d in ("cad", "thermal", "optics")]
import geom as G, head3d, drawer
from shapely.geometry import Polygon, Point
from shapely import contains_xy
AMP, ROOM, N = 1.1, 25.0, 8


def power(a, n, chip=77.0):                                              # W per bar: electrical, UV out of the LEDs, heat in the LEDs, light lost inside the head
    el = a * (3.85 + .33 * (a - 1)); uv = 1.45 * a * (1 - .00282 * (chip - 25)); return n * el, n * uv, n * (el - uv), n * uv * .576


def fill(a, inside):                                                     # carry every value outwards, so the page can interpolate up to the edge
    i = distance_transform_edt(~inside, return_distances=False, return_indices=True); return a[tuple(i)]


def pack(a):                                                             # one byte per value
    lo, hi = float(a.min()), float(a.max()); return np.round((a - lo) / max(hi - lo, 1e-9) * 255).astype(np.uint8), [round(lo, 3), round(hi, 3)]


def main(out):
    t0 = time.time(); el, uv, led, lost = power(AMP, N)
    r = head3d.solve(H=.15, Tamb=ROOM, P_led=led, P_cart=lost)
    S, idx, on = r["T_sink"], r["idx"], r["idx"] >= 0
    T = np.zeros(idx.shape); T[on] = r["T"][idx[on]] - S; Y, Z = r["Y"], r["Z"]
    car = on & (Y[None, :, None] < 36); snk = on & (Y[None, :, None] > 36)
    x2 = slice(50, None); f = [fill(T[x2], m[x2]) for m in (car, snk)]    # half of the head, it is symmetric
    # 4 mm along x and z is enough for the page (the calculation itself uses 2 mm)
    c = [0.25 * (a[0::2, :, 0::2] + a[1::2, :, 0::2] + a[0::2, :, 1::2] + a[1::2, :, 1::2]) for a in f]
    b0, r0 = pack(c[0]); b1, r1 = pack(c[1]); body = np.stack([b0, b1], -1).transpose(2, 1, 0, 3)                       # z, y, x, channel
    leg = ROOM + r["T_legs"]
    d = drawer.solve(ROOM, leg, 1, .75, AMP); U, W, D = d["U"], d["W"], d["T"] - leg
    uu, ww = np.meshgrid(U, W, indexing="ij"); ins = lambda p: contains_xy(p, uu.ravel(), ww.ravel()).reshape(uu.shape)
    lens = Polygon([(0, G.LENS_W0), (6.25, G.LENS_W0)] + [(u, 27.75 - G.LENS_R + math.sqrt(G.LENS_R ** 2 - u * u)) for u in np.linspace(6.25, 0, 40)])
    f1 = G.LENS_W0 - .1; parts = [ins(Polygon(G.RAIL)), ins(Point(0, G.ROD_W).buffer(5, 64)), (uu < 6) & (ww > f1 - 2) & (ww < f1), ins(lens)]; parts[3] &= ~parts[0]
    ch, rng = [], []
    for m in parts:
        a = fill(D, m); k = 3; a = a[:a.shape[0] // k * k, :a.shape[1] // k * k].reshape(a.shape[0] // k, k, a.shape[1] // k, k).mean((1, 3)); q, w = pack(a); ch.append(q); rng.append(w)
    glass = np.stack(ch, -1).transpose(1, 0, 2)                                                                          # w, u, channel (rail, rod, filter, lens)
    mean = lambda m: float(D[m].mean())
    man = {m["name"]: m for m in json.load(open(os.path.join(here, "..", "build", "manifest.json")))}; g = lambda *k: sum(man[x + "_P"]["mass_g"] for x in k) / 1e3
    meta = dict(amp=AMP, room=ROOM, n=N, heat=dict(led=round(led, 3), lost=round(lost, 3), filter=round(d["P_filter"], 3), rails=round(d["P_rails"], 3)), sink=round(S, 3), board=round(r["T_board_max"] - S, 3), carrier=round(r["T_car"] - S, 3), leg=round(r["T_legs"] - S, 3),
                rails=round(mean(parts[0]), 3), rod=round(float(D[parts[1]].max()), 3), filter=round(float(D[parts[2]].max()), 3), filterEdge=round(d["filter_edge"] - leg, 3), lens=round(float(D[parts[3]].max()), 3),
                J=dict(sink=round(g("sink") * 896, 1), carrier=round(g("carrier") * 896, 1), board=round(g("pcb") * 385, 1), rails=round(g("rail_a", "rail_b", "mirror_front", "mirror_rear") * 896, 1), rod=round(g("rod") * 740, 2), filter=round(g("filter") * 800, 2), lens=round(g("lens_a", "lens_b") * 858, 2)),
                body=dict(shape=list(body.shape), x0=0, y0=0, z0=round(float(Z[0] - 1), 3), dx=4, dy=2, dz=4, range=[r0, r1]),
                glass=dict(shape=list(glass.shape), u0=0, w0=round(float(W[0] - .05), 3), d=.3, range=rng))
    raw = body.tobytes() + glass.tobytes(); open(os.path.join(out, "heat.bin"), "wb").write(raw); json.dump(meta, open(os.path.join(out, "heat.json"), "w"), indent=1)
    q1 = led / N; seat = ROOM + r["T_board_max"]
    print(json.dumps({k: meta[k] for k in ("heat", "sink", "board", "carrier", "leg", "rails", "rod", "filter", "filterEdge", "lens", "J")}))
    print("body", body.shape, "glass", glass.shape, len(raw), "bytes,", "range", r0, r1, rng)
    print(f"check: chip {seat + .4 + q1 * 5.6:.1f} typical / {seat + .4 + q1 * 7.4:.1f} worst, fins {ROOM + S:.1f}, rails {leg + meta['rails']:.1f}, filter {leg + meta['filter']:.1f} middle / {leg + meta['filterEdge']:.1f} edge, lens {leg + meta['lens']:.1f} C;  {time.time() - t0:.0f} s")


if __name__ == "__main__": main(sys.argv[1])
