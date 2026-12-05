"""Scale a .figcraft file past the REST importer's 200,000-node cap (fcwasm, ADR-0088).

usage: python3 -I scale-figcraft.py <in.figcraft> <out.figcraft> [pages=20]

FigCraft's REST import stops at `MAX_NODES` (crates/format/src/rest.rs), so a converted synthetic
file holds at most 200,000 nodes. This copies the first page of `in` into every page slot (fresh
ids; `id`, `parent` and `children` are the only id references in the synthetic files). Every solid
fill and stroke gets its own colour: the native reader refuses a document.json over 512 MB that
claims more than 16:1 compression (`document_limit` in craft-figcraft-format), and identical copies
compress better than that. Deterministic (seeded).
"""

import json
import random
import sys
import zipfile

src, out = sys.argv[1], sys.argv[2]
pages = int(sys.argv[3]) if len(sys.argv) > 3 else 20
with zipfile.ZipFile(src) as z:
    doc = json.loads(z.read("document.json"))
    thumb = z.read("thumbnail.png")
nodes = doc["nodes"]
first = doc["pages"][0]
subtree, stack = [], [first]
while stack:
    nid = stack.pop()
    subtree.append(nid)
    stack.extend(nodes[str(nid)].get("children", []))
stride = max(int(k) for k in nodes) + 1
rng = random.Random(42)


def recolour(paints):
    out = []
    for paint in paints:
        if paint.get("type") == "solid" and "color" in paint:
            c = paint["color"]
            paint = {**paint, "color": {"r": round(rng.random(), 7), "g": round(rng.random(), 7), "b": round(rng.random(), 7), "a": c.get("a", 1.0)}}
        out.append(paint)
    return out


out_nodes, page_ids = {}, []
for p in range(pages):
    off = p * stride
    for nid in subtree:
        n = dict(nodes[str(nid)])
        n["id"] = nid + off
        if "parent" in n:
            n["parent"] += off
        if "children" in n:
            n["children"] = [c + off for c in n["children"]]
        for key in ("fills", "strokes"):
            if isinstance(n.get(key), list):
                n[key] = recolour(n[key])
        if nid == first:
            n["name"] = f"Page {p + 1}"
        out_nodes[str(nid + off)] = n
    page_ids.append(first + off)
doc["nodes"] = out_nodes
doc["pages"] = page_ids
doc["current_page"] = page_ids[0]
doc["next_id"] = pages * stride
with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as z:
    z.writestr(zipfile.ZipInfo("document.json", (1980, 1, 1, 0, 0, 0)), json.dumps(doc, separators=(",", ":")), zipfile.ZIP_DEFLATED)
    z.writestr(zipfile.ZipInfo("thumbnail.png", (1980, 1, 1, 0, 0, 0)), thumb, zipfile.ZIP_STORED)
print(json.dumps({"out": out, "pages": pages, "nodes": len(out_nodes)}))
