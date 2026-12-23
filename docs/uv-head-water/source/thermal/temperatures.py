"""All temperatures of one bar: LEDs, metal, glass.   python thermal/temperatures.py
Normal work 1.5 W/cm2, full light 2.0 W/cm2, good and poor filter glass (63 %, needs 19 % more current), and with the NIR lamp on the same cooling unit."""
import json, os, sys
here = os.path.dirname(os.path.abspath(__file__)); sys.path[:0] = [here] + [os.path.join(here, "..", d) for d in ("sim", "cad")]
import watercool as H, drawer, circuit as C


def job(a):
    nm, k, room = a; b = H.Bar(); out = []                                                                       # always the second bar, the warmer one
    for light, T, nir in ((1.5, .75, 0.0), (1.5, .63, 0.0), (2.0, .75, 0.0), (1.5, .75, C.NIR_W)):
        q = dict(k, flow=k["flow"] * (.56 if nir else 1)); q["film"] = "laminar" if q["flow"] < 1 else k["film"]; t = H.settle(b, q, room, light, True, None, T, nir); d = drawer.solve(room, t["legs"], 1, T, t["amps"], t["chip"]); out.append(dict(case=nm, room=room, light=light, filter_T=T, nir=nir, flow=round(q["flow"], 2), amps=round(t["amps"], 3), **{a: round(float(t[a]), 1) for a in ("chip", "worst", "inlet", "wall", "stat", "ntc", "legs")}, seat=round(float(t["seat_max"]), 1), filter=round(d["filter_max"], 1), filter_edge=round(d["filter_edge"], 1), lens=round(d["lens"], 1), rail=round(d["rail"], 1), rod=round(d["rod"], 1), stress=round(d["stress"], 1), uv=round(t["uv"], 2), led_heat=round(t["led"], 2), lost=round(t["lost"], 2), electric=round(t["el"], 2), h=round(t["h"])))
    return out


if __name__ == "__main__":
    from concurrent.futures import ProcessPoolExecutor
    with ProcessPoolExecutor(4) as ex: out = [r for l in ex.map(job, [(n, k, r) for n, k in (("simulated", H.GOOD), ("pessimistic", H.BAD)) for r in (25.0, 35.0)]) for r in l]
    for r in out: print(f"{r['case']:11s} room {r['room']:.0f}, {r['light']} W/cm2, filter {100*r['filter_T']:.0f} %{', with NIR' if r['nir'] else ''}: {r['flow']} l/min, {r['amps']:.2f} A, LED {r['chip']} / {r['worst']}, water {r['inlet']}, wall {r['wall']}, shelf {r['stat']}, probe {r['ntc']} | filter {r['filter']}, lens {r['lens']}, rails {r['rail']} C, {r['stress']} MPa, h {r['h']}")
    json.dump(out, open(os.path.join(H.RES, "temperatures.json"), "w"), indent=1)
