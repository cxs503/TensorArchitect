#!/usr/bin/env python3
"""Independently read an actual facade delivery ZIP. No professional CAD approval."""
import argparse
import hashlib
import io
import json
import math
import platform
import sys
import zipfile
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from xml.etree import ElementTree


def sha(data):
    return hashlib.sha256(data).hexdigest()


def near(a, b, tolerance=1e-7):
    if not math.isfinite(a) or abs(a - b) > tolerance * max(1, abs(b)):
        raise AssertionError(f"Numerical mismatch: {a} vs {b}")


def validate_obj(text, scene):
    vertices, faces, ids = [], [], []
    owner = kind = surface_id = None
    for line in text.splitlines():
        if line.startswith("# surface-id "):
            pieces = line.removeprefix("# surface-id ").split("; ")
            surface_id = pieces[0]
            owner = pieces[1].removeprefix("owner-id ")
            kind = pieces[2].removeprefix("kind ")
        elif line.startswith("v "):
            p = [float(v) for v in line.split()[1:]]
            assert len(p) == 3 and all(math.isfinite(v) for v in p)
            vertices.append(p)
        elif line.startswith("f "):
            indices = [int(v) - 1 for v in line.split()[1:]]
            assert len(indices) >= 3 and all(0 <= i < len(vertices) for i in indices)
            faces.append({"id": surface_id, "owner": owner, "kind": kind,
                          "points": [vertices[i] for i in indices]})
            ids.append(surface_id)
    assert len(set(ids)) == len(ids)
    assert "# units: metres" in text
    f = scene["facade"]
    angle = math.radians(f["azimuth"])
    tangent, normal = (-math.cos(angle), 0, math.sin(angle)), (math.sin(angle), 0, math.cos(angle))
    origin = [f["origin"][k] for k in ("x", "y", "z")]

    def local(p):
        delta = [p[i] - origin[i] for i in range(3)]
        return (sum(delta[i] * tangent[i] for i in range(3)), delta[1],
                sum(delta[i] * normal[i] for i in range(3)))

    local_faces = [{**face, "points": [local(p) for p in face["points"]]} for face in faces]
    aperture_area = sum(w["width"] * w["height"] for w in scene["windows"])
    wall_area = 0
    glazing_area = 0
    for face in local_faces:
        pts = face["points"]
        if face["kind"] not in ("wall", "glazing"):
            continue
        for p in pts:
            near(p[2], 0)
        u0, u1 = min(p[0] for p in pts), max(p[0] for p in pts)
        v0, v1 = min(p[1] for p in pts), max(p[1] for p in pts)
        area = (u1 - u0) * (v1 - v0)
        assert area > 0
        if face["kind"] == "wall":
            assert u0 >= -1e-7 and u1 <= f["width"] + 1e-7
            assert v0 >= -1e-7 and v1 <= f["height"] + 1e-7
            wall_area += area
            for w in scene["windows"]:
                overlap_u = min(u1, w["u"] + w["width"]) - max(u0, w["u"])
                overlap_v = min(v1, w["v"] + w["height"]) - max(v0, w["v"])
                assert overlap_u <= 1e-7 or overlap_v <= 1e-7, "Opaque wall covers a window"
        else:
            glazing_area += area
    near(glazing_area, aperture_area)
    near(wall_area + glazing_area, f["width"] * f["height"])
    # Check all window/shade extents independently in facade-local coordinates.
    for w in scene["windows"]:
        for kind, expected in [
            ("glazing", [(w["u"], w["u"] + w["width"]), (w["v"], w["v"] + w["height"]), (0, 0)]),
            ("overhang", [(w["u"], w["u"] + w["width"]), (w["v"] + w["height"],) * 2, (0, w["overhang"])]),
            ("leftFin", [(w["u"],) * 2, (w["v"], w["v"] + w["height"]), (0, w["leftFin"])]),
            ("rightFin", [(w["u"] + w["width"],) * 2, (w["v"], w["v"] + w["height"]), (0, w["rightFin"])]),
        ]:
            selected = [p for p in local_faces if p["owner"] == w["id"] and p["kind"] == kind]
            expected_count = 1 if kind == "glazing" or w[kind] > 0 else 0
            assert len(selected) == expected_count
            if selected:
                for axis, (lo, hi) in enumerate(expected):
                    near(min(p[axis] for p in selected[0]["points"]), lo)
                    near(max(p[axis] for p in selected[0]["points"]), hi)
    for obstacle in scene["obstacles"]:
        selected = [p for p in local_faces if p["owner"] == obstacle["id"]]
        assert len(selected) == 6
        points = [p for face in selected for p in face["points"]]
        for axis, key, size in [(0, "u", "width"), (1, "v", "height"), (2, "n", "depth")]:
            near(min(p[axis] for p in points), obstacle[key])
            near(max(p[axis] for p in points), obstacle[key] + obstacle[size])
    return {"status": "passed", "vertexCount": len(vertices), "surfaceCount": len(faces),
            "kindCounts": dict(Counter(face["kind"] for face in faces)),
            "windowAreaM2": aperture_area, "opaqueWallAreaM2": wall_area,
            "checks": ["finite indexed vertices", "inverse world transform",
                       "window and shade extents", "context box extents",
                       "aperture area", "opaque wall excludes apertures"]}


def validate_dxf(text, scene, required):
    try:
        import ezdxf
    except ImportError:
        if required:
            raise RuntimeError("ezdxf is required for this independent DXF check")
        return {"status": "not-run", "reason": "ezdxf not installed"}
    doc = ezdxf.read(io.StringIO(text))
    audit = doc.audit()
    errors = [{"code": int(e.code), "message": e.message} for e in audit.errors]
    fixes = [{"code": int(e.code), "message": e.message} for e in audit.fixes]
    assert not errors and not fixes, {"errors": errors, "fixes": fixes}
    assert doc.units == 6, "DXF units must be metres"
    space = doc.modelspace()
    windows = [entity for entity in space if entity.dxftype() == "LWPOLYLINE"
               and entity.dxf.layer == "TA_WINDOW"]
    assert len(windows) == len(scene["windows"])
    for entity, w in zip(windows, scene["windows"]):
        assert entity.closed
        pts = list(entity.get_points("xy"))
        near(min(p[0] for p in pts), w["u"])
        near(max(p[0] for p in pts), w["u"] + w["width"])
        near(min(p[1] for p in pts), w["v"])
        near(max(p[1] for p in pts), w["v"] + w["height"])
    labels = [e.dxf.text for e in space if e.dxftype() == "TEXT"]
    assert any("SECTION A-A" in label for label in labels)
    assert all(any(w["id"] == label for label in labels) for w in scene["windows"])
    assert len([e for e in space if e.dxf.layer == "TA_DIMENSION"]) > 0
    return {"status": "passed", "parser": "ezdxf", "parserVersion": ezdxf.__version__,
            "dxfVersion": doc.dxfversion, "insunits": doc.units,
            "entityCount": len(space), "windowPolylineCount": len(windows),
            "auditErrors": errors, "auditRepairs": fixes,
            "checks": ["independent DXF parse without repair", "metre declaration",
                       "closed window geometry vs source", "stable window labels",
                       "dimension graphics", "section declaration"]}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--zip", type=Path, required=True)
    parser.add_argument("--out", type=Path)
    parser.add_argument("--require-ezdxf", action="store_true")
    args = parser.parse_args()
    zip_bytes = args.zip.read_bytes()
    with zipfile.ZipFile(io.BytesIO(zip_bytes)) as archive:
        assert archive.testzip() is None, "ZIP CRC mismatch"
        names = archive.namelist()
        assert len(names) == len(set(names))
        assert all("/" not in n and "\\" not in n and n not in (".", "..") for n in names)
        manifest = json.loads(archive.read("manifest.json"))
        scene = json.loads(archive.read("scene.json"))
        for entry in manifest["files"]:
            data = archive.read(entry["name"])
            assert len(data) == entry["sizeBytes"]
            assert sha(data) == entry["sha256"]
        assert set(names) == {x["name"] for x in manifest["files"]} | {"manifest.json"}
        assert sha(archive.read("scene.json")) == manifest["input"]["sceneSHA256"]
        assert sha(archive.read("result.json")) == manifest["result"]["sha256"]
        assert sha(archive.read("project.tensorarchitect.json")) == manifest["input"]["projectSHA256"]
        assert sha(archive.read("baseline-aligned.scene.json")) == manifest["comparison"]["alignedSceneSHA256"]
        if "baseline-result.json" in names:
            assert sha(archive.read("baseline-result.json")) == manifest["comparison"]["baselineResultSHA256"]
        obj = validate_obj(archive.read("facade.obj").decode("utf-8"), scene)
        dxf = validate_dxf(archive.read("facade.dxf").decode("utf-8"), scene, args.require_ezdxf)
        svg = ElementTree.fromstring(archive.read("facade.svg"))
        assert svg.tag == "{http://www.w3.org/2000/svg}svg"
        svg_ids = [node.attrib["data-window-id"] for node in svg.iter() if "data-window-id" in node.attrib]
        assert sorted(svg_ids) == sorted(w["id"] for w in scene["windows"])
        result = {
            "format": "tensorarchitect-facade-file-validation", "schemaVersion": 1,
            "checkedAt": datetime.now(timezone.utc).isoformat(),
            "fixture": "explicit-dimension validation example, not a measured building",
            "artifactName": args.zip.name, "artifactSHA256": sha(zip_bytes),
            "runId": manifest["runId"], "sceneSHA256": manifest["input"]["sceneSHA256"],
            "engineVersion": manifest["engineVersion"], "pythonVersion": platform.python_version(),
            "zip": {"status": "passed", "reader": "Python zipfile", "fileCount": len(names),
                    "checks": ["CRC32", "unique safe names", "all file SHA-256 and byte lengths",
                               "project/scene/result/baseline hash linkage"]},
            "obj": obj, "dxf": dxf,
            "svg": {"status": "passed", "parser": "Python ElementTree", "windowIdCount": len(svg_ids)},
            "professionalSoftwareAcceptance": {"status": "not-performed",
                                              "software": ["AutoCAD", "Revit", "Rhino"],
                                              "note": "Parser verification is not professional CAD/BIM acceptance."}
        }
    root = Path(__file__).resolve().parents[1]
    paths = ["dist/core/facade-io.js", "dist/core/facade-scene.js",
             "dist/core/facade-solver.js", "scripts/validate-facade-files.py"]
    result["sourceFilesSHA256"] = {path: sha((root / path).read_bytes()) for path in paths}
    output = json.dumps(result, ensure_ascii=False, indent=2) + "\n"
    if args.out:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(output, encoding="utf-8")
    print(output)


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"Facade delivery validation FAILED: {exc}", file=sys.stderr)
        raise
