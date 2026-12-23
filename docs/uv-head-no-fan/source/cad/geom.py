"""Single source of truth for the UV line head: every dimension, in mm.   Version 2 without fan: one folded aluminium hood is roof, side walls, light skirt and plug cover, and gives the heat to the air.

World frame : X along the light line, Y along the belt, Z up, origin on the mean flour surface.
Bar frame   : x = X, u = across the bar (+ = away from the camera), w = along the light path (0 = apparent LED emitter).
World from bar: Y = (L - w) sin(TILT) + u cos(TILT),  Z = (L - w) cos(TILT) - u sin(TILT).
The second bar is the first one turned 180 degrees about Z."""
import math

TILT, L = 32.5, 46.30                                  # as rev B and the water-cooled head
_s, _c = math.sin(math.radians(TILT)), math.cos(math.radians(TILT))


def YZ(u, w):
    return (L - w) * _s + u * _c, (L - w) * _c - u * _s


def UW(Y, Z):
    return Y * _c - Z * _s, L - (Y * _s + Z * _c)


# ---------------------------------------------------------------- optics (same bought parts as rev A, filter and lens 1 mm further from the rod)
LED_SIZE, LED_H, LED_TOP = 3.5, 1.23, 0.55
ROD_D, ROD_W, GLASS_LEN = 10.0, 6.15, 50.0
FILT_W0, FILT_T, FILT_WIDTH = 23.05, 2.0, 12.0          # lies on the flat side of the lens, 0.1 mm PTFE tape between them
LENS_W0, LENS_CT, LENS_ET, LENS_R, LENS_WIDTH, LENS_LEN = 25.15, 3.60, 1.50, 10.34, 12.5, 25.0
MIRROR_X = 25.25                                      # polished faces of the two end plates

# ---------------------------------------------------------------- LED board
CU_W = -0.73                                          # top copper plane
PCB_T, PCB_HW, PCB_X0, PCB_X1 = 1.6, 12.3, -43.2, 28.0
PCB_BACK = CU_W - PCB_T                               # -2.33
PAD_T = 0.17                                          # graphite pad, compressed
SEAT_W = PCB_BACK - PAD_T                             # -2.50, face of the carrier
PCB_SCREWS = [(x, u) for x in (-24.0, 0.0, 24.0) for u in (-9.4, 9.4)]
PCB_DEEP = 4.5                                        # M3 holes behind the board, for screws M3 x 5: deeper ones would come out of the outside wall
TERM_X, TERM_U = (-28.6, -41.7), (-4.1, 4.1)          # two WAGO 2060-452 blocks: x range, centre u

# ---------------------------------------------------------------- cartridge rail (u > 0 side; the other one is its mirror image)
RAIL_LEN = 50.5
RAIL = [(3.6, 1.4), (3.6, 2.574), (5.4, 5.142),                       # hook with the 35 deg facet that locates the rod
        (5.4, 7.6), (6.3, 7.6), (6.3, 9.6), (5.4, 9.6),               # groove for the 2 mm silicone cord
        (5.4, 22.65), (6.25, 22.65), (6.25, 24.95), (6.40, 24.95),    # one stepped groove: filter in the upper part, it lies on the lens
        (6.40, 27.10), (5.6, 27.10),                                  # lens in the lower part, it rests on the (5.6, 27.10) edge
        (5.6, 28.20), (6.70, 28.20), (7.93, 26.00),                   # slim nose: outside parallel to the edge of the camera space, 0.8 mm wall beside the lens pocket
        (12.2, 15.0), (12.2, 4.5), (14.7, 4.5), (14.7, 1.6), (12.2, 1.6), (12.2, 1.4)]
CORD_D, CORD_U, CORD_W = 2.0, 5.3, 8.6
RAIL_HOLES = [(8.8, 5.5), (8.8, 14.5)]                # M3 x 8 deep, both ends, centred in the 6.8 mm web

# ---------------------------------------------------------------- end mirror plate (symmetric in u, polished on one face)
MP_T = 2.0
MP_HALF = [(0.0, 1.0), (5.5, 1.0), (5.5, 1.4), (12.3, 1.4), (12.3, 15.0), (7.75, 26.0), (6.5, 28.3), (6.0, 29.8), (6.0, 36.6), (4.4, 38.6),
           (1.0, 40.9), (0.0, 40.9)]
MP_CSK = [(8.8, 5.5)]                                 # countersunk M3
MP_PLAIN = [(8.8, 14.5)]                              # 3.4 mm, for the stand-offs
ROD_PUSH_D = 4.0                                      # hole to push the rod out

# ---------------------------------------------------------------- carrier (one per bar, symmetric in x). It leads the heat of the LEDs up to the roof of the hood
CAR_LEN = 104.5                                       # between the side plates
LEG_IN, LEG_OUT, LEG_TIP, SLOT_U, SLOT_W0, SLOT_W1 = 12.6, 17.2, 6.5, 15.0, 1.45, 4.65
Y_BACK, Y_NECK, CAR_TOP = 41.0, 22.0, 88.4            # outside face, inside face of the upper part, top (the roof of the hood lies on it, with a graphite pad between)
TOP_CH = 2.0                                          # chamfer of the upper outside edge: room for the bend of the hood
SHELF_Y, SHELF_Z = 13.6, 57.5                         # shelf for the thermostats: inner edge, height. Below the M12 plugs
END_SCREWS = [(33.0, 66.0), (18.2, 53.6)]             # (Y, Z), M4 in both end faces
STAT_X, STAT_Y = (-16.0, 16.0), 17.8                  # thermostats lie on the shelf, one clip K1 holds both
NTC_X, NTC_DEEP = (-33.0, 33.0), 9.5                  # temperature probe, hole from the shelf
CLIP, CLIP_T = (44.0, 7.6), 2.0                       # clip K1: length, width, thickness
WIRE_D = 8.75                                         # the inner leg is cut back at both ends: way of the LED wires into the space under the plugs


def seat_z(Y):
    """Height of the LED face (carrier) at the depth Y."""
    (y0, z0), (y1, z1) = YZ(-LEG_IN, SEAT_W), YZ(LEG_IN, SEAT_W); return z0 + (Y - y0) * (z1 - z0) / (y1 - y0)


def leg_z(Y):
    """Height of the inner side of the carrier (parallel to the light) at the depth Y."""
    return (Y + LEG_OUT * _c) / _s * _c + LEG_OUT * _s


def carrier_profile():
    """Closed outline in world (Y, Z)."""
    p = [YZ(-LEG_OUT, LEG_TIP), YZ(-LEG_IN, LEG_TIP), YZ(-LEG_IN, SLOT_W1), YZ(-SLOT_U, SLOT_W1), YZ(-SLOT_U, SLOT_W0), YZ(-LEG_IN, SLOT_W0),
         YZ(-LEG_IN, SEAT_W), YZ(LEG_IN, SEAT_W), YZ(LEG_IN, SLOT_W0), YZ(SLOT_U, SLOT_W0), YZ(SLOT_U, SLOT_W1), YZ(LEG_IN, SLOT_W1),
         YZ(LEG_IN, LEG_TIP), YZ(LEG_OUT, LEG_TIP)]
    y0, z0 = YZ(LEG_OUT, LEG_TIP); k = (Y_BACK - y0) / _s
    return p + [(Y_BACK, z0 + k * _c), (Y_BACK, CAR_TOP - TOP_CH), (Y_BACK - TOP_CH, CAR_TOP), (Y_NECK, CAR_TOP), (Y_NECK, SHELF_Z), (SHELF_Y, SHELF_Z), (SHELF_Y, leg_z(SHELF_Y))]


# ---------------------------------------------------------------- housing
SP_T, SP_X = 5.0, CAR_LEN / 2                         # side plates: thickness, inner face
SP_X1 = SP_X + SP_T                                   # outer face 57.25
SP_HW, SP_Z0, SP_Z1 = 41.0, 8.0, CAR_TOP              # half width, lower and upper edge: plain rectangles now
STANDOFF = SP_X1 - (MIRROR_X + MP_T)                  # 30.0
FRONT_T = 3.0
FRONT_HALF = [(0.0, -11.5), (5.5, -11.5), (13.0, 0.0), (16.5, 0.6), (16.5, 15.5), (9.5, 28.4), (5.6, 34.8), (1.0, 38.8), (0.0, 38.8)]
THUMB_W = -5.8
# drawer contact: magnetic sensor 3 x 9 mm in side plate H1, magnet 4 x 3 mm in the drawer front, face to face. Both holes of the front get a magnet, so a drawer fits left and right
REED_D, REED_L, REED_HOLE, REED_UW = 3.0, 9.0, 3.1, (6.4, -3.7)
MAG_D, MAG_T, MAG_HOLE = 4.0, 3.0, 4.1
NOTCH_HALF = [(0.0, 1.0 - 0.6), (15.3, 1.0), (15.3, 5.1), (12.9, 5.1), (12.9, 15.3), (8.3, 26.7), (6.9, 29.2), (6.5, 30.6), (6.5, 60.0), (0.0, 60.0)]
LINER_T, LINER_Y, LINER_Z = 1.5, 10.6, (52.0, CAR_TOP - 0.5)   # camera tunnel: one folded sheet, two walls and an end wall
LINER_X = -30.6                                       # inner face of the end wall. Between it and H2 is the room for the M12 plugs and their wires
FLOOR_W, FLOOR_X1 = 8.5, -52.05                       # flap at the lower edge of the end wall, closes that room downwards: half width, end (tab goes on into H2)
LINER_TABS, FLOOR_TAB, SLOT_W, SLOT_PLAY = [(57.0, 71.0)], 5.0, 2.0, 0.8              # tabs of the 1.5 mm sheet; slots 2 mm wide, 0.8 mm longer than the tab, full radius ends
BEND_R = 1.5
# hood H4: one folded sheet. It also hides the plugs, so the sides behind the plug plate end higher, above the rail of the gantry
HOOD_T, HOOD_Y, HOOD_R = 3.0, 41.5, 3.0               # thickness, inner half width, inner bend radius
HOOD_X0, HOOD_X1 = -127.0, SP_X1                      # ends: behind the plugs, flush with side plate H1
HOOD_ZI = CAR_TOP + PAD_T                             # inner face of the roof
HOOD_TOP = HOOD_ZI + HOOD_T                           # outer face of the roof, top of the head
HOOD_Z0, HOOD_ZP, HOOD_XP = 8.0, 32.0, -58.5          # lower edge beside the light bars (this is the light skirt), lower edge of the part over the plugs, step between them
HOOD_SCREWS = [(x, 31.0) for x in (-40.0, 0.0, 40.0)] # M4 x 12 countersunk, from above into each carrier
HOOD_PAD = (102.0, 15.0, 31.0)                        # graphite pad T4 on top of each carrier: length, width, middle Y
COVER_OPEN = (60.0, 20.8)                             # opening for the camera (X, Y)
M12_YZ = [(-10.7, 70.0), (10.7, 70.0)]                # side by side in the middle, behind the end wall of the camera tunnel
MOUNT_L = [(y, z) for y in (-25.8, 25.8) for z in (54.6, 41.6)]                                   # M5 threads in H2, below the plugs


def slot_half(Z):
    """Half width the camera needs at height Z."""
    return 1.5 + 0.06 * Z


if __name__ == "__main__":
    def rep(name, pts):
        worst = min((abs(YZ(-abs(u), w)[0]) - slot_half(YZ(-abs(u), w)[1]), u, w) for u, w in pts)
        low = min((YZ(s * u, w)[1], u, w) for u, w in pts for s in (-1, 1))
        y, z = YZ(-worst[1], worst[2]); print(f"{name:12s} camera margin {worst[0]:.2f} at u={worst[1]}, w={worst[2]} (free half width {y:.2f} at Z {z:.1f})   lowest Z {low[0]:.2f}")
    rep("rail", RAIL)
    rep("carrier leg", [(LEG_OUT, LEG_TIP), (LEG_OUT, -9.0)])
    print("end plate tip lowest Z", round(min(YZ(s * u, w)[1] for u, w in MP_HALF for s in (-1, 1)), 2),
          "closest to mid plane Y", round(min(YZ(-u, w)[0] for u, w in MP_HALF), 2))
    print("front plate lowest Z", round(min(YZ(s * u, w)[1] for u, w in FRONT_HALF for s in (-1, 1)), 2),
          "mid plane", round(min(YZ(-u, w)[0] for u, w in FRONT_HALF), 2),
          "outer Y above z=31.6:", round(max(YZ(u, w)[0] for u, w in FRONT_HALF if YZ(u, w)[1] > 31.6), 2), " thumb screw head outer Y", round(YZ(0, THUMB_W)[0] + 8, 2))
    print("lens vertex Z", round(YZ(0, LENS_W0 + LENS_CT)[1], 2), " wall behind the LED pocket", round(Y_BACK - YZ(LEG_IN, SEAT_W)[0], 2), " behind the slot", round(Y_BACK - YZ(SLOT_U, SLOT_W0)[0], 2))
    d = lambda a, b: round(math.hypot(a[0] - b[0], a[1] - b[1]), 1); th = YZ(0, THUMB_W)
    print("screws apart", d(*END_SCREWS), " screw to thumb screw", [d(th, q) for q in END_SCREWS], " side plates, metal beside the drawer opening", round(SP_HW - max(YZ(u, w)[0] for u, w in NOTCH_HALF), 2), " beside a countersink", round(SP_HW - END_SCREWS[0][0] - 4.3, 2), " mounting thread to countersinks", [round(d(MOUNT_L[2], q) - 6.4, 2) for q in END_SCREWS])
    print("M12 to screw", [d(M12_YZ[1], q) for q in END_SCREWS], " M12 above the shelf", round(M12_YZ[1][1] - 7.25 - SHELF_Z, 2), " M12 flange above the bracket", round(M12_YZ[1][1] - 10.2 - 56.5, 2), " hood screw to end screw", round(CAR_TOP - 11 - END_SCREWS[0][1] - 1.65, 2), " drawer front to the inside of the hood", round(HOOD_Y - max(YZ(u, w)[0] for u, w in FRONT_HALF), 2))
    print(f"head: {HOOD_TOP - 4.02:.1f} high, {2 * (HOOD_Y + HOOD_T):.1f} wide, hood {HOOD_X1 - HOOD_X0:.2f} long")
    print("carrier corners", [tuple(round(v, 2) for v in p) for p in carrier_profile()])
