"""Read exported OBJ faces, JSON, A3 PDF and native DXF without running application code."""
import hashlib
import json
import math
import re
import sys
from collections import defaultdict
from pathlib import Path

import ezdxf
import fitz

root = Path(sys.argv[1])
expected = {"historical-index": (13, 13, 1500), "R01": (13, 13, 1500),
            "R02": (13, 13, 1600), "R03": (14, 15, 1600)}
read = lambda p: json.loads(p.read_text())
records = []
for name, (lower, upper, width) in expected.items():
    folder = root / name
    q, ws = read(folder / "takeoff.json"), read(folder / "workspace.json")
    matches = [r for r in ws["revisions"] if r["id"] == q["sourceRevisionId"]]
    assert len(matches) == 1
    r = matches[0]
    frozen = {k: r[k] for k in ("project", "drawingSettings")}
    source = json.dumps(frozen, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode()
    assert hashlib.sha256(source).hexdigest() == q["sourceSHA256"]
    assert r["project"] == ws["project"] and r["drawingSettings"] == ws["drawingSettings"]
    assert r["project"]["id"] == q["projectId"] and r["drawingSettings"]["revision"] == q["revision"]
    assert len(r["project"]["evidence"]) == (8 if name == "historical-index" else 1)
    assert q["unit"] == "m2" and not q["engineeringApproved"] and not q["constructionReady"]
    vertices, faces = [], defaultdict(list)
    for line in (folder / "model.obj").read_text().splitlines():
        parts = line.split()
        if not parts:
            continue
        if parts[0] == "o":
            current = parts[1]
        elif parts[0] == "v":
            vertices.append(tuple(map(float, parts[1:])))
        elif parts[0] == "f":
            faces[current].append(tuple(int(v)-1 for v in parts[1:]))
    groups = [[f"flight-1-tread-{i+1}" for i in range(lower)],
              [f"flight-2-tread-{i+1}" for i in range(upper)], ["landing-middle-stone"]]
    assert {"landing-lower-stone", "landing-upper-stone"} <= faces.keys()
    scope_ids = {k for k in faces if re.fullmatch(r"flight-[12]-tread-\d+|landing-middle-stone", k)}
    assert scope_ids == set(id_ for group in groups for id_ in group)
    sum_area = 0
    for group, ids in zip(q["groups"], groups, strict=True):
        assert [o["id"] for o in group["objects"]] == ids
        assert all(r["project"]["parameters"][key] == p for key, p in group["basis"].items())
        area_mm2 = 0
        for obj in group["objects"]:
            triangles = [tuple(vertices[i] for i in face) for face in faces[obj["id"]]]
            top = max(p[2] for tri in triangles for p in tri)
            top_triangles = [tri for tri in triangles if all(abs(p[2]-top)<1e-7 for p in tri)]
            assert len(top_triangles) == 2
            area = 0
            for a,b,c in top_triangles:
                area += abs((b[0]-a[0])*(c[1]-a[1])-(c[0]-a[0])*(b[1]-a[1])) / 2
            assert math.isclose(area/1e6,obj["areaM2"],abs_tol=1e-9)
            area_mm2 += area
        assert math.isclose(area_mm2/1e6,group["areaM2"],abs_tol=1e-9)
        sum_area += area_mm2 / 1e6
    # An independent rectangular sketch. The landing takes the model's full two-flight width.
    labels = ("第一跑踏面", "第二跑踏面", "中间平台", "合计")
    manual = [lower*width*300/1e6, upper*width*300/1e6, (2*width+200)*1500/1e6]
    assert all(math.isclose(n,g["areaM2"],abs_tol=1e-9) for n,g in zip(manual,q["groups"],strict=True))
    assert math.isclose(sum(manual),q["totalAreaM2"],abs_tol=1e-9) and math.isclose(sum_area,q["totalAreaM2"],abs_tol=1e-9)
    manual.append(sum(manual))
    drawing = ezdxf.readfile(folder / "drawings.dxf")
    assert drawing.header["$INSUNITS"] == 4
    texts = [re.sub(r'\\U\+([a-fA-F0-9]{4})',lambda m:chr(int(m[1],16)),e.dxf.text)
             for e in drawing.modelspace().query("TEXT")]
    dxf_line, = [t for t in texts if "石材水平面层" in t]
    assert any(q["modelFingerprint"] in t for t in texts) and any("A-001 / "+q["revision"] in t for t in texts)
    with fitz.open(folder / "drawings.pdf") as doc:
        assert len(doc) == 6
        for page in doc:
            assert abs(page.rect.width*25.4/72-420)<0.5 and abs(page.rect.height*25.4/72-297)<0.5
            assert q["modelFingerprint"] in page.get_text() and q["revision"] in page.get_text() and "初稿未签发" in page.get_text()
        words = doc[0].get_text()
        pdf_line, = [t for t in words.splitlines() if "石材水平面层" in t]
        assert "切割损耗及价格另计" in words and "计量尺寸含暂定值" in words
        for label, area in zip(labels,manual,strict=True):
            for line in (pdf_line,dxf_line):
                assert re.search(label+r"\s+"+re.escape(f"{area:g}")+r"\s+m²",line)
        # The two new text lines sit below the parameter table and above the existing issue notes.
        table = doc[0].search_for("石材面层厚")[0]
        quantity = doc[0].search_for("石材水平面层")[0]
        scope = doc[0].search_for("计量范围为")[0]
        fingerprint = doc[0].search_for("参数快照")[0]
        assert table.y1 < quantity.y0 < quantity.y1 < scope.y0 < scope.y1 < fingerprint.y0
    records.append({"source":name,"revision":q["revision"],"modelFingerprint":q["modelFingerprint"],"sourceSHA256":q["sourceSHA256"],
                    "treadObjects":lower+upper,"landingObjects":1,"checkedHorizontalTriangles":2*(lower+upper+1),
                    "modelAreaM2":round(sum_area,9),"groupsM2":[round(x,9) for x in manual[:3]],"printedSheets":6})
assert records[0]["modelFingerprint"] == records[1]["modelFingerprint"] and records[0]["sourceSHA256"] != records[1]["sourceSHA256"]
assert (root/"reopened-R01.json").read_bytes() == (root/"R01/takeoff.json").read_bytes()
(root/"independent.json").write_text(json.dumps({"records":records,"historicalSiteMeasurements":0,"professionalReceipt":False},ensure_ascii=False,indent=2)+"\n")
print("Read back 4 OBJ models, 4 DXF drawing books, 24 A3 pages and their source revisions.")
