"""Reproducible geometric intake fixtures. No real project or design approval.

Requires Pillow only for drawing the PNG; generated geometry/manifest is explicit.
Run from any directory: python examples/sketch-intake/generate-fixtures.py
"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont
import hashlib
import json
import math

ROOT = Path(__file__).resolve().parent
CASES = [
    ("l-plan", "L-SHAPED FLOOR PLAN", [(120, 120), (680, 120), (680, 300), (400, 300), (400, 480), (120, 480)]),
    ("slanted-plan", "SLANTED FLOOR PLAN", [(140, 120), (660, 120), (580, 480), (140, 480)]),
]


def font(size):
    path = Path("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf")
    return ImageFont.truetype(str(path), size) if path.exists() else ImageFont.load_default()


def write_json(name, value):
    (ROOT / name).write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


manifest = {"format": "tensorarchitect-sketch-fixtures", "version": 1,
            "purpose": "Synthetic, explicitly dimensioned software validation only; not a building design.",
            "visionExecuted": False, "cases": []}

for case_id, title, points in CASES:
    image = Image.new("RGB", (800, 600), "white")
    draw = ImageDraw.Draw(image)
    draw.text((30, 18), "VALIDATION FIXTURE - NOT FOR CONSTRUCTION", font=font(18), fill="#9a342a")
    draw.text((30, 48), title, font=font(22), fill="#222222")
    draw.line(points + [points[0]], fill="#111111", width=10, joint="curve")
    for p in points:
        draw.ellipse((p[0]-5, p[1]-5, p[0]+5, p[1]+5), fill="#111111")
    draw.text((35, 535), "Single-storey plan outline. Bold lines show wall centre-lines.", font=font(16), fill="#444444")
    draw.text((35, 560), "Known top-wall length: 10.00 m. Height/material/design conditions are not shown.", font=font(14), fill="#555555")
    filename = case_id + ".png"
    image.save(ROOT / filename, format="PNG", optimize=False)
    raw = (ROOT / filename).read_bytes()
    source_hash = hashlib.sha256(raw).hexdigest()
    p0, p1 = points[:2]
    scale = 10 / math.dist(p0, p1)
    polygon_area = abs(sum(p[0] * points[(i+1) % len(points)][1] - points[(i+1) % len(points)][0] * p[1]
                           for i, p in enumerate(points))) / 2 * scale**2
    walls = [{"id": f"wall-{i+1}", "start": list(p), "end": list(points[(i+1) % len(points)]),
              "kind": "external", "selected": True, "evidence": "Explicit synthetic fixture centre-line, not model recognition."}
             for i, p in enumerate(points)]
    candidate = {"format": "tensorarchitect-sketch-candidate", "version": 1,
                 "source": {"name": filename, "mime": "image/png", "sha256": source_hash, "width": 800, "height": 600, "units": "px"},
                 "coordinates": "image-pixels-top-left", "walls": walls, "spaces": [], "openings": [], "outline": [list(p) for p in points],
                 "diagnostics": [{"code": "synthetic-fixture", "message": "程序化验证几何；不对应真实项目，不能当作模型识别结果。"}],
                 "recognition": {"status": "manual", "executed": False}}
    write_json(case_id + ".candidate.json", candidate)
    calibration = {"start": list(p0), "end": list(p1), "metres": 10, "confirmed": True}
    case = {"id": case_id, "image": filename, "imageSHA256": source_hash, "imageBytes": len(raw),
            "expectedCandidate": case_id + ".candidate.json", "expectedWallCount": len(points),
            "referencePixelVertices": points, "referenceMetresPerPixel": scale,
            "referenceOutlineAreaM2": polygon_area, "calibration": calibration,
            "confirmedFixtureOnlyInputs": {"levelHeight": 3.6, "wallThickness": .2, "slabThickness": .2},
            "recognitionEvaluation": "Compare an actual model response to this reference; never pass the reference candidate to vision as its answer. Pixel error includes line thickness; inspect all omitted/extra edges."}
    manifest["cases"].append(case)

    # CAD geometry uses known metre scale, Y up; source lines remain unselected on import.
    xy = [(p[0] * scale, -p[1] * scale) for p in points]
    dxf = "0\nSECTION\n2\nHEADER\n9\n$INSUNITS\n70\n6\n0\nENDSEC\n0\nSECTION\n2\nENTITIES\n"
    for i, a in enumerate(xy):
        b = xy[(i+1) % len(xy)]
        dxf += f"0\nLINE\n8\nWALL_CENTRELINES\n10\n{a[0]:.12g}\n20\n{a[1]:.12g}\n11\n{b[0]:.12g}\n21\n{b[1]:.12g}\n"
    dxf += "0\nENDSEC\n0\nEOF\n"
    (ROOT / (case_id + ".dxf")).write_text(dxf, encoding="ascii")

write_json("manifest.json", manifest)
print(json.dumps({"fixtures": [{"id": c["id"], "bytes": c["imageBytes"], "walls": c["expectedWallCount"], "areaM2": c["referenceOutlineAreaM2"]} for c in manifest["cases"]]}))
