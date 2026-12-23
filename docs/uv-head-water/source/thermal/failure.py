"""What happens when the water stops while the light stays on?   python thermal/failure.py
Starts from the warm head, then the water in the channel stands still. The heat can only leave through the outer surfaces. Two currents: normal work (1.5 W/cm2) and 1.1 A, the old setting, if the driver is set wrong.
Prints when the shelf with the thermostats reaches 60, 65 and 70 C (KSD9700: 65 +-5 C, one in each LED string) and how hot the LEDs are by then.
Outer surfaces of one bar (hand value): outside wall of the carrier, half of cover, side plates and skirts, 0.018 m2 at 10 W/m2K. The pessimistic case counts half of it and no heat stored in plates and cover."""
import json, os, sys
import numpy as np
here = os.path.dirname(os.path.abspath(__file__)); sys.path[:0] = [here] + [os.path.join(here, "..", d) for d in ("sim", "cad")]
import watercool as H, circuit as C, drawer, geom as G, math


def stop(name, k, room, share, extra, amp=None, end=5400.0):
    b = H.Bar(1.0, 4.0); t = H.settle(b, k, room, 1.5, True, amp); T = t["T"][b.on] - room; f = C.fluid(35.0); water = math.pi / 4 * (G.BORE_D * 1e-3) ** 2 * .1155 * f["rho"] * f["cp"]; b.cap = b.cap * (1 + (water + extra) / b.cap.sum()); c, clock, dt, rows, marks = t["chip"], 0.0, 2.0, [], {}; ua = share * .018 * 10.0; cur = t["amps"]
    while clock < end:
        a_, el, uv, led, lost = H.amps(cur, c); r = b.solve(1.0, led, lost, 35.0, "laminar", dt=dt, T0=T, still=0.0, outer=ua); T = b.U; clock += dt; q = led / 8; c = room + r["seat_max"] + k["pad"] + q * 5.6; w = c + q * 1.8; s = room + r["stat"]; rows.append((round(clock, 1), round(s, 2), round(c, 2), round(w, 2), round(room + r["legs"], 2)))
        for m in (60, 65, 70):
            if s >= m and m not in marks: marks[m] = dict(minutes=round(clock / 60, 1), chip=round(c, 1), worst=round(w, 1), legs=round(room + r["legs"], 1))
        dt = min(30.0, dt * 1.15)
        if s > 72: break
    return dict(case=name, room=room, amps=round(cur, 2), wrong=bool(amp), start=dict(shelf=round(float(t["stat"]), 1), chip=round(float(t["chip"]), 1), worst=round(float(t["worst"]), 1)), opens={str(a): v for a, v in marks.items()}, end=dict(shelf=rows[-1][1], worst=rows[-1][3], minutes=round(clock / 60, 1)), UA=round(ua, 3), capacity=round(float(b.cap.sum())), rows=rows[:: max(1, len(rows) // 120)])


def job(a): return stop(*a)


if __name__ == "__main__":
    from concurrent.futures import ProcessPoolExecutor
    J = [(n, k, room, sh, ex, amp) for amp in (None, 1.1) for n, k, sh, ex in (("simulated", H.GOOD, 1.0, 45.0), ("pessimistic", H.BAD, .5, 0.0)) for room in (25.0, 35.0)]
    with ProcessPoolExecutor(8) as ex: out = list(ex.map(job, J))
    for r in out: print(f"{r['case']}, room {r['room']:.0f} C, {r['amps']} A, start: shelf {r['start']['shelf']}, LED {r['start']['worst']} C | " + ("; ".join(f"shelf {k} C after {v['minutes']:.1f} min, LED {v['chip']:.0f} / {v['worst']:.0f}" for k, v in r["opens"].items()) or "thermostats stay closed") + f" | end {r['end']}")
    m = max((r["opens"][max(r["opens"])] for r in out if r["opens"]), key=lambda v: v["legs"]); d = drawer.solve(35.0, m["legs"], 1, .75, 1.1, m["chip"]); glass = {k: round(float(d[k]), 1) for k in ("filter_max", "filter_edge", "lens", "rail", "stress")}; print("glass at that moment, upper limit:", glass); json.dump(dict(cases=out, glass=glass), open(os.path.join(H.RES, "failure.json"), "w"), indent=1)
