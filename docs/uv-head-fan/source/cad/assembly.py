"""Places every part of the head. instances() returns dicts: name, part (drawing number), group, mat, shape (world), motion (for drawers)."""
import math
import cadquery as cq
import geom as G, parts as P, hardware as H

X90, XM90 = ((0, 1, 0), 90), ((0, 1, 0), -90)
UP = cq.Location(cq.Vector(0, 0, 0), cq.Vector(1, 0, 0), 180)                      # +z of a part -> towards the light (-t)


def loc(p=(0, 0, 0), ax=None, ang=0):
    return cq.Location(cq.Vector(*p), cq.Vector(*(ax or (1, 0, 0))), ang)


ZX, ZXm, ZY, ZYm = ((0, 1, 0), 90), ((0, 1, 0), -90), ((1, 0, 0), -90), ((1, 0, 0), 90)     # turn a part's +z to +X, -X, +Y, -Y
HALF = loc(ax=(0, 0, 1), ang=180)
FLIP = loc((0, 0, 2 * G.TUBE_ZC), (1, 0, 0), 180)                                  # +Y tube -> -Y tube with the air still running from +X to -X


def led_x(n=8):
    p = 2 * G.MIRROR_X / n
    return [(-G.MIRROR_X + p / 2) + p * i for i in range(n)]


def led_turn(n=8):
    """Turn of every LED about its own axis: the cathode (cut corner) points to the white bar on the board, see pcb/gen.py."""
    nA = (n + 1) // 2; anode = [-(-1) ** i for i in range(nA)] + [(-1) ** i for i in range(n - nA)]        # side of the anode, +1 = +u
    return [-90 if a > 0 else 90 for a in anode]


def instances(n_led=8, only=None):
    out = []
    cache = {}

    def shp(key, f, *a):
        if key not in cache:
            s = f(*a); cache[key] = s.val() if isinstance(s, cq.Workplane) else s
        return cache[key]

    def add(name, part, group, mat, shape, *locs):
        L = cq.Location()
        for l in locs: L = L * l
        out.append(dict(name=name, part=part, group=group, mat=mat, shape=shape.located(L)))

    def multi(shape, ls):
        return cq.Compound.makeCompound([shape.located(l) for l in ls])

    sp = dict(cap412=("cap412", H.cap_screw, 4.0, 12.0, 7.0, 4.0, 3.0), csk4=("csk4", H.csk_screw, 4.0, 12.0, 8.0, 2.3, 2.5), csk3=("csk3", H.csk_screw, 3.0, 8.0, 6.0, 1.7, 2.0),
              btn36=("btn36", H.button_screw, 3.0, 6.0, 5.7, 1.65, 2.0), btn38=("btn38", H.button_screw, 3.0, 8.0, 5.7, 1.65, 2.0), cap5=("cap5", H.cap_screw, 5.0, 10.0, 8.5, 5.0, 4.0),
              cap520=("cap520", H.cap_screw, 5.0, 20.0, 8.5, 5.0, 4.0), cap525=("cap525", H.cap_screw, 5.0, 25.0, 8.5, 5.0, 4.0))
    scr = lambda k: shp(*sp[k])

    for b, BAR, W in (("P", P.LOC_P, loc()), ("N", P.LOC_N, HALF)):
        # --- air path: tube, fan at the +X end, one box with filter mat at each end. Same direction in both bars, so nothing is turned about Z here
        TB, sy = (loc() if b == "P" else FLIP), (1 if b == "P" else -1)
        add(f"sink_{b}", "S1", f"sink_{b}", "alu", shp("sink", P.sink), TB)
        IN, OUT = loc((G.IN_X, sy * G.TUBE_YC, 0)), loc((G.OUT_X, sy * G.TUBE_YC, 0)) * HALF
        FN = loc((G.TUBE_X1, sy * G.TUBE_YC, G.TUBE_ZC))
        add(f"fan_{b}", "E11", f"fan_{b}", "fan_black", shp("fan", H.fan_frame), FN); add(f"rotor_{b}", "E11", f"fan_{b}", "fan_rotor", shp("rotor", H.fan_rotor), FN)
        for e, Q in (("in", IN), ("out", OUT)):
            g = f"box{e}_{b}"
            add(f"box{e}_back_{b}", "A2" if e == "in" else "A3", g, "sheet_black", shp(f"bback{e}", P.box_back, e == "in"), Q); add(f"box{e}_frame_{b}", "A1", g, "anod_black", shp("bframe", P.box_frame), Q)
            add(f"box{e}_mat_{b}", "A5" if e == "in" else "A6", g, "filter_mat", shp("bmat", P.mat), Q); add(f"box{e}_grille_{b}", "A4", g, "sheet_black", shp("bgrid", P.grille), Q)
            if e == "in": add(f"m8_{b}", "E12", g, "nickel", shp("m8", H.m8_plug), Q * loc((0, *G.M8_YZ), *ZXm))
            add(f"box{e}_posts_{b}", "F13", g, "steel", multi(shp("sof", H.standoff_ff), [Q * loc((G.BOX_P, y, z), *ZX) for y, z in G.BOX_POSTS]))
            add(f"box{e}_rear_{b}", "F3", g, "steel", multi(scr("csk3"), [Q * loc((0.02, y, z), *ZXm) for y, z in G.BOX_POSTS]))
            add(f"box{e}_lids_{b}", "F5", g, "steel", multi(scr("btn38"), [Q * loc((2 * G.BOX_P + G.BOX_L, y, z), *ZX) for y, z in G.BOX_POSTS]))
            ln = 35.0 if e == "in" else 8.0                                             # countersunk in the back plate, thread in the corner channels of the tube
            add(f"box{e}_screws_{b}", "F11" if e == "in" else "F3", g, "steel", multi(shp(f"csk3{ln}", H.csk_screw, 3.0, ln, 6.0, 1.7, 2.0), [Q * loc((G.BOX_P - 0.02, y, G.TUBE_ZC + z), *ZX) for y in (-G.FAN_HOLES, G.FAN_HOLES) for z in (-G.FAN_HOLES, G.FAN_HOLES)]))
        # --- half shell: carrier, sensors
        add(f"carrier_{b}", "C1", f"carrier_{b}", "anod_grey", shp("carrier", P.carrier), W)
        add(f"sinkpad_{b}", "T4", f"sinkpad_{b}", "graphite", shp("sinkpad", P.sink_pad), TB)
        add(f"sink_screws_{b}", "F1", f"sinkscrew_{b}", "steel", multi(scr("cap412"), [W * loc((x, G.SEAT_Y, z), *ZYm) for x, z in G.SINK_SCREWS]))
        add(f"thermostats_{b}", "E5", f"sensor_{b}", "thermostat", multi(shp("stat", H.thermostat), [W * loc((x, G.SENSOR_Y, G.FLANGE_Z1 + 2)) for x in G.STAT_X]))
        add(f"ntc_{b}", "E6", f"sensor_{b}", "steel", shp("ntc", H.ntc), W, loc((G.NTC_X[0] if b == "P" else G.NTC_X[1], G.SENSOR_Y, G.FLANGE_Z1)))
        # --- LED board
        add(f"pad_{b}", "T1", f"pad_{b}", "graphite", shp("pad", P.pad), BAR)
        add(f"pcb_{b}", "E1", f"board_{b}", "pcb", shp("pcb", P.pcb_blank), BAR)
        lx = [BAR * loc((x, 0, -G.CU_W - 0.05)) * UP * loc(ax=(0, 0, 1), ang=a) for x, a in zip(led_x(n_led), led_turn(n_led))]
        add(f"led_body_{b}", "E2", f"board_{b}", "ceramic", multi(shp("ledb", H.led_body), lx))
        add(f"led_glass_{b}", "E2", f"board_{b}", "led_glass", multi(shp("ledg", H.led_glass), lx))
        add(f"led_chip_{b}", "E2", f"board_{b}", "led_chip", multi(shp("ledc", H.led_chip), lx))
        tl = [BAR * loc((G.TERM_X[1], u, -G.CU_W)) * UP for u in G.TERM_U]
        add(f"term_{b}", "E3", f"board_{b}", "white_plastic", multi(shp("wago", H.wago), tl))
        add(f"term_btn_{b}", "E3", f"board_{b}", "white_plastic2", multi(shp("wagob", H.wago_buttons), tl))
        add(f"term_pin_{b}", "E3", f"board_{b}", "tin", multi(shp("wagop", H.wago_pins), tl))
        add(f"pcb_screws_{b}", "F4", f"pcbscrew_{b}", "steel", multi(scr("btn36"), [BAR * loc((x, u, -G.CU_W)) * UP for x, u in G.PCB_SCREWS]))
        # --- drawer
        g = f"drawer_{b}"
        for s, t in ((1, "a"), (-1, "b")):
            add(f"rail_{t}_{b}", "R1", g, "anod_black2", shp(f"rail{s}", P.rail, s), BAR)
            add(f"cord_{t}_{b}", "T3", g, "silicone", shp(f"cord{s}", P.cord, s), BAR)
        mp = shp("mp", P.mirror_plate)
        add(f"mirror_front_{b}", "M1", g, "mirror", mp, BAR, loc((G.MIRROR_X, 0, 0)))
        add(f"mirror_rear_{b}", "M1", g, "mirror", mp, BAR, loc((-G.MIRROR_X, 0, 0)), HALF)
        add(f"rod_{b}", "G1", g, "quartz", shp("rod", P.rod), BAR)
        add(f"filter_{b}", "G2", g, "zwb2", shp("filt", P.filt), BAR)
        for s, t in ((1, "a"), (-1, "b")): add(f"lens_{t}_{b}", "G3", g, "bk7", shp(f"lens{s}", P.lens, s), BAR)
        xf, xr = G.MIRROR_X + G.MP_T, -(G.MIRROR_X + G.MP_T)
        add(f"mirror_screws_{b}", "F3", g, "steel", multi(scr("csk3"), [BAR * loc((x, s * G.MP_CSK[0][0], -G.MP_CSK[0][1]), *r) for x, r in ((xf + 0.12, ZX), (xr - 0.12, ZXm)) for s in (-1, 1)]))
        add(f"standoffs_{b}", "F6", g, "steel", multi(shp("so", H.standoff), [BAR * loc((xf, s * G.MP_PLAIN[0][0], -G.MP_PLAIN[0][1]), *ZX) for s in (-1, 1)]))
        add(f"front_{b}", "D1", g, "anod_black", shp("front", P.front_plate), BAR, loc((G.SP_X1, 0, 0)))
        add(f"front_screws_{b}", "F5", g, "steel", multi(scr("btn38"), [BAR * loc((G.SP_X1 + G.FRONT_T, s * G.MP_PLAIN[0][0], -G.MP_PLAIN[0][1]), *ZX) for s in (-1, 1)]))
        add(f"thumb_{b}", "F7", g, "stainless", shp("thumb", H.thumb_screw), BAR, loc((G.SP_X1 + G.FRONT_T, 0, -G.THUMB_W), *ZX))
        # --- drawer contact: the sensor sits in H1, flush with its outside; one magnet in each hole of the front
        add(f"magnets_{b}", "E10", g, "nickel", multi(shp("mag", H.magnet), [BAR * loc((G.SP_X1, s * G.REED_UW[0], -G.REED_UW[1]), *ZX) for s in (-1, 1)]))
        y, z = G.YZ(-G.REED_UW[0], G.REED_UW[1]); add(f"reed_{b}", "E9", "side_R", "black_plastic", shp("reed", H.reed), loc((G.SP_X1 - 0.2, y if b == "P" else -y, z), *ZX))
        # --- housing plates of this side
        add(f"liner_{b}", "H3", f"liner_{b}", "sheet_black", shp("liner", P.liner), W)
        add(f"skirt_{b}", "H4", f"skirt_{b}", "sheet_black", shp("skirt", P.skirt), W)
        y, z = G.M12_YZ[1 if b == "P" else 0]
        for nm, f, m in (("m12_shell", H.m12_shell, "nickel"), ("m12_insert", H.m12_insert, "black_plastic"), ("m12_pins", H.m12_pins, "gold")):
            add(f"{nm}_{b}", "E4", f"m12_{b}", m, shp(nm, f), loc((-G.SP_X1, y, z), *ZXm))
    # --- side plates, cover
    for r, t, x, rot in ((True, "R", G.SP_X1, ZX), (False, "L", -G.SP_X1, ZXm)):
        add(f"side_{t}", "H1" if r else "H2", f"side_{t}", "anod_black", shp(f"sp{t}", P.side_plate, r))
        add(f"side_screws_{t}", "F2", f"sidescrew_{t}", "steel", multi(scr("csk4"), [loc((x, s * y, z), *rot) for s in (-1, 1) for y, z in G.END_SCREWS]))
    add("cover", "H5", "cover", "sheet_black", shp("cover", P.cover))
    xc = G.SP_X1 + 0.1 + G.COVER_T
    add("cover_screws", "F4", "coverscrew", "steel", multi(scr("btn36"), [loc((s * xc, y * G.COVER_SCREWS[0], G.COVER_SCREWS[1]), *(ZX if s > 0 else ZXm)) for s in (-1, 1) for y in (-1, 1)]))
    # --- example mount
    add("bracket", "B1", "mount", "steel_black", shp("br", P.bracket))
    add("clamp_bar", "B2", "mount", "steel_black", shp("cb", P.clamp_bar))
    xo = -G.SP_X1 - 4.0; ym, zu, zl = G.MOUNT_L[-1][0], max(z for _, z in G.MOUNT_L), min(z for _, z in G.MOUNT_L)
    add("mount_screws_up", "F8", "mount", "steel", multi(scr("cap5"), [loc((xo - 1.0, y, zu), *ZXm) for y in (-ym, ym)]))
    add("mount_screws_low", "F8", "mount", "steel", multi(scr("cap520"), [loc((xo - 11.0, y, zl), *ZXm) for y in (-ym, ym)]))
    wash = H.cyl(10.0, (0, 0, 0), (0, 0, 1), 1.0).cut(H.cyl(5.3, (0, 0, -1), (0, 0, 1), 3)).val()
    add("mount_washers", "F8", "mount", "steel", multi(wash, [loc((xo - 1.0, y, zu), *ZX) for y in (-ym, ym)] + [loc((xo - 11.0, y, zl), *ZX) for y in (-ym, ym)]))
    add("mount_spacers", "F9", "mount", "steel", multi(H.cyl(10, (0, 0, 0), (0, 0, 1), 10).cut(H.cyl(5.3, (0, 0, -1), (0, 0, 1), 12)).val(), [loc((xo - 10.0, y, zl), *ZX) for y in (-ym, ym)]))
    add("height_screws", "F10", "mount", "steel", multi(H.cyl(5.8, (0, 0, 0), (0, 0, 1), 25).cut(H.hexbar(3, -1, 4)).val(), [loc((-69.0, y, zl - 5.0 - 25.0)) for y in (-ym, ym)]))
    add("clamp_screws", "F8", "mount", "steel", multi(scr("cap525"), [loc((x, y, 32.0)) for x in (-86.0, -114.0) for y in (-22.0, 22.0)]))
    return out


DENS = dict(alu=2.70, fan_black=1.45, fan_rotor=2.6, filter_mat=0.03, anod_black=2.70, anod_grey=2.70, anod_black2=2.70, mirror=2.70, sheet_black=2.70, steel=7.85, nickel=8.4, steel_black=7.85, pcb=8.7, quartz=2.20, zwb2=2.6, bk7=2.51,
            silicone=1.15, white_plastic=1.4, white_plastic2=1.4, black_plastic=1.3, thumb=7.85, stainless=7.9, gold=8.5, tin=8.5, ceramic=3.3, led_glass=2.4, led_chip=3, graphite=2.0, thermostat=3.0)
