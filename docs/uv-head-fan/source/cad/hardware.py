"""Bought-in parts, drawn from their data sheets or standards (mm). Every function returns a CadQuery Workplane in its own frame."""
import math
import cadquery as cq
import geom as G


def cyl(d, p, n, h):
    return cq.Workplane(obj=cq.Solid.makeCylinder(d / 2, h, cq.Vector(*p), cq.Vector(*n)))


def cone(d1, d2, p, n, h):
    return cq.Workplane(obj=cq.Solid.makeCone(d1 / 2, d2 / 2, h, cq.Vector(*p), cq.Vector(*n)))


def hexbar(af, z0, z1):
    return cq.Workplane("XY", origin=(0, 0, z0)).polygon(6, af / math.cos(math.pi / 6)).extrude(z1 - z0)


# Screws: axis along Z, head above z = 0, thread below.
def cap_screw(d=4.0, l=16.0, head=7.0, k=4.0, sock=3.0):                        # DIN 912
    s = cyl(head, (0, 0, 0), (0, 0, 1), k).faces(">Z").edges().chamfer(0.35)
    return s.cut(hexbar(sock, k * 0.45, k + 1)).union(cyl(d - 0.12, (0, 0, -l), (0, 0, 1), l).faces("<Z").chamfer(0.4))


def csk_screw(d=4.0, l=12.0, head=8.0, k=2.3, sock=2.5):                        # DIN 7991: 90 deg cone plus a short rim, top flush with z = 0
    c = (head - d) / 2
    s = cone(d, head, (0, 0, -k), (0, 0, 1), c).union(cyl(head, (0, 0, -k + c), (0, 0, 1), k - c)).union(cyl(d - 0.12, (0, 0, -l), (0, 0, 1), l - k + 0.05).faces("<Z").chamfer(0.35))
    return s.cut(hexbar(sock, -k * 0.62, 0.5))


def button_screw(d=3.0, l=6.0, head=5.7, k=1.65, sock=2.0):                     # ISO 7380
    r = (head * head / 4 + k * k) / (2 * k)
    dome = cq.Workplane("XY").sphere(r).translate((0, 0, k - r)).intersect(cyl(head, (0, 0, 0), (0, 0, 1), k))
    return dome.cut(hexbar(sock, k * 0.4, k + 1)).union(cyl(d - 0.1, (0, 0, -l), (0, 0, 1), l).faces("<Z").chamfer(0.3))


def standoff(l=30.0, stud=6.0):                                                 # M3 male/female, hex 5.5
    b = hexbar(5.5, 0, l).cut(cyl(2.5, (0, 0, l - 9), (0, 0, 1), 9.5))
    return b.union(cyl(2.9, (0, 0, -stud), (0, 0, 1), stud + 0.01).faces("<Z").chamfer(0.3))


def standoff_ff(l=30.0):                                                        # M3 female/female, hex 5.5
    return hexbar(5.5, 0, l).cut(cyl(2.5, (0, 0, l - 9), (0, 0, 1), 9.5)).cut(cyl(2.5, (0, 0, -0.5), (0, 0, 1), 9.5))


def thumb_screw():                                                              # Ganter GN 653.2-M4-15-NI: knurled 16 x 3.5, shoulder 8 x 2, neck 3.2, thread 5 of 15 mm
    h = cyl(16.0, (0, 0, 2.0), (0, 0, 1), 3.5).edges().chamfer(0.4)
    n = 60
    kn = [cq.Workplane("XY", origin=(0, 0, 1.9)).rect(0.42, 0.42).extrude(3.7).rotate((0, 0, 0), (0, 0, 1), 45).translate((8.02, 0, 0)).rotate((0, 0, 0), (0, 0, 1), 360 * i / n) for i in range(n)]
    h = h.cut(cq.Workplane(obj=cq.Compound.makeCompound([k.val() for k in kn])))
    h = h.union(cyl(8.0, (0, 0, 0), (0, 0, 1), 2.05)).union(cyl(3.1, (0, 0, -10.05), (0, 0, 1), 10.1))
    return h.union(cyl(3.9, (0, 0, -15), (0, 0, 1), 5.0).edges().chamfer(0.4))


# Nichia NVSU233B: 3.5 x 3.5 x 1.23, window 3.2, cavity 2.5. Bottom at z = 0, cathode corner at -x -y.
def led_body():
    b = cq.Workplane("XY").rect(3.5, 3.5).extrude(0.9)
    c = [cyl(0.3, (sx * 1.75, sy * 1.75, -0.1), (0, 0, 1), 1.2) for sx in (-1, 1) for sy in (-1, 1)]
    for k in c: b = b.cut(k)
    q = cq.Workplane("XY", origin=(0, 0, 0.35)).polyline([(-0.92, -1.25), (1.25, -1.25), (1.25, 1.25), (-1.25, 1.25), (-1.25, -0.92)]).close().extrude(1)
    return b.cut(q.edges("|Z").edges(cq.selectors.BoxSelector((-1.3, 1.2, 0), (1.3, 1.3, 2))).fillet(0.3).edges("|Z").edges(cq.selectors.BoxSelector((1.2, -1.3, 0), (1.3, -1.2, 2))).fillet(0.3))   # straight cut corner = cathode mark, the others are round


def led_glass():
    return cq.Workplane("XY", origin=(0, 0, 0.91)).rect(3.2, 3.2).extrude(0.32)      # 0.01 mm of adhesive under it


def led_chip():
    return cq.Workplane("XY", origin=(0, 0, 0.35)).rect(1.4, 1.4).extrude(0.12)


# Drawer contact: Littelfuse 59010 (3.0 x 9.0 mm, normally open) and a 4 x 3 mm disc magnet. Axis z, front face at z = 0.
def reed():
    return cyl(3.0, (0, 0, -9.0), (0, 0, 1), 9.0).faces(">Z").edges().chamfer(0.2)


def magnet():
    return cyl(4.0, (0, 0, 0), (0, 0, 1), 3.0).edges().chamfer(0.15)


# WAGO 2060-452/998-404: 12.7 long body, 7.9 wide, 4.0/4.5 high. Board plane z = 0, wire side at x = 0, rear at x = 13.1.
def wago():
    prof = [(2.1, 0.12), (12.7, 0.12), (12.7, 3.2), (12.2, 3.9), (10.8, 4.4), (9.6, 4.5), (7.6, 4.5), (6.6, 4.0), (1.9, 4.0), (0.0, 0.9), (0.0, 0.75), (2.1, 0.75)]
    b = cq.Workplane("XZ", origin=(0, 3.95, 0)).polyline(prof).close().extrude(7.9)
    for y in (-2.0, 2.0):
        b = b.cut(cyl(2.9, (-1, y, 2.15), (1, 0, 0), 7.0)).cut(cyl(3.6, (-1, y, 2.15), (1, 0, 0), 2.4))
        b = b.cut(cq.Workplane("XY", origin=(9.7, y, 3.6)).rect(5.4, 2.9).extrude(2))
    return b


def wago_buttons():
    r = None
    for y in (-2.0, 2.0):
        k = cq.Workplane("XY", origin=(9.7, y, 3.62)).rect(5.0, 2.5).extrude(0.75).edges("|Y and >Z").fillet(0.25)
        k = k.cut(cyl(1.4, (8.1, y, 3.9), (0, 0, 1), 2))
        r = k if r is None else r.union(k)
    return r


def wago_pins():
    r = None
    for y in (-2.0, 2.0):
        for x0, x1 in ((0.0, 4.0), (11.9, 13.1)):
            k = cq.Workplane("XY", origin=((x0 + x1) / 2, y, 0.0)).rect(x1 - x0, 1.2).extrude(0.11)
            r = k if r is None else r.union(k)
    return r


# Phoenix Contact 1523492 (SACC-E-MS-8CON-M16/0,5 SCO): M12 male, 8 poles, screwed into an M16 x 1.5 thread. Panel face at z = 0, outside = +z.
def m12_shell():
    s = cyl(20.4, (0, 0, 0.35), (0, 0, 1), 2.0).edges().chamfer(0.45).intersect(hexbar(18.0, -1, 5)).union(cyl(11.9, (0, 0, 2.0), (0, 0, 1), 11.0).faces(">Z").chamfer(0.5))
    for i in range(7): s = s.cut(cq.Workplane("XY", origin=(0, 0, 4.6 + 1.0 * i)).circle(6.2).circle(5.55).extrude(0.45))
    s = s.union(cyl(14.5, (0, 0, -7.0), (0, 0, 1), 7.4).faces("<Z").chamfer(0.5)).union(cyl(15.9, (0, 0, -0.5), (0, 0, 1), 0.86))
    return s.cut(cyl(9.6, (0, 0, -8), (0, 0, 1), 22))


def m12_insert():
    return cyl(9.5, (0, 0, -6.8), (0, 0, 1), 12.4)


def m12_pins():
    r = cyl(0.8, (0, 0, 5.61), (0, 0, 1), 5.5)
    for i in range(7):
        a = 2 * math.pi * i / 7
        r = r.union(cyl(0.8, (2.75 * math.cos(a), 2.75 * math.sin(a), 5.61), (0, 0, 1), 5.5))
    return r


# Fan Sanyo Denki San Ace 40W 9WPA0424H3001, 40 x 40 x 28 mm. x = 0: outlet side (touches the tube), air comes in at x = 28. Middle at y = z = 0.
def fan_frame():
    b = cq.Workplane("YZ").rect(40, 40).extrude(28).edges("|X").fillet(3.0).cut(cyl(38.0, (-1, 0, 0), (1, 0, 0), 30))
    ring = cq.Workplane("YZ", origin=(4.0, 0, 0)).rect(41, 41).extrude(20).cut(cyl(40.4, (3.9, 0, 0), (1, 0, 0), 20.2))                    # ribbed frame: only the two flanges are square
    b = b.cut(ring)
    for sy in (-1, 1):
        for sz in (-1, 1): b = b.union(cyl(5.4, (3.9, sy * 16, sz * 16), (1, 0, 0), 20.2)).cut(cyl(3.5, (-1, sy * 16, sz * 16), (1, 0, 0), 30))
    b = b.union(cyl(23.0, (0.2, 0, 0), (1, 0, 0), 3.0))                                                                                     # motor plate with four struts
    for a in (45, 135, 225, 315): b = b.union(cq.Workplane("XY", origin=(1.7, 15.2, -0.7)).rect(3.0, 9.0).extrude(1.4).rotate((0, 0, 0), (1, 0, 0), a))
    return b


def fan_rotor():
    b = cyl(22.0, (4.0, 0, 0), (1, 0, 0), 22.0).faces(">X").edges().fillet(1.5)
    for i in range(7):                                                                                                                      # blades, simplified
        k = cq.Workplane("XZ", origin=(0, -10.5, 0)).polyline([(6, -5.0), (7.2, -5.0), (24, 4.0), (22.8, 4.0)]).close().extrude(-8.0); b = b.union(k.rotate((0, 0, 0), (1, 0, 0), 360 / 7 * i))
    return b


def m8_plug():                                                                                                                              # Phoenix Contact 1500347, M8 flange plug, 4 pins, wires 0.5 m. Panel face at z = 0, pins towards +z
    s = cyl(11.5, (0, 0, 0), (0, 0, 1), 1.8).union(cyl(8.0, (0, 0, 1.5), (0, 0, 1), 8.5).edges(">Z").chamfer(0.4)).union(cyl(7.9, (0, 0, -8.0), (0, 0, 1), 8.1)).cut(cyl(6.2, (0, 0, 3.0), (0, 0, 1), 8.0))
    s = s.union(cq.Workplane("XY", origin=(0, 0, -5.2)).polygon(6, 11.5).circle(4.0).extrude(3.0))                                          # nut, inside the box
    for x, y in ((1.7, 1.2), (-1.7, 1.2), (1.4, -1.5), (-1.4, -1.5)): s = s.union(cyl(1.0, (x, y, 2.5), (0, 0, 1), 6.0))
    return s


# KSD9700-type thermostat in its sleeve, 21 x 8.2 x 4.1, leads upward (+z), top of the body at z = 0
def thermostat():
    return cq.Workplane("XY", origin=(0, 0, -21)).rect(8.2, 4.1).extrude(21).edges("|Z").fillet(1.6).edges("<Z").fillet(0.5)


def ntc():
    return cyl(3.0, (0, 0, -14), (0, 0, 1), 14).edges("<Z").fillet(1.2)
