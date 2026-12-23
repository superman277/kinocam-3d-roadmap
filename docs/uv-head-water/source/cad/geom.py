"""Single source of truth for the UV line head: every dimension, in mm.   REV W: water-cooled. Light, camera gap and drawers as in rev B; new: carrier with a water channel, flat cover, tunnel.

World frame : X along the light line, Y along the belt, Z up, origin on the mean flour surface.
Bar frame   : x = X, u = across the bar (+ = away from the camera), w = along the light path (0 = apparent LED emitter).
World from bar: Y = (L - w) sin(TILT) + u cos(TILT),  Z = (L - w) cos(TILT) - u sin(TILT).
The second bar is the first one turned 180 degrees about Z. Water: in at -X into the +Y bar, across at +X (drawer side), back through the -Y bar, out at -X."""
import math

TILT, L = 32.5, 46.30                                  # as rev B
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

# ---------------------------------------------------------------- carrier (one per bar, symmetric in x). It is the cooler: one straight water channel from end to end
CAR_LEN = 104.5                                       # between the side plates
LEG_IN, LEG_OUT, LEG_TIP, SLOT_U, SLOT_W0, SLOT_W1 = 12.6, 17.2, 6.5, 15.0, 1.45, 4.65
Y_BACK, Y_NECK, CAR_TOP = 38.4, 22.0, 76.4            # outside face (it is the outer wall of the head), inside face of the upper part, top (the cover lies on it)
SHELF_Y, SHELF_Z = 13.6, 57.5                         # shelf for the thermostats: inner edge, height. Below the M12 plugs
BORE_D, BORE_YZ = 6.0, (29.2, 67.0)                   # water channel, as wide as the fittings: at 8 mm the water shot through as a jet and hardly touched the wall (sim/channel.py). Its height leaves 8 mm between the thumb screws of the drawers and the water elbow
BOSS_D, BOSS_L = 14.0, 5.5                            # round ends: pass through the side plates, so that every water joint lies outside the housing. They also locate the plates
PORT_CORE, PORT_DEPTH = 8.8, 9.0                      # G1/8 at both ends
END_SCREWS = [(32.6, 50.2), (18.2, 53.6)]             # (Y, Z), M4 in both end faces
STAT_X, STAT_Y = (-16.0, 16.0), 17.8                  # thermostats lie on the shelf, one clip K1 holds both
NTC_X, NTC_DEEP = (-33.0, 33.0), 9.5                  # temperature probe, hole from the shelf
CLIP, CLIP_T = (44.0, 7.6), 2.0                       # clip K1: length, width, thickness
WIRE_D = 8.75                                         # the inner leg is cut back at both ends: way of the LED wires into the space under the plugs
LID_XY = (40.0, 34.4)                                 # M3 threads in the top for the cover, on the outside of the water channel: 2.4 mm of metal between them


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
    return p + [(Y_BACK, z0 + k * _c), (Y_BACK, CAR_TOP), (Y_NECK, CAR_TOP), (Y_NECK, SHELF_Z), (SHELF_Y, SHELF_Z), (SHELF_Y, leg_z(SHELF_Y))]


# ---------------------------------------------------------------- water fittings (Festo NPQH, data sheet 2023/05) and tube
FIT_HEX, FIT_D, FIT_OUT, FIT_THREAD, FIT_IN = 13.0, 14.0, 18.5, 5.0, 16.0        # straight 578340: hexagon, largest diameter, length outside the thread, thread, depth of the tube
ELB_AXIS, ELB_LEN = 13.0, 22.5                        # elbow 578282: sealing face to tube axis, screw axis to tube end
TUBE_OD, TUBE_ID = 8.0, 6.0                           # polyethylene tube
JUMPER = 2 * (BORE_YZ[0] - ELB_LEN + FIT_IN)          # tube between the two elbows on the drawer side, 45.4 mm

# ---------------------------------------------------------------- housing
SP_T, SP_X = 5.0, CAR_LEN / 2                         # side plates: thickness, inner face
SP_X1 = SP_X + SP_T                                   # outer face 57.25
SP_HW, SP_HW_LOW, SP_ZSTEP, SP_Z0, SP_Z1 = 38.2, 43.0, 31.4, 8.0, 76.4        # rev B: 93.4
STANDOFF = SP_X1 - (MIRROR_X + MP_T)                  # 30.0
FRONT_T = 3.0
FRONT_HALF = [(0.0, -11.5), (5.5, -11.5), (13.0, 0.0), (16.5, 0.6), (16.5, 15.5), (9.5, 28.4), (5.6, 34.8), (1.0, 38.8), (0.0, 38.8)]
THUMB_W = -5.8
# drawer contact: magnetic sensor 3 x 9 mm in side plate H1, magnet 4 x 3 mm in the drawer front, face to face. Both holes of the front get a magnet, so a drawer fits left and right
REED_D, REED_L, REED_HOLE, REED_UW = 3.0, 9.0, 3.1, (6.4, -3.7)
MAG_D, MAG_T, MAG_HOLE = 4.0, 3.0, 4.1
NOTCH_HALF = [(0.0, 1.0 - 0.6), (15.3, 1.0), (15.3, 5.1), (12.9, 5.1), (12.9, 15.3), (8.3, 26.7), (6.9, 29.2), (6.5, 30.6), (6.5, 60.0), (0.0, 60.0)]
LINER_T, LINER_Y, LINER_Z = 1.5, 10.6, (52.0, 75.9)   # camera tunnel: one folded sheet, two walls and an end wall
LINER_X = -30.6                                       # inner face of the end wall. Between it and H2 is the room for the M12 plugs and their wires
FLOOR_W, FLOOR_X1 = 8.5, -52.05                       # flap at the lower edge of the end wall, closes that room downwards: half width, end (tab goes on into H2)
SKIRT_T, SKIRT_Y, SKIRT_Z = 1.5, 38.7, (8.0, 30.9)
LINER_TABS, FLOOR_TAB, SKIRT_TABS, SLOT_W, SLOT_PLAY = [(57.0, 71.0)], 5.0, [(12.0, 24.0)], 2.0, 0.8              # tabs of the 1.5 mm sheets; slots 2 mm wide, 0.8 mm longer than the tab, full radius ends
BEND_R = 1.5
COVER_T, COVER_OPEN = 2.0, (60.0, 20.8)               # flat plate on top of both carriers; opening for the camera (X, Y)
M12_YZ = [(-10.7, 65.0), (10.7, 65.0)]                # side by side in the middle, behind the end wall of the camera tunnel
MOUNT_L = [(y, z) for y in (-25.8, 25.8) for z in (54.6, 41.6)]                                   # M5 threads in H2, below the plugs and the water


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
    d = lambda a, b: round(math.hypot(a[0] - b[0], a[1] - b[1]), 1); th = YZ(0, THUMB_W); y, z = BORE_YZ
    print("water channel: to the outside", Y_BACK - y - BORE_D / 2, " to the inside", y - Y_NECK - BORE_D / 2, " to the LED row", d(BORE_YZ, YZ(0, SEAT_W)), " end screws to its middle", [d(BORE_YZ, q) for q in END_SCREWS], " screws apart", d(*END_SCREWS), " screw to thumb screw", [d(th, q) for q in END_SCREWS])
    y1, z1 = END_SCREWS[0]; print("side plates, metal left beside: round end", round(SP_HW - y - BOSS_D / 2 - .08, 2), " countersink", round(SP_HW - y1 - 4.3, 2), " countersink to thumb screw hole", round(d(th, END_SCREWS[0]) - 6.8, 2), " mounting thread to countersinks", [round(d(MOUNT_L[2], q) - 6.4, 2) for q in END_SCREWS], " washer to water fitting", round(d(MOUNT_L[2], BORE_YZ) - 12.5, 2), " cover screw to the water", round(d((LID_XY[1] - 1.5, CAR_TOP - 5.5), BORE_YZ) - BORE_D / 2, 2))
    print("elbow above the thumb screw", round(z - FIT_D / 2 - th[1] - 8, 1), " M12 to channel", d(M12_YZ[1], BORE_YZ), " M12 to screw", [d(M12_YZ[1], q) for q in END_SCREWS], " M12 above the shelf", round(M12_YZ[1][1] - 7.25 - SHELF_Z, 2), " jumper tube", JUMPER)
    print("carrier corners", [tuple(round(v, 2) for v in p) for p in carrier_profile()])
