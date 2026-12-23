"""Water circuit of the water-cooled head, version 2 with the small cooling unit: coolant data, pump, tubes, working point, NIR lamp on the same unit.   python sim/circuit.py
Unit (radiator, pump and tank in one housing) in a clean place -> tube 8 x 6 mm -> quick coupling -> +Y bar -> elbow, jumper, elbow -> -Y bar -> quick coupling -> tube -> unit.   Bars in series."""
import json, math, os
import numpy as np
here = os.path.dirname(os.path.abspath(__file__)); RES = os.path.join(here, "results"); os.makedirs(RES, exist_ok=True)

# Propylene glycol with inhibitors, 30 % by volume in water (Tyfocor L). Rows for 20 and 30 C from the data sheet, other temperatures: viscosity as exp(a + b/T), the rest linear
T0, T1 = 20.0, 30.0
SHEET = dict(rho=(1029.0, 1024.0), nu=(3.09e-6, 2.21e-6), k=(0.425, 0.447), cp=(3850.0, 3880.0))
WATER = dict(rho=(998.2, 995.7), nu=(1.004e-6, 0.801e-6), k=(0.598, 0.615), cp=(4184.0, 4180.0))      # plain water, textbook values
UNIT, UNIT_BAD, PUMP_W, FAN_W = 20.0, 8.0, 14.0, 8.0                      # Alphacool Eisbaer Extreme Core 280: W/K of the radiator with both fans (own estimate, the maker gives no number), the same half blocked, W of the pump (ends as heat in the water), W of both fans (goes into the air)
TANK = 0.75                                                              # litres in the whole circuit: tank 0.14, radiator about 0.3, 10 m of tube 0.28, head 0.03
HEAD_MAX, Q_MAX = 4.25, 340 / 60                                         # pump VPP Apex: metres of liquid at zero flow, l/min blowing free (maker). The curve between them is not published: straight line assumed, a real one lies higher
ID, BORE, TUBES = 6e-3, 6e-3, 0.65                                        # inside: tube 8 x 6, channel in the carrier (m); tube between the couplings and at the head
K_COUPLING, K_FIT = 5.0, 1.0                                             # loss in dynamic pressures of the 6 mm tube, per quick coupling and per push-in fitting: own estimate
NIR_W = 80.0                                                             # the NIR lamp of the second station: two T-Light with 40 W at most, all of it counted as heat


def fluid(T=25.0, kind="glycol"):
    s = SHEET if kind == "glycol" else WATER; w = (T - T0) / (T1 - T0); r = {k: a + (b - a) * w for k, (a, b) in s.items()}; a, b = s["nu"]; x = lambda t: 1 / (t + 273.15); r["nu"] = a * (b / a) ** ((x(T) - x(T0)) / (x(T1) - x(T0))); r["Pr"] = r["nu"] * r["rho"] * r["cp"] / r["k"]; return r


def friction(Re):
    """Churchill 1977: laminar, transition and turbulent in one formula, smooth tube."""
    A = (2.457 * math.log(1 / ((7 / Re) ** .9))) ** 16; B = (37530 / Re) ** 16; return 8 * ((8 / Re) ** 12 + 1 / (A + B) ** 1.5) ** (1 / 12)


def dyn(Q, T=25.0): f = fluid(T); return 0.5 * f["rho"] * (Q / 6e4 / (math.pi / 4 * ID * ID)) ** 2


def tube(Q, L, T=25.0): f = fluid(T); return friction(max(Q, 1e-6) / 6e4 / (math.pi / 4 * ID) / f["nu"]) * L / ID * dyn(Q, T)


def head(Q, T=25.0, bars=None):
    """One head with its short tubes, two quick couplings and the push-in fittings beside them."""
    return dict(tubes=tube(Q, TUBES, T), bars=bars(Q) if bars else 7.0 * dyn(Q, T), couplings=2 * (K_COUPLING + 2 * K_FIT) * dyn(Q, T))


def losses(Q, hose, T=25.0, bars=None, second=None):
    """Pressure (Pa) at Q l/min. hose: metres of tube, both ways together. bars: Pa of both bars with elbows and jumper (sim/channel.py). second: None, "series" or "parallel": NIR head, counted like the UV head."""
    q = Q / 2 if second == "parallel" else Q; h = head(q, T, bars); r = dict(hoses=tube(Q, hose, T) + 2 * K_FIT * dyn(Q, T), **h)
    if second == "series": r["nir_head"] = sum(h.values()) + tube(Q, 0.6, T)
    return r


def pump(Q, T=25.0): return fluid(T)["rho"] * 9.81 * HEAD_MAX * np.maximum(1 - np.asarray(Q, float) / Q_MAX, 0)


def point(hose, T=25.0, bars=None, second=None):
    g = np.linspace(.1, 5.6, 1500); need = np.array([sum(losses(q, hose, T, bars, second).values()) for q in g]); i = int(np.argmax(need > pump(g, T))); return float(g[i]), float(need[i])


def measured():
    """Pressure of both bars from the flow simulation: power law through its points, plus the elbow."""
    p = os.path.join(RES, "channel.json")
    if not os.path.exists(p): return None
    R = [r for r in json.load(open(p))["rows"] if r["case"] == "elbow"]; S = sorted((r for r in json.load(open(p))["rows"] if r["case"] == "straight"), key=lambda r: r["flow"])
    if not R or len(S) < 2: return None
    q = np.array([r["flow"] for r in S]); y = np.array([r["pressure"] for r in S]); e = R[0]; extra = e["pressure"] - float(np.interp(e["flow"], q, y)); return lambda Q: float(2 * np.exp(np.polyval(np.polyfit(np.log(q), np.log(y), 1), math.log(Q))) + 2 * extra * (Q / e["flow"]) ** 2)


if __name__ == "__main__":
    b = measured(); rows = []; heat = 21.0
    for second in (None, "parallel", "series"):
        for L in (4, 10, 20):
            Q, p = point(L, bars=b, second=second); l = losses(Q, L, bars=b, second=second); f = fluid(25.0); q = Q / 2 if second == "parallel" else Q; W = heat + (NIR_W if second else 0); rows.append(dict(second=second, hose_m=L, flow=round(Q, 2), per_head=round(q, 2), pressure=round(p), **{k: round(v) for k, v in l.items()}, Re=round(q / 6e4 / (math.pi / 4 * ID) / f["nu"]), warmer=round(heat / (q / 6e4 * f["rho"] * f["cp"]), 2), water_above_room=round((W + PUMP_W) / UNIT, 1), blocked=round((W + PUMP_W) / UNIT_BAD, 1))); print(rows[-1])
    json.dump(dict(rows=rows, from_simulation=b is not None, unit_W_K=UNIT, unit_bad=UNIT_BAD, pump_W=PUMP_W, fan_W=FAN_W, nir_W=NIR_W, uv_W=heat), open(os.path.join(RES, "circuit.json"), "w"), indent=1)
