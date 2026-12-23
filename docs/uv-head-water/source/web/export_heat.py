"""Heat of one bar of the water-cooled head, version 2, for the KinoCam viewer.    python web/export_heat.py OUT_DIR
Runs the heat calculation of the design (thermal/watercool.py for the carrier, thermal/drawer.py for the glass) at the standard setting: 8 LEDs, 1.5 W/cm2 in the middle of the line, 25 C room,
1.5 l/min. Writes heat.json and heat.bin. The page scales them: everything above the water grows with the heat; the water follows the small cooling unit, which also carries its pump and,
if wanted, the NIR lamp. Simulated or pessimistic (safe case)."""
import json, math, os, sys, time, numpy as np
from scipy.interpolate import RegularGridInterpolator
from scipy.ndimage import distance_transform_edt
here = os.path.dirname(os.path.abspath(__file__)); sys.path[:0] = [os.path.join(here, "..", d) for d in ("cad", "thermal", "optics", "sim")]
import geom as G, drawer
from shapely.geometry import Polygon, Point
from shapely import contains_xy
ROOM, N, LEVEL, R_JS, R_BOARD, PAD = 25.0, 8, 1.5, 3.9, 1.7, .4          # the page adds LED and pad with these values (bar/js/uvhead_heat.js), so "board" is what is left below them


def fill(a, inside):                                                     # carry every value outwards, so the page can interpolate up to the edge
    i = distance_transform_edt(~inside, return_distances=False, return_indices=True); return a[tuple(i)]


def pack(a):                                                             # one byte per value
    lo, hi = float(a.min()), float(a.max()); return np.round((a - lo) / max(hi - lo, 1e-9) * 255).astype(np.uint8), [round(lo, 3), round(max(hi, lo + .001), 3)]


def grid(c, a, x, y, z):                                                 # values on the even grid of the page
    f = RegularGridInterpolator(c, a, bounds_error=False, fill_value=None); X, Y, Z = np.meshgrid(*(np.clip(q, p[0], p[-1]) for q, p in zip((x, y, z), c)), indexing="ij"); return f((X, Y, Z))


def glass_part(r, leg):
    """Rails, rod, filter and lens of one drawer: rises above the leg of the carrier in K at the standard heat."""
    d = drawer.solve(ROOM, leg, 1, .75, r["amps"], r["chip"]); U, W, D = d["U"], d["W"], d["T"] - leg; uu, ww = np.meshgrid(U, W, indexing="ij"); ins = lambda p: contains_xy(p, uu.ravel(), ww.ravel()).reshape(uu.shape); vx = G.LENS_W0 + G.LENS_CT; f1 = G.LENS_W0 - .1
    lens = Polygon([(0, G.LENS_W0), (6.25, G.LENS_W0)] + [(u, vx - G.LENS_R + math.sqrt(G.LENS_R ** 2 - u * u)) for u in np.linspace(6.25, 0, 40)]); parts = [ins(Polygon(G.RAIL)), ins(Point(0, G.ROD_W).buffer(5, 64)), (uu < 6) & (ww > f1 - 2) & (ww < f1), ins(lens)]; parts[3] &= ~parts[0]; ch, rng = [], []
    for m in parts: a = fill(D, m); k = 3; a = a[:a.shape[0] // k * k, :a.shape[1] // k * k].reshape(a.shape[0] // k, k, a.shape[1] // k, k).mean((1, 3)); q, w = pack(a); ch.append(q); rng.append(w)
    glass = np.stack(ch, -1).transpose(1, 0, 2); top = lambda m: round(float(D[m].max()), 3)
    return glass, dict(filter=round(d["P_filter"], 3), rails=round(d["P_rails"], 3)), dict(rails=round(float(D[parts[0]].mean()), 3), rod=top(parts[1]), filter=top(parts[2]), filterEdge=round(d["filter_edge"] - leg, 3), lens=top(parts[3])), dict(shape=list(glass.shape), u0=0, w0=round(float(W[0] - .05), 3), d=.3, range=rng)


man = {m["name"]: m["mass_g"] / 1e3 for m in json.load(open(os.path.join(here, "..", "build", "manifest.json")))}; kg = lambda *k: sum(man[x + "_P"] for x in k)
def stores(sink, carrier): return dict(sink=round(sink, 1), carrier=round(carrier, 1), board=round(kg("pcb") * 385, 1), rails=round(kg("rail_a", "rail_b", "mirror_front", "mirror_rear") * 896, 1), rod=round(kg("rod") * 740, 2), filter=round(kg("filter") * 800, 2), lens=round(kg("lens_a", "lens_b") * 858, 2))
def above(r, base): return dict(board=round(r["chip"] - r["led"] / N * (R_JS + R_BOARD) - PAD - base, 3), leg=round(r["legs"] - base, 3), carrier=round(r["carrier"] - base, 3), probe=round(r["ntc"] - base, 3), shelf=round(r["stat"] - base, 3))


def store(out, meta, body, glass):
    raw = body.tobytes() + glass.tobytes(); os.makedirs(out, exist_ok=True); open(os.path.join(out, "heat.bin"), "wb").write(raw); json.dump(meta, open(os.path.join(out, "heat.json"), "w"), indent=1); print(json.dumps({k: v for k, v in meta.items() if k not in ("glass",)})); print("body", body.shape, "glass", glass.shape, len(raw), "bytes")


FLOWS = [0.3, 0.45, 0.65, 0.84, 1.1, 1.5, 2.0]
SINK_J = 1200.0                                                         # J/K per bar: water and radiator. The page has seven masses only. With this value its warm-up is about that of the design calculation (6.3 and 16.2 minutes to 95 %)


def smooth(t):
    """Below 1 l/min the film comes from the textbook, above from the flow simulation. The step between them is drawn as a straight line."""
    i, j, k = (FLOWS.index(q) for q in (.84, 1.1, 1.5))
    for v in t.values(): v[j] = round(v[i] + (v[k] - v[i]) * (1.1 - .84) / (1.5 - .84), 3)
    return t


def main(out):
    import watercool as H, circuit as C
    from concurrent.futures import ThreadPoolExecutor
    def one(a): q, k = a; b = H.Bar(); r = H.settle(b, dict(k, flow=q, film="laminar" if q < 1 else k["film"]), ROOM, LEVEL, second=True); r["carrier"] = float(np.nanmean(r["T"])); r["bar"] = b; return r
    jobs = [(q, k) for k in (H.GOOD, H.BAD) for q in FLOWS]
    with ThreadPoolExecutor(5) as ex: R = list(ex.map(one, jobs))
    r = R[FLOWS.index(1.5)]; b = r["bar"]; S = r["inlet"] - ROOM; T = np.nan_to_num(r["T"]) - r["inlet"]; dx, dy, dz = 4, 1, 1; n = (30, 34, 55); x0, y0, z0 = -60.0, 5.0, 23.0; x, y, z = (o + d * (np.arange(q) + .5) for o, d, q in zip((x0, y0, z0), (dx, dy, dz), n))
    c0, r0 = pack(grid((b.X, b.Y, b.Z), fill(T, b.on), x, y, z)); body = np.stack([c0, np.zeros_like(c0)], -1).transpose(2, 1, 0, 3); glass, heat, top, gm = glass_part(r, r["legs"]); a = above(r, r["inlet"]); half = len(FLOWS); tab = lambda L: {k: [above(q, q["inlet"])[k] for q in L] for k in a}
    meta = dict(amp=round(r["amps"], 4), room=ROOM, n=N, level=LEVEL, heat=dict(led=round(r["led"], 3), lost=round(r["lost"], 3), **heat), sink=round(S, 3), board=a["board"], carrier=a["carrier"], leg=a["leg"], **top, J=stores(SINK_J, kg("carrier") * 896),
                water=dict(q0=1.5, qNir=0.84, worse=round(H.BAD["flow"] / H.GOOD["flow"], 3), q=FLOWS, unit=C.UNIT, unitWorst=C.UNIT_BAD, pump=C.PUMP_W, nir=C.NIR_W, sim=smooth(tab(R[:half])), safe=tab(R[half:])),
                body=dict(shape=list(body.shape), x0=x0, y0=y0, z0=z0, dx=dx, dy=dy, dz=dz, full=True, range=[r0, [0.0, .001]]), glass=gm)
    store(out, meta, body, glass); print(f"1.5 l/min: chip {r['chip']:.1f} / {r['worst']:.1f}, water {r['inlet']:.1f}, wall {r['wall']:.1f}")


if __name__ == "__main__": main(sys.argv[1])
