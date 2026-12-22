"""Custom parts of the UV line head. Parts of a bar are drawn in the bar frame (x, u, t) with t = -w; housing parts in world axes."""
import math
import cadquery as cq
import geom as G
from hardware import cyl, cone, hexbar

S, C = math.sin(math.radians(G.TILT)), math.cos(math.radians(G.TILT))
LOC_P = cq.Location(cq.Vector(0, G.L * S, G.L * C), cq.Vector(1, 0, 0), -G.TILT)      # bar frame -> +Y bar
LOC_N = cq.Location(cq.Vector(0, -G.L * S, G.L * C), cq.Vector(1, 0, 0), G.TILT)      # same object in the -Y bar


def comp(items):
    return cq.Workplane(obj=cq.Compound.makeCompound([i.val() for i in items]))


def prism(pts, x0, x1):
    """Outline in the YZ plane (or u, t) pushed along X."""
    a, b = min(x0, x1), max(x0, x1)
    return cq.Workplane("YZ", origin=(a, 0, 0)).polyline(pts).close().extrude(b - a)


def uw(pts, x0, x1):
    return prism([(u, -w) for u, w in pts], x0, x1)


def mirror_half(half):
    """Half outline from the axis outwards and back to the axis -> closed symmetric outline."""
    left = [(-u, w) for u, w in reversed(half) if u > 1e-9]
    return [p for p in half] + left


def soft(b, sel, r):
    """Round as many of the selected edges as the kernel accepts."""
    try:
        return b.edges(sel).fillet(r)
    except Exception:
        for e in b.edges(sel).vals():
            try: b = cq.Workplane(obj=b.val().fillet(r, [e]))
            except Exception: pass
        return b


# ------------------------------------------------------------------ 1 carrier (world, +Y bar)
def carrier():
    h = G.CAR_LEN / 2
    b = prism(G.carrier_profile(), -h, h)
    cuts = []
    for s in (-1, 1):
        y0, y1 = G.CABLE_Y                                              # opens 1.2 mm below the LED face, so the wires can pass
        cuts.append(prism([(y0, G.seat_z(y0) - 1.2), (y1, G.seat_z(y1) - 1.2), (y1, 76), (y0, 76)], s * (h - G.CABLE_D), s * (h + 1)))
        for y, z in G.END_SCREWS: cuts.append(cyl(3.3, (s * (h - 13), y, z), (s, 0, 0), 14))
        y, z = G.YZ(0, G.THUMB_W); cuts.append(cyl(3.3, (s * (h - 14), y, z), (s, 0, 0), 15))        # M4 x 12 for the thumb screw
        cuts.append(cq.Workplane("XY", origin=(s * abs(G.STAT_X[0]), G.SENSOR_Y, G.FLANGE_Z1 - 19)).slot2D(9.0, 4.6).extrude(20))
        cuts.append(cyl(3.4, (s * abs(G.NTC_X[0]), G.SENSOR_Y, G.FLANGE_Z1 - 15), (0, 0, 1), 16))
    for x, u in G.PCB_SCREWS:
        p = (x, *G.YZ(u, G.SEAT_W - 6.5)); cuts.append(cyl(2.5, p, (0, -S, -C), 7.0))
    for x, z in G.SINK_SCREWS:
        cuts.append(cyl(5.0, (x, 5, z), (0, 1, 0), 40))
        cuts.append(cyl(8.6, (x, 5, z), (0, 1, 0), G.SEAT_Y - 5))
    for c in cuts: b = b.cut(c)
    return b


# ------------------------------------------------------------------ 2 cartridge rail (bar frame, u > 0)
def rail(side=1):
    h = G.RAIL_LEN / 2
    b = uw(G.RAIL, -h, h)
    for u, w in G.RAIL_HOLES:
        for s in (-1, 1): b = b.cut(cyl(2.5, (s * (h - 9), u, -w), (s, 0, 0), 10))
    return b if side > 0 else b.rotate((0, 0, 0), (0, 0, 1), 180)


# ------------------------------------------------------------------ 3 end mirror plate (bar frame, polished face at x = 0, countersinks at x = MP_T)
def mirror_plate():
    b = uw(mirror_half(G.MP_HALF), 0, G.MP_T)
    b = soft(b, "|X", 0.6)
    for s in (-1, 1):
        for u, w in G.MP_CSK:
            b = b.cut(cyl(3.2, (-1, s * u, -w), (1, 0, 0), 5)).cut(cone(3.2, 6.22, (G.MP_T - 1.5, s * u, -w), (1, 0, 0), 1.51))
        for u, w in G.MP_PLAIN: b = b.cut(cyl(3.4, (-1, s * u, -w), (1, 0, 0), 5))
    return b.cut(cyl(G.ROD_PUSH_D, (-1, 0, -G.ROD_W), (1, 0, 0), 5))


# ------------------------------------------------------------------ 4 drawer front (bar frame, back face at x = 0)
def front_plate():
    b = soft(uw(mirror_half(G.FRONT_HALF), 0, G.FRONT_T), "|X", 1.5)
    for s in (-1, 1): b = b.cut(cyl(3.4, (-1, s * G.MP_PLAIN[0][0], -G.MP_PLAIN[0][1]), (1, 0, 0), 6))
    b = b.cut(cyl(3.3, (-1, 0, -G.THUMB_W), (1, 0, 0), 6))
    for s in (-1, 1): b = b.cut(cyl(G.MAG_HOLE, (-1, s * G.REED_UW[0], -G.REED_UW[1]), (1, 0, 0), 6))      # magnets of the drawer contact
    return b.faces(">X").edges().chamfer(0.4)


# ------------------------------------------------------------------ 5 side plates (world). right = +X with the drawer openings, left = -X with the plugs
def side_plate(right=True):
    lo, hi, st = G.SP_HW_LOW, G.SP_HW, G.SP_ZSTEP
    nw, nz = G.TAB_W / 2 + 1.5, G.SP_Z1 - G.BEND_R                          # shallow notch: room for the bent corner of the cover
    pts = [(-lo, G.SP_Z0), (lo, G.SP_Z0), (lo, st), (hi, st), (hi, G.SP_Z1), (nw, G.SP_Z1), (nw, nz), (-nw, nz), (-nw, G.SP_Z1), (-hi, G.SP_Z1), (-hi, st), (-lo, st)]
    x0, x1 = (G.SP_X, G.SP_X1) if right else (-G.SP_X1, -G.SP_X)
    b = prism(pts, x0, x1)
    if right:
        n = mirror_half(G.NOTCH_HALF)
        b = b.cut(uw(n, x0 - 1, x1 + 1).val().located(LOC_P)).cut(uw(n, x0 - 1, x1 + 1).val().located(LOC_N))
        b = b.cut(prism([(-9, 0), (9, 0), (9, 34), (-9, 34)], x0 - 1, x1 + 1))
        b = cq.Workplane(obj=max(b.solids().vals(), key=lambda s: s.Volume()))
    b = soft(b, "|X", 1.5)
    out, n = (x1, 1) if right else (x0, -1)
    cuts = []
    for sy in (-1, 1):
        for y, z in G.END_SCREWS:
            cuts += [cyl(4.4, (x0 - 1, sy * y, z), (1, 0, 0), 7), cone(4.4, 8.62, (out - n * 2.1, sy * y, z), (n, 0, 0), 2.11)]
        for y, tabs in ((G.LINER_Y + G.LINER_T / 2, G.LINER_TABS), (G.SKIRT_Y + G.SKIRT_T / 2, G.SKIRT_TABS)):
            for a, c in tabs: cuts.append(cq.Workplane("YZ", origin=(x0 - 1, sy * y, (a + c) / 2)).slot2D(c - a + G.SLOT_PLAY, G.SLOT_W, 90).extrude(7))
        cuts.append(cyl(2.5, (x0 - 1, sy * G.COVER_SCREWS[0], G.COVER_SCREWS[1]), (1, 0, 0), 7))
        if right:
            y, z = G.YZ(0, G.THUMB_W); cuts.append(cyl(5.0, (x0 - 1, sy * y, z), (1, 0, 0), 7))
            y, z = G.YZ(-G.REED_UW[0], G.REED_UW[1]); cuts.append(cyl(G.REED_HOLE, (x0 - 1, sy * y, z), (1, 0, 0), 7))      # sensor of the drawer contact
    for y, z in (G.MOUNT_R if right else G.MOUNT_L): cuts.append(cyl(4.2, (x0 - 1, y, z), (1, 0, 0), 7))
    if not right:
        for y, z in G.M12_YZ: cuts += [cyl(14.6, (x0 - 1, y, z), (1, 0, 0), 7), cone(14.6, 17.2, (out + 1.3, y, z), (-1, 0, 0), 1.3)]      # M16 x 1.5
    for c in cuts: b = b.cut(c)
    return b


# ------------------------------------------------------------------ 6 tunnel wall, 7 light skirt (world, +Y one; tabs plug into the side plates)
def tab_plate(y, t, z0, z1, tabs):
    h, e = G.SP_X - 0.1, G.SP_X1 - 0.1
    p = [(-h, z0), (h, z0)]
    for a, b in tabs: p += [(h, a), (e, a), (e, b), (h, b)]
    p += [(h, z1), (-h, z1)]
    for a, b in reversed(tabs): p += [(-h, b), (-e, b), (-e, a), (-h, a)]
    return cq.Workplane("XZ", origin=(0, y + t, 0)).polyline(p).close().extrude(t)


def liner(): return tab_plate(G.LINER_Y, G.LINER_T, G.LINER_Z[0], G.LINER_Z[1], G.LINER_TABS)
def skirt(): return tab_plate(G.SKIRT_Y, G.SKIRT_T, G.SKIRT_Z[0], G.SKIRT_Z[1], G.SKIRT_TABS)


# ------------------------------------------------------------------ 8 top cover (world), 1.5 mm sheet, two tabs and two long side walls bent down 90 deg, inner radius 1.5
def cover():
    t, r, xi, z, zb = G.COVER_T, G.BEND_R, G.SP_X1 + 0.1, G.SP_Z1 + 0.1, G.SP_Z1 + 0.1 - G.TAB_H
    yi, hw = G.COVER_Y, xi - r
    b = cq.Workplane("XY", origin=(0, 0, z)).rect(2 * hw, 2 * (yi - r)).extrude(t)
    k = math.sqrt(0.5)
    for s in (-1, 1):                                                       # side walls: they close the housing where the big heatsinks were
        cy, cz, R = s * (yi - r), z - r, r + t
        wall = (cq.Workplane("YZ", origin=(-hw, 0, 0)).moveTo(cy, cz + r).lineTo(cy, cz + R).threePointArc((cy + s * R * k, cz + R * k), (cy + s * R, cz)).lineTo(cy + s * R, G.COVER_Z0)
                .lineTo(cy + s * r, G.COVER_Z0).lineTo(cy + s * r, cz).threePointArc((cy + s * r * k, cz + r * k), (cy, cz + r)).close().extrude(2 * hw))
        b = b.union(wall.edges("|Y and <Z").fillet(3.0))
    b = b.cut(cq.Workplane("XY", origin=(0, 0, z - 1)).rect(*G.COVER_OPEN).extrude(4).edges("|Z").fillet(3.0))
    for s in (-1, 1):
        cx, cz, R = s * (xi - r), z - r, r + t
        tab = (cq.Workplane("XZ", origin=(0, G.TAB_W / 2, 0)).moveTo(cx, cz + r).lineTo(cx, cz + R).threePointArc((cx + s * R * k, cz + R * k), (cx + s * R, cz)).lineTo(cx + s * R, zb)
               .lineTo(cx + s * r, zb).lineTo(cx + s * r, cz).threePointArc((cx + s * r * k, cz + r * k), (cx, cz + r)).close().extrude(G.TAB_W))
        b = b.union(tab.edges("|X and <Z").fillet(3.0))
        for y in (-1, 1): b = b.cut(cyl(3.4, (s * (xi - 2), y * G.COVER_SCREWS[0], G.COVER_SCREWS[1]), (s, 0, 0), 6))
    return b


# ------------------------------------------------------------------ 9 heatsink tube (world, +Y): Fischer LAM 4, 40 x 40 x 100 mm, four M4 threads added by hand
FINS = [(0.0, 12.2), (3.0, 11.5), (6.0, 8.9), (9.0, 5.85), (12.0, 2.9)]          # distance from the middle, length from the wall (as in sim/lam4.py)


def tube_hole():
    """Inner outline of the tube (y, z) about its axis: one side with its fins, then turned four times. Fins 1.5 mm at the wall, 1.15 mm at the tip."""
    a, side_ = G.TUBE / 2 - 3.0, []
    pos = sorted([(s * p, l) for p, l in FINS for s in ((1,) if p == 0 else (-1, 1))])
    side_.append((-a, -a))
    for p, l in pos: side_ += [(p - .75, -a), (p - .575, -a + l - .4), (p - .3, -a + l), (p + .3, -a + l), (p + .575, -a + l - .4), (p + .75, -a)]
    out = []
    for q in range(4):
        c, s = ((1, 0), (0, 1), (-1, 0), (0, -1))[q]; out += [(y * c - z * s, y * s + z * c) for y, z in side_]
    return out


def sink(holes=True):
    yc, zc, x0 = G.TUBE_YC, G.TUBE_ZC, G.TUBE_X0
    b = cq.Workplane("YZ", origin=(x0, yc, zc)).rect(G.TUBE, G.TUBE).extrude(G.TUBE_LEN).edges("|X").fillet(1.2)
    b = b.cut(cq.Workplane("YZ", origin=(x0 - 1, yc, zc)).polyline(tube_hole()).close().extrude(G.TUBE_LEN + 2))
    d = (G.TUBE / 2 - 3.0 + 0.2)
    for sy in (-1, 1):
        for sz in (-1, 1): b = b.cut(cyl(2.5, (x0 - 1, yc + sy * G.FAN_HOLES, zc + sz * G.FAN_HOLES), (1, 0, 0), G.TUBE_LEN + 2))       # screw channels in the corners
    if holes:
        for x, z in G.SINK_SCREWS: b = b.cut(cyl(3.3, (x, G.SINK_Y - 1, z), (0, 1, 0), 4.2))
    return b


# ------------------------------------------------------------------ air boxes. Drawn at the origin: the back plate touches x = 0, the box grows towards +x; y from its middle, z as in the world
def _boxplate():
    r = 2.0
    return cq.Workplane("YZ", origin=(0, 0, G.BOX_Z0 + G.BOX_H / 2)).rect(G.BOX_W, G.BOX_H).extrude(G.BOX_P).edges("|X").fillet(r)


def box_back(fan_side=True, csk=True):
    """Back plate. The one at the fan has two more holes: M8 plug, and the fan wires on their way to it. csk=False: plain holes, for the laser file."""
    b = _boxplate()
    hole = cyl(37.4, (-1, 0, G.TUBE_ZC), (1, 0, 0), 5).intersect(cq.Workplane("XY", origin=(0, 0, 0)).rect(20, G.BOX_W - 2 * G.BOX_WALL).extrude(200))
    b = b.cut(hole)
    for sy in (-1, 1):
        for sz in (-1, 1):                                              # countersunk from inside the box: the screw heads lie flush under the frame
            p = (sy * G.FAN_HOLES, G.TUBE_ZC + sz * G.FAN_HOLES); b = b.cut(cyl(3.2, (-1, *p), (1, 0, 0), 5)); b = b.cut(cone(3.2, 6.46, (G.BOX_P - 1.62, *p), (1, 0, 0), 1.63)) if csk else b
    for y, z in G.BOX_POSTS: b = b.cut(cyl(3.2, (-1, y, z), (1, 0, 0), 5)); b = b.cut(cone(6.46, 3.2, (-0.01, y, z), (1, 0, 0), 1.63)) if csk else b        # stand-offs: screw from behind, its head flush with the back
    if fan_side: b = b.cut(cyl(8.1, (-1, *G.M8_YZ), (1, 0, 0), 5)).cut(cyl(6.0, (-1, *G.WIRE_YZ), (1, 0, 0), 5))
    return b


def box_frame():
    w, h, t = G.BOX_W, G.BOX_H, G.BOX_WALL; o = (G.BOX_P, 0, G.BOX_Z0 + h / 2)
    return cq.Workplane("YZ", origin=o).rect(w, h).extrude(G.BOX_L).edges("|X").fillet(2.0).cut(cq.Workplane("YZ", origin=o).rect(w - 2 * t, h - 2 * t).extrude(G.BOX_L))


def grille():
    b = _boxplate().translate((G.BOX_P + G.BOX_L, 0, 0)); p = G.GRID_SLOT + G.GRID_BAR; z = G.BOX_Z0 + 4.4; x = G.BOX_P + G.BOX_L - 1
    while z + G.GRID_SLOT < G.BOX_Z0 + G.BOX_H - 4:
        zc = z + G.GRID_SLOT / 2; near = [y for y, q in G.BOX_POSTS if abs(zc - q) < 5.0]                             # leave metal under the two screws
        for y0, y1 in ([(-17, near[0] - 4.5), (near[0] + 4.5, 17)] if near else [(-17, 17)]):
            if y1 - y0 > G.GRID_SLOT + 1: b = b.cut(cq.Workplane("YZ", origin=(x, (y0 + y1) / 2, zc)).slot2D(y1 - y0, G.GRID_SLOT).extrude(6))
        z += p
    for y, q in G.BOX_POSTS: b = b.cut(cyl(3.4, (x, y, q), (1, 0, 0), 6))
    return b


def mat():
    """Filter mat behind the grille, with room for the two stand-offs."""
    w, h, t = G.BOX_W - 2 * G.BOX_WALL, G.BOX_H - 2 * G.BOX_WALL, G.MAT_T; x = G.BOX_P + G.BOX_L - t
    b = cq.Workplane("YZ", origin=(x, 0, G.BOX_Z0 + G.BOX_H / 2)).rect(w, h).extrude(t)
    for y, q in G.BOX_POSTS: b = b.cut(cyl(6.5, (x - 1, y, q), (1, 0, 0), t + 2))
    return b


def hose_collar():
    """Option A8, printed: goes in place of a grille and takes a hose of 38 mm inner diameter, so that the cooling air can come from a clean place. Same axes as the grille."""
    z, x = G.TUBE_ZC + 2.0, G.BOX_P + G.BOX_L; b = cq.Workplane("YZ", origin=(x, 0, G.BOX_Z0 + G.BOX_H / 2)).rect(G.BOX_W, G.BOX_H).extrude(4.0).edges("|X").fillet(2.0).union(cyl(37.6, (x, 0, z), (1, 0, 0), 30.0))      # plate 4 mm: the M3 x 8 screws still hold 4 mm deep
    for d in (12.0, 21.0): b = b.union(cone(37.6, 38.6, (x + d + 2.5, 0, z), (-1, 0, 0), 2.5))                               # two low ridges hold the hose under its clamp
    b = b.cut(cyl(33.0, (x - 1, 0, z), (1, 0, 0), 40.0))
    for y, q in G.BOX_POSTS: b = b.cut(cyl(3.4, (x - 1, y, q), (1, 0, 0), 6))
    return b


# ------------------------------------------------------------------ 10 example mounting bracket for the 18 x 16 rail at X = -100 (world)
def bracket():
    t, xo, top = 4.0, -G.SP_X1, 71.0                                         # ends below the plugs
    v = cq.Workplane("YZ", origin=(xo - t, 0, 0)).rect(68, top - 28).extrude(t).translate((0, 0, (top + 28) / 2))
    h = cq.Workplane("XY", origin=((xo - 120) / 2, 0, 28)).rect(xo + 120, 68).extrude(t)
    b = v.union(h)
    b = b.edges(cq.selectors.BoxSelector((xo - t - .1, -40, 31.9), (xo - t + .1, 40, 32.1))).fillet(4.0)
    b = b.edges(cq.selectors.BoxSelector((xo - .1, -40, 27.9), (xo + .1, 40, 28.1))).fillet(8.0)
    for y in (-22.0, 22.0):
        b = b.cut(cq.Workplane("YZ", origin=(xo - t - 1, y, 0)).polyline([(-2.7, 43.0), (2.7, 43.0), (2.7, 110), (-2.7, 110)]).close().extrude(t + 2))
        b = b.cut(cyl(5.4, (xo - t - 1, y, 43.0), (1, 0, 0), t + 2)).cut(cyl(5.0, (-69.0, y, 26), (0, 0, 1), 10))
        for x in (-86.0, -114.0): b = b.cut(cyl(5.5, (x, y, 26), (0, 0, 1), 10))
    return b


def clamp_bar():
    b = cq.Workplane("XY", origin=(-100, 0, 7)).rect(40, 68).extrude(5).edges("|Z").fillet(3)
    for x in (-86.0, -114.0):
        for y in (-22.0, 22.0): b = b.cut(cyl(4.2, (x, y, 5), (0, 0, 1), 10))
    return b


# ------------------------------------------------------------------ 11 LED board blank and graphite pad (bar frame)
def pcb_blank():
    b = cq.Workplane("XY", origin=((G.PCB_X0 + G.PCB_X1) / 2, 0, -G.CU_W)).rect(G.PCB_X1 - G.PCB_X0, 2 * G.PCB_HW).extrude(G.PCB_T).edges("|Z").fillet(1.5)
    for x, u in G.PCB_SCREWS: b = b.cut(cyl(3.4, (x, u, 0), (0, 0, 1), 5))
    return b


def pad():
    b = cq.Workplane("XY", origin=(-6.0, 0, -G.PCB_BACK)).rect(68, 24).extrude(G.PAD_T)
    for x, u in G.PCB_SCREWS: b = b.cut(cyl(4.5, (x, u, 0), (0, 0, 1), 5))
    return b


def sink_pad():                                                                 # between carrier and heatsink (world, +Y)
    l, h, z0 = G.SINK_PAD
    b = cq.Workplane("XY", origin=(G.PAD_X0 + l / 2, G.Y_BACK + G.PAD_T / 2, z0)).rect(l, G.PAD_T).extrude(h)
    for x, z in G.SINK_SCREWS: b = b.cut(cyl(5.5, (x, G.Y_BACK - 1, z), (0, 1, 0), 3))
    return b


# ------------------------------------------------------------------ glass (bar frame)
def rod():
    return cyl(G.ROD_D, (-G.GLASS_LEN / 2, 0, -G.ROD_W), (1, 0, 0), G.GLASS_LEN).edges().chamfer(0.25)


def filt():
    return cq.Workplane("XY", origin=(0, 0, -(G.FILT_W0 + G.FILT_T))).rect(G.GLASS_LEN, G.FILT_WIDTH).extrude(G.FILT_T).edges("|X").chamfer(0.15)


def lens(side=1):
    h, w0, r = G.LENS_WIDTH / 2, G.LENS_W0, G.LENS_R
    v = w0 + G.LENS_CT
    e = v - (r - math.sqrt(r * r - h * h))
    x0, x1 = (0.02, G.LENS_LEN) if side > 0 else (-G.LENS_LEN, -0.02)
    return cq.Workplane("YZ", origin=(x0, 0, 0)).moveTo(-h, -w0).lineTo(h, -w0).lineTo(h, -e).threePointArc((0, -v), (-h, -e)).close().extrude(x1 - x0)


def cord(side=1):
    return cyl(1.55, (-G.RAIL_LEN / 2, side * (G.CORD_U + 0.18), -(G.CORD_W + 0.05)), (1, 0, 0), G.RAIL_LEN)
