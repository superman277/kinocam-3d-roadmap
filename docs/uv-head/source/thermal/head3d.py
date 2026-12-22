"""3D conduction in one half of the head: aluminium LED carrier + SK 47 base (200 x 10 x H), fins as a film coefficient.
Finite volumes, 2 mm cells. Heat in: LED board (|x|<27, |u|<6) and absorbed light through the cartridge guides."""
import sys, math, numpy as np
import scipy.sparse as sp, scipy.sparse.linalg as sl
from shapely.geometry import Polygon, Point
from shapely import contains_xy
import sink
TH = math.radians(31.0); L0 = 45.25
def YZ(u, w): return (L0 - w) * math.sin(TH) + u * math.cos(TH), (L0 - w) * math.cos(TH) - u * math.sin(TH)

def carrier_poly(z_top=88.0, inner_top=66.0):
    p = [YZ(-17.2, 6.3), YZ(-12.6, 6.3), YZ(-12.6, -2.5), YZ(12.6, -2.5), YZ(12.6, 6.3), YZ(17.2, 6.3), (36.0, 26.5),
         (36.0, z_top), (27.0, z_top), (27.0, inner_top + 4), YZ(-17.2, -9.0)]
    return Polygon(p)

def solve(H=0.100, Tamb=25.0, P_led=24.4, P_cart=6.5, k_car=160.0, k_sink=200.0, z0=32.0, h=2.0, R_tim=6e-5, k_scale=1.0):
    nx, ny = 100, 23                                   # x -100..100, y 0..46
    zmin, zmax = 20.0, max(z0 + H * 1e3, 90.0) + 2
    nz = int((zmax - zmin) / h)
    X = -100 + h * (np.arange(nx) + .5); Y = h * (np.arange(ny) + .5); Z = zmin + h * (np.arange(nz) + .5)
    P = carrier_poly()
    yy, zz = np.meshgrid(Y, Z, indexing="ij")
    car = contains_xy(P, yy.ravel(), zz.ravel()).reshape(ny, nz) & (yy < 36)
    snk = (yy > 36) & (zz > z0) & (zz < z0 + H * 1e3)
    mat = np.zeros((nx, ny, nz), int)
    mat[np.abs(X) < 50.5] = np.where(car, 1, 0)[None]
    mat[:, snk] = 2
    idx = -np.ones(mat.shape, int); on = mat > 0; idx[on] = np.arange(on.sum()); N = on.sum()
    k = np.where(mat == 1, k_car, np.where(mat == 2, k_sink, 0.0))
    hm = h * 1e-3; I, J, V = [], [], []; diag = np.zeros(N)
    for ax in range(3):
        a = [slice(None)] * 3; b = [slice(None)] * 3; a[ax] = slice(0, -1); b[ax] = slice(1, None); a, b = tuple(a), tuple(b)
        m = on[a] & on[b]; ka, kb = k[a][m], k[b][m]
        r = (hm / 2) / ka + (hm / 2) / kb
        r = r + np.where(mat[a][m] != mat[b][m], R_tim, 0.0)
        g = hm * hm / r; ia, ib = idx[a][m], idx[b][m]
        I += [ia, ib]; J += [ib, ia]; V += [-g, -g]; np.add.at(diag, ia, g); np.add.at(diag, ib, g)
    # sources on the LED face: cells of the carrier touching the board plane
    u = (yy - L0 * math.sin(TH)) * math.cos(TH) - (zz - L0 * math.cos(TH)) * math.sin(TH)
    w = L0 - (yy * math.sin(TH) + zz * math.cos(TH))
    led = np.zeros_like(on); face = car & (w > -5.0) & (w < -2.3) & (np.abs(u) < 6)
    led[np.abs(X) < 27] = face[None]
    legs = np.zeros_like(on); lg = car & (w > 0) & (np.abs(u) > 12.4); legs[np.abs(X) < 50.5] = lg[None]
    q = np.zeros(N); q[idx[led & on]] += P_led / led.sum(); q[idx[legs & on]] += P_cart / legs.sum()
    outer = np.zeros_like(on); outer[:, ny - 1, :] = on[:, ny - 1, :]; io = idx[outer]
    dT = 30.0
    A0 = sp.csr_matrix((np.concatenate(V), (np.concatenate(I), np.concatenate(J))), shape=(N, N))
    T = np.full(N, 30.0)
    for it in range(12):
        Q, *_ = sink.ua_sink(H, dT, Tamb)               # per 100 mm width
        h_eff = k_scale * 2 * Q / dT / (0.200 * H)
        d = diag.copy(); d[io] += h_eff * hm * hm
        A = A0 + sp.diags(d)
        T, info = sl.cg(A, q, x0=T, rtol=1e-6, maxiter=4000, M=sp.diags(1 / A.diagonal()))
        new = T[io].mean()
        if abs(new - dT) < 0.05: break
        dT = new
    return dict(T_board=T[idx[led & on]].mean(), T_board_max=T[idx[led & on]].max(), T_sink=dT, T_car=T[mat[on] == 1].mean(),
                T_legs=T[idx[legs & on]].mean(), T=T, idx=idx, X=X, Y=Y, Z=Z, T_end=T[idx[outer]].min(), h=h_eff, area=(P.area))

if __name__ == "__main__":
    H = float(sys.argv[1]) / 1e3
    for Tamb in (25, 35):
        r = solve(H=H, Tamb=Tamb)
        q1 = 24.4 / 8
        r_sp = 1.7; tj = Tamb + r["T_board_max"] + 0.4 + q1 * (3.9 + r_sp); tjm = Tamb + r["T_board_max"] + 0.4 + q1 * (5.7 + r_sp)
        print(f"SK 47 x {H*1e3:.0f} mm, {Tamb} C room: fins +{r['T_sink']:.1f} K, board seat +{r['T_board_max']:.1f} K, sink end +{r['T_end']:.1f} K "
              f"-> junction {tj:.0f} C typical, {tjm:.0f} C worst LED; carrier section {r['area']:.0f} mm2")
