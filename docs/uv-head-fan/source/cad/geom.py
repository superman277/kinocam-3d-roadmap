"""Single source of truth for the UV line head: every dimension, in mm.   REV B: 1 mm more room for the camera on each side, closed heatsink tubes with fans.

World frame : X along the light line, Y along the belt, Z up, origin on the mean flour surface.
Bar frame   : x = X, u = across the bar (+ = away from the camera), w = along the light path (0 = apparent LED emitter).
World from bar: Y = (L - w) sin(TILT) + u cos(TILT),  Z = (L - w) cos(TILT) - u sin(TILT).
The second bar is the first one turned 180 degrees about Z. Only the air path (tube, fan, boxes) is not turned: in both bars the air runs from +X to -X."""
import math

TILT, L = 32.5, 46.30                                  # rev A: 31.0, 45.25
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

# ---------------------------------------------------------------- carrier (one per bar, symmetric in x)
CAR_LEN = 104.5
LEG_IN, LEG_OUT, LEG_TIP, SLOT_U, SLOT_W0, SLOT_W1 = 12.6, 17.2, 6.5, 15.0, 1.45, 4.65
Y_BACK, FLANGE_T, FLANGE_Z0, FLANGE_Z1 = 37.0, 9.5, 69.4, 84.0
SEAT_Y = 28.0                                         # the heads of the tube screws rest here
Y_HEEL, Z_HEEL = 38.4, 39.9                           # thicker below the tube: keeps 1.5 mm wall behind the LED pocket, and its top is the ledge that carries the tube
SINK_SCREWS = [(x, 60.0) for x in (-31.0, -10.5, 10.5, 31.0)]          # M4 into the tube wall
END_SCREWS = [(32.0, 74.2), (32.2, 51.5)]             # (Y, Z), M4 in both end faces
SENSOR_Y, STAT_X, NTC_X = 32.2, (-15.0, 15.0), (-22.5, 22.5)   # pockets in the top edge: thermostats and temperature probe
CABLE_Y, CABLE_D = (14.5, 23.5), 8.75                 # open channel in both end faces for the LED wires


def seat_z(Y):
    """Height of the LED face (carrier) at the depth Y."""
    (y0, z0), (y1, z1) = YZ(-LEG_IN, SEAT_W), YZ(LEG_IN, SEAT_W); return z0 + (Y - y0) * (z1 - z0) / (y1 - y0)


def carrier_profile():
    """Closed outline in world (Y, Z)."""
    p = [YZ(-LEG_OUT, LEG_TIP), YZ(-LEG_IN, LEG_TIP), YZ(-LEG_IN, SLOT_W1), YZ(-SLOT_U, SLOT_W1), YZ(-SLOT_U, SLOT_W0), YZ(-LEG_IN, SLOT_W0),
         YZ(-LEG_IN, SEAT_W), YZ(LEG_IN, SEAT_W), YZ(LEG_IN, SLOT_W0), YZ(SLOT_U, SLOT_W0), YZ(SLOT_U, SLOT_W1), YZ(LEG_IN, SLOT_W1),
         YZ(LEG_IN, LEG_TIP), YZ(LEG_OUT, LEG_TIP)]
    y0, z0 = YZ(LEG_OUT, LEG_TIP)
    k = (Y_HEEL - y0) / _s
    p += [(Y_HEEL, z0 + k * _c), (Y_HEEL, Z_HEEL), (Y_BACK, Z_HEEL), (Y_BACK, FLANGE_Z1), (Y_BACK - FLANGE_T, FLANGE_Z1), (Y_BACK - FLANGE_T, FLANGE_Z0), YZ(-LEG_OUT, -9.0)]
    return p


# ---------------------------------------------------------------- cooling: heatsink tube Fischer LAM 4, 40 x 40 x 100 mm, closed on all four sides
TUBE, TUBE_LEN, TUBE_X1, TUBE_Z0 = 40.0, 100.0, 38.0, 40.0             # side, length, end on the fan side, lower edge
TUBE_X0, TUBE_ZC = TUBE_X1 - TUBE_LEN, TUBE_Z0 + TUBE / 2             # -62, 60
SINK_PAD = (90.0, 38.0, 41.0)                         # graphite pad between carrier and tube: length, height, lower edge Z
PAD_X0 = -52.0                                        # its left end; the tube covers the carrier from here to TUBE_X1
SINK_Y = Y_BACK + PAD_T                               # contact face of the tube, 37.17
TUBE_YC = SINK_Y + TUBE / 2                           # 57.17
FAN_T, FAN_HOLES = 28.0, 16.0                         # San Ace 40W, 40 x 40 x 28, screws on a 32 mm square
# air box at both ends: flat back plate, a 30 mm piece of standard rectangular tube 60 x 40 x 2 as frame, flat grille. Two stand-offs F6 hold it together
BOX_W, BOX_H, BOX_WALL, BOX_L, BOX_P = 40.0, 60.0, 2.0, 30.0, 2.0       # width (Y), height (Z), wall of the frame, length of the frame (X), plates
BOX_Z0 = 35.0                                         # lower edge; the upper edge is level with the top of the cover
BOX_POSTS = [(-10.5, 40.2), (13.5, 88.0)]             # the two stand-offs (Y from the middle of the box, Z): beside the fan opening and beside the plug
M8_YZ, WIRE_YZ = (0.0, 86.2), (-12.0, 86.2)           # in the back plate on the fan side: plug for the fan (just above the fan), hole for its wires
GRID_SLOT, GRID_BAR = 3.0, 1.5                        # grille: slots and bars
MAT_T = 15.0                                          # filter mat behind each grille
IN_X, OUT_X = TUBE_X1 + FAN_T, TUBE_X0                # back plates touch here: fan inlet side +66, tube outlet -62

# ---------------------------------------------------------------- housing
SP_T, SP_X = 5.0, CAR_LEN / 2                         # side plates: thickness, inner face
SP_X1 = SP_X + SP_T                                   # outer face 57.25
SP_HW, SP_HW_LOW, SP_ZSTEP, SP_Z0, SP_Z1 = 36.8, 43.0, 31.4, 8.0, 93.4        # rev A: 131.8
STANDOFF = SP_X1 - (MIRROR_X + MP_T)                  # 30.0
FRONT_T = 3.0
FRONT_HALF = [(0.0, -11.5), (5.5, -11.5), (13.0, 0.0), (16.5, 0.6), (16.5, 15.5), (9.5, 28.4), (5.6, 34.8), (1.0, 38.8), (0.0, 38.8)]
THUMB_W = -5.8                                        # rev A: -9.0; keeps 1.2 mm between the thumb screw and the fan
# drawer contact: magnetic sensor 3 x 9 mm in side plate H1, magnet 4 x 3 mm in the drawer front, face to face. Both holes of the front get a magnet, so a drawer fits left and right
REED_D, REED_L, REED_HOLE, REED_UW = 3.0, 9.0, 3.1, (6.4, -3.7)
MAG_D, MAG_T, MAG_HOLE = 4.0, 3.0, 4.1
NOTCH_HALF = [(0.0, 1.0 - 0.6), (15.3, 1.0), (15.3, 5.1), (12.9, 5.1), (12.9, 15.3), (8.3, 26.7), (6.9, 29.2), (6.5, 30.6), (6.5, 60.0), (0.0, 60.0)]
LINER_T, LINER_Y, LINER_Z = 1.5, 10.6, (52.0, 92.9)   # camera tunnel, narrower than in rev A because the head is lower; the lower edge almost touches the carrier
SKIRT_T, SKIRT_Y, SKIRT_Z = 1.5, 38.7, (8.0, 30.9)
LINER_TABS, SKIRT_TABS, SLOT_W, SLOT_PLAY = [(56.0, 72.0)], [(12.0, 24.0)], 2.0, 0.8              # tabs of the 1.5 mm sheets; slots 2 mm wide, 0.8 mm longer than the tab, full radius ends
COVER_T, BEND_R, TAB_W, TAB_H = 1.5, 1.5, 17.0, 13.5
COVER_Y, COVER_Z0 = 37.15, 80.8                       # the cover has two long side walls: inner face, lower edge (they overlap the carriers by 3.2 mm and end 0.8 mm above the tubes)
COVER_OPEN, COVER_SCREWS = (60.0, 20.8), (4.6, SP_Z1 - 7.8)                                       # opening for the camera (X, Y); screws of the two tabs (+-Y, Z)
M12_YZ = [(-19.5, 82.0), (19.5, 82.0)]                # beside the flange of the carrier, not above it: that makes the head low
MOUNT_R = [(y, z) for y in (-22.0, 22.0) for z in (66.0, 84.0)]                                   # M5 threads in H1, free for your own bracket
MOUNT_L = [(y, z) for y in (-22.0, 22.0) for z in (66.0, 49.5)]                                   # M5 threads in H2, below the plugs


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
    print("lens vertex Z", round(YZ(0, LENS_W0 + LENS_CT)[1], 2), " wall behind the LED pocket", round(Y_HEEL - YZ(LEG_IN, SEAT_W)[0], 2), " behind the slot", round(Y_HEEL - YZ(SLOT_U, SLOT_W0)[0], 2))
    print("carrier corners", [tuple(round(v, 2) for v in p) for p in carrier_profile()])
