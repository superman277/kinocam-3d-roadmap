"""Temperatures inside the drawer: cross-section (u, w) of rails, rod, filter and lens in the carrier slot, finite volumes 0.1 mm.
python drawer.py ROOM T_LEG [TAPE_LAYERS] [FILTER_T] [CURRENT]     T_LEG = carrier legs from head3d.py (degC)"""
import sys, os, math, numpy as np, scipy.sparse as sp, scipy.sparse.linalg as sl
here = os.path.dirname(os.path.abspath(__file__)); sys.path[:0] = [os.path.join(here, "..", "cad"), os.path.join(here, "..", "optics")]
from shapely.geometry import Polygon, Point
from shapely import contains_xy
import geom as G
def solve(room, leg, layers=1, T75=.75, amp=1.15, k_glass=1.0, tape=0.1, h=0.1, abs_share=None, contact=750.0, stack=True):
    from second_check import trace
    r = trace(400_000, T75) if abs_share is None else abs_share
    P_uv = 1.41 * amp / 1.15 * 8                                     # W per bar, warm
    U = np.arange(0, 17.0, h) + h / 2; Wd = np.arange(-2.5, 32.0, h) + h / 2; uu, ww = np.meshgrid(U, Wd, indexing="ij"); nu, nw = uu.shape
    ins = lambda p: contains_xy(p, uu.ravel(), ww.ravel()).reshape(nu, nw)
    k = np.full((nu, nw), 0.029); fix = np.zeros((nu, nw), bool); Tfix = np.zeros((nu, nw)); q = np.zeros((nu, nw))
    cav = (uu < 5.4) & (ww > 11) & (ww < (22.0 if stack else 19.7)); k[cav] = 0.029 + 6.5 * 0.0085                  # air + radiation, rod to filter
    if not stack: cav = (uu < 5.4) & (ww > G.FILT_W0 + 2) & (ww < G.LENS_W0); k[cav] = 0.029 + 7.0 * 0.0025
    R = [(3.6, 1.4), (3.6, 2.574), (5.4, 5.142), (5.4, 7.6), (6.3, 7.6), (6.3, 9.6), (5.4, 9.6)]
    R += [(5.4, 21.65), (6.25, 21.65), (6.25, 23.95), (6.40, 23.95)] if stack else [(5.4, 19.45), (6.25, 19.45), (6.25, 21.85), (5.4, 21.85), (5.4, 23.95), (6.40, 23.95)]
    R += [(6.40, 26.10), (5.6, 26.10), (5.6, 28.1), (6.1, 28.6), (6.9, 27.9), (7.5, 26.2), (12.2, 15.0), (12.2, 4.5), (14.7, 4.5), (14.7, 1.6), (12.2, 1.6), (12.2, 1.4)]
    rail = ins(Polygon(R)); k[rail] = 160.0
    k[ins(Point(0, G.ROD_W).buffer(5.0, 64))] = 1.4
    k[ins(Point(G.CORD_U, G.CORD_W).buffer(1.0, 32)) & ~rail & (uu > 5.0)] = 0.25
    f1 = (G.LENS_W0 if stack else 21.85) - tape * layers; f0 = f1 - 2.0                               # filter lies on the lens (stack) or in its own groove
    filt = (uu < 6.0) & (ww > f0) & (ww < f1); tp = (uu > 5.0) & (uu < 6.0 + tape * layers) & (ww > f0 - tape * layers) & (ww < f1 + tape * layers) & ~filt & ~rail
    k[tp] = 0.25; k[filt] = k_glass
    e = 6.25; lens = Polygon([(0, G.LENS_W0), (e, G.LENS_W0)] + [(u, 27.75 - 10.34 + math.sqrt(10.34 ** 2 - u * u)) for u in np.linspace(e, 0, 40)]); L_ = ins(lens); k[L_ & ~rail] = 1.1
    # carrier leg with its slot: fixed temperature
    leg_ = ins(Polygon([(G.LEG_IN, -2.5), (17, -2.5), (17, G.LEG_TIP), (G.LEG_IN, G.LEG_TIP), (G.LEG_IN, G.SLOT_W1), (G.SLOT_U, G.SLOT_W1), (G.SLOT_U, G.SLOT_W0), (G.LEG_IN, G.SLOT_W0)])); fix |= leg_; Tfix[leg_] = leg; k[leg_] = 160.0
    # the rail foot rests on the lower slot face: real gap = contact, not the drawn 0.15 mm
    foot = (uu > G.LEG_IN) & (uu < 14.7) & (ww > 4.5) & (ww < G.SLOT_W1); k[foot] = contact * 0.15e-3
    board = (ww < -0.6) & (uu < 12.3); fix |= board; Tfix[board] = leg + 6
    out = (ww > 31.8) | ((uu > 16.8) & (ww > 9)); fix |= out; Tfix[out] = room + 6                    # air under the head, slightly warm
    ext = (ww > 28.6) | ((uu > 12.6) & (ww > 6.6) & ~rail); k[ext & ~out] = 0.029 + 6.0 * 0.003      # outside air film plus radiation
    # heat: filter by position, the rest of the lost light in the rail
    hist = np.asarray(r["hist"]); hist = 0.5 * (hist + hist[::-1])[12:]; Pm = P_uv / 0.050           # W per metre
    b = np.minimum((U / 0.5).astype(int), 11); row = filt.sum(1); dens = np.where(row > 0, hist[b] / 0.5 * h / np.maximum(row, 1), 0) * Pm; q += dens[:, None] * filt
    lost = (1 - r["exit"] - r["absorbed"]) / 2 * Pm; q += rail * lost / rail.sum()
    N = nu * nw; id_ = np.arange(N).reshape(nu, nw); I, J, V = [], [], []; diag = np.zeros(N)
    for a, bb in (((slice(0, -1), slice(None)), (slice(1, None), slice(None))), ((slice(None), slice(0, -1)), (slice(None), slice(1, None)))):
        g = 2 / (1 / k[a] + 1 / k[bb]); ia, ib, g = id_[a].ravel(), id_[bb].ravel(), g.ravel(); I += [ia, ib]; J += [ib, ia]; V += [-g, -g]; np.add.at(diag, ia, g); np.add.at(diag, ib, g)
    A = sp.csr_matrix((np.concatenate(V), (np.concatenate(I), np.concatenate(J))), shape=(N, N)) + sp.diags(diag); fr = ~fix.ravel(); T = Tfix.ravel().copy(); rhs = q.ravel() - A @ np.where(fix.ravel(), T, 0)
    T[fr] = sl.spsolve(A[fr][:, fr].tocsc(), rhs[fr]); T = T.reshape(nu, nw); prof = np.array([T[i][filt[i]].mean() for i in range(nu) if filt[i].any()])
    lp = np.array([T[i][(L_ & ~rail)[i]].mean() for i in range(nu) if (L_ & ~rail)[i].any()]); wt = np.array([(L_ & ~rail)[i].sum() for i in range(nu) if (L_ & ~rail)[i].any()]); sl_ = 82e9 * 7.1e-6 * ((lp * wt).sum() / wt.sum() - lp[-1]) / 1e6
    s = 70e9 * 9e-6 * (prof.mean() - prof[-1]) / 1e6                              # MPa at the long edges, strip free to grow
    return dict(filter_max=T[filt].max(), filter_edge=prof[-1], rail=T[rail].mean(), lens=T[L_ & ~rail].max(), rod=T[ins(Point(0, G.ROD_W).buffer(5.0, 64))].max(), stress=s, stress_lens=sl_, P_filter=2 * hist.sum() * P_uv, P_rails=lost * 2 * .05, T=T, U=U, W=Wd)
if __name__ == "__main__":
    a = [float(v) for v in sys.argv[1:]]; st = os.environ.get('OLD') is None; r = solve(a[0], a[1], *(a[2:]), stack=st)
    print(f"{'filter on the lens ' if st else 'filter in own groove'} room {a[0]:.0f}, tape layers {a[2] if len(a)>2 else 1:.0f}, filter {a[3] if len(a)>3 else .75:.2f}, {a[4] if len(a)>4 else 1.15:.2f} A:  filter middle {r['filter_max']:.0f}, filter edge {r['filter_edge']:.0f}, rails {r['rail']:.0f}, lens {r['lens']:.0f}, rod {r['rod']:.0f} C;  edge stress filter {r['stress']:.1f}, lens {r['stress_lens']:.1f} MPa;  heat: filter {r['P_filter']:.2f} W, rails {r['P_rails']:.2f} W")
