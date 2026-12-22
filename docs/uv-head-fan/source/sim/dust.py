"""Flour in the settled air flow: the same grains as in room.py, but sent through the stored mean flow of a run with fans on.
Takes seconds instead of an hour, so it suits a grid check. How good the shortcut is shows on the grids where the full run exists too.
    python sim/dust.py ENDING=REFINE [...]        for example  _rough=1.7 _coarse=1.3 _fineflow=1
Writes results/dust.json: share of the grains (%) at the intakes and on the outside of the head, per grid."""
from room import *


def run(end, r, seconds=9.0, dt=4e-4):
    x, y, z, c, C, _, _, faces = build("fan", 16.0, r); q = np.load(os.path.join(RES, f"room_fan{end}.npz")); C, ids = q["C"], q["ids"]; dev = wp.get_device("cuda:0"); assert np.allclose(q["x"], x) and np.allclose(q["y"], y) and np.allclose(q["z"], z); U = []
    for ax, key in enumerate("uvw"):                                             # stored: mean speed in the middle of the cells. Needed: on the cell faces, zero at walls
        a, s = np.moveaxis(q[key].astype(np.float32), ax, 0), np.moveaxis(C != SOLID, ax, 0); f = np.zeros((a.shape[0] + 1,) + a.shape[1:], np.float32); f[1:-1] = np.where(s[1:] & s[:-1], 0.5 * (a[1:] + a[:-1]), 0.0)
        for _ in range(3): m = 0.5 * (f[1:] + f[:-1]); e = np.where(s, a - m, 0.0); f[1:-1] += np.where(s[1:] & s[:-1], 0.5 * (e[1:] + e[:-1]), 0.0)     # the mean of two faces has to give the stored value back
        U.append(np.moveaxis(f, 0, ax).copy())
    for ax, pos, s, v, who, hot in faces: U[ax][int(np.argmin(np.abs(x - pos)))][s] = v
    a1 = lambda v: wp.array(np.ascontiguousarray(v, np.float32), dtype=wp.float32, device=dev); g = [a1(v * 1e-3) for v in (x, y, z)] + [a1(v * 1e-3) for v in c]; U = [wp.array(np.ascontiguousarray(v), dtype=wp.float32, device=dev) for v in U]; code, I = wp.array(C.astype(np.uint8), dtype=wp.uint8, device=dev), wp.array(ids.astype(np.uint8), dtype=wp.uint8, device=dev)
    sz = q["size"].astype(np.int32); N = len(sz); px, pv, st = wp.array((q["start"].astype(np.float32) * 1e-3), dtype=wp.vec3, device=dev), wp.zeros(N, dtype=wp.vec3, device=dev), wp.zeros(N, dtype=wp.int32, device=dev); born, size, diam = wp.zeros(N, dtype=wp.float32, device=dev), wp.array(sz, dtype=wp.int32, device=dev), a1(SIZES)
    for k in range(int(seconds / dt)): wp.launch(fly, dim=N, inputs=[px, pv, st, born, size, diam, *U, code, I, *g, k * dt, dt, RHO_P, MU, RHO], device=dev)
    s = st.numpy(); share = lambda w: {f"{d*1e6:.0f}": round(100 * float((s[sz == i] == w).mean()), 2) for i, d in enumerate(SIZES)}
    out = dict(grid=end, cells=int(np.prod(C.shape)), intake=share(INTAKE), head=share(HEAD)); f = os.path.join(RES, f"room_fan{end}.json"); j = json.load(open(f))
    if j.get("seconds_of_flight", 9.0) > 6.5: out["full_run_intake"] = {k: round(100 * v[NAMES[3]] / j["released_per_size"], 2) for k, v in j["fate"].items()}; out["full_run_head"] = {k: round(100 * v[NAMES[1]] / j["released_per_size"], 2) for k, v in j["fate"].items()}
    print(json.dumps(out), flush=True); return out


if __name__ == "__main__": R_ = [run(a.split("=")[0], float(a.split("=")[1])) for a in sys.argv[1:]]; json.dump(R_, open(os.path.join(RES, "dust.json"), "w"), indent=1)
