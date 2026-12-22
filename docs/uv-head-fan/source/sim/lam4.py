"""The heatsink tube Fischer LAM 4 and the fans, as data.  Profile measured from the drawing in the Fischer data sheet (mm).
Section coordinates: a = depth, 0 at the face that touches the carrier, 40 at the outside; b = height, -20 to 20."""
import numpy as np

SIDE, WALL = 40.0, 3.0
FINS = [(0.0, 12.2), (3.0, 11.5), (6.0, 8.9), (9.0, 5.85), (12.0, 2.9)]        # distance from the middle, length from the wall; mirrored, on all four sides
T_ROOT, T_TIP = 1.50, 1.15                                                      # fin thickness at the wall and at the tip

# published thermal resistance, K/W, read from the diagram in the data sheet LAM 4 (length mm: value)
SHEET_24V = {50: 1.11, 75: 0.90, 100: 0.76, 125: 0.68, 150: 0.62}               # fan ebm-papst 414 JHH, 24 m3/h free flow
SHEET_5V = {50: 1.55, 75: 1.34, 100: 1.19, 125: 1.11, 150: 1.06}                # fan ebm-papst 405, 10 m3/h free flow

# fan curve Sanyo Denki 9WPA0412P3G001 at 100 %, 22200 rpm, read from the San Ace general catalogue p. 365: flow m3/min, static pressure Pa
CURVE = np.array([(0, 555), (.05, 520), (.10, 471), (.15, 412), (.20, 335), (.225, 293), (.25, 261), (.30, 242), (.35, 236), (.40, 219), (.45, 193), (.50, 159), (.55, 110), (.60, 43), (.63, 0)])
FANS = {                                                                         # name: (free flow m3/h, pressure at zero flow Pa, electric W, rpm)
    "9WPA0424H3001": (31.2, 375.0, 4.1, 18500),                                 # weaker sister type, 24 V, IP68
    "9WPA0424P3G001": (37.8, 555.0, 6.0, 22200),                                # chosen: 24 V, IP68
    "414 JHH": (24.0, 215.0, 3.6, 13000),                                       # pressure from the sister type 414 J/2HH
    "405": (10.0, 215.0 * (6000 / 13000) ** 2, 0.9, 6000)}                      # pressure scaled from the 414 with the speed


def fan_pressure(name, Q):
    """Static pressure (Pa) of a fan at the flow Q (m3/h): shape of the measured San Ace curve, scaled to free flow and pressure of the type."""
    q, p = FANS[name][:2]; return np.interp(np.asarray(Q) / q, CURVE[:, 0] / CURVE[-1, 0], CURVE[:, 1] / CURVE[0, 1]) * p


def metal(a, b):
    """True where the section is aluminium. a, b: arrays in mm."""
    a, b = np.asarray(a, float), np.asarray(b, float); inside = (a >= 0) & (a <= SIDE) & (np.abs(b) <= SIDE / 2)
    m = (a < WALL) | (a > SIDE - WALL) | (np.abs(b) > SIDE / 2 - WALL)
    for along, off in ((a, b), (SIDE - a, b), (b + SIDE / 2, a - SIDE / 2), (SIDE / 2 - b, a - SIDE / 2)):
        s = along - WALL                                                         # distance from the inner wall
        for p, L in FINS:
            half = 0.5 * (T_ROOT + (T_TIP - T_ROOT) * np.clip(s / L, 0, 1)); r = T_TIP / 2; d = np.abs(np.abs(off) - p)
            m |= (s < L - r) & (d < half) | ((s - (L - r)) ** 2 + d ** 2 < r * r)
    return inside & m


def section_data(h=0.05):
    v = np.arange(h / 2, SIDE, h); a, b = np.meshgrid(v, v - SIDE / 2, indexing="ij"); m = metal(a, b); solid = m.sum() * h * h
    edges = (m[1:] != m[:-1]).sum() + (m[:, 1:] != m[:, :-1]).sum()
    return dict(metal_mm2=round(solid, 1), air_mm2=round(SIDE ** 2 - solid, 1), kg_per_100mm=round(solid * 0.1 * 2.7e-3, 3))


if __name__ == "__main__": print(section_data())
