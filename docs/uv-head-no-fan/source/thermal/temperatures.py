"""All temperatures of the box: LEDs, metal, glass.   python thermal/temperatures.py [SKIN]
Normal work 1.5 W/cm2 for hours, full light 2.0 W/cm2 after 10 minutes (from results/warmup.json, thermal/box.py time), good filter glass (75 %) and poor one (63 %, needs 19 % more current)."""
import json, os, sys
here = os.path.dirname(os.path.abspath(__file__)); sys.path[:0] = [here] + [os.path.join(here, "..", d) for d in ("sim", "cad")]
import box as H, drawer


def job(a):
    i, room, skin = a; k = (H.GOOD, H.BAD)[i]; b = H.Box(skin); out = []; W = json.load(open(os.path.join(H.RES, "warmup.json")))[f"{k['name']} {room:.0f}"]["after_10_min"]
    for T in (.75, .63):
        r = H.settle(b, dict(k, filt=T), room); d = drawer.solve(room, r["legs"], 1, T, r["amps"], r["chip"]); out.append(dict(case=k["name"], room=room, light=1.5, filter_T=T, **{q: round(float(r[q]), 1) for q in ("chip", "worst", "legs", "stat", "ntc", "hood", "hood_max", "conv", "rad")}, amps=round(r["amps"], 3), **{q: round(float(r[q]), 2) for q in ("el", "uv", "led", "lost")}, **glass(d)))
    d = drawer.solve(room, W["legs"], 1, .75, W["amps"], W["chip"]); out.append(dict(case=k["name"], room=room, light=2.0, filter_T=.75, **{q: W[q] for q in ("chip", "worst", "legs", "stat", "hood", "amps")}, **glass(d))); return out


def glass(d): return dict(filter=round(d["filter_max"], 1), filter_edge=round(d["filter_edge"], 1), lens=round(d["lens"], 1), rail=round(d["rail"], 1), rod=round(d["rod"], 1), stress=round(d["stress"], 1))


if __name__ == "__main__":
    from concurrent.futures import ProcessPoolExecutor
    skin = sys.argv[1] if len(sys.argv) > 1 else "skin_room_box_coarse"
    with ProcessPoolExecutor(4) as ex: out = [r for l in ex.map(job, [(i, r, skin) for i in (0, 1) for r in (25.0, 35.0)]) for r in l]
    for r in out: print(f"{r['case']:11s} room {r['room']:.0f}, {r['light']} W/cm2, filter {100*r['filter_T']:.0f} %: {r['amps']:.2f} A, LED {r['chip']} / {r['worst']}, hood {r['hood']}, legs {r['legs']}, shelf {r['stat']} | filter {r['filter']} (edge {r['filter_edge']}), lens {r['lens']}, rails {r['rail']}, rod {r['rod']} C, stress {r['stress']} MPa")
    json.dump(out, open(os.path.join(H.RES, "temperatures.json"), "w"), indent=1)
