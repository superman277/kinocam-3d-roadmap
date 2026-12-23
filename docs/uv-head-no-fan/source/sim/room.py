"""Air, warmth and flour around the box without fan: belt with flour, UV head from the CAD model, camera, second station, table, rail.
    python sim/room.py box 0 [REFINE]        the head is only cooled by the warm air that rises by itself
REFINE 1 = standard cells, 1.3 = coarser (files end in _coarse), 1.7 = rough (_rough). Add the word film to store pictures for the film.
Words: wall=NAME takes the temperature of every piece of the surface from results/NAME.npz (thermal/box.py), end=_NAME gives the files another ending, grains=0 leaves the flour out.
Same program and same grains as for rev B and the water-cooled head, so the results can be compared.
Writes results/room_CASE.json (numbers) and room_CASE.npz (mean fields, slices). sim/skin.py reads the heat that leaves the head from it."""
import json, math, os, sys, time
import numpy as np
from flowgpu import *

here = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, os.path.join(here, "..", "cad")); import geom as G
RES, MESH = os.path.join(here, "results"), os.path.join(here, "..", "build", "mesh"); ROOM, RHO, CP, NU, MU = 25.0, 1.115, 1007.0, 1.72e-5, 1.92e-5
AL, GBETA = 2.42e-5, 9.81 / 316.0      # air at 43 C, the mean of wall and room
HEAD, FLOUR, INTAKE, OUTLET, CAMERA, OTHER, TABLE, OPTIC, MOUNT, BELT = range(1, 11)
NAMES = {0: "still in the air", 1: "outside of the head", 2: "back on flour or belt", 3: "air intakes", 4: "air outlets", 5: "camera", 6: "second station", 7: "table", 8: "drawers and glass", 9: "rail and bracket", 10: "conveyor", 11: "left the room model"}
SIZES = [5e-6, 10e-6, 20e-6, 40e-6, 80e-6, 150e-6]; RHO_P = 1450.0; BELT_V = 0.03; HALF = 25.0
TEMP = dict(hood=52.0, carrier=57.0, side=53.0, tunnel=50.0, drawer=64.0, plate=60.0, glass=71.0, flour=26.0, other=40.0, camera=36.0, bracket=42.0, shelf=31.0, plug=42.0)      # surfaces from thermal/temperatures.py, room 25 C, 1.5 W/cm2; the head itself takes results/walls.npz with the word wall=walls


def axis(anchors, zones, grow=1.14, big=60.0):
    """Cell borders that contain every anchor; inside a zone (a, b, h) no cell is larger than h; outside the cells grow."""
    a = np.array(sorted(set(anchors)), float); out = [a[0]]
    lim = lambda v: min([h for p, q, h in zones if p - 1e-9 <= v <= q + 1e-9] or [min(big, min(h * grow ** (math.log(1 + (grow - 1) * max(p - v, v - q) / h) / math.log(grow)) for p, q, h in zones))])
    for p, q in zip(a[:-1], a[1:]):
        v, s = p, [p]
        while v < q - 1e-9: v = v + min(lim(v + 1e-6), lim(min(v + lim(v + 1e-6), q)) * 1.0); s.append(v)
        s = np.array(s); out += list(p + (s[1:] - p) * (q - p) / (s[-1] - p))
    return np.array(out)


def fit(v, k=16):
    v = list(v)
    while (len(v) - 1) % k: d = np.diff(v); i = int(d.argmax()); v.insert(i + 1, 0.5 * (v[i] + v[i + 1]))
    v = np.array(v); return np.r_[2 * v[0] - v[1], v, 2 * v[-1] - v[-2]]


@wp.kernel
def inside(mesh: wp.uint64, x: A1, y: A1, z: A1, o: wp.vec3i, out: wp.array3d(dtype=wp.uint8)):
    i, j, k = wp.tid(); p = wp.vec3(x[i + o[0]], y[j + o[1]], z[k + o[2]]); q = wp.mesh_query_point_sign_winding_number(mesh, p, 200.0)
    if q.result and q.sign < 0.0: out[i, j, k] = wp.uint8(1)


# ------------------------------------------------------------------ flour grains
@wp.func
def tri(a: A3, i: int, j: int, k: int, u: float, v: float, w: float):
    c0 = (a[i, j, k] * (1.0 - u) + a[i+1, j, k] * u) * (1.0 - v) + (a[i, j+1, k] * (1.0 - u) + a[i+1, j+1, k] * u) * v
    c1 = (a[i, j, k+1] * (1.0 - u) + a[i+1, j, k+1] * u) * (1.0 - v) + (a[i, j+1, k+1] * (1.0 - u) + a[i+1, j+1, k+1] * u) * v
    return c0 * (1.0 - w) + c1 * w


@wp.func
def cell(b: A1, v: float): return wp.clamp(wp.lower_bound(b, v) - 1, 0, b.shape[0] - 2)


@wp.kernel
def fly(x: wp.array(dtype=wp.vec3), v: wp.array(dtype=wp.vec3), state: wp.array(dtype=wp.int32), born: A1, size: wp.array(dtype=wp.int32), diam: A1, U: A3, V: A3, W: A3, code: B3, ids: B3,
        xf: A1, yf: A1, zf: A1, xc: A1, yc: A1, zc: A1, t: float, dt: float, rhop: float, mu: float, rho: float):
    n = wp.tid()
    if state[n] != 0 or t < born[n]: return
    p = x[n]; i, j, k = cell(xf, p[0]), cell(yf, p[1]), cell(zf, p[2]); I, J, K = cell(xc, p[0]), cell(yc, p[1]), cell(zc, p[2])
    fx, fy, fz = (p[0] - xf[i]) / (xf[i+1] - xf[i]), (p[1] - yf[j]) / (yf[j+1] - yf[j]), (p[2] - zf[k]) / (zf[k+1] - zf[k])
    gx, gy, gz = wp.clamp((p[0] - xc[I]) / (xc[I+1] - xc[I]), 0.0, 1.0), wp.clamp((p[1] - yc[J]) / (yc[J+1] - yc[J]), 0.0, 1.0), wp.clamp((p[2] - zc[K]) / (zc[K+1] - zc[K]), 0.0, 1.0)
    u = wp.vec3(tri(U, i, J, K, fx, gy, gz), tri(V, I, j, K, gx, fy, gz), tri(W, I, J, k, gx, gy, fz))
    d = diam[size[n]]; re = rho * wp.length(u - v[n]) * d / mu; tau = rhop * d * d / (18.0 * mu) / (1.0 + 0.15 * wp.pow(re, 0.687))
    end = u + wp.vec3(0.0, 0.0, -9.81 * tau); e = wp.exp(-dt / tau); nv = end + (v[n] - end) * e; np_ = p + end * dt + (v[n] - end) * tau * (1.0 - e); v[n] = nv; x[n] = np_
    a, b, c = cell(xf, np_[0]), cell(yf, np_[1]), cell(zf, np_[2]); s = int(code[a, b, c])
    if s == 1: state[n] = int(ids[a, b, c])
    elif s != 0: state[n] = 11


@wp.kernel
def add(a: A3, s: A3, q: A3):
    i, j, k = wp.tid(); s[i, j, k] = s[i, j, k] + a[i, j, k]; q[i, j, k] = q[i, j, k] + a[i, j, k] * a[i, j, k]


@wp.kernel
def shear(C: B3, ids: B3, U: A3, V: A3, dz: A1, kk: wp.array2d(dtype=wp.int32), nu: float, vb: float, s: wp.array2d(dtype=wp.float32), m: wp.array2d(dtype=wp.float32)):
    """Friction speed on the flour, from the first cell above it. s: sum over time, m: highest value."""
    i, j = wp.tid(); k = kk[i, j]
    if k <= 0: return
    u, v = 0.5 * (U[i, j, k] + U[i+1, j, k]), 0.5 * (V[i, j, k] + V[i, j+1, k]) - vb
    f = wp.sqrt(nu * wp.sqrt(u * u + v * v) / (0.5 * dz[k])); s[i, j] = s[i, j] + f; m[i, j] = wp.max(m[i, j], f)


def option(name, other): return next((a.split("=")[1] for a in sys.argv if a.startswith(name + "=")), other)


def build(case, Q, r=1.0):
    la, lb, oy, hi, ho = G.LINER_Y, G.LINER_Y + G.LINER_T, G.COVER_OPEN[1] / 2, G.HOOD_Y, G.HOOD_Y + G.HOOD_T; zi, zt, x0, x1, xp = G.HOOD_ZI, G.HOOD_TOP, G.HOOD_X0, G.HOOD_X1, -G.SP_X1      # the step in the sides of the hood is moved by 1 mm to the plug plate: no very thin cells
    x = fit(axis([-900, x0, -120, -109, -91, -61.25, -57.25, -52.25, G.LINER_X - 1.5, G.LINER_X, -36, -25, 25, 36, 52.25, x1, 66, 900], [(-62, 60, 3.2 * r), (x0 - 7, x0 + 7, 1.9 * r), (-61.25, -55, 2.1 * r), (54, 68, 2.0 * r), (x0 - 8, 116, 4.4 * r)]))
    y = fit(axis([-900, -ho, -hi, -37, -lb, -la, la, lb, 37, hi, ho, 95, 225, 900], [(-15, 15, 1.7 * r), (-42, 42, 2.6 * r), (hi, ho + 12, 1.5 * r), (-ho - 12, -hi, 1.5 * r), (-95, 97, 3.6 * r), (97, 226, 7 * r)]))
    z = fit(axis([-83, -36, -12, -3, 0, 4, 8, 12, 28, 32, 40, G.SHELF_Z, zi, zt, 230, 266.6, 407, 1000], [(-3, 12, 1.5 * r), (11, 34, 2.3 * r), (zi, zt + 12, 1.5 * r), (-14, 120, 3.5 * r), (120, 270, 8 * r)]))
    c = [0.5 * (v[1:] + v[:-1]) for v in (x, y, z)]; n = tuple(len(v) for v in c); ids = np.zeros(n, np.uint8); T = np.full(n, ROOM, np.float32)
    def box(x0, x1, y0, y1, z0, z1, i, t):
        s = np.ix_((c[0] > x0) & (c[0] < x1), (c[1] > y0) & (c[1] < y1), (c[2] > z0) & (c[2] < z1)); ids[s] = i; T[s] = t
    X = [wp.array(v.astype(np.float32), dtype=wp.float32, device="cuda:0") for v in c]
    # --- head from the CAD meshes (closed parts thicker than a cell); sheets as boxes on the grid planes
    box(-52.25, 52.25, -G.Y_NECK - 1, G.Y_NECK + 1, 52.0, zi, HEAD, TEMP["tunnel"]); box(G.LINER_X, 52.25, -la, la, 50.0, zi, 0, ROOM)                       # wiring space closed, camera tunnel open
    group = dict(side_L=(HEAD, "side"), side_R=(HEAD, "side"))
    for b in "PN": group.update({f"carrier_{b}": (HEAD, "carrier"), f"pcb_{b}": (OPTIC, "drawer"), f"rail_a_{b}": (OPTIC, "drawer"), f"rail_b_{b}": (OPTIC, "drawer"), f"rod_{b}": (OPTIC, "drawer"), f"filter_{b}": (OPTIC, "glass"), f"lens_a_{b}": (OPTIC, "glass"), f"lens_b_{b}": (OPTIC, "glass"),
                                 f"mirror_front_{b}": (OPTIC, "plate"), f"mirror_rear_{b}": (OPTIC, "plate"), f"front_{b}": (HEAD, "side"), f"thumb_{b}": (HEAD, "side")})
    for nm, (i, t) in group.items():
        q = np.load(os.path.join(MESH, nm + ".npz")); v = q["v"]; m = wp.Mesh(points=wp.array(v, dtype=wp.vec3, device="cuda:0"), indices=wp.array(q["f"].ravel(), dtype=wp.int32, device="cuda:0"), support_winding_number=True)
        lo, hi_ = v.min(0), v.max(0); r_ = [np.nonzero((c[a] > lo[a]) & (c[a] < hi_[a]))[0] for a in range(3)]
        if min(map(len, r_)) == 0: continue
        o = wp.zeros([len(a) for a in r_], dtype=wp.uint8, device="cuda:0"); wp.launch(inside, dim=o.shape, inputs=[m.id, *X, wp.vec3i(*[int(a[0]) for a in r_]), o], device="cuda:0"); h = o.numpy() > 0
        s = np.ix_(*r_); a = ids[s]; a[h] = i; ids[s] = a; a = T[s]; a[h] = TEMP[t]; T[s] = a
    box(x0, x1, -ho, ho, zi, zt, HEAD, TEMP["hood"]); s = np.ix_(np.abs(c[0]) < G.COVER_OPEN[0] / 2, np.abs(c[1]) < oy, (c[2] > zi) & (c[2] < zt)); ids[s] = 0
    for sg in (-1, 1): box(xp, x1, *sorted((sg * hi, sg * ho)), G.HOOD_Z0, zt, HEAD, TEMP["hood"]); box(x0, xp, *sorted((sg * hi, sg * ho)), G.HOOD_ZP, zt, HEAD, TEMP["hood"]); box(-52.25, 52.25, *sorted((sg * G.Y_BACK, sg * hi)), 33, zi, HEAD, TEMP["carrier"])     # the gap of 0.5 mm counts as closed
    for y_, z_ in G.M12_YZ: box(-104, -57.25, y_ - 6.6, y_ + 6.6, z_ - 6.6, z_ + 6.6, MOUNT, TEMP["plug"])                       # plugs with their cables
    w = option("wall", None)
    if w:                                                                                       # every piece of the surface takes the temperature of the nearest point of the heat calculation
        from scipy.spatial import cKDTree
        q = np.load(os.path.join(RES, w + ".npz")); k = np.argwhere(ids == HEAD); p = np.c_[c[0][k[:, 0]], c[1][k[:, 1]], c[2][k[:, 2]]]; d, j = cKDTree(q["pos"]).query(p); near = d < 4.0; T[tuple(k[near].T)] = q["T"][j[near]]; print(f"wall temperatures from {w}: {near.mean()*100:.0f} % of the cells, {q['T'].min():.1f} to {q['T'].max():.1f} C", flush=True)
    faces = []
    # --- surroundings
    box(-HALF, HALF, -1e4, 1e4, -3, 0, FLOUR, TEMP["flour"]); box(-HALF, HALF, -1e4, 1e4, -5, -3, BELT, ROOM); box(-36, 36, -1e4, 1e4, -36, -3, BELT, ROOM); box(-1e4, 1e4, -1e4, 1e4, -1e4, -83, TABLE, ROOM)
    box(-109, -91, -150, 150, 12, 28, MOUNT, ROOM + 3); box(-61.25, -57.25, -37, 37, 28, G.SHELF_Z, MOUNT, TEMP["bracket"]); box(-120, -61.25, -37, 37, 28, 32, MOUNT, TEMP["shelf"]); box(-44, 44, 95, 225, 12, 133, OTHER, TEMP["other"])
    s = np.hypot(c[0][:, None], c[1][None]) < 16.75; k = (c[2] > 230) & (c[2] < 266.6); ids[s[:, :, None] & k[None, None]] = CAMERA; box(-25, 25, -25, 25, 266.6, 407, CAMERA, TEMP["camera"]); T[(ids == CAMERA)] = TEMP["camera"]
    C = np.where(ids > 0, SOLID, FLUID); edge = np.ones(n, bool); edge[1:-1, 1:-1, 1:-1] = False; C[edge & (C == FLUID)] = OPEN; C[:, :, 0] = SOLID; ids[:, :, 0] = TABLE
    return x, y, z, c, C, ids, T, faces


def main(case, Q=17.0, r=1.0, t_flow=5.0, t_mean=9.0):
    start, limit, t_mean = option("from", None), 60 * float(option("limit", 1e6)), float(option("seconds", t_mean)); end = option("end", "" if r == 1 else "_fine" if r < 1 else "_coarse" if r < 1.5 else "_rough")
    t0 = time.time(); Q = 0.0; x, y, z, c, C, ids, T, faces = build(case, Q, r); n = C.shape; dev = wp.get_device("cuda:0")
    f = Flow(x * 1e-3, y * 1e-3, z * 1e-3, C, nu=NU, al=AL, gbeta=GBETA, T0=ROOM); body = np.full(n, -1.0, np.float32); body[ids == FLOUR] = 1.0; U = [np.zeros(s, np.float32) for s in f.N]; spots = []
    for ax, pos, s, v, who, hot in faces:
        i = int(np.argmin(np.abs((x, y, z)[ax] - pos))); assert abs((x, y, z)[ax][i] - pos) < 1e-6
        if ax == 0: U[0][i][s] = v; k = i - 1 if (pos > 0) else i; sl = np.zeros(n, bool); sl[k][s] = True; fl = (i if pos > 0 else i - 1, s, 0)
        else: U[2][:, :, i][s] = v; k = i if who == INTAKE else i - 1; sl = np.zeros(n, bool); sl[:, :, k][s] = True; fl = (i - 1 if who == INTAKE else i, s, 2)
        ids[sl] = who
        if hot is not None: T[sl] = hot; body[sl] = 0.0
        if who == INTAKE: spots.append(fl)
    [f.set_u(a, U[a]) for a in range(3)]; f.T.assign(T); w = np.zeros(n, np.float32); w[(ids == FLOUR) | (ids == BELT)] = BELT_V; f.wall.assign(w); f.scalar("touch", body, 0.0); rounds = 0
    a1 = lambda v: wp.array(np.asarray(v, np.float32), dtype=wp.float32, device=dev); I = wp.array(ids, dtype=wp.uint8, device=dev); xf, yf, zf = (a1(v * 1e-3) for v in (x, y, z)); xc, yc, zc = (a1(v * 1e-3) for v in c)
    kf = int(np.argmin(np.abs(z - 0.0))); kk = np.where((ids[:, :, kf - 1] == FLOUR) & (C[:, :, kf] == FLUID), kf, 0).astype(np.int32); kk[[0, -1]] = 0; kk[:, [0, -1]] = 0; KK = wp.array(kk, dtype=wp.int32, device=dev); ss, sm = wp.zeros(kk.shape, dtype=wp.float32, device=dev), wp.zeros(kk.shape, dtype=wp.float32, device=dev)
    # flour in the air: 30 000 grains of each size, set free during 2 s, anywhere up to 30 mm above the belt
    rng = np.random.default_rng(1); per = int(option("grains", 30000)) or 40; N = per * len(SIZES); P0 = np.c_[rng.uniform(-HALF, HALF, N), rng.uniform(-260, 92, N), rng.uniform(1, 30, N)]
    ci = [np.clip(np.searchsorted(g, P0[:, a]) - 1, 0, n[a] - 1) for a, g in enumerate((x, y, z))]; bad = C[ci[0], ci[1], ci[2]] != FLUID
    while bad.any(): m = bad.sum(); P0[bad] = np.c_[rng.uniform(-HALF, HALF, m), rng.uniform(-260, 92, m), rng.uniform(1, 30, m)]; ci = [np.clip(np.searchsorted(g, P0[:, a]) - 1, 0, n[a] - 1) for a, g in enumerate((x, y, z))]; bad = C[ci[0], ci[1], ci[2]] != FLUID
    px = wp.array((P0 * 1e-3).astype(np.float32), dtype=wp.vec3, device=dev); pv = wp.zeros(N, dtype=wp.vec3, device=dev); st = wp.zeros(N, dtype=wp.int32, device=dev); born = a1(t_flow + rng.uniform(0, 2, N)); sz = np.repeat(np.arange(len(SIZES)), per); size = wp.array(sz.astype(np.int32), dtype=wp.int32, device=dev); diam = a1(SIZES)
    F4 = [*f.U, f.T, f.S["touch"]["c"]]; sums, sqs = [wp.zeros(a.shape, dtype=wp.float32, device=dev) for a in F4], [wp.zeros(a.shape, dtype=wp.float32, device=dev) for a in F4]; k = 0; film, nextf, touch = [], t_flow, []
    jm, im = int(np.argmin(np.abs(c[1] - 30.0))), int(np.argmin(np.abs(c[0]))); show = np.sort(rng.permutation(N)[:24000]); print(f"{case}: {n} = {np.prod(n)/1e6:.2f} M cells, set up in {time.time()-t0:.0f} s", flush=True)
    says = time.time()
    while f.t < t_flow + t_mean and time.time() - t0 < limit:
        dt = f.step(cfl=0.5, tol=3e-3, dtmax=4e-3); rounds += f.press.its
        if time.time() - says > 30: says = time.time(); s = st.numpy(); print(f"  {f.t:.2f} of {t_flow + t_mean:.1f} s, step {f.count}, dt {1e3*dt:.2f} ms, {rounds/f.count:.1f} rounds, {says - t0:.0f} s, at the intakes " + " / ".join(f"{100*(s[sz == a] == 3).mean():.1f}" for a in range(3)) + " %", flush=True)
        if f.t < t_flow: continue
        wp.launch(fly, dim=N, inputs=[px, pv, st, born, size, diam, *f.U, f.C, I, xf, yf, zf, xc, yc, zc, f.t, dt, RHO_P, MU, RHO], device=dev)
        if f.count % 4 == 0:
            for a, s, q in zip(F4, sums, sqs): wp.launch(add, dim=a.shape, inputs=[a, s, q], device=dev)
            wp.launch(shear, dim=kk.shape, inputs=[f.C, I, f.U[0], f.U[1], f.dn[2], KK, NU, BELT_V, ss, sm], device=dev); k += 1
        if f.t >= nextf:
            u, v, w, tt = f.U[0].numpy(), f.U[1].numpy(), f.U[2].numpy(), f.T.numpy(); g = lambda a, ax: 0.5 * (np.take(a, range(0, a.shape[ax] - 1), ax) + np.take(a, range(1, a.shape[ax]), ax)); su, sv, sw = g(u, 0), g(v, 1), g(w, 2); sp = np.sqrt(su ** 2 + sv ** 2 + sw ** 2); tr = f.S["touch"]["c"].numpy()
            touch.append([]); film.append(dict(t=f.t, s1=sp[im].astype(np.float16), s2=sp[:, jm].astype(np.float16), T1=tt[im].astype(np.float16), p=(px.numpy()[show] * 1e3).astype(np.float16), s=st.numpy()[show].astype(np.uint8), b=(born.numpy()[show] < f.t))); nextf += 0.1
    M = [a.numpy() / k for a in sums]; R = [np.sqrt(np.maximum(q.numpy() / k - m * m, 0)) for q, m in zip(sqs, M)]; g = lambda a, ax: 0.5 * (np.take(a, range(0, a.shape[ax] - 1), ax) + np.take(a, range(1, a.shape[ax]), ax)); u, v, w = g(M[0], 0), g(M[1], 1), g(M[2], 2)
    s = st.numpy(); fate = {f"{SIZES[a]*1e6:.0f}": {NAMES[b]: int(((sz == a) & (s == b)).sum()) for b in NAMES} for a in range(len(SIZES))}; us, um = ss.numpy() / k, sm.numpy(); on = kk > 0; near = on & (np.abs(c[1])[None] < 100)
    zone = (np.abs(c[0])[:, None, None] < 25) & (np.abs(c[1])[None, :, None] < 60) & ((c[2] > 0) & (c[2] < 6))[None, None] & (C == FLUID); spd = np.sqrt(u * u + v * v + w * w)
    view = (np.abs(c[0])[:, None, None] < 20) & (np.abs(c[1])[None, :, None] < 3) & ((c[2] > 20) & (c[2] < 228))[None, None] & (C == FLUID)
    res = dict(case=case, flow_m3h=Q, started_from=start or "still air", seconds_of_flight=round(f.t - t_flow, 2), pressure_rounds=round(rounds / f.count, 1), cells=int(np.prod(n)), steps=f.count, seconds=round(time.time() - t0, 1), released_per_size=per, fate=fate, friction_speed_mean=round(float(us[near].mean()), 5), friction_speed_highest_mean=round(float(us[near].max()), 5), friction_speed_highest_moment=round(float(um[near].max()), 5),
               air_speed_over_flour_mean=round(float(spd[zone].mean()), 4), air_speed_over_flour_max=round(float(spd[zone].max()), 4), flour_air_share_at_intake=[round(float(np.mean([t[i] for t in touch[len(touch) // 3:]])), 6) for i in range(len(spots))], camera_view=dict(speed=round(float(spd[view].mean()), 4), warm=round(float(M[3][view].mean() - ROOM), 3), warm_fluctuation=round(float(R[3][view].mean()), 3)), averaged=k)
    json.dump(res, open(os.path.join(RES, f"room_{case}{end}.json"), "w"), indent=1)
    np.savez_compressed(os.path.join(RES, f"room_{case}{end}.npz"), x=x, y=y, z=z, C=C.astype(np.uint8), ids=ids, u=u.astype(np.float16), v=v.astype(np.float16), w=w.astype(np.float16), T=M[3].astype(np.float16), touch=M[4].astype(np.float16), us=us.astype(np.float32), um=um.astype(np.float32), start=P0.astype(np.float16), state=s.astype(np.uint8), size=sz.astype(np.uint8))
    if "film" in sys.argv: np.savez_compressed(os.path.join(RES, f"room_{case}_film.npz"), t=[q["t"] for q in film], sz=sz[show], ids1=ids[im], ids2=ids[:, jm], **{k_: np.array([q[k_] for q in film]) for k_ in ("s1", "s2", "T1", "p", "s", "b")})
    print(json.dumps({a: b for a, b in res.items() if a != "fate"})); [print(f"  {a:>3s} um: " + ", ".join(f"{q} {100*m/per:.2f} %" for q, m in b.items() if m)) for a, b in fate.items()]


if __name__ == "__main__": main(sys.argv[1], float(sys.argv[2]) if len(sys.argv) > 2 else 17.0, float(sys.argv[3]) if len(sys.argv) > 3 else 1.0)
