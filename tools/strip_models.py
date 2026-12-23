"""Takes the shapes out of the model files that the app never shows, so that the page loads faster.

The nodes stay, with their names and places: the app hangs the real light heads, drivers and flour on them. Run it again after a new
export of the machine:

    py tools/strip_models.py assets/models assets/models_hd
"""
import json, os, re, struct, sys

# file -> nodes that lose their shapes, with everything below them
NEVER_SHOWN = {
    "gantry.glb": r"^(LED_Heatsink|LED_Housing|LED_Optics)_(UV|NIR)",      # the old 12-LED bars: replaced by the real heads
    "conveyor.glb": r"^Flour_Bed",                                          # the flour is drawn by the app, moving
    "t_lights.glb": r"^TLight_2(_Aux)?$",                                   # the NIR head has its own driver
}


def read(path):
    raw = open(path, "rb").read()
    size, = struct.unpack_from("<I", raw, 12)
    doc = json.loads(raw[20:20 + size])
    length, = struct.unpack_from("<I", raw, 20 + size)
    return doc, raw[28 + size:28 + size + length], len(raw)


def write(path, doc, binary):
    text = json.dumps(doc, separators=(",", ":"), ensure_ascii=False).encode()
    text += b" " * (-len(text) % 4)
    binary += b"\0" * (-len(binary) % 4)
    with open(path, "wb") as f:
        f.write(struct.pack("<III", 0x46546C67, 2, 28 + len(text) + len(binary)))
        f.write(struct.pack("<II", len(text), 0x4E4F534A) + text)
        f.write(struct.pack("<II", len(binary), 0x004E4942) + binary)


def renumber(doc, kind, used):
    """Keeps the used entries of a list. Returns old number -> new number."""
    order = sorted(used)
    if kind in doc:
        doc[kind] = [doc[kind][i] for i in order]
        if not doc[kind]:
            del doc[kind]
    return {old: new for new, old in enumerate(order)}


def textures_of(material):
    """Every place in a material that points to a texture."""
    found = []

    def walk(o):
        if isinstance(o, dict):
            for key, value in o.items():
                if key.endswith("Texture") and isinstance(value, dict) and "index" in value:
                    found.append(value)
                else:
                    walk(value)
        elif isinstance(o, list):
            for value in o:
                walk(value)
    walk(material)
    return found


def strip(path, pattern):
    doc, binary, before = read(path)
    gone = []

    def empty(i):
        if "mesh" in doc["nodes"][i]:
            gone.append(doc["nodes"][i].get("name", "?"))
            del doc["nodes"][i]["mesh"]
            doc["nodes"][i].pop("weights", None)
        for child in doc["nodes"][i].get("children", []):
            empty(child)
    for i, node in enumerate(doc["nodes"]):
        if re.search(pattern, node.get("name", "")):
            empty(i)
    if not gone:
        return print(f"{path}: nothing to take out")

    # what is still in use, from the meshes down to the bytes
    meshes = renumber(doc, "meshes", {n["mesh"] for n in doc["nodes"] if "mesh" in n})
    for n in doc["nodes"]:
        if "mesh" in n:
            n["mesh"] = meshes[n["mesh"]]
    parts = [p for m in doc["meshes"] for p in m["primitives"]]
    materials = renumber(doc, "materials", {p["material"] for p in parts if "material" in p})
    for p in parts:
        if "material" in p:
            p["material"] = materials[p["material"]]
    links = [t for m in doc.get("materials", []) for t in textures_of(m)]
    textures = renumber(doc, "textures", {t["index"] for t in links})
    for t in links:
        t["index"] = textures[t["index"]]
    images = renumber(doc, "images", {t["source"] for t in doc.get("textures", []) if "source" in t})
    samplers = renumber(doc, "samplers", {t["sampler"] for t in doc.get("textures", []) if "sampler" in t})
    for t in doc.get("textures", []):
        if "source" in t:
            t["source"] = images[t["source"]]
        if "sampler" in t:
            t["sampler"] = samplers[t["sampler"]]
    accessors = renumber(doc, "accessors", {i for p in parts for i in [*p["attributes"].values(), *([p["indices"]] if "indices" in p else []),
                                                                      *(i for t in p.get("targets", []) for i in t.values())]})
    for p in parts:
        p["attributes"] = {k: accessors[i] for k, i in p["attributes"].items()}
        if "indices" in p:
            p["indices"] = accessors[p["indices"]]
        if "targets" in p:
            p["targets"] = [{k: accessors[i] for k, i in t.items()} for t in p["targets"]]
    old = doc["bufferViews"]
    sparse = [a["sparse"][k] for a in doc["accessors"] if "sparse" in a for k in ("indices", "values")]      # shapes that only move a few points
    links = [o for o in [*doc["accessors"], *sparse, *doc.get("images", [])] if "bufferView" in o]
    views = renumber(doc, "bufferViews", {o["bufferView"] for o in links})
    for o in links:
        o["bufferView"] = views[o["bufferView"]]
    out = bytearray()
    for view in doc["bufferViews"]:
        start = view.get("byteOffset", 0)
        out += b"\0" * (-len(out) % 4)
        view["byteOffset"] = len(out)
        out += binary[start:start + view["byteLength"]]
    doc["buffers"] = [{"byteLength": len(out) + (-len(out) % 4)}]
    used = json.dumps(doc.get("materials", []))
    for key in ("extensionsUsed", "extensionsRequired"):
        if key in doc:
            doc[key] = [e for e in doc[key] if not e.startswith("KHR_materials_") or e in used]
            if not doc[key]:
                del doc[key]
    write(path, doc, bytes(out))
    print(f"{path}: {before / 1024:.0f} -> {os.path.getsize(path) / 1024:.0f} KB, {len(old)} -> {len(doc['bufferViews'])} blocks, without {', '.join(gone)}")


if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    for folder in sys.argv[1:]:
        for name, pattern in NEVER_SHOWN.items():
            path = os.path.join(folder, name)
            if os.path.exists(path):
                strip(path, pattern)
