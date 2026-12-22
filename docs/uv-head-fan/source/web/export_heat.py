"""Heat of one bar of rev B for the KinoCam viewer.    python export_heat.py OUT_DIR
Runs the two heat calculations of the design (thermal/revb.py for carrier and tube, thermal/drawer.py for the glass) at the standard setting:
8 LEDs, 1.1 A, 25 C room, 16 m3/h of air per bar. Writes heat.json and heat.bin. The page scales them: everything above the mean temperature of the
tube grows with the heat; the tube itself follows the thermal resistance for the chosen air flow, simulated or as poor as the data sheet (safe case)."""
import json, math, os, sys, time, numpy as np
from concurrent.futures import ThreadPoolExecutor
from scipy.ndimage import distance_transform_edt
here = os.path.dirname(os.path.abspath(__file__)); sys.path[:0] = [os.path.join(here, "..", d) for d in ("cad", "thermal", "optics", "sim")]
import geom as G, revb as H, drawer
from shapely.geometry import Polygon, Point
from shapely import contains_xy
AMP, ROOM, N, Q0, FLOWS = 1.1, 25.0, 8, 16.0, [7.0, 9.0, 11.0, 13.0, 16.0, 20.0, 25.0]


def fill(a, inside):                                                     # carry every value outwards, so the page can interpolate up to the edge
    i = distance_transform_edt(~inside, return_distances=False, return_indices=True); return a[tuple(i)]


def pack(a):                                                             # one byte per value
    lo, hi = float(a.min()), float(a.max()); return np.round((a - lo) / max(hi - lo, 1e-9) * 255).astype(np.uint8), [round(lo, 3), round(hi, 3)]


def main(out):
    t0 = time.time(); os.makedirs(out, exist_ok=True); scale = H.sheet_scale()
    def run(a):                                                          # one air flow, one case: rises above the room in K at the standard heat
        q, safe = a; B = H.Bar(r_pad=H.R_BAD if safe else H.R_PAD); r = H.settle(B, q, amp=AMP, Tamb=ROOM, scale=scale if safe else 1.0); car = B.M == 1; r["carrier"] = float(r["T"][car].mean()); r["bar"] = B; return r
    jobs = [(q, s) for s in (False, True) for q in FLOWS]
    with ThreadPoolExecutor(4) as ex: R = dict(zip(jobs, ex.map(run, jobs)))
    r = R[(Q0, False)]; B = r["bar"]; P = r["led"] + r["lost"]; S = r["tube"]; T = np.nan_to_num(r["T"]) - S; car, tub = B.M == 1, B.M == 2
    f = [fill(T, m) for m in (car, tub)]; n = [T.shape[0] // 2 * 2, T.shape[1] // 2 * 2, T.shape[2] // 2 * 2]            # 4 x 2 x 2 mm is enough for the page
    c = [a[:n[0], :n[1], :n[2]].reshape(n[0] // 2, 2, n[1] // 2, 2, n[2] // 2, 2).mean((1, 3, 5)) for a in f]; b0, r0 = pack(c[0]); b1, r1 = pack(c[1]); body = np.stack([b0, b1], -1).transpose(2, 1, 0, 3)     # z, y, x, channel
    leg = ROOM + r["legs"]; d = drawer.solve(ROOM, leg, 1, .75, AMP, r["chip"]); U, W, D = d["U"], d["W"], d["T"] - leg
    uu, ww = np.meshgrid(U, W, indexing="ij"); ins = lambda p: contains_xy(p, uu.ravel(), ww.ravel()).reshape(uu.shape); vx = G.LENS_W0 + G.LENS_CT
    lens = Polygon([(0, G.LENS_W0), (6.25, G.LENS_W0)] + [(u, vx - G.LENS_R + math.sqrt(G.LENS_R ** 2 - u * u)) for u in np.linspace(6.25, 0, 40)]); f1 = G.LENS_W0 - .1
    parts = [ins(Polygon(G.RAIL)), ins(Point(0, G.ROD_W).buffer(5, 64)), (uu < 6) & (ww > f1 - 2) & (ww < f1), ins(lens)]; parts[3] &= ~parts[0]; ch, rng = [], []
    for m in parts: a = fill(D, m); k = 3; a = a[:a.shape[0] // k * k, :a.shape[1] // k * k].reshape(a.shape[0] // k, k, a.shape[1] // k, k).mean((1, 3)); q, w = pack(a); ch.append(q); rng.append(w)
    glass = np.stack(ch, -1).transpose(1, 0, 2); mean = lambda m: float(D[m].mean())
    man = {m["name"]: m for m in json.load(open(os.path.join(here, "..", "build", "manifest.json")))}; g = lambda *k: sum(man[x + "_P"]["mass_g"] for x in k) / 1e3
    def table(safe):                                                     # K per W of heat for the tube, and K at the standard heat for what sits above it
        L = [R[(q, safe)] for q in FLOWS]; heat = [x["led"] + x["lost"] for x in L]; k = P if not safe else None
        return dict(R=[round(x["tube"] / h, 4) for x, h in zip(L, heat)], air=[round(x["air_out"] / h, 4) for x, h in zip(L, heat)], **{a: [round((x[b] - x["tube"]) * P / h, 3) for x, h in zip(L, heat)] for a, b in (("board", "seat_max"), ("carrier", "carrier"), ("leg", "legs"), ("probe", "flange"))})
    meta = dict(amp=AMP, room=ROOM, n=N, heat=dict(led=round(r["led"], 3), lost=round(r["lost"], 3), filter=round(d["P_filter"], 3), rails=round(d["P_rails"], 3)), sink=round(S, 3), board=round(r["seat_max"] - S, 3), carrier=round(r["carrier"] - S, 3), leg=round(r["legs"] - S, 3),
                rails=round(mean(parts[0]), 3), rod=round(float(D[parts[1]].max()), 3), filter=round(float(D[parts[2]].max()), 3), filterEdge=round(d["filter_edge"] - leg, 3), lens=round(float(D[parts[3]].max()), 3),
                J=dict(sink=round(g("sink") * 900, 1), carrier=round(g("carrier") * 896, 1), board=round(g("pcb") * 385, 1), rails=round(g("rail_a", "rail_b", "mirror_front", "mirror_rear") * 896, 1), rod=round(g("rod") * 740, 2), filter=round(g("filter") * 800, 2), lens=round(g("lens_a", "lens_b") * 858, 2)),
                fan=dict(q0=Q0, q=FLOWS, sim=table(False), safe=table(True)),
                body=dict(shape=list(body.shape), x0=round(float(B.X[0] - B.hx / 2), 3), y0=round(float(B.Y[0] - .5), 3), z0=round(float(B.Z[0] - .5), 3), dx=4, dy=2, dz=2, full=True, range=[r0, r1]),
                glass=dict(shape=list(glass.shape), u0=0, w0=round(float(W[0] - .05), 3), d=.3, range=rng))
    raw = body.tobytes() + glass.tobytes(); open(os.path.join(out, "heat.bin"), "wb").write(raw); json.dump(meta, open(os.path.join(out, "heat.json"), "w"), indent=1)
    print(json.dumps({k: meta[k] for k in ("heat", "sink", "board", "carrier", "leg", "rails", "rod", "filter", "filterEdge", "lens", "J", "fan")}))
    print("body", body.shape, "glass", glass.shape, len(raw), "bytes, ranges", r0, r1, rng, f";  chip {r['chip']:.1f} / {r['worst']:.1f}, safe {R[(Q0, True)]['chip']:.1f} / {R[(Q0, True)]['worst']:.1f}, filter {leg + meta['filter']:.1f}, {time.time() - t0:.0f} s")


if __name__ == "__main__": main(sys.argv[1])
