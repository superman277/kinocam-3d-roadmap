"""Grid check of the water-cooled head for the report: LED temperature with two cell sizes, heat balance, textbook value for rough flow. Writes results/grid_check.json.   python thermal/grid_check.py"""
import json, math, os, sys
here = os.path.dirname(os.path.abspath(__file__)); sys.path[:0] = [here, os.path.join(here, "..", "sim")]
import watercool as H, circuit as C, geom as G
f = C.fluid(28.0); D = G.BORE_D * 1e-3; Re = 3.0 / 6e4 / (math.pi / 4 * D) / f["nu"]; z = (0.79 * math.log(Re) - 1.64) ** -2 / 8; nu = z * (Re - 1000) * f["Pr"] / (1 + 12.7 * math.sqrt(z) * (f["Pr"] ** (2 / 3) - 1)) * (1 + (D / .1155) ** (2 / 3))      # Gnielinski 1976 with the entry correction
out = dict(Re=round(Re), turbulent_textbook=int(round(nu * f["k"] / D, -1)), chip=[], balance=None, h_rough_grid=json.load(open(os.path.join(H.RES, "rough_straight_3.json")))["h_mean"])                                    # the coarse run, sim/channel.py straight 3 48, its file renamed
for h, hx in ((1.0, 4.0), (0.5, 2.0)): r = H.settle(H.Bar(h, hx), H.GOOD); out["chip"].append(round(float(r["chip"]), 2)); out["balance"] = round(float(r["balance"]), 4)
json.dump(out, open(os.path.join(H.RES, "grid_check.json"), "w"), indent=1); print(out)