"""Second, separate light calculation: plain numpy, no code shared with lt.py.   python second_check.py [filter transmission]
LED -> quartz rod -> ZWB2 filter -> cylinder lens -> mean flour surface. It follows only the direct path. Light that bounces back
and forth between the glasses is dropped here, so the result must come out a little lower than lt.py / real_rail.py."""
import math, sys, numpy as np
TILT, L, XM, R_END = math.radians(32.5), 46.30, 25.25, 0.85          # rev B: angle and path, filter at w 23.05, lens at 25.15 to 28.75, nose of the rail ends at 28.2
N_ROD, N_F, N_L = 1.4746, 1.565, 1.5363
def alpha(T): return -math.log(T / (1 - ((N_F - 1) / (N_F + 1)) ** 2) ** 2) / 2.0
def trans(ci, ct, a, b):                                   # unpolarised Fresnel transmission
    rs, rp = (a * ci - b * ct) / (a * ci + b * ct), (a * ct - b * ci) / (a * ct + b * ci); return 1 - 0.5 * (rs * rs + rp * rp)
def refract(d, n, a, b):                                   # n points against the ray
    ci = -(d * n).sum(0); k = a / b; s = 1 - k * k * (1 - ci * ci); ok = s > 0; ct = np.sqrt(np.where(ok, s, 1.0))
    return k * d + (k * ci - ct) * n, np.where(ok, trans(ci, ct, a, b), 0.0)
def trace(N=2_000_000, T75=0.75, n_led=8, seed=11):
    r = np.random.default_rng(seed); a_f = alpha(T75)
    led = (r.integers(0, n_led, N) - (n_led - 1) / 2) * 2 * XM / n_led; size = np.where(r.random(N) < .75, 1.1, 2.5)
    x, u, w = led + (r.random(N) - .5) * size, (r.random(N) - .5) * size, np.zeros(N)
    st = np.sqrt(r.random(N)); ph = 2 * np.pi * r.random(N); d = np.array([st * np.cos(ph), st * np.sin(ph), np.sqrt(1 - st * st)]); W = np.ones(N)
    # rod, radius 5, axis at w = 6.15
    p = lambda t: (x + t * d[0], u + t * d[1], w + t * d[2])
    A, B, C = d[1] ** 2 + d[2] ** 2, u * d[1] + (w - 6.15) * d[2], u * u + (w - 6.15) ** 2 - 25; D = B * B - A * C; ok = D > 0; t = (-B - np.sqrt(np.where(ok, D, 0))) / A
    x, u, w = p(t); W *= ok & (np.abs(u) < 3.6) & (w < 2.75); n = np.array([0 * u, u / 5, (w - 6.15) / 5]); d, q = refract(d, n, 1.0, N_ROD); W *= q
    t = -2 * (u * d[1] + (w - 6.15) * d[2]) / (d[1] ** 2 + d[2] ** 2); x, u, w = p(t); n = -np.array([0 * u, u / 5, (w - 6.15) / 5]); d, q = refract(d, n, N_ROD, 1.0); W *= q * (d[2] > 1e-3)
    d[2] = np.where(d[2] > 1e-3, d[2], 1.0)
    go = lambda w1: (w1 - w) / d[2]
    W *= np.abs(u + go(22.65) * d[1]) < 5.4; x, u, w = p(go(23.05)); rod_out = W.sum() / N
    # filter, 2 mm; keep the absorbed power by position
    n = np.zeros((3, N)); n[2] = -1; d, q = refract(d, n, 1.0, N_F); inc = W.copy(); W *= q; s = 2.0 / d[2]; e = np.exp(-a_f * s)
    um = u + d[1] / d[2]; x, u, w = p(s); d, q = refract(d, n, N_F, 1.0); ab = W * (1 - e) + W * e * (1 - q) * (1 - e); W *= e * q
    hist = np.histogram(um, 24, (-6, 6), weights=ab)[0] / N
    W *= np.abs(u) < 5.9; x, u, w = p(go(25.15)); d, q = refract(d, n, 1.0, N_L); W *= q
    # curved face, centre (0, 18.41), R 10.34
    c = 28.75 - 10.34; B = u * d[1] + (w - c) * d[2]; A = d[1] ** 2 + d[2] ** 2; C = u * u + (w - c) ** 2 - 10.34 ** 2; t = (-B + np.sqrt(np.maximum(B * B - A * C, 0))) / A; x, u, w = p(t); W *= np.abs(u) < 5.6
    n = -np.array([0 * u, u / 10.34, (w - c) / 10.34]); d, q = refract(d, n, N_L, 1.0); W *= q; W *= np.abs(u + go(28.2) * d[1]) < 5.6; out = 0
    nb = np.floor((np.abs(x) + XM) / (2 * XM)); W *= R_END ** nb; k = np.round(x / (2 * XM)); sg = np.where(k % 2 == 0, 1, -1); x = (x - 2 * XM * k) * sg; d[0] *= sg; out = W.sum() / N
    # flour plane Z = 0, end mirrors reach down to Z = 4.2
    sn, cs = math.sin(TILT), math.cos(TILT); Y, Z = (L - w) * sn + u * cs, (L - w) * cs - u * sn; dY, dZ = -d[2] * sn + d[1] * cs, -d[2] * cs - d[1] * sn; W *= dZ < -1e-6; dZ = np.minimum(dZ, -1e-6)
    t = -Z / dZ; tm = np.where(d[0] != 0, (np.sign(d[0]) * XM - x) / np.where(d[0] == 0, 1, d[0]), 1e9); hit = (tm < t) & (Z + tm * dZ > 4.2); X = x + t * d[0]; X = np.where(hit, np.sign(d[0]) * 2 * XM - X, X); W *= np.where(hit, R_END, 1.0); Y = Y + t * dY
    m = (np.abs(X) < 25); return dict(share=(W * m * (np.abs(Y) < 2)).sum() / N, centre=(W * (np.abs(X) < 20) * (np.abs(Y) < .5)).sum() / N / 40, at_filter=rod_out, absorbed=ab.sum() / N, hist=hist, exit=out, spread=np.sqrt((W * m * (np.abs(Y) < 2)).sum()) / N)
if __name__ == "__main__":
    T = float(sys.argv[1]) if len(sys.argv) > 1 else .75; r = trace(T75=T)
    print(f"filter {100*T:.0f} %: in 50 x 4 mm {100*r['share']:.2f} %, centre strip {1e3*r['centre']:.3f} e-3 per mm2, reaches the filter {100*r['at_filter']:.1f} %, absorbed there {100*r['absorbed']:.2f} %, leaves the lens {100*r['exit']:.1f} %")
    print("absorbed by position across the filter, percent per 0.5 mm:", " ".join(f"{100*v:.2f}" for v in r["hist"][12:]))
