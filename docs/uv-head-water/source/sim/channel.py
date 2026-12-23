"""Water in the channel of one carrier: heat transfer and pressure loss.  Channel 6 mm like the fittings, with a short wider pocket (the thread) at both ends, solved with sim/flowgpu.py.
    python sim/channel.py pipe FLOW         check: plain pipe, calm flow, against the textbook (Hausen)
    python sim/channel.py straight FLOW     first bar: water comes straight out of the fitting
    python sim/channel.py elbow FLOW        second bar: water comes through the elbow on the drawer side
    python sim/channel.py collect           puts all runs into results/channel.json
FLOW in l/min. Coolant: Tyfocor L 30 %, 28 C. Walls of the metal at one temperature, fittings pass no heat.
bore=8 as the last word: the first draft with an 8 mm channel, files end in _bore8.
Third argument: cells across 9.2 mm, a multiple of 16 (default 112 = 0.082 mm).
turns=T: how long, in fillings of the channel. The layer of water at the wall is slow: only when "heat_into_water_over_heat_from_wall" is close to 1 the run has settled.
save=NAME stores the end of a run in build/channel, from=NAME starts from it (also on a finer grid), so a coarse run does the slow settling.
Flow above Re 2300 comes in with the profile and the eddies of a rough inflow (10 % of the speed), below that calm."""
import glob, json, math, os, sys, time
import numpy as np
from flowgpu import *
import circuit as K

here = os.path.dirname(os.path.abspath(__file__)); RES = os.path.join(here, "results"); TEMP = 28.0; D, DP, DF = float(next((v[5:] for v in sys.argv if v.startswith("bore=")), 6.0)), 8.8, 6.0          # channel, port behind the thread, bore of the fitting (mm)
LIN, L1, LB, L2, LOUT = 10.0, 4.0, 97.5, 4.0, 10.0                                                     # fitting, port, channel, port, fitting along x (mm)


@wp.kernel
def put(X: A3, v: wp.array2d(dtype=wp.float32), ax: int, at: int):
    """Writes one plane of speeds at the inlet. ax 0: plane x = at, ax 1: plane y = at."""
    i, j = wp.tid()
    if ax == 0: X[at, i, j] = v[i, j]
    else: X[i, at, j] = v[i, j]


TAG = "" if D == 6.0 else f"_bore{D:g}"; BIG = os.path.join(here, "..", "build", "channel")


def option(name, other): return next((v.split("=", 1)[1] for v in sys.argv if v.startswith(name + "=")), other)


def take_over(f, C, new, name, q):
    """Start from the end of another run, also from another grid."""
    from scipy.interpolate import RegularGridInterpolator as Grid
    d = np.load(os.path.join(BIG, name + ".npz")); mid = lambda v: 0.5 * (v[1:] + v[:-1]); old = [d["x"], d["y"], d["z"]]; look = lambda o, p, v: Grid(o, v)(np.stack(np.meshgrid(*[np.clip(a, b[0], b[-1]) for a, b in zip(p, o)], indexing="ij"), -1)).astype(np.float32)
    for ax, key in enumerate("UVW"):
        v = look([old[a] if a == ax else mid(old[a]) for a in range(3)], [new[a] if a == ax else mid(new[a]) for a in range(3)], d[key]) * (q / float(d["q"])); A = np.moveaxis(C != SOLID, ax, 0); L = np.zeros((A.shape[0] + 1,) + A.shape[1:], bool); L[1:-1] = A[1:] & A[:-1]; L = np.moveaxis(L, 0, ax); u = np.array(f.U[ax].numpy()); u[L] = v[L]; f.set_u(ax, u)
    t = look([mid(v) for v in old], [mid(v) for v in new], np.clip(d["T"], 0, 1)); u = np.array(f.T.numpy()); u[C == FLUID] = t[C == FLUID]; f.T.assign(u)


def even(v, k=16):
    v = list(v)
    while (len(v) - 1) % k: d = np.diff(v); i = int(d.argmax()); v.insert(i + 1, 0.5 * (v[i] + v[i + 1]))
    v = np.array(v); return np.r_[2 * v[0] - v[1], v, 2 * v[-1] - v[-2]]


def spread(marks, fine, coarse, grow=1.08):
    """Cell borders through all marks, fine at the marks, coarser between them."""
    out = [marks[0]]
    for a, b in zip(marks[:-1], marks[1:]):
        s, h, l = [], fine, (b - a) / 2
        while sum(s) < l: s.append(h); h = min(h * grow, coarse)
        s = np.array(s) * l / sum(s); p = np.r_[s, s[::-1]]; out += list(a + np.cumsum(p)); out[-1] = b
    return np.array(out)


def main(case, Q, n=112):
    t0 = time.time(); f_ = K.fluid(TEMP); q = Q / 6e4; H = 4.6; c = 2 * H / n; yz = np.linspace(-H, H, n + 1); mid = lambda v: 0.5 * (v[1:] + v[:-1])
    if case == "pipe": x = spread([0, 115.5], .5, .6); y = yz
    else:
        x = spread([0, LIN, LIN + L1, LIN + L1 + LB, LIN + L1 + LB + L2, LIN + L1 + LB + L2 + LOUT], .2, .55); y = yz
        if case == "elbow": x = np.r_[np.linspace(-12.2, -5.0, 37)[:-1], spread([-5.0, LIN], .2, .4)[:-1], x[x >= LIN - 1e-9]]; y = np.r_[yz, H + np.cumsum(np.linspace(c, .42, 64))]     # elbow: tube axis 18 mm before the end of the thread
    x, y, z = even(x), even(y), even(yz); X, Y, Z = mid(x), mid(y), mid(z); N = (len(X), len(Y), len(Z)); C = np.full(N, SOLID); r = np.hypot(Y[:, None], Z[None]); T = np.full(N, INSULATED, np.float32); ax_ = LIN - 18.0
    dia = np.full(len(X), D) if case == "pipe" else np.select([X < LIN, X < LIN + L1, X < LIN + L1 + LB, X < LIN + L1 + LB + L2], [DF, DP, D, DP], DF); warm = np.ones(len(X), bool) if case == "pipe" else (X > LIN) & (X < LIN + L1 + LB + L2)
    for i in range(1, N[0] - 1):
        if case == "elbow" and X[i] < ax_: continue                                               # the straight bore ends at the tube axis
        C[i][r < dia[i] / 2] = FLUID
    if case == "elbow": s = (np.hypot(X[:, None] - ax_, Z[None]) < DF / 2)[:, None, :] & ((Y > 0) | (Y ** 2 < 0))[None, :, None]; C[np.broadcast_to(s, N)] = FLUID; s = (X[:, None, None] - ax_) ** 2 + Y[None, :, None] ** 2 + Z[None, None] ** 2 < (DF / 2) ** 2; C[s] = FLUID
    C[0] = C[:, 0] = C[:, -1] = C[:, :, 0] = C[:, :, -1] = SOLID; C[-1] = np.where(r < dia[-2] / 2, OPEN, SOLID); T[(C == SOLID) & warm[:, None, None]] = 1.0; T[C != SOLID] = 0.0
    f = Flow(x * 1e-3, y * 1e-3, z * 1e-3, C, nu=f_["nu"], al=f_["k"] / f_["rho"] / f_["cp"], T0=0.0); f.heat = True; R = (D if case == "pipe" else DF) / 2 * 1e-3; rng = np.random.default_rng(3)
    if case == "elbow": prof = np.where(C[:, -2] == FLUID, 1 - ((X[:, None] - ax_) ** 2 + Z[None] ** 2) * 1e-6 / R ** 2, 0.0).clip(0); A = np.diff(x)[:, None] * np.diff(z)[None] * 1e-6; ax, face, sg = 1, len(y) - 2, -1
    else: prof = np.where(C[1] == FLUID, 1 - (Y[:, None] ** 2 + Z[None] ** 2) * 1e-6 / R ** 2, 0.0).clip(0); A = np.diff(y)[:, None] * np.diff(z)[None] * 1e-6; ax, face, sg = 0, 1, 1
    prof = prof * q / (prof * A).sum(); (T[:, -1] if case == "elbow" else T[0])[prof > 0] = 0.0
    um = q / (math.pi / 4 * (D * 1e-3) ** 2); rough = um * D * 1e-3 / f_["nu"] > 2300 and case != "pipe"
    if rough: prof = np.where(prof > 0, (prof / prof.max()) ** (1 / 3.5), 0.0); prof = prof * q / (prof * A).sum()                                                                    # flat profile of a rough flow: (1 - r2)^(1/3.5)
    warm_ = np.where((C == SOLID) & (T == 1.0), 1.0, 0.0); fl_ = C == FLUID; side_n = sum(np.where(fl_, np.roll(warm_, s, a), 0.0) for a in (1, 2) for s in (1, -1)); end_n = sum(np.where(fl_, np.roll(warm_, s, 0), 0.0) for s in (1, -1)); dxm = np.diff(x) * 1e-3; dyz = np.diff(y)[:, None] * np.diff(z)[None] * 1e-6
    P1, P2 = (X[:, None] - ax_, np.broadcast_to(Z[None], (len(X), len(Z)))) if case == "elbow" else (np.broadcast_to(Y[:, None], (len(Y), len(Z))), np.broadcast_to(Z[None], (len(Y), len(Z)))); modes = [(rng.normal(0, 1.6), rng.normal(0, 1.6), rng.uniform(0, 6.28), rng.uniform(.6, 1.6)) for _ in range(24)]
    def eddies(t, seed): return sum(math.sqrt(2 / 24) * np.cos(a_ * P1 + b_ * P2 + c_ * seed + w_ * 2 * math.pi * um / 4e-3 * t) for a_, b_, c_, w_ in modes)                                # about 4 mm long, 1 to 4 mm wide
    f.T.assign(T); base = np.zeros(f.N[ax], np.float32); at = (slice(None), face) if ax == 1 else (face,); u = np.array(f.U[ax].numpy()); u[at] = sg * prof; f.set_u(ax, u)
    tf = 1e-3 * (x[-2] - x[1] + (25 if case == "elbow" else 0)) / um; end = float(option("turns", 3.2 if rough else 4.0)) * tf; begin = (0.5 if rough else 0.8) * end; hist = []; src = option("from", None); src and take_over(f, C, (x, y, z), src, q); QW = np.zeros(N[0]); dA = np.diff(y)[:, None] * np.diff(z)[None] * 1e-6; I = slice(1, -1); k = 0; HX = np.zeros(N[0] - 1); F = np.zeros(N[0] - 1); PM, UM, TM = (np.zeros(N) for _ in range(3)); says = time.time()
    print(f"{case} {Q} l/min: {N} = {np.prod(N)/1e6:.2f} M cells, Re {um*D*1e-3/f_['nu']:.0f} in the channel, {end:.2f} s to run", flush=True)
    while f.t < end:
        if rough and f.count % 5 == 0:
            for a_, amp in ((ax, .10), ((ax + 1) % 3, .06), (2 if ax == 0 else 0, .06)):
                e_ = eddies(f.t, 1.0 + a_) * um * amp * (prof > 0); v_ = sg * prof * (1 + e_ / um) if a_ == ax else e_; w_ = wp.array(v_.astype(np.float32), dtype=wp.float32, device=f.dev)
                wp.launch(put, dim=v_.shape, inputs=[f.U[a_], w_, ax, face if a_ == ax else (len(y) - 2 if ax == 1 else 0)], device=f.dev)
        f.step(cfl=0.45, tol=2e-3)
        if time.time() - says > 40: says = time.time(); print(f"   {f.t:.3f} of {end:.2f} s, step {f.count}, {says-t0:.0f} s", flush=True)
        if f.count % 250 == 0:                                                                        # has it settled? heat out of the wall and heat that leaves with the water
            U, Th = f.U[0].numpy()[-3], np.where(C == SOLID, 0.0, f.T.numpy()); hist.append((round(f.t / tf, 2), float(((1 - Th) * (side_n * dxm[:, None, None] * 2.0 + end_n * dyz[None] * 2.0 / dxm[:, None, None])).sum() * f_["k"]), float((U * np.where(U > 0, Th[-3], Th[-2]) * dA * (C[-2] != SOLID)).sum() * f_["rho"] * f_["cp"])))
        if f.t > begin and f.count % 25 == 0:
            U, Th = f.U[0].numpy(), f.T.numpy(); Th = np.where(C == SOLID, 0.0, Th); a = U[1:-1]; up = np.where(a > 0, Th[:-1], Th[1:]) * ((C[:-1] != SOLID) & (C[1:] != SOLID)); HX += (a * up * dA[None]).sum((1, 2)); F += (a * dA[None] * ((C[:-1] != SOLID) & (C[1:] != SOLID))).sum((1, 2)); PM += f.P.numpy(); UM += 0.5 * (U[1:] + U[:-1]); TM += Th; QW += ((1 - Th) * (side_n * dxm[:, None, None] * 2.0 + end_n * dyz[None] * 2.0 / dxm[:, None, None])).sum((1, 2)); k += 1
    HX, F, PM, UM, TM, QW = HX / k, F / k, PM / k, UM / k, TM / k, QW / k * f_["k"]; xf = x[1:-1]; Tb = HX / np.maximum(F, 1e-12); m = f_["rho"] * f_["cp"]; w0, w1 = (0.0, 115.5) if case == "pipe" else (LIN, LIN + L1 + LB + L2); e = np.linspace(w0, w1, 36); h_ = np.interp(e, xf, HX) * m; tb = np.interp(e, xf, Tb); per = math.pi * D * 1e-3
    cum = np.r_[0.0, np.cumsum(QW)]; w_e = np.interp(e, x, cum); loc = np.diff(w_e) / (np.diff(e) * 1e-3 * per) / np.maximum(1 - np.clip(0.5 * (tb[1:] + tb[:-1]), 0, .9), 1e-6); total = w_e[-1] - w_e[0]; ntu = -math.log(1 - (total / m / q) / (1 - tb[0])) if total / m / q < 1 else np.nan; mean = ntu * q * m / (per * (w1 - w0) * 1e-3)
    if case == "elbow": pin = (PM[:, -2] * prof * A).sum() / (prof * A).sum()
    else: pin = (PM[1] * prof * A).sum() / (prof * A).sum()
    P = float(pin * f_["rho"]); L = (w1 - w0) * 1e-3; Re = um * D * 1e-3 / f_["nu"]; gz = Re * f_["Pr"] * D * 1e-3 / L; known = (3.66 + .0668 * gz / (1 + .04 * gz ** (2 / 3))) * f_["k"] / (D * 1e-3)
    out = dict(case=case, flow=Q, rough_inflow=bool(rough), heat_into_water_over_heat_from_wall=round(float((h_[-1] - h_[0]) / total), 3), cells=int(np.prod(N)), cell_mm=round(c, 4), Re=round(Re), h_mean=round(mean), h_calm_textbook=round(known), pressure=round(P), balance=round(float(F[-1] / q), 4), x_mm=[round(float(v), 2) for v in 0.5 * (e[1:] + e[:-1]) - w0], h=[round(float(v)) for v in loc], steps=f.count, samples=k, seconds=round(time.time() - t0, 1), started_from=src or "still water", turns=round(end / tf, 2), settling=[(a, round(b, 3), round(c / b, 3)) for a, b, c in hist[:: max(1, len(hist) // 40)]]); json.dump(out, open(os.path.join(RES, f"channel_{case}_{Q:g}{TAG}.json"), "w"), indent=1)
    j = int(np.argmin(np.abs(Z))); U = f.U[0].numpy(); np.savez_compressed(os.path.join(RES, f"channel_{case}_{Q:g}{TAG}.npz"), x=x, y=y, u=UM[:, :, j].astype(np.float32), T=TM[:, :, j].astype(np.float32), now=(0.5 * (U[1:] + U[:-1]))[:, :, j].astype(np.float32), Tnow=np.where(C == SOLID, np.nan, f.T.numpy())[:, :, j].astype(np.float32), C=C[:, :, j].astype(np.uint8), v=(0.5 * (f.U[1].numpy()[:, 1:] + f.U[1].numpy()[:, :-1]))[:, :, j].astype(np.float32))
    if option("save", None): os.makedirs(BIG, exist_ok=True); np.savez(os.path.join(BIG, option("save", "") + ".npz"), x=x, y=y, z=z, q=q, **{n_: a.numpy() for n_, a in zip("UVW", f.U)}, T=np.where(C == SOLID, 0.0, f.T.numpy()).astype(np.float32))
    print("   settling, fillings: heat that leaves / heat from the wall  " + "  ".join(f"{a:.1f}: {c / b:.2f}" for a, b, c in hist[:: max(1, len(hist) // 12)]))
    print(f"{case} {Q} l/min: h {mean:.0f} W/m2K (calm flow, textbook {known:.0f}, {100*(mean/known-1):+.0f} %), pressure {P:.0f} Pa, flow out / in {out['balance']}, {f.count} steps, {time.time()-t0:.0f} s", flush=True)


if __name__ == "__main__":
    if sys.argv[1] == "collect":
        R = [json.load(open(p)) for p in sorted(glob.glob(os.path.join(RES, "channel_*_*.json"))) if "bore" not in p]; json.dump(dict(temperature=TEMP, coolant="Tyfocor L 30 % by volume", rows=R), open(os.path.join(RES, "channel.json"), "w"), indent=1)
        for r in R: print(f"{r['case']:9s} {r['flow']:.1f} l/min  Re {r['Re']:5d}  h {r['h_mean']:5d} W/m2K (textbook, calm {r['h_calm_textbook']}), {r['pressure']} Pa")
    else: main(sys.argv[1], float(sys.argv[2]), int(sys.argv[3]) if len(sys.argv) > 3 and "=" not in sys.argv[3] else 112)
