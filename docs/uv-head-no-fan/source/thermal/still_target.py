"""How hot does flour or paper get that lies still in the light line?  2D cross-section, explicit finite volumes, heat loss by air and radiation at the surface.
Light: both bars, 8 LEDs each, line 4 mm wide.  Assumed values are printed.
Three light levels: 1.5 and 2.0 W/cm2 in the middle of the line, and 4.0, the old setting.  Run: python thermal/still_target.py   -> sim/results/still.json"""
import json, os
import numpy as np
def run(P_line, absorbed, k, rho, cp, thick, backing_k=None, T0=25.0, t_end=600.0, h_air=12.0, eps=.9):
    d = 0.25e-3; W, H = 16e-3, min(thick, 12e-3); nx, nz = int(W / d), max(1, int(round(H / d))); T = np.full((nz, nx), T0); x = (np.arange(nx) + .5) * d
    prof = np.exp(-(x / 1.75e-3) ** 4); prof /= 2 * (prof * d).sum() * 50e-3; q = P_line * absorbed * prof                     # W/m2, half model, 50 mm long line
    a = k / (rho * cp); dt = .2 * d * d / a; n = int(t_end / dt); mark = None; out = {}
    for i in range(n):
        G = np.zeros_like(T); f = k * np.diff(T, axis=1) / d; G[:, :-1] += f / d; G[:, 1:] -= f / d; f = k * np.diff(T, axis=0) / d; G[:-1] += f / d; G[1:] -= f / d
        Ts = T[0]; loss = h_air * (Ts - T0) + eps * 5.67e-8 * ((Ts + 273.15) ** 4 - (T0 + 273.15) ** 4); G[0] += (q - loss) / d
        if thick < 12e-3: Tb = T[-1]; G[-1] -= (backing_k or h_air) * (Tb - T0) / d
        T += dt * G / (rho * cp); t = (i + 1) * dt
        if mark is None and T[0, 0] > 250: mark = t
        for s in (10, 30, 60, 120, 600):
            if s not in out and t >= s: out[s] = T[0, 0]
    out.setdefault(600, T[0, 0]); return mark, out, q.max() / absorbed / 1e3
OUT = []
for level in (1.5, 2.0, 4.0):
    P = 6.2 * level / 4.0                                                                 # W of UV on 50 x 4 mm: 6.2 W belong to 4.0 W/cm2 in the middle (docs/figures.py light)
    for name, ab, k, rho, cp, th in (("flour, 35 % to heat", .35, .10, 600, 1800, 1), ("flour, 50 % to heat", .50, .08, 550, 1800, 1), ("paper on card, 40 %", .40, .07, 750, 1400, 1)):
        m, o, pk = run(P, ab, k, rho, cp, th, t_end=600.0); OUT.append(dict(level=level, material=name, seconds_to_250=None if m is None else round(m), **{f"after_{s}_s": round(float(v)) for s, v in sorted(o.items())})); print(f"{level} W/cm2  {name:22s}", " ".join(f"{s}s:{v:.0f}C" for s, v in sorted(o.items())), "  250 C after", "never" if m is None else f"{m:.0f} s")
json.dump(OUT, open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "sim", "results", "still.json"), "w"), indent=1)
