"""Air flow with heat on the graphics card (NVIDIA Warp).  Used by tube.py (inside the heatsink) and room.py (around the head).

Method: finite volumes on a box grid whose cells may grow away from the parts, velocities on the cell faces (staggered), explicit time steps
(Adams-Bashforth 2), pressure by conjugate gradients with a multigrid preconditioner. Convection uses a limited third-order scheme (Koren),
so eddies smaller than the cells are damped by the scheme itself; an extra eddy viscosity (WALE) can be switched on.
Bodies are filled cells: no slip at their faces, a given temperature or a given flow through a face. Units: SI.

Cell codes: FLUID 0, SOLID 1, OPEN 2 (free air outside the box, pressure 0), SLIP 3 (mirror plane). The outermost layer of cells is the border."""
import math
import numpy as np
import warp as wp

wp.config.quiet = True
wp.init()
FLUID, SOLID, OPEN, SLIP = 0, 1, 2, 3
INSULATED = -1e6                                                               # temperature code of a body that passes no heat
F = wp.float32
A3, A1, B3 = wp.array3d(dtype=wp.float32), wp.array(dtype=wp.float32), wp.array3d(dtype=wp.uint8)


# ------------------------------------------------------------------ small helpers
@wp.func
def face(um: float, u0: float, u1: float, u2: float, v: float):
    """Value carried through the face between u0 and u1 by the speed v; um and u2 are the next neighbours. Koren limiter."""
    c, d, e = u0, u1, um
    if v < 0.0: c, d, e = u1, u0, u2
    a, b = c - e, d - c
    if a * b <= 0.0: return c
    r = a / b
    return c + 0.5 * wp.max(0.0, wp.min(2.0 * r, wp.min((1.0 + 2.0 * r) / 3.0, 2.0))) * b


@wp.func
def live(a: wp.uint8, b: wp.uint8):
    """Face between two cells is solved for (not a wall and not a mirror)."""
    x, y = int(a), int(b)
    return (x == 0 or x == 2) and (y == 0 or y == 2) and (x == 0 or y == 0)


@wp.func
def side(u: float, un: float, a: wp.uint8, b: wp.uint8, h: float, d: float, wall: float):
    """Gradient towards a neighbour face value un: a, b are the two cells beside that neighbour, h the distance to it, d the width of its cell."""
    x, y = int(a), int(b)
    if x == 1 and y == 1: return (wall - u) / (0.5 * d)
    if x >= 2 or y >= 2: return 0.0
    return (un - u) / h


# ------------------------------------------------------------------ momentum, one kernel per direction
@wp.kernel
def rate_u(C: B3, U: A3, V: A3, W: A3, nt: A3, dx: A1, dy: A1, dz: A1, hx: A1, hy: A1, hz: A1, nu: float, R: A3):
    i, j, k = wp.tid(); i += 1; j += 1; k += 1
    if not live(C[i-1, j, k], C[i, j, k]) or int(C[i-1, j, k]) == 2 or int(C[i, j, k]) == 2: return
    u = U[i, j, k]
    ue, uw = 0.5 * (u + U[i+1, j, k]), 0.5 * (u + U[i-1, j, k])
    i2, i0 = wp.min(i + 2, U.shape[0] - 1), wp.max(i - 2, 0)
    fe = ue * face(U[i-1, j, k], u, U[i+1, j, k], U[i2, j, k], ue)
    fw = uw * face(U[i0, j, k], U[i-1, j, k], u, U[i+1, j, k], uw)
    a, b = 0.5 * dx[i-1] / hx[i], 0.5 * dx[i] / hx[i]
    vn, vs = a * V[i-1, j+1, k] + b * V[i, j+1, k], a * V[i-1, j, k] + b * V[i, j, k]
    wt, wb = a * W[i-1, j, k+1] + b * W[i, j, k+1], a * W[i-1, j, k] + b * W[i, j, k]
    j2, j0, k2, k0 = wp.min(j + 2, C.shape[1] - 1), wp.max(j - 2, 0), wp.min(k + 2, C.shape[2] - 1), wp.max(k - 2, 0)
    fn = vn * face(U[i, j-1, k], u, U[i, j+1, k], U[i, j2, k], vn)
    fs = vs * face(U[i, j0, k], U[i, j-1, k], u, U[i, j+1, k], vs)
    ft = wt * face(U[i, j, k-1], u, U[i, j, k+1], U[i, j, k2], wt)
    fb = wb * face(U[i, j, k0], U[i, j, k-1], u, U[i, j, k+1], wb)
    n1, n0 = nu + nt[i, j, k], nu + nt[i-1, j, k]; n = 0.5 * (n1 + n0)
    de, dw = n1 * (U[i+1, j, k] - u) / dx[i], n0 * (u - U[i-1, j, k]) / dx[i-1]
    dn = n * side(u, U[i, j+1, k], C[i-1, j+1, k], C[i, j+1, k], hy[j+1], dy[j], 0.0)
    ds = -n * side(u, U[i, j-1, k], C[i-1, j-1, k], C[i, j-1, k], hy[j], dy[j], 0.0)
    dt_ = n * side(u, U[i, j, k+1], C[i-1, j, k+1], C[i, j, k+1], hz[k+1], dz[k], 0.0)
    db = -n * side(u, U[i, j, k-1], C[i-1, j, k-1], C[i, j, k-1], hz[k], dz[k], 0.0)
    R[i, j, k] = (de - dw - fe + fw) / hx[i] + (dn - ds - fn + fs) / dy[j] + (dt_ - db - ft + fb) / dz[k]


@wp.kernel
def rate_v(C: B3, U: A3, V: A3, W: A3, nt: A3, dx: A1, dy: A1, dz: A1, hx: A1, hy: A1, hz: A1, nu: float, wall: A3, R: A3):
    i, j, k = wp.tid(); i += 1; j += 1; k += 1
    if not live(C[i, j-1, k], C[i, j, k]) or int(C[i, j-1, k]) == 2 or int(C[i, j, k]) == 2: return
    v = V[i, j, k]
    vn, vs = 0.5 * (v + V[i, j+1, k]), 0.5 * (v + V[i, j-1, k])
    j2, j0 = wp.min(j + 2, V.shape[1] - 1), wp.max(j - 2, 0)
    fn = vn * face(V[i, j-1, k], v, V[i, j+1, k], V[i, j2, k], vn)
    fs = vs * face(V[i, j0, k], V[i, j-1, k], v, V[i, j+1, k], vs)
    a, b = 0.5 * dy[j-1] / hy[j], 0.5 * dy[j] / hy[j]
    ue, uw = a * U[i+1, j-1, k] + b * U[i+1, j, k], a * U[i, j-1, k] + b * U[i, j, k]
    wt, wb = a * W[i, j-1, k+1] + b * W[i, j, k+1], a * W[i, j-1, k] + b * W[i, j, k]
    i2, i0, k2, k0 = wp.min(i + 2, C.shape[0] - 1), wp.max(i - 2, 0), wp.min(k + 2, C.shape[2] - 1), wp.max(k - 2, 0)
    fe = ue * face(V[i-1, j, k], v, V[i+1, j, k], V[i2, j, k], ue)
    fw = uw * face(V[i0, j, k], V[i-1, j, k], v, V[i+1, j, k], uw)
    ft = wt * face(V[i, j, k-1], v, V[i, j, k+1], V[i, j, k2], wt)
    fb = wb * face(V[i, j, k0], V[i, j, k-1], v, V[i, j, k+1], wb)
    n1, n0 = nu + nt[i, j, k], nu + nt[i, j-1, k]; n = 0.5 * (n1 + n0)
    dn, ds = n1 * (V[i, j+1, k] - v) / dy[j], n0 * (v - V[i, j-1, k]) / dy[j-1]
    de = n * side(v, V[i+1, j, k], C[i+1, j-1, k], C[i+1, j, k], hx[i+1], dx[i], wall[i+1, j, k])
    dw = -n * side(v, V[i-1, j, k], C[i-1, j-1, k], C[i-1, j, k], hx[i], dx[i], wall[i-1, j, k])
    dt_ = n * side(v, V[i, j, k+1], C[i, j-1, k+1], C[i, j, k+1], hz[k+1], dz[k], wall[i, j, k+1])
    db = -n * side(v, V[i, j, k-1], C[i, j-1, k-1], C[i, j, k-1], hz[k], dz[k], wall[i, j, k-1])
    R[i, j, k] = (dn - ds - fn + fs) / hy[j] + (de - dw - fe + fw) / dx[i] + (dt_ - db - ft + fb) / dz[k]


@wp.kernel
def rate_w(C: B3, U: A3, V: A3, W: A3, T: A3, nt: A3, dx: A1, dy: A1, dz: A1, hx: A1, hy: A1, hz: A1, nu: float, gbeta: float, T0: float, R: A3):
    i, j, k = wp.tid(); i += 1; j += 1; k += 1
    if not live(C[i, j, k-1], C[i, j, k]) or int(C[i, j, k-1]) == 2 or int(C[i, j, k]) == 2: return
    w = W[i, j, k]
    wt, wb = 0.5 * (w + W[i, j, k+1]), 0.5 * (w + W[i, j, k-1])
    k2, k0 = wp.min(k + 2, W.shape[2] - 1), wp.max(k - 2, 0)
    ft = wt * face(W[i, j, k-1], w, W[i, j, k+1], W[i, j, k2], wt)
    fb = wb * face(W[i, j, k0], W[i, j, k-1], w, W[i, j, k+1], wb)
    a, b = 0.5 * dz[k-1] / hz[k], 0.5 * dz[k] / hz[k]
    ue, uw = a * U[i+1, j, k-1] + b * U[i+1, j, k], a * U[i, j, k-1] + b * U[i, j, k]
    vn, vs = a * V[i, j+1, k-1] + b * V[i, j+1, k], a * V[i, j, k-1] + b * V[i, j, k]
    i2, i0, j2, j0 = wp.min(i + 2, C.shape[0] - 1), wp.max(i - 2, 0), wp.min(j + 2, C.shape[1] - 1), wp.max(j - 2, 0)
    fe = ue * face(W[i-1, j, k], w, W[i+1, j, k], W[i2, j, k], ue)
    fw = uw * face(W[i0, j, k], W[i-1, j, k], w, W[i+1, j, k], uw)
    fn = vn * face(W[i, j-1, k], w, W[i, j+1, k], W[i, j2, k], vn)
    fs = vs * face(W[i, j0, k], W[i, j-1, k], w, W[i, j+1, k], vs)
    n1, n0 = nu + nt[i, j, k], nu + nt[i, j, k-1]; n = 0.5 * (n1 + n0)
    dt_, db = n1 * (W[i, j, k+1] - w) / dz[k], n0 * (w - W[i, j, k-1]) / dz[k-1]
    de = n * side(w, W[i+1, j, k], C[i+1, j, k-1], C[i+1, j, k], hx[i+1], dx[i], 0.0)
    dw = -n * side(w, W[i-1, j, k], C[i-1, j, k-1], C[i-1, j, k], hx[i], dx[i], 0.0)
    dn = n * side(w, W[i, j+1, k], C[i, j+1, k-1], C[i, j+1, k], hy[j+1], dy[j], 0.0)
    ds = -n * side(w, W[i, j-1, k], C[i, j-1, k-1], C[i, j-1, k], hy[j], dy[j], 0.0)
    R[i, j, k] = (dt_ - db - ft + fb) / hz[k] + (de - dw - fe + fw) / dx[i] + (dn - ds - fn + fs) / dy[j] + gbeta * (0.5 * (T[i, j, k] + T[i, j, k-1]) - T0)


# ------------------------------------------------------------------ step, open borders, divergence, correction
@wp.kernel
def advance(X: A3, R: A3, R0: A3, a: float, b: float):
    i, j, k = wp.tid(); X[i, j, k] = X[i, j, k] + a * R[i, j, k] + b * R0[i, j, k]


@wp.kernel
def damp(C: B3, X: A3, D: A3, dt: float, ax: int):
    """Filter mat: resistance proportional to the speed, D in 1/s (pressure loss per metre and per m/s, divided by the density)."""
    i, j, k = wp.tid(); i += 1; j += 1; k += 1
    di, dj, dk = int(ax == 0), int(ax == 1), int(ax == 2)
    if live(C[i-di, j-dj, k-dk], C[i, j, k]): X[i, j, k] = X[i, j, k] / (1.0 + dt * 0.5 * (D[i, j, k] + D[i-di, j-dj, k-dk]))


@wp.kernel
def open_faces(C: B3, X: A3, h: A1, dt: float, ax: int):
    """Faces to the open air. Air that leaves takes the speed of the next face inside. Air that comes in starts from rest outside, so its pressure
    at the border is lower by half its speed squared (Bernoulli). Without that term a draught through the whole model would never die down."""
    i, j, k = wp.tid(); i += 1; j += 1; k += 1
    di, dj, dk = int(ax == 0), int(ax == 1), int(ax == 2); v = X[i, j, k]; q = 1.0 / (1.0 + 0.5 * dt * wp.abs(v) / h[i * di + j * dj + k * dk])
    a, b = int(C[i-di, j-dj, k-dk]), int(C[i, j, k])
    if a == 2 and b == 0:
        if v > 0.0: X[i, j, k] = v * q
        else: X[i, j, k] = X[i+di, j+dj, k+dk]
    elif b == 2 and a == 0:
        if v < 0.0: X[i, j, k] = v * q
        else: X[i, j, k] = X[i-di, j-dj, k-dk]


@wp.kernel
def minus_div(C: B3, U: A3, V: A3, W: A3, dx: A1, dy: A1, dz: A1, s: float, b: A3):
    i, j, k = wp.tid(); i += 1; j += 1; k += 1
    if int(C[i, j, k]) != 0: b[i, j, k] = 0.0; return
    b[i, j, k] = -s * ((U[i+1, j, k] - U[i, j, k]) * dy[j] * dz[k] + (V[i, j+1, k] - V[i, j, k]) * dx[i] * dz[k] + (W[i, j, k+1] - W[i, j, k]) * dx[i] * dy[j])


@wp.kernel
def correct(C: B3, X: A3, P: A3, h: A1, dt: float, ax: int):
    i, j, k = wp.tid(); i += 1; j += 1; k += 1
    di, dj, dk = int(ax == 0), int(ax == 1), int(ax == 2); c = i * di + j * dj + k * dk
    if live(C[i-di, j-dj, k-dk], C[i, j, k]): X[i, j, k] = X[i, j, k] - dt * (P[i, j, k] - P[i-di, j-dj, k-dk]) / h[c]


@wp.kernel
def cell_speed(C: B3, U: A3, V: A3, W: A3, nt: A3, dx: A1, dy: A1, dz: A1, nu: float, out: A1):
    """Largest number of cells per second, for the time step (convection, and diffusion counted twice)."""
    i, j, k = wp.tid(); i += 1; j += 1; k += 1
    if int(C[i, j, k]) != 0: return
    a = wp.max(wp.abs(U[i, j, k]), wp.abs(U[i+1, j, k])) / dx[i] + wp.max(wp.abs(V[i, j, k]), wp.abs(V[i, j+1, k])) / dy[j] + wp.max(wp.abs(W[i, j, k]), wp.abs(W[i, j, k+1])) / dz[k]
    d = 4.0 * (nu + nt[i, j, k]) * (1.0 / (dx[i] * dx[i]) + 1.0 / (dy[j] * dy[j]) + 1.0 / (dz[k] * dz[k]))
    wp.atomic_max(out, 0, a + d)


@wp.kernel
def wale(C: B3, U: A3, V: A3, W: A3, dx: A1, dy: A1, dz: A1, hx: A1, hy: A1, hz: A1, cw: float, nt: A3):
    i, j, k = wp.tid(); i += 1; j += 1; k += 1
    if int(C[i, j, k]) != 0: return
    ux, vy, wz = (U[i+1, j, k] - U[i, j, k]) / dx[i], (V[i, j+1, k] - V[i, j, k]) / dy[j], (W[i, j, k+1] - W[i, j, k]) / dz[k]
    hx2, hy2, hz2 = hx[i] + hx[i+1], hy[j] + hy[j+1], hz[k] + hz[k+1]
    uy, uz = 0.5 * (U[i, j+1, k] + U[i+1, j+1, k] - U[i, j-1, k] - U[i+1, j-1, k]) / hy2, 0.5 * (U[i, j, k+1] + U[i+1, j, k+1] - U[i, j, k-1] - U[i+1, j, k-1]) / hz2
    vx, vz = 0.5 * (V[i+1, j, k] + V[i+1, j+1, k] - V[i-1, j, k] - V[i-1, j+1, k]) / hx2, 0.5 * (V[i, j, k+1] + V[i, j+1, k+1] - V[i, j, k-1] - V[i, j+1, k-1]) / hz2
    wx, wy = 0.5 * (W[i+1, j, k] + W[i+1, j, k+1] - W[i-1, j, k] - W[i-1, j, k+1]) / hx2, 0.5 * (W[i, j+1, k] + W[i, j+1, k+1] - W[i, j-1, k] - W[i, j-1, k+1]) / hy2
    g = wp.mat33(ux, uy, uz, vx, vy, vz, wx, wy, wz)
    s = 0.5 * (g + wp.transpose(g)); g2 = g * g; q = 0.5 * (g2 + wp.transpose(g2)); t = wp.trace(q) / 3.0
    q = q - wp.mat33(t, 0.0, 0.0, 0.0, t, 0.0, 0.0, 0.0, t)
    ss, qq = wp.ddot(s, s), wp.ddot(q, q)
    nt[i, j, k] = cw * cw * wp.pow(dx[i] * dy[j] * dz[k], 2.0 / 3.0) * wp.pow(qq, 1.5) / (wp.pow(ss, 2.5) + wp.pow(qq, 1.25) + 1e-12)


# ------------------------------------------------------------------ transport of temperature or of dust as a gas
@wp.func
def sflux(cm: float, c0: float, c1: float, c2: float, a: wp.uint8, b: wp.uint8, v: float, h: float, d0: float, d1: float, al: float, amb: float):
    """Flow of a scalar through the face between cell 0 and cell 1 (per area). Body cells keep their own value."""
    x, y = int(a), int(b)
    if x == 3 or y == 3: return 0.0
    if x == 2: return v * (amb if v > 0.0 else c1)
    if y == 2: return v * (c0 if v > 0.0 else amb)
    if x == 1 and y == 1: return 0.0
    if x == 1: return v * (c0 if v > 0.0 else c1) - al * (c1 - c0) / (0.5 * d1)
    if y == 1: return v * (c0 if v > 0.0 else c1) - al * (c1 - c0) / (0.5 * d0)
    return v * face(cm, c0, c1, c2, v) - al * (c1 - c0) / h


@wp.kernel
def rate_s(C: B3, U: A3, V: A3, W: A3, S: A3, nt: A3, dx: A1, dy: A1, dz: A1, hx: A1, hy: A1, hz: A1, al: float, prt: float, amb: float, seal: float, R: A3):
    """Body cells whose value is below `seal` are insulated: they neither give nor take."""
    i, j, k = wp.tid(); i += 1; j += 1; k += 1
    if int(C[i, j, k]) != 0: return
    s = S[i, j, k]; a0 = al + nt[i, j, k] / prt
    i2, i0, j2, j0, k2, k0 = wp.min(i + 2, C.shape[0] - 1), wp.max(i - 2, 0), wp.min(j + 2, C.shape[1] - 1), wp.max(j - 2, 0), wp.min(k + 2, C.shape[2] - 1), wp.max(k - 2, 0)
    se, sw, sn, ss, st, sb = float(S[i+1, j, k]), float(S[i-1, j, k]), float(S[i, j+1, k]), float(S[i, j-1, k]), float(S[i, j, k+1]), float(S[i, j, k-1])
    if int(C[i+1, j, k]) == 1 and se < seal: se = s
    if int(C[i-1, j, k]) == 1 and sw < seal: sw = s
    if int(C[i, j+1, k]) == 1 and sn < seal: sn = s
    if int(C[i, j-1, k]) == 1 and ss < seal: ss = s
    if int(C[i, j, k+1]) == 1 and st < seal: st = s
    if int(C[i, j, k-1]) == 1 and sb < seal: sb = s
    fe = sflux(sw, s, se, S[i2, j, k], C[i, j, k], C[i+1, j, k], U[i+1, j, k], hx[i+1], dx[i], dx[i+1], a0, amb)
    fw = sflux(S[i0, j, k], sw, s, se, C[i-1, j, k], C[i, j, k], U[i, j, k], hx[i], dx[i-1], dx[i], a0, amb)
    fn = sflux(ss, s, sn, S[i, j2, k], C[i, j, k], C[i, j+1, k], V[i, j+1, k], hy[j+1], dy[j], dy[j+1], a0, amb)
    fs = sflux(S[i, j0, k], ss, s, sn, C[i, j-1, k], C[i, j, k], V[i, j, k], hy[j], dy[j-1], dy[j], a0, amb)
    ft = sflux(sb, s, st, S[i, j, k2], C[i, j, k], C[i, j, k+1], W[i, j, k+1], hz[k+1], dz[k], dz[k+1], a0, amb)
    fb = sflux(S[i, j, k0], sb, s, st, C[i, j, k-1], C[i, j, k], W[i, j, k], hz[k], dz[k-1], dz[k], a0, amb)
    R[i, j, k] = (fw - fe) / dx[i] + (fs - fn) / dy[j] + (fb - ft) / dz[k]


# ------------------------------------------------------------------ pressure: multigrid
@wp.kernel
def coef(C: B3, d1: A1, d2: A1, h: A1, ax: int, a: A3):
    i, j, k = wp.tid(); i += 1; j += 1; k += 1
    if ax == 0:
        if live(C[i-1, j, k], C[i, j, k]): a[i, j, k] = d1[j] * d2[k] / h[i]
    elif ax == 1:
        if live(C[i, j-1, k], C[i, j, k]): a[i, j, k] = d1[i] * d2[k] / h[j]
    else:
        if live(C[i, j, k-1], C[i, j, k]): a[i, j, k] = d1[i] * d2[j] / h[k]


@wp.kernel
def coarse_coef(a: A3, h: A1, H: A1, f: wp.vec3i, ax: int, A: A3):
    I, J, K = wp.tid(); I += 1; J += 1; K += 1
    i, j, k = f[0] * (I - 1) + 1, f[1] * (J - 1) + 1, f[2] * (K - 1) + 1; s = float(0.0)
    c, Cc = i, I
    if ax == 1: c, Cc = j, J
    if ax == 2: c, Cc = k, K
    n0, n1, n2 = f[0], f[1], f[2]
    if ax == 0: n0 = 1
    if ax == 1: n1 = 1
    if ax == 2: n2 = 1
    for p in range(n0):
        for q in range(n1):
            for r in range(n2): s += a[i + p, j + q, k + r]
    A[I, J, K] = s * h[c] / H[Cc]


@wp.kernel
def diagonal(ax: A3, ay: A3, az: A3, d: A3):
    i, j, k = wp.tid(); i += 1; j += 1; k += 1
    d[i, j, k] = ax[i, j, k] + ax[i+1, j, k] + ay[i, j, k] + ay[i, j+1, k] + az[i, j, k] + az[i, j, k+1]


@wp.func
def around(ax: A3, ay: A3, az: A3, x: A3, i: int, j: int, k: int):
    return ax[i, j, k] * x[i-1, j, k] + ax[i+1, j, k] * x[i+1, j, k] + ay[i, j, k] * x[i, j-1, k] + ay[i, j+1, k] * x[i, j+1, k] + az[i, j, k] * x[i, j, k-1] + az[i, j, k+1] * x[i, j, k+1]


@wp.kernel
def relax(ax: A3, ay: A3, az: A3, d: A3, b: A3, x: A3, colour: int):
    """Gauss-Seidel on every second cell. The launch covers half of the cells: k runs over the cells of this colour."""
    i, j, h = wp.tid(); i += 1; j += 1; k = 2 * h + 1 + ((i + j + colour) & 1)
    if k > x.shape[2] - 2: return
    if d[i, j, k] > 0.0: x[i, j, k] = (b[i, j, k] + around(ax, ay, az, x, i, j, k)) / d[i, j, k]


@wp.kernel
def residual(ax: A3, ay: A3, az: A3, d: A3, b: A3, x: A3, r: A3):
    i, j, k = wp.tid(); i += 1; j += 1; k += 1
    r[i, j, k] = b[i, j, k] - d[i, j, k] * x[i, j, k] + around(ax, ay, az, x, i, j, k) if d[i, j, k] > 0.0 else 0.0


@wp.kernel
def matvec(ax: A3, ay: A3, az: A3, d: A3, x: A3, y: A3):
    i, j, k = wp.tid(); i += 1; j += 1; k += 1
    y[i, j, k] = d[i, j, k] * x[i, j, k] - around(ax, ay, az, x, i, j, k)


@wp.kernel
def restrict_(r: A3, f: wp.vec3i, b: A3, x: A3):
    I, J, K = wp.tid(); I += 1; J += 1; K += 1
    i, j, k = f[0] * (I - 1) + 1, f[1] * (J - 1) + 1, f[2] * (K - 1) + 1; s = float(0.0)
    for p in range(f[0]):
        for q in range(f[1]):
            for t in range(f[2]): s += r[i + p, j + q, k + t]
    b[I, J, K] = s; x[I, J, K] = 0.0


@wp.kernel
def prolong(X: A3, f: wp.vec3i, d: A3, x: A3):
    i, j, k = wp.tid(); i += 1; j += 1; k += 1
    if d[i, j, k] > 0.0: x[i, j, k] = x[i, j, k] + X[(i - 1) // f[0] + 1, (j - 1) // f[1] + 1, (k - 1) // f[2] + 1]


@wp.kernel
def axpy(a: float, x: A3, y: A3):
    i, j, k = wp.tid(); y[i, j, k] = y[i, j, k] + a * x[i, j, k]


@wp.kernel
def xpay(x: A3, a: float, y: A3):
    i, j, k = wp.tid(); y[i, j, k] = x[i, j, k] + a * y[i, j, k]


def spacing(d):
    """Distances between cell centres; to the border only half a cell."""
    h = np.empty(len(d) + 1); h[1:-1] = 0.5 * (d[1:] + d[:-1]); h[1], h[-2] = 0.5 * d[1], 0.5 * d[-2]; h[0], h[-1] = h[1], h[-2]; return h


class Pressure:
    """Solves  sum over faces a (p - p_neighbour) = b.  Conjugate gradients, one multigrid V-cycle as preconditioner."""

    def __init__(self, C, d, dev):
        self.dev, self.lev = dev, []
        n = C.shape; ds = [np.asarray(v, float) for v in d]; hs = [spacing(v) for v in ds]
        g = lambda v: wp.array(np.asarray(v, np.float32), dtype=F, device=dev)
        z = lambda s: wp.zeros(s, dtype=F, device=dev)
        a = [z(n) for _ in range(3)]
        for ax, (p, q) in enumerate(((1, 2), (0, 2), (0, 1))): wp.launch(coef, dim=[m - 1 for m in n], inputs=[C, g(ds[p]), g(ds[q]), g(hs[ax]), ax, a[ax]], device=dev)
        self._add(a, n, None)
        while True:
            m = [v - 2 for v in n]; s = [float(np.median(v[1:-1])) for v in ds]; lo = min(v for v, c in zip(s, m) if c >= 4 and c % 2 == 0) if any(c >= 4 and c % 2 == 0 for c in m) else None
            if lo is None or np.prod(m) < 600: break
            f = [2 if c >= 4 and c % 2 == 0 and v < 1.7 * lo else 1 for v, c in zip(s, m)]
            dn = [np.r_[v[:1], v[1:-1].reshape(-1, k).sum(1), v[-1:]] for v, k in zip(ds, f)]; hn = [spacing(v) for v in dn]; N = tuple(len(v) for v in dn)
            A = [z(N) for _ in range(3)]
            for ax in range(3): wp.launch(coarse_coef, dim=[N[0] - 1 - (ax != 0), N[1] - 1 - (ax != 1), N[2] - 1 - (ax != 2)], inputs=[a[ax], g(hs[ax]), g(hn[ax]), wp.vec3i(*f), ax, A[ax]], device=dev)
            a, ds, hs, n = A, dn, hn, N; self._add(a, n, wp.vec3i(*f))
        L = self.lev[0]; self.p, self.q, self.r, self.z = z(L["n"]), z(L["n"]), z(L["n"]), L["x"]; self.its = 0
        self.graph = None

    def _add(self, a, n, f):
        z = lambda: wp.zeros(n, dtype=F, device=self.dev); L = dict(a=a, n=n, f=f, d=z(), x=z(), b=z(), r=z(), m=[v - 2 for v in n]); L["half"] = [L["m"][0], L["m"][1], (L["m"][2] + 1) // 2 + 1]
        wp.launch(diagonal, dim=L["m"], inputs=[*a, L["d"]], device=self.dev); self.lev.append(L)

    def _smooth(self, L, n, order):
        for _ in range(n):
            for c in order: wp.launch(relax, dim=L["half"], inputs=[*L["a"], L["d"], L["b"], L["x"], c], device=self.dev)

    def _cycle(self):
        for l, L in enumerate(self.lev[:-1]):
            if l == 0: L["x"].zero_()
            self._smooth(L, 2, (0, 1)); wp.launch(residual, dim=L["m"], inputs=[*L["a"], L["d"], L["b"], L["x"], L["r"]], device=self.dev)
            M = self.lev[l + 1]; wp.launch(restrict_, dim=M["m"], inputs=[L["r"], M["f"], M["b"], M["x"]], device=self.dev)
        L = self.lev[-1]; self._smooth(L, 12, (0, 1)); self._smooth(L, 12, (1, 0))
        for l in range(len(self.lev) - 2, -1, -1):
            L, M = self.lev[l], self.lev[l + 1]; wp.launch(prolong, dim=L["m"], inputs=[M["x"], M["f"], L["d"], L["x"]], device=self.dev); self._smooth(L, 2, (1, 0))

    def precond(self):                                                       # r -> z
        wp.copy(self.lev[0]["b"], self.r)
        if self.graph is None and self.dev.is_cuda:
            wp.capture_begin(self.dev); self._cycle(); self.graph = wp.capture_end(self.dev)
        if self.graph is not None: wp.capture_launch(self.graph)
        else: self._cycle()

    def solve(self, b, x, tol=1e-3, maxit=60):
        dot = lambda u, v: float(wp.utils.array_inner(u.flatten(), v.flatten())); L = self.lev[0]; full = L["n"]
        nb = math.sqrt(dot(b, b)); self.its = 0
        if nb == 0.0: x.zero_(); return 0.0
        wp.launch(residual, dim=L["m"], inputs=[*L["a"], L["d"], b, x, self.r], device=self.dev); e = math.sqrt(dot(self.r, self.r)) / nb
        if e < tol: return e
        self.precond(); wp.copy(self.p, self.z); rz = dot(self.r, self.z)
        for it in range(maxit):
            wp.launch(matvec, dim=L["m"], inputs=[*L["a"], L["d"], self.p, self.q], device=self.dev); a = rz / dot(self.p, self.q)
            wp.launch(axpy, dim=full, inputs=[a, self.p, x], device=self.dev); wp.launch(axpy, dim=full, inputs=[-a, self.q, self.r], device=self.dev)
            self.its = it + 1; e = math.sqrt(dot(self.r, self.r)) / nb
            if e < tol: break
            self.precond(); rn = dot(self.r, self.z); wp.launch(xpay, dim=full, inputs=[self.z, rn / rz, self.p], device=self.dev); rz = rn
        return e


class Flow:
    """x, y, z: cell borders in metres including one border cell at each end. code: cell codes (nx, ny, nz)."""

    def __init__(self, x, y, z, code, nu=1.6e-5, al=2.25e-5, gbeta=0.0, T0=0.0, les=0.0, dev="cuda:0"):
        self.dev = wp.get_device(dev); self.x, self.y, self.z = (np.asarray(v, float) for v in (x, y, z)); d = [np.diff(v) for v in (self.x, self.y, self.z)]; self.d = d
        self.n = n = tuple(len(v) for v in d); assert tuple(code.shape) == n
        a1 = lambda v: wp.array(np.asarray(v, np.float32), dtype=F, device=self.dev); self.zeros = z3 = lambda s=n: wp.zeros(s, dtype=F, device=self.dev)
        self.dn, self.hn = [a1(v) for v in d], [a1(spacing(v)) for v in d]
        self.C = wp.array(code.astype(np.uint8), dtype=wp.uint8, device=self.dev)
        N = [tuple(v + (a == b) for b, v in enumerate(n)) for a in range(3)]; self.N = N
        self.U = [z3(s) for s in N]; self.R = [z3(s) for s in N]; self.R0 = [z3(s) for s in N]
        self.P, self.b, self.nt, self.T, self.wall = z3(), z3(), z3(), z3(), z3()
        self.T.fill_(T0); self.S = {}; self.Tr, self.Tr0 = z3(), z3(); self.peak = wp.zeros(1, dtype=F, device=self.dev)
        self.nu, self.al, self.gbeta, self.T0, self.les = nu, al, gbeta, T0, les; self.t, self.dt, self.dt0, self.count, self.heat = 0.0, None, None, 0, gbeta != 0.0
        self.press = Pressure(self.C, d, self.dev); self.drag = None          # drag: array of the filter mats, see damp()

    def scalar(self, name, body, amb=0.0, al=2.25e-5, prt=0.9):
        """Adds a gas-like tracer. body: value held by body cells, negative = sealed wall."""
        s = np.where(self.C.numpy() == SOLID, body, 0.0).astype(np.float32); self.S[name] = dict(c=wp.array(s, dtype=F, device=self.dev), r=self.zeros(), r0=self.zeros(), amb=amb, al=al, prt=prt)

    def set_u(self, ax, a): self.U[ax].assign(np.asarray(a, np.float32))

    def step(self, cfl=0.45, tol=1e-3, dtmax=1e9):
        d, h, C, dev = self.dn, self.hn, self.C, self.dev; U, V, W = self.U; m = [v - 2 for v in self.n]
        if self.les > 0: wp.launch(wale, dim=m, inputs=[C, U, V, W, *d, *h, self.les, self.nt], device=dev)
        self.peak.zero_(); wp.launch(cell_speed, dim=m, inputs=[C, U, V, W, self.nt, *d, max(self.nu, self.al), self.peak], device=dev); top = float(self.peak.numpy()[0])
        dt = min(cfl / max(top, 1e-9), dtmax, 1.2 * self.dt if self.dt else 1e9); w = dt / self.dt if self.dt else 0.0; self.dt = dt
        a, b = dt * (1 + 0.5 * w), -dt * 0.5 * w                               # Adams-Bashforth 2 with changing step, first step Euler
        if w == 0.0: a, b = dt, 0.0
        wp.launch(rate_u, dim=[m[0] + 1, m[1], m[2]], inputs=[C, U, V, W, self.nt, *d, *h, self.nu, self.R[0]], device=dev)
        wp.launch(rate_v, dim=[m[0], m[1] + 1, m[2]], inputs=[C, U, V, W, self.nt, *d, *h, self.nu, self.wall, self.R[1]], device=dev)
        wp.launch(rate_w, dim=[m[0], m[1], m[2] + 1], inputs=[C, U, V, W, self.T, self.nt, *d, *h, self.nu, self.gbeta, self.T0, self.R[2]], device=dev)
        if self.heat:
            wp.launch(rate_s, dim=m, inputs=[C, U, V, W, self.T, self.nt, *d, *h, self.al, 0.9, self.T0, INSULATED / 10, self.Tr], device=dev)
            wp.launch(advance, dim=self.n, inputs=[self.T, self.Tr, self.Tr0, a, b], device=dev); self.Tr, self.Tr0 = self.Tr0, self.Tr
        for s in self.S.values():
            wp.launch(rate_s, dim=m, inputs=[C, U, V, W, s["c"], self.nt, *d, *h, s["al"], s["prt"], s["amb"], 0.0, s["r"]], device=dev)
            wp.launch(advance, dim=self.n, inputs=[s["c"], s["r"], s["r0"], a, b], device=dev); s["r"], s["r0"] = s["r0"], s["r"]
        for q in range(3):
            wp.launch(advance, dim=self.N[q], inputs=[self.U[q], self.R[q], self.R0[q], a, b], device=dev)
            if self.drag is not None: wp.launch(damp, dim=[v + (q == c) for c, v in enumerate(m)], inputs=[C, self.U[q], self.drag, dt, q], device=dev)
            wp.launch(open_faces, dim=[v + (q == c) for c, v in enumerate(m)], inputs=[C, self.U[q], h[q], dt, q], device=dev)
        self.R, self.R0 = self.R0, self.R
        wp.launch(minus_div, dim=m, inputs=[C, *self.U, *d, 1.0 / dt, self.b], device=dev); self.err = self.press.solve(self.b, self.P, tol=tol)
        for q in range(3): wp.launch(correct, dim=[v + (q == c) for c, v in enumerate(m)], inputs=[C, self.U[q], self.P, h[q], dt, q], device=dev)
        self.t += dt; self.count += 1; return dt

    def divergence(self):
        """Largest net flow out of a cell, relative to the largest flow through a cell face."""
        wp.launch(minus_div, dim=[v - 2 for v in self.n], inputs=[self.C, *self.U, *self.dn, 1.0, self.b], device=self.dev); return float(np.abs(self.b.numpy()).max())
