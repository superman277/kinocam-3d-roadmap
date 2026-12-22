"""Web model of the UV line head, rev B with fans, for the KinoCam viewer.    python export_model.py OUT_DIR
Writes uvhead.glb (every different part once, in mm, small integer coordinates) and uvhead.json (where each copy sits).
The shapes come from cad/assembly.py, so the page always shows the checked model."""
import json, math, os, struct, sys
import numpy as np
here = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, os.path.join(here, "..", "cad"))
import cadquery as cq, assembly as A, geom as G, parts as PT
from OCP.BRepMesh import BRepMesh_IncrementalMesh
from OCP.BRep import BRep_Tool
from OCP.TopLoc import TopLoc_Location
from OCP.TopAbs import TopAbs_REVERSED

FINE = dict(quartz=(.01, .10), bk7=(.008, .08), zwb2=(.05, .3), silicone=(.03, .35))
LABEL = dict(S1="Closed heatsink tube, Fischer LAM 4, 100 mm", E11="Fan, San Ace 40W, 24 V, IP68", E12="M8 plug of the fan", A1="Frame of the air box", A2="Back plate, fan side", A3="Back plate, outlet side", A4="Grille, guard of the fan", A5="Filter mat, air in", A6="Open mat, air out",
             F13="Stand-off, 30 mm", F11="M3 × 35 screw, holds the fan", C1="Carrier, sets angle and position", T4="Graphite pad, 0.2 mm", F1="M4 × 12 screw of the tube", E5="Thermostat, 80 °C", E6="Temperature probe",
             T1="Graphite pad under the board", E1="LED board, copper core", E2="Nichia NVSU233B, 365 nm", E3="Wire terminal", F4="M3 × 6 screw", R1="Drawer rail", T3="Silicone cord, pushes the rod up",
             M1="End mirror", G1="Quartz rod, Ø10 × 50 mm", G2="ZWB2 filter, 50 × 12 × 2 mm", G3="Cylinder lens, Edmund 68-031", F3="M3 × 8 countersunk screw", F6="M3 stand-off, 30 mm", D1="Drawer front",
             F5="M3 × 8 screw", F7="Thumb screw, holds the drawer", E10="Magnet of the drawer contact", E9="Magnetic sensor, light off when a drawer is out", H1="Side plate, drawer side", H2="Side plate, plug side",
             H3="Tunnel wall around the camera view", H4="Light skirt", E4="M12 plug", F2="M4 × 12 countersunk screw", H5="Cover with camera opening", B1="Example bracket", B2="Clamp bar", F8="M5 screw", F9="Spacer, 10 mm", F10="Height set screw")


def mesh_of(shape, tol, ang):
    """Points, normals and triangles; sharp between faces, smooth inside a face."""
    s = shape.wrapped; BRepMesh_IncrementalMesh(s, tol, False, ang, False)
    P, N, F, n0 = [], [], [], 0
    for f in shape.Faces():
        loc = TopLoc_Location(); t = BRep_Tool.Triangulation_s(f.wrapped, loc)
        if t is None: continue
        tr = loc.Transformation(); v = np.array([[q.X(), q.Y(), q.Z()] for q in (t.Node(i).Transformed(tr) for i in range(1, t.NbNodes() + 1))])
        k = np.array([t.Triangle(i).Get() for i in range(1, t.NbTriangles() + 1)]) - 1
        if f.wrapped.Orientation() == TopAbs_REVERSED: k = k[:, ::-1]
        _, first, inv = np.unique(np.round(v, 4), axis=0, return_index=True, return_inverse=True); v = v[first]; k = inv.ravel()[k]     # close the seam of cylinders
        c = np.cross(v[k[:, 1]] - v[k[:, 0]], v[k[:, 2]] - v[k[:, 0]]); ok = np.linalg.norm(c, axis=1) > 1e-9; k, c = k[ok], c[ok]
        n = np.zeros_like(v)
        for j in range(3): np.add.at(n, k[:, j], c)
        n /= np.maximum(np.linalg.norm(n, axis=1), 1e-12)[:, None]
        P.append(v); N.append(n); F.append(k + n0); n0 += len(v)
    return np.concatenate(P), np.concatenate(N), np.concatenate(F)


def main(out):
    os.makedirs(out, exist_ok=True)
    seen, meshes, items, led = [], [], [], {}                             # seen: (shape, material), copies share one shape
    skip = ("led_body_", "led_glass_", "led_chip_")                      # the page places 4 to 8 LEDs itself
    for it in A.instances(8):
        for s in it["shape"].Solids():
            w = s.wrapped; L = w.Location(); key = next((i for i, (o, m) in enumerate(seen) if m == it["mat"] and o.IsPartner(w)), None); T = L.Transformation(); q = T.GetRotation(); t = T.TranslationPart()
            if key is None:
                base = cq.Shape.cast(w.Located(TopLoc_Location())); tol, ang = FINE.get(it["mat"], (.06, .42)); key = len(meshes); seen.append((w, it["mat"]))
                meshes.append((it["name"], it["mat"], *mesh_of(base, tol, ang)))
            if it["name"].startswith(skip): led[it["name"][4:-2]] = key; continue          # in the LED's own frame, bottom at z = 0
            items.append(dict(n=it["name"], p=it["part"], g=it["group"], m=it["mat"], i=key, t=[round(v, 4) for v in (t.X(), t.Y(), t.Z())], q=[round(v, 6) for v in (q.X(), q.Y(), q.Z(), q.W())]))
    bin_, views, acc, nodes, ms = b"", [], [], [], []
    def push(a, target):
        nonlocal bin_
        bin_ += b"\0" * (-len(bin_) % 4); views.append(dict(buffer=0, byteOffset=len(bin_), byteLength=a.nbytes, target=target)); bin_ += a.tobytes(); return len(views) - 1
    tris = 0
    for k, (name, mat, v, n, f) in enumerate(meshes):
        c = (v.min(0) + v.max(0)) / 2; e = max((v.max(0) - v.min(0)).max() / 2, 1e-6); q = np.zeros((len(v), 4), np.int16); q[:, :3] = np.round((v - c) / e * 32767)
        nn = np.zeros((len(v), 4), np.int8); nn[:, :3] = np.round(n * 127); ix = f.astype(np.uint16 if len(v) < 65536 else np.uint32).ravel()
        a = len(acc); vp = push(q, 34962); views[vp]["byteStride"] = 8; vn = push(nn, 34962); views[vn]["byteStride"] = 4; vi = push(ix, 34963)
        acc += [dict(bufferView=vp, componentType=5122, normalized=True, count=len(v), type="VEC3", min=(q[:, :3].min(0) / 32767).tolist(), max=(q[:, :3].max(0) / 32767).tolist()),
                dict(bufferView=vn, componentType=5120, normalized=True, count=len(v), type="VEC3"), dict(bufferView=vi, componentType=5123 if ix.dtype == np.uint16 else 5125, count=len(ix), type="SCALAR")]
        ms.append(dict(name=name, primitives=[dict(attributes=dict(POSITION=a, NORMAL=a + 1), indices=a + 2)])); nodes.append(dict(name=f"{k}_{name}", mesh=k, translation=[round(float(x), 5) for x in c], scale=[round(float(e), 6)] * 3)); tris += len(f)
    bin_ += b"\0" * (-len(bin_) % 4)
    js = dict(asset=dict(version="2.0", generator="UV line head web export", extras=dict(units="mm")), extensionsUsed=["KHR_mesh_quantization"], extensionsRequired=["KHR_mesh_quantization"], scene=0, scenes=[dict(nodes=list(range(len(nodes))))],
              nodes=nodes, meshes=ms, accessors=acc, bufferViews=views, buffers=[dict(byteLength=len(bin_))])
    j = json.dumps(js, separators=(",", ":")).encode(); j += b" " * (-len(j) % 4)
    with open(os.path.join(out, "uvhead.glb"), "wb") as fh: fh.write(struct.pack("<4sII", b"glTF", 2, 28 + len(j) + len(bin_)) + struct.pack("<I4s", len(j), b"JSON") + j + struct.pack("<I4s", len(bin_), b"BIN\0") + bin_)
    geo = dict(L=G.L, tilt=G.TILT, rodD=G.ROD_D, rodW=G.ROD_W, glassLen=G.GLASS_LEN, filtW0=G.FILT_W0, filtT=G.FILT_T, filtWidth=G.FILT_WIDTH, lensW0=G.LENS_W0, lensCT=G.LENS_CT, lensET=G.LENS_ET, lensR=G.LENS_R, lensWidth=G.LENS_WIDTH, lensLen=G.LENS_LEN,
               mirrorX=G.MIRROR_X, cuW=G.CU_W, pcb=[G.PCB_X0, G.PCB_X1, G.PCB_HW, G.PCB_T], rail=G.RAIL, cord=[G.CORD_U + .18, G.CORD_W + .05, 1.55], carrier=[[round(a, 4) for a in p] for p in G.carrier_profile()], carLen=G.CAR_LEN,
               sink=dict(kind="tube", x0=G.TUBE_X0, x1=G.TUBE_X1, y=G.SINK_Y, h=G.TUBE, z0=G.TUBE_Z0, len=G.TUBE, hole=[[round(G.TUBE_YC + a, 3), round(G.TUBE_ZC + b, 3)] for a, b in PT.tube_hole()]), side=[G.SP_X, G.SP_X1], mount=[list(p) for p in G.MOUNT_L], front=[list(p) for p in G.MOUNT_R])
    json.dump(dict(label=LABEL, geo=geo, led=led, items=items), open(os.path.join(out, "uvhead.json"), "w"), ensure_ascii=False, separators=(",", ":"))
    print(len(meshes), "different parts,", len(items), "placed,", tris, "triangles,", round(len(j + bin_) / 1e6, 2), "MB")


if __name__ == "__main__": main(sys.argv[1])
