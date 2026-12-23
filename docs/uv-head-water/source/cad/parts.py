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
    h = G.CAR_LEN / 2; yb, zb = G.BORE_YZ
    b = prism(G.carrier_profile(), -h, h)
    for s in (-1, 1): b = b.union(cyl(G.BOSS_D, (s * (h - 0.5), yb, zb), (s, 0, 0), G.BOSS_L + 0.5).faces(">X" if s > 0 else "<X").edges().chamfer(0.4))      # round ends, they pass through the side plates
    cuts = [cyl(G.BORE_D, (-h - G.BOSS_L - 1, yb, zb), (1, 0, 0), 2 * (h + G.BOSS_L + 1))]                                                           # the water channel
    for s in (-1, 1):
        cuts.append(cyl(G.PORT_CORE, (s * (h + G.BOSS_L - G.PORT_DEPTH), yb, zb), (s, 0, 0), G.PORT_DEPTH + 1))                                       # G1/8
        q = uw([(-4.2, -5.9), (-8.8, -5.9), (-8.8, G.SEAT_W - 1.2), (-21.0, G.SEAT_W - 1.2), (-21.0, 8.0), (-4.2, 8.0)], s * (h - G.WIRE_D), s * (h + 1)); cuts.append(cq.Workplane(obj=q.val().located(LOC_P)))      # way of the LED wires, and room for the sensor of the drawer contact
        cuts.append(prism([(12.0, 46.0), (15.8, 46.0), (15.8, G.SHELF_Z + 1), (12.0, G.SHELF_Z + 1)], s * (h - G.WIRE_D), s * (h + 1)))                       # and on, up past the shelf
        for y, z in G.END_SCREWS: cuts.append(cyl(3.3, (s * (h - 13), y, z), (s, 0, 0), 14))
        y, z = G.YZ(0, G.THUMB_W); cuts.append(cyl(3.3, (s * (h - 14), y, z), (s, 0, 0), 15))        # M4 x 12 for the thumb screw
        cuts.append(cyl(3.4, (s * abs(G.NTC_X[0]), G.STAT_Y, G.SHELF_Z - G.NTC_DEEP), (0, 0, 1), G.NTC_DEEP + 1))
        cuts.append(cyl(2.5, (s * G.LID_XY[0], G.LID_XY[1], G.CAR_TOP - 5.5), (0, 0, 1), 6.5))       # M3 for the cover
    cuts.append(cyl(2.5, (0, G.STAT_Y, G.SHELF_Z - 5.5), (0, 0, 1), 6.5))                             # M3 for the clip K1
    for x, u in G.PCB_SCREWS:
        p = (x, *G.YZ(u, G.SEAT_W - G.PCB_DEEP)); cuts.append(cyl(2.5, p, (0, -S, -C), G.PCB_DEEP + .5))
    for c in cuts: b = b.cut(c)
    return b


def clip():
    """K1: presses both thermostats onto the shelf. Drawn in place, world axes, +Y bar."""
    l, w = G.CLIP; return cq.Workplane("XY", origin=(0, G.STAT_Y, G.SHELF_Z + 4.1)).rect(l, w).extrude(G.CLIP_T).edges("|Z").fillet(1.5).cut(cyl(3.4, (0, G.STAT_Y, G.SHELF_Z), (0, 0, 1), 12))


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
    pts = [(-lo, G.SP_Z0), (lo, G.SP_Z0), (lo, st), (hi, st), (hi, G.SP_Z1), (-hi, G.SP_Z1), (-hi, st), (-lo, st)]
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
        cuts.append(cyl(G.BOSS_D + .15, (x0 - 1, sy * G.BORE_YZ[0], G.BORE_YZ[1]), (1, 0, 0), 7))                                                    # the round end of the carrier
        for y, z in G.END_SCREWS:
            cuts += [cyl(4.4, (x0 - 1, sy * y, z), (1, 0, 0), 7), cone(4.4, 8.62, (out - n * 2.1, sy * y, z), (n, 0, 0), 2.11)]
        for y, tabs in ([(G.LINER_Y + G.LINER_T / 2, G.LINER_TABS)] if right else []) + [(G.SKIRT_Y + G.SKIRT_T / 2, G.SKIRT_TABS)]:
            for a, c in tabs: cuts.append(cq.Workplane("YZ", origin=(x0 - 1, sy * y, (a + c) / 2)).slot2D(c - a + G.SLOT_PLAY, G.SLOT_W, 90).extrude(7))
        if right:
            y, z = G.YZ(0, G.THUMB_W); cuts.append(cyl(5.0, (x0 - 1, sy * y, z), (1, 0, 0), 7))
            y, z = G.YZ(-G.REED_UW[0], G.REED_UW[1]); cuts.append(cyl(G.REED_HOLE, (x0 - 1, sy * y, z), (1, 0, 0), 7))      # sensor of the drawer contact
    if not right:
        cuts.append(cq.Workplane("YZ", origin=(x0 - 1, 0, G.LINER_Z[0] + G.LINER_T / 2)).slot2D(2 * G.FLOOR_TAB + G.SLOT_PLAY, G.SLOT_W).extrude(7))      # tab of the tunnel floor
        for y, z in G.MOUNT_L: cuts.append(cyl(4.2, (x0 - 1, y, z), (1, 0, 0), 7))
        for y, z in G.M12_YZ: cuts += [cyl(14.6, (x0 - 1, y, z), (1, 0, 0), 7), cone(14.6, 17.2, (out + 1.3, y, z), (-1, 0, 0), 1.3)]      # M16 x 1.5
    for c in cuts: b = b.cut(c)
    return b


# ------------------------------------------------------------------ 6 camera tunnel, 7 light skirt (world; tabs plug into the side plates)
def tab_plate(y, t, z0, z1, tabs):
    h, e = G.SP_X - 0.1, G.SP_X1 - 0.1
    p = [(-h, z0), (h, z0)]
    for a, b in tabs: p += [(h, a), (e, a), (e, b), (h, b)]
    p += [(h, z1), (-h, z1)]
    for a, b in reversed(tabs): p += [(-h, b), (-e, b), (-e, a), (-h, a)]
    return cq.Workplane("XZ", origin=(0, y + t, 0)).polyline(p).close().extrude(t)


def tunnel():
    """Camera tunnel, one folded sheet: two walls, an end wall towards the plugs, and a floor flap that closes the room of the plugs downwards."""
    t, r, y, (z0, z1), xe, xw = G.LINER_T, G.BEND_R, G.LINER_Y, G.LINER_Z, G.LINER_X, G.SP_X - 0.1
    b = cq.Workplane("XY", origin=(0, 0, z0)).polyline([(xw, y + t), (xe - t, y + t), (xe - t, -y - t), (xw, -y - t), (xw, -y), (xe, -y), (xe, y), (xw, y)]).close().extrude(z1 - z0)
    pick = lambda x, yy: cq.selectors.BoxSelector((x - .1, yy - .1, z0 - 1), (x + .1, yy + .1, z1 + 1))
    for s in (-1, 1): b = b.edges(pick(xe, s * y)).fillet(r).edges(pick(xe - t, s * (y + t))).fillet(r + t)
    f = (cq.Workplane("XZ", origin=(0, G.FLOOR_W, 0)).moveTo(xe, z0 + r + t).threePointArc((xe - (r + t) * (1 - math.sqrt(.5)), z0 + (r + t) * (1 - math.sqrt(.5))), (xe - r - t, z0)).lineTo(G.FLOOR_X1, z0).lineTo(G.FLOOR_X1, z0 + t).lineTo(xe - r - t, z0 + t)
         .threePointArc((xe - t - r * (1 - math.sqrt(.5)), z0 + t + r * (1 - math.sqrt(.5))), (xe - t, z0 + r + t)).close().extrude(2 * G.FLOOR_W))
    b = b.cut(cq.Workplane("XY", origin=(xe - t / 2, 0, z0 - 1)).rect(3 * t, 2 * G.FLOOR_W + 2.4).extrude(r + t + 1)).union(f)                               # relief beside the flap
    b = b.union(cq.Workplane("XY", origin=((G.FLOOR_X1 - G.SP_X1 + .1) / 2, 0, z0)).rect(abs(G.FLOOR_X1 + G.SP_X1 - .1), 2 * G.FLOOR_TAB).extrude(t))
    for s in (-1, 1):
        for a, c in G.LINER_TABS: b = b.union(cq.Workplane("XY", origin=(G.SP_X1 - .1 - 2.6, s * (y + t / 2), a)).rect(5.2, t).extrude(c - a))
    return b


def skirt(): return tab_plate(G.SKIRT_Y, G.SKIRT_T, G.SKIRT_Z[0], G.SKIRT_Z[1], G.SKIRT_TABS)


# ------------------------------------------------------------------ 8 cover (world): flat plate, lies on both carriers, four countersunk M3
def cover(csk=True):
    z, hx, hy, (x, y) = G.CAR_TOP, G.SP_X1 + 0.1, G.Y_BACK, G.LID_XY
    b = cq.Workplane("XY", origin=(0, 0, z)).rect(2 * hx, 2 * hy).extrude(G.COVER_T).edges("|Z").fillet(2.0).cut(cq.Workplane("XY", origin=(0, 0, z - 1)).rect(*G.COVER_OPEN).extrude(5).edges("|Z").fillet(3.0))
    b = b.faces(">Z").edges(cq.selectors.BoxSelector((-99, -99, z), (99, 99, z + 9))).chamfer(0.3) if csk else b
    for sx in (-1, 1):
        for sy in (-1, 1): b = b.cut(cyl(3.2, (sx * x, sy * y, z - 1), (0, 0, 1), 5)); b = b.cut(cone(3.2, 6.46, (sx * x, sy * y, z + G.COVER_T - 1.62), (0, 0, 1), 1.63)) if csk else b
    return b


# ------------------------------------------------------------------ 10 example mounting bracket for the 18 x 16 rail at X = -100 (world)
def bracket():
    t, xo, top, mid = 4.0, -G.SP_X1, 56.5, 47.5; ys = abs(G.MOUNT_L[0][0])            # two arms beside the plugs, lower in the middle
    v = cq.Workplane("YZ", origin=(xo - t, 0, 0)).rect(74, top - 28).extrude(t).translate((0, 0, (top + 28) / 2)).cut(cq.Workplane("XY", origin=(xo - t / 2, 0, mid)).rect(20, 39).extrude(40))
    h = cq.Workplane("XY", origin=((xo - 120) / 2, 0, 28)).rect(xo + 120, 74).extrude(t)
    b = v.union(h)
    b = b.edges(cq.selectors.BoxSelector((xo - t - .1, -40, 31.9), (xo - t + .1, 40, 32.1))).fillet(4.0)
    b = b.edges(cq.selectors.BoxSelector((xo - .1, -40, 27.9), (xo + .1, 40, 28.1))).fillet(8.0)
    for y in (-ys, ys):
        b = b.cut(cq.Workplane("YZ", origin=(xo - t - 1, y, 0)).polyline([(-2.7, 39.0), (2.7, 39.0), (2.7, 110), (-2.7, 110)]).close().extrude(t + 2)).cut(cyl(5.4, (xo - t - 1, y, 39.0), (1, 0, 0), t + 2))
    for y in (-22.0, 22.0):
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
