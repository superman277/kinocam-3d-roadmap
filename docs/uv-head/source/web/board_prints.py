"""Pictures of the five LED boards (4 to 8 LEDs) for the web model, straight from the KiCad drawings.    python board_prints.py OUT_DIR"""
import os, sys, numpy as np, pymupdf
from PIL import Image
here = os.path.dirname(os.path.abspath(__file__)); out = sys.argv[1]; PX = 20                          # pixels per mm
col = lambda *c: np.array(c, float)[None, None]
for n in range(4, 9):
    d = os.path.join(here, "..", "pcb", f"uv365_n{n}", "img"); L = {}
    for k in ("F_Cu", "F_Mask", "F_Paste", "F_SilkS"):
        p = pymupdf.open(os.path.join(d, k + ".svg"))[0]; W, H = round(71.2 * PX) * 2, round(24.6 * PX) * 2
        m = p.get_pixmap(matrix=pymupdf.Matrix(W / p.rect.width, H / p.rect.height), colorspace=pymupdf.csGRAY, alpha=False)
        a = np.frombuffer(m.samples, np.uint8).reshape(m.height, m.stride)[:H, :W]; a = np.pad(a, ((0, H - a.shape[0]), (0, W - a.shape[1])), constant_values=255)
        L[k] = 1 - np.asarray(Image.fromarray(a).resize((W // 2, H // 2), Image.LANCZOS), float)[:, :, None] / 255
    cu, op, pa, si = L["F_Cu"], L["F_Mask"], L["F_Paste"], L["F_SilkS"]
    base = col(20, 21, 23) * (1 - cu) + col(38, 37, 37) * cu; base = base * (1 - si) + col(238, 238, 234) * si                    # black board, white print
    bare = base * (1 - op) + (col(150, 135, 105) * (1 - cu) + col(222, 150, 110) * cu) * op; im = bare * (1 - pa * op) + col(205, 206, 208) * pa * op
    f = os.path.join(out, f"board{n}.webp"); Image.fromarray(im.clip(0, 255).astype(np.uint8)).save(f, quality=84, method=6); print(n, im.shape[:2], os.path.getsize(f) // 1024, "kB")
