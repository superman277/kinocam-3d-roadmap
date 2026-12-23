"""What happens when something goes wrong?   python thermal/failure.py [SKIN]
1 the driver gives 1.1 A, the old setting, instead of 0.4 A.  2 a cloth lies over the box (air and radiation at a quarter).  3 both together.
Prints when the shelf with the thermostats reaches 85, 90 and 95 C (KSD9700: 90 +-5 C, one in each LED string) and how hot the LEDs are by then. Starts from the warm head, room 35 C."""
import json, os, sys
import numpy as np
here = os.path.dirname(os.path.abspath(__file__)); sys.path[:0] = [here] + [os.path.join(here, "..", d) for d in ("sim", "cad")]
import box as H, drawer
CASES = [("driver at 1.1 A", 1.1, 1.0), ("cloth over the box", None, .25), ("both", 1.1, .25)]


def run(a):
    (name, amp, cover), i, skin = a; k = (H.GOOD, H.BAD)[i]; room = 35.0; b = H.Box(skin, 3.0, 1.5); r = H.settle(b, k, room); T, c = b.T.copy(), r["chip"]; b.cap = b.cap * (1 + .31 * 896 / b.cap.sum()); q = dict(k, air=k["air"] * cover, eps=k["eps"] * cover); cur = amp or r["amps"]; t, dt, marks, rows = 0.0, 5.0, {}, [(0.0, round(r["stat"], 1), round(r["chip"], 1), round(r["worst"], 1), round(r["legs"], 1))]
    while t < 5400:
        a_, el, uv, led, lost = H.amps(cur, c); T = b.step(led, lost, room, q, T, T, dt); r = b.read(room, q); t += dt; c, w = H.leds(r, led, k); rows.append((round(t, 1), round(r["stat"], 1), round(c, 1), round(w, 1), round(r["legs"], 1)))
        for m in (85, 90, 95):
            if r["stat"] >= m and str(m) not in marks: marks[str(m)] = dict(minutes=round(t / 60, 1), chip=round(c, 1), worst=round(w, 1), legs=round(r["legs"], 1))
        if r["stat"] > 97: break
        dt = min(60.0, dt * 1.2)
    return dict(name=name, case=k["name"], amps=round(cur, 2), opens=marks, rows=rows, end=dict(shelf=rows[-1][1], worst=rows[-1][3], minutes=round(t / 60)))


if __name__ == "__main__":
    from concurrent.futures import ProcessPoolExecutor
    skin = sys.argv[1] if len(sys.argv) > 1 else "skin_room_box_coarse"
    with ProcessPoolExecutor(6) as ex: out = list(ex.map(run, [(c, i, skin) for c in CASES for i in (0, 1)]))
    for r in out:
        print(f"{r['name']} ({r['case']}, {r['amps']} A): " + ("; ".join(f"shelf {k} C after {v['minutes']:.0f} min, LED {v['chip']:.0f} / {v['worst']:.0f}" for k, v in r["opens"].items()) or "thermostats stay closed") + f". End: shelf {r['end']['shelf']}, LED {r['end']['worst']} C after {r['end']['minutes']} min")
    leg = max([v["legs"] for r in out for v in r["opens"].values()] or [0]); d = drawer.solve(35.0, leg, 1, .75, 1.1, leg + 25) if leg else None; glass = {k: round(float(d[k]), 1) for k in ("filter_max", "filter_edge", "lens", "rail", "stress")} if d else None; print("glass at that moment, upper limit:", glass); json.dump(dict(cases=out, glass=glass), open(os.path.join(H.RES, "failure.json"), "w"), indent=1)
