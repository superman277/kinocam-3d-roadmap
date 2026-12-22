"""Single source of truth for the UV line head: every dimension, in mm.

World frame : X along the light line, Y along the belt, Z up, origin on the mean flour surface.
Bar frame   : x = X, u = across the bar (+ = away from the camera), w = along the light path (0 = apparent LED emitter).
World from bar: Y = (L - w) sin(TILT) + u cos(TILT),  Z = (L - w) cos(TILT) - u sin(TILT).
The second bar is the first one turned 180 degrees about Z."""
import math

TILT, L = 31.0, 45.25
_s, _c = math.sin(math.radians(TILT)), math.cos(math.radians(TILT))


def YZ(u, w):
    return (L - w) * _s + u * _c, (L - w) * _c - u * _s


def UW(Y, Z):
    return Y * _c - Z * _s, L - (Y * _s + Z * _c)


# ---------------------------------------------------------------- optics (final traced layout)
LED_SIZE, LED_H, LED_TOP = 3.5, 1.23, 0.55
ROD_D, ROD_W, GLASS_LEN = 10.0, 6.15, 50.0
FILT_W0, FILT_T, FILT_WIDTH = 22.05, 2.0, 12.0          # lies on the flat side of the lens, 0.1 mm PTFE tape between them
LENS_W0, LENS_CT, LENS_ET, LENS_R, LENS_WIDTH, LENS_LEN = 24.15, 3.60, 1.50, 10.34, 12.5, 25.0
MIRROR_X = 25.25                                      # polished faces of the two end plates

# ---------------------------------------------------------------- LED board
CU_W = -0.73                                          # top copper plane
PCB_T, PCB_HW, PCB_X0, PCB_X1 = 1.6, 12.3, -43.2, 28.0
PCB_BACK = CU_W - PCB_T                               # -2.33
PAD_T = 0.17                                          # graphite pad, compressed
SEAT_W = PCB_BACK - PAD_T                             # -2.50, face of the carrier
PCB_SCREWS = [(x, u) for x in (-24.0, 0.0, 24.0) for u in (-9.4, 9.4)]
TERM_X, TERM_U = (-28.6, -41.7), (-4.1, 4.1)          # two WAGO 2060-452 blocks: x range, centre u

# ---------------------------------------------------------------- cartridge rail (u > 0 side; the other one is its mirror image)
RAIL_LEN = 50.5
RAIL = [(3.6, 1.4), (3.6, 2.574), (5.4, 5.142),                       # hook with the 35 deg facet that locates the rod
        (5.4, 7.6), (6.3, 7.6), (6.3, 9.6), (5.4, 9.6),               # groove for the 2 mm silicone cord
        (5.4, 21.65), (6.25, 21.65), (6.25, 23.95), (6.40, 23.95),    # one stepped groove: filter in the upper part, it lies on the lens
        (6.40, 26.10), (5.6, 26.10),                                  # lens in the lower part, it rests on the (5.6, 26.10) edge
        (5.6, 28.1), (6.1, 28.6), (6.9, 27.9), (7.5, 26.2),           # lip protecting the lens
        (12.2, 15.0), (12.2, 4.5), (14.7, 4.5), (14.7, 1.6), (12.2, 1.6), (12.2, 1.4)]
CORD_D, CORD_U, CORD_W = 2.0, 5.3, 8.6
RAIL_HOLES = [(8.8, 5.5), (8.8, 14.5)]                # M3 x 8 deep, both ends, centred in the 6.8 mm web

# ---------------------------------------------------------------- end mirror plate (symmetric in u, polished on one face)
MP_T = 2.0
MP_HALF = [(0.0, 1.0), (5.5, 1.0), (5.5, 1.4), (12.3, 1.4), (12.3, 15.0), (7.3, 26.2), (6.8, 27.9), (5.6, 28.8), (5.6, 35.6), (4.2, 38.0),
           (1.0, 40.0), (0.0, 40.0)]
MP_CSK = [(8.8, 5.5)]                                 # countersunk M3
MP_PLAIN = [(8.8, 14.5)]                              # 3.4 mm, for the stand-offs
ROD_PUSH_D = 4.0                                      # hole to push the rod out

# ---------------------------------------------------------------- carrier (one per bar, symmetric in x)
CAR_LEN = 104.5
LEG_IN, LEG_OUT, LEG_TIP, SLOT_U, SLOT_W0, SLOT_W1 = 12.6, 17.2, 6.5, 15.0, 1.45, 4.65
Y_BACK, FLANGE_T, FLANGE_Z0, FLANGE_Z1 = 37.0, 9.0, 70.0, 88.0
SINK_SCREWS = [(x, z) for x in (-30.0, 0.0, 30.0) for z in (60.0, 80.0)]
END_SCREWS = [(31.8, 84.0), (31.0, 57.0)]             # (Y, Z), M4 in both end faces
SENSOR_Y, STAT_X, NTC_X = 32.5, (-15.0, 15.0), (-22.5, 22.5)   # pockets in the top edge: thermostats and temperature probe
CABLE_Y, CABLE_D = (14.5, 23.5), 8.75                 # open channel in both end faces for the LED wires


def carrier_profile():
    """Closed outline in world (Y, Z)."""
    p = [YZ(-LEG_OUT, LEG_TIP), YZ(-LEG_IN, LEG_TIP), YZ(-LEG_IN, SLOT_W1), YZ(-SLOT_U, SLOT_W1), YZ(-SLOT_U, SLOT_W0), YZ(-LEG_IN, SLOT_W0),
         YZ(-LEG_IN, SEAT_W), YZ(LEG_IN, SEAT_W), YZ(LEG_IN, SLOT_W0), YZ(SLOT_U, SLOT_W0), YZ(SLOT_U, SLOT_W1), YZ(LEG_IN, SLOT_W1),
         YZ(LEG_IN, LEG_TIP), YZ(LEG_OUT, LEG_TIP)]
    y0, z0 = YZ(LEG_OUT, LEG_TIP)
    k = (Y_BACK - y0) / _s
    p += [(Y_BACK, z0 + k * _c), (Y_BACK, FLANGE_Z1), (Y_BACK - FLANGE_T, FLANGE_Z1), (Y_BACK - FLANGE_T, FLANGE_Z0), YZ(-LEG_OUT, -9.0)]
    return p


# ---------------------------------------------------------------- heatsink Fischer SK 47, 200 x 40, cut to 150 mm
SK_W, SK_H, SK_BASE, SK_LEN, SK_Z0 = 200.0, 40.0, 10.0, 150.0, 32.0
SINK_PAD = (104.0, 55.0, 32.5)                        # graphite pad between carrier and heatsink: length, height, lower edge Z
SINK_Y = Y_BACK + PAD_T                               # contact face of the heatsink

# ---------------------------------------------------------------- housing
SP_T, SP_X = 5.0, CAR_LEN / 2                         # side plates: thickness, inner face
SP_X1 = SP_X + SP_T                                   # outer face 57.25
SP_HW, SP_HW_LOW, SP_ZSTEP, SP_Z0, SP_Z1 = 36.8, 43.0, 31.4, 8.0, 131.8
STANDOFF = SP_X1 - (MIRROR_X + MP_T)                  # 30.0
FRONT_T = 3.0
FRONT_HALF = [(0.0, -15.0), (5.0, -15.0), (14.0, 0.0), (16.5, 0.6), (16.5, 15.5), (9.5, 28.4), (5.6, 34.8), (1.0, 38.8), (0.0, 38.8)]
THUMB_W = -9.0
# drawer contact: magnetic sensor 3 x 9 mm in side plate H1, magnet 4 x 3 mm in the drawer front, face to face. Both holes of the front get a magnet, so a drawer fits left and right
REED_D, REED_L, REED_HOLE, REED_UW = 3.0, 9.0, 3.1, (4.8, -4.9)
MAG_D, MAG_T, MAG_HOLE = 4.0, 3.0, 4.1
NOTCH_HALF = [(0.0, 1.0 - 0.6), (15.3, 1.0), (15.3, 5.1), (12.9, 5.1), (12.9, 15.3), (8.1, 26.7), (6.2, 29.4), (6.2, 60.0), (0.0, 60.0)]
LINER_T, LINER_Y, LINER_Z = 1.5, 12.6, (57.0, 130.3)
SKIRT_T, SKIRT_Y, SKIRT_Z = 1.5, 38.7, (8.0, 30.9)
LINER_TABS, SKIRT_TABS, TAB_SLOT = [(70.0, 82.0), (106.0, 118.0)], [(12.0, 24.0)], (2.0, 12.8)     # tabs 1.5 x 12, slots with full radius ends
COVER_T, BEND_R, TAB_W, TAB_H = 1.5, 1.5, 24.0, 13.5
M12_YZ = [(-24.5, 108.0), (24.5, 108.0)]
MOUNT_YZ = [(y, z) for y in (-24.0, 24.0) for z in (66.0, 92.0)]


def slot_half(Z):
    """Half width the camera needs at height Z."""
    return 1.5 + 0.06 * Z


if __name__ == "__main__":
    def rep(name, pts):
        worst = min((abs(YZ(-abs(u), w)[0]) - slot_half(YZ(-abs(u), w)[1]), u, w) for u, w in pts)
        low = min((YZ(s * u, w)[1], u, w) for u, w in pts for s in (-1, 1))
        print(f"{name:12s} camera margin {worst[0]:.2f} at u={worst[1]}, w={worst[2]}   lowest Z {low[0]:.2f}")
    rep("rail", RAIL)
    rep("carrier leg", [(LEG_OUT, LEG_TIP), (LEG_OUT, -9.0)])
    print("end plate tip lowest Z", round(min(YZ(s * u, w)[1] for u, w in MP_HALF for s in (-1, 1)), 2),
          "closest to mid plane Y", round(min(YZ(-u, w)[0] for u, w in MP_HALF), 2))
    print("front plate lowest Z", round(min(YZ(s * u, w)[1] for u, w in FRONT_HALF for s in (-1, 1)), 2),
          "mid plane", round(min(YZ(-u, w)[0] for u, w in FRONT_HALF), 2),
          "outer Y above z=31.6:", round(max(YZ(u, w)[0] for u, w in FRONT_HALF if YZ(u, w)[1] > 31.6), 2))
    print("lens vertex Z", round(YZ(0, 27.75)[1], 2), " carrier corners", [tuple(round(v, 2) for v in p) for p in carrier_profile()])
