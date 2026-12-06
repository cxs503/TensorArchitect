#!/usr/bin/env python3
"""Independently read a building delivery, including IFC schema and actual OCC geometry.

Usage: python scripts/validate-building-files.py --zip DELIVERY.zip --output report.json
Set TENSORARCHITECT_REQUIRE_IFC=1 to fail if IfcOpenShell is unavailable.
The implementation reads actual file bytes; it does not import the JavaScript writer.
"""
import argparse
import csv
import datetime
import hashlib
import io
import json
import math
import os
from pathlib import Path
import re
import sys
import tempfile
import xml.etree.ElementTree as ET
import zipfile


def near(actual, expected, label, absolute=1e-5, relative=1e-7):
    if not math.isfinite(actual) or not math.isclose(actual, expected, abs_tol=absolute, rel_tol=relative):
        raise AssertionError(f"{label}: {actual} != {expected}")


def volume(vertices, triangles):
    total = 0.0
    for indices in triangles:
        a, b, c = (vertices[i] for i in indices)
        total += (a[0] * (b[1] * c[2] - b[2] * c[1]) +
                  a[1] * (b[2] * c[0] - b[0] * c[2]) +
                  a[2] * (b[0] * c[1] - b[1] * c[0])) / 6.0
    return abs(total)


def groups(items, field="id"):
    return {item[field]: item for item in items}


def wall_net_volume(wall, openings):
    length = math.hypot(wall["x2"] - wall["x1"], wall["y2"] - wall["y1"])
    holes = [o for o in openings if o["wallId"] == wall["id"]]
    # Union the projected void intervals independently of the writer's cell mesh.
    # Invalid overlapping openings remain visible in the draft's analysis, while
    # the expected solid volume must still use a Boolean union rather than double subtraction.
    xcuts = sorted({0, length, *(o["offset"] for o in holes), *(o["offset"] + o["width"] for o in holes)})
    removed = 0.0
    for x1, x2 in zip(xcuts, xcuts[1:]):
        mid = (x1 + x2) / 2
        intervals = sorted((o["sill"], o["sill"] + o["height"]) for o in holes if o["offset"] <= mid <= o["offset"] + o["width"])
        merged = []
        for lo, hi in intervals:
            if merged and lo <= merged[-1][1]:
                merged[-1][1] = max(merged[-1][1], hi)
            else:
                merged.append([lo, hi])
        removed += (x2 - x1) * sum(hi - lo for lo, hi in merged)
    return (length * wall["height"] - removed) * wall["thickness"]


def validate_obj(data, project):
    vertices, faces_by_group, group = [], {}, None
    for line in data.decode("utf-8").splitlines():
        if line.startswith("v "):
            vertex = tuple(float(v) for v in line.split()[1:])
            assert len(vertex) == 3 and all(math.isfinite(v) for v in vertex)
            vertices.append(vertex)
        elif line.startswith("g "):
            group = line[2:]
            faces_by_group.setdefault(group, [])
        elif line.startswith("f "):
            assert group is not None
            indices = [int(v.split("/")[0]) - 1 for v in line.split()[1:]]
            assert len(indices) >= 3 and all(0 <= i < len(vertices) for i in indices)
            assert len(set(indices)) == len(indices)
            faces_by_group[group].extend((indices[0], indices[i], indices[i+1]) for i in range(1, len(indices)-1))
    assert vertices and faces_by_group
    sanitized = lambda value: re.sub(r"[^a-zA-Z0-9_-]", "_", value)
    wall_checks = []
    for wall in project["walls"]:
        key = "wall_" + sanitized(wall["id"])
        expected = wall_net_volume(wall, project["openings"])
        measured = volume(vertices, faces_by_group.get(key, []))
        near(measured, expected, f"OBJ wall net volume {wall['id']}")
        wall_checks.append({"id": wall["id"], "expectedVolumeM3": expected, "measuredVolumeM3": measured})
    levels, buildings = groups(project["levels"]), groups(project["buildings"])
    for level in project["levels"]:
        b = buildings[level["buildingId"]]
        candidates = [(name, tris) for name, tris in faces_by_group.items() if name in ("floor_slab-" + sanitized(level["id"]), "roof_slab-" + sanitized(level["id"]))]
        assert len(candidates) == 1
        _, triangles = candidates[0]
        near(volume(vertices, triangles), b["width"] * b["depth"] * level["slabThickness"], f"OBJ slab volume {level['id']}")
        z_values = [vertices[i][2] for tri in triangles for i in tri]
        near(min(z_values), level["elevation"] + level["height"] - level["slabThickness"], "OBJ slab bottom")
        near(max(z_values), level["elevation"] + level["height"], "OBJ slab top")
    return {"status": "passed", "vertices": len(vertices), "groups": len(faces_by_group), "wallVolumeChecks": wall_checks}


def validate_drawings(files, project):
    buildings = groups(project["buildings"])
    count = 0
    svg_ns = {"s": "http://www.w3.org/2000/svg"}
    for level in project["levels"]:
        safe = re.sub(r"[^a-zA-Z0-9_-]", "_", level["id"])
        root = ET.fromstring(files[f"plan-{safe}.svg"])
        assert root.attrib["data-level-id"] == level["id"]
        building = buildings[level["buildingId"]]
        scale = min(940 / building["width"], 530 / building["depth"])
        left = (1160 - building["width"] * scale) / 2
        rendered = {g.attrib["data-space-id"]: g for g in root.findall(".//s:g[@data-space-id]", svg_ns)}
        spaces = [s for s in project["spaces"] if s["levelId"] == level["id"]]
        assert set(rendered) == {s["id"] for s in spaces}
        for space in spaces:
            rect = rendered[space["id"]].find("s:rect", svg_ns)
            near(float(rect.attrib["x"]), left + space["x"] * scale, "SVG space x")
            near(float(rect.attrib["y"]), 650 - (space["y"] + space["depth"]) * scale, "SVG space y")
            near(float(rect.attrib["width"]), space["width"] * scale, "SVG space width")
            near(float(rect.attrib["height"]), space["depth"] * scale, "SVG space depth")
            count += 1
    for name, data in files.items():
        if name.endswith(".svg"):
            ET.fromstring(data)
            assert b"<script" not in data.lower() and b"javascript:" not in data.lower()
    return {"status": "passed", "plans": len(project["levels"]), "spaceRectangleChecks": count, "svgFiles": sum(name.endswith('.svg') for name in files)}


def validate_schedules(files, project):
    rooms = list(csv.DictReader(io.StringIO(files["space-schedule.csv"].decode("utf-8-sig"))))
    openings = list(csv.DictReader(io.StringIO(files["opening-schedule.csv"].decode("utf-8-sig"))))
    assert len(rooms) == len(project["spaces"]) and len(openings) == len(project["openings"])
    room_map = {row["space_id"]: row for row in rooms}
    for s in project["spaces"]:
        near(float(room_map[s["id"]]["geometric_net_area_m2"]), s["width"] * s["depth"], "CSV net area")
    opening_map = {row["opening_id"]: row for row in openings}
    levels, walls = groups(project["levels"]), groups(project["walls"])
    for opening in project["openings"]:
        row = opening_map[opening["id"]]
        assert row["wall_id"] == opening["wallId"]
        near(float(row["width_m"]), opening["width"], "CSV opening width")
        near(float(row["bottom_world_z_m"]), levels[walls[opening["wallId"]]["levelId"]]["elevation"] + opening["sill"], "CSV opening elevation")
    return {"status": "passed", "spaces": len(rooms), "openings": len(openings)}


def validate_ifc(data, project, required):
    try:
        import ifcopenshell
        import ifcopenshell.geom
        import ifcopenshell.validate
        import ifcopenshell.util.placement
        import ifcopenshell.util.unit
    except ImportError:
        if required:
            raise RuntimeError("IfcOpenShell is required. Install ifcopenshell==0.9.0.post1 and pytest==9.2.0.")
        return {"status": "not-run", "reason": "IfcOpenShell dependency is unavailable; no IFC validation is implied."}
    with tempfile.TemporaryDirectory(prefix="tensorarchitect-ifc-") as directory:
        path = Path(directory) / "building.ifc"
        path.write_bytes(data)
        model = ifcopenshell.open(path)
        assert model.schema == "IFC4"
        logger = ifcopenshell.validate.json_logger()
        ifcopenshell.validate.validate(model, logger, express_rules=True)
        assert not logger.statements, json.dumps(logger.statements, default=str, ensure_ascii=False)[:10000]
        near(ifcopenshell.util.unit.calculate_unit_scale(model), 1.0, "IFC metre scale")
        expected_counts = {"IfcProject": 1, "IfcSite": 1, "IfcBuilding": len(project["buildings"]), "IfcBuildingStorey": len(project["levels"]), "IfcSpace": len(project["spaces"]), "IfcWall": len(project["walls"]), "IfcSlab": len(project["levels"]), "IfcOpeningElement": len(project["openings"]), "IfcDoor": sum(o["kind"] == "door" for o in project["openings"]), "IfcWindow": sum(o["kind"] == "window" for o in project["openings"])}
        for kind, expected in expected_counts.items():
            assert len(model.by_type(kind)) == expected, (kind, len(model.by_type(kind)), expected)
        roots = model.by_type("IfcRoot")
        assert len({r.GlobalId for r in roots}) == len(roots)
        levels = groups(project["levels"])
        buildings = groups(project["buildings"])
        source_walls = groups(project["walls"])
        ifc_levels = {item.Name: item for item in model.by_type("IfcBuildingStorey")}
        ifc_spaces = {item.Name: item for item in model.by_type("IfcSpace")}
        ifc_walls = {item.Tag: item for item in model.by_type("IfcWall")}
        for level_id, level in levels.items():
            item = ifc_levels[level_id]
            near(item.Elevation, level["elevation"], "IFC storey elevation")
            assert len(item.Decomposes) == 1 and item.Decomposes[0].RelatingObject.Name == level["buildingId"]
            matrix = ifcopenshell.util.placement.get_local_placement(item.ObjectPlacement)
            building = buildings[level["buildingId"]]
            for actual, expected in zip(matrix[:3, 3], (building["x"], building["y"], level["elevation"])):
                near(float(actual), expected, "IFC world storey placement")
        settings = ifcopenshell.geom.settings()
        settings.set(settings.USE_WORLD_COORDS, True)
        shape_count = 0
        def geometry(item):
            nonlocal shape_count
            shape = ifcopenshell.geom.create_shape(settings, item)
            vs = [tuple(shape.geometry.verts[i:i+3]) for i in range(0, len(shape.geometry.verts), 3)]
            fs = [tuple(shape.geometry.faces[i:i+3]) for i in range(0, len(shape.geometry.faces), 3)]
            assert vs and fs and all(all(math.isfinite(v) for v in point) for point in vs)
            shape_count += 1
            return vs, fs
        space_area_checks = []
        for s in project["spaces"]:
            item = ifc_spaces[s["id"]]
            assert len(item.Decomposes) == 1 and item.Decomposes[0].RelatingObject == ifc_levels[s["levelId"]]
            level = levels[s["levelId"]]
            vs, fs = geometry(item)
            expected_volume = s["width"] * s["depth"] * (level["height"] - level["slabThickness"])
            near(volume(vs, fs), expected_volume, "IFC space volume")
            near(min(v[2] for v in vs), level["elevation"], "IFC space bottom")
            building = buildings[level["buildingId"]]
            for axis, origin, extent in [(0, building["x"] + s["x"], s["width"]), (1, building["y"] + s["y"], s["depth"])]:
                near(min(v[axis] for v in vs), origin, "IFC space world minimum")
                near(max(v[axis] for v in vs), origin + extent, "IFC space world maximum")
            qsets = [r.RelatingPropertyDefinition for r in item.IsDefinedBy if r.RelatingPropertyDefinition.is_a("IfcElementQuantity")]
            assert len(qsets) == 1
            q = {q.Name: q for q in qsets[0].Quantities}
            near(q["NetFloorArea"].AreaValue, s["width"] * s["depth"], "IFC space area quantity")
            space_area_checks.append({"id": s["id"], "netAreaM2": q["NetFloorArea"].AreaValue})
        wall_checks = []
        for wall_id, wall in source_walls.items():
            item = ifc_walls[wall_id]
            assert len(item.ContainedInStructure) == 1 and item.ContainedInStructure[0].RelatingStructure == ifc_levels[wall["levelId"]]
            vs, fs = geometry(item)
            expected = wall_net_volume(wall, project["openings"])
            measured = volume(vs, fs)
            near(measured, expected, "IFC actual Boolean wall net volume " + wall_id, absolute=2e-5)
            wall_checks.append({"id": wall_id, "expectedVolumeM3": expected, "measuredVolumeM3": measured})
        for opening in project["openings"]:
            void = next(item for item in model.by_type("IfcOpeningElement") if item.Tag == "void-" + opening["id"])
            assert not void.ContainedInStructure
            assert len(void.VoidsElements) == 1 and void.VoidsElements[0].RelatingBuildingElement == ifc_walls[opening["wallId"]]
            assert len(void.HasFillings) == 1
            filling = void.HasFillings[0].RelatedBuildingElement
            assert filling.Tag == opening["id"] and filling.is_a("IfcDoor" if opening["kind"] == "door" else "IfcWindow")
            near(filling.OverallWidth, opening["width"], "IFC opening width")
            near(filling.OverallHeight, opening["height"], "IFC opening height")
            wall = source_walls[opening["wallId"]]
            level = levels[wall["levelId"]]
            vs, fs = geometry(void)
            near(min(v[2] for v in vs), level["elevation"] + opening["sill"], "IFC opening bottom")
            near(max(v[2] for v in vs), level["elevation"] + opening["sill"] + opening["height"], "IFC opening top")
            near(volume(vs, fs), opening["width"] * (wall["thickness"] + .02) * opening["height"], "IFC opening void volume")
            length = math.hypot(wall["x2"] - wall["x1"], wall["y2"] - wall["y1"])
            ux, uy = (wall["x2"] - wall["x1"]) / length, (wall["y2"] - wall["y1"]) / length
            building = buildings[level["buildingId"]]
            points = [(building["x"] + wall["x1"] + ux*u - uy*v, building["y"] + wall["y1"] + uy*u + ux*v) for u in (opening["offset"], opening["offset"] + opening["width"]) for v in (-(wall["thickness"] + .02)/2, (wall["thickness"] + .02)/2)]
            for axis in (0, 1):
                near(min(v[axis] for v in vs), min(point[axis] for point in points), "IFC opening world minimum")
                near(max(v[axis] for v in vs), max(point[axis] for point in points), "IFC opening world maximum")
            geometry(filling)
        for slab in model.by_type("IfcSlab"):
            level_id = slab.Tag.removeprefix("slab-")
            level = levels[level_id]
            building = buildings[level["buildingId"]]
            vs, fs = geometry(slab)
            near(min(v[2] for v in vs), level["elevation"] + level["height"] - level["slabThickness"], "IFC slab bottom")
            near(max(v[2] for v in vs), level["elevation"] + level["height"], "IFC slab top")
            near(volume(vs, fs), building["width"] * building["depth"] * level["slabThickness"], "IFC slab volume")
        return {"status": "passed", "reader": "IfcOpenShell", "readerVersion": ifcopenshell.version, "schema": model.schema, "schemaErrors": len(logger.statements), "metresPerLengthUnit": 1.0, "counts": expected_counts, "actualGeometryShapes": shape_count, "spaceAreaChecks": space_area_checks, "wallBooleanVolumeChecks": wall_checks, "professionalApplicationAcceptance": "not-run"}


def validate(path, required_ifc=False):
    raw = Path(path).read_bytes()
    with zipfile.ZipFile(io.BytesIO(raw)) as archive:
        assert archive.testzip() is None
        names = archive.namelist()
        assert len(set(names)) == len(names)
        assert all(re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]*", name) for name in names)
        files = {name: archive.read(name) for name in names}
    manifest = json.loads(files["manifest.json"])
    assert manifest["stage"] == "coordination-draft" and manifest["engineeringApproved"] is False
    assert {item["name"] for item in manifest["files"]} == set(files) - {"manifest.json"}
    for item in manifest["files"]:
        content = files[item["name"]]
        assert len(content) == item["sizeBytes"]
        assert hashlib.sha256(content).hexdigest() == item["sha256"]
    assert hashlib.sha256(files["project.tensorarchitect-building.json"]).hexdigest() == manifest["projectSHA256"]
    project = json.loads(files["project.tensorarchitect-building.json"])
    assert project["format"] == "tensorarchitect-building" and project["units"] == "m"
    ifc = validate_ifc(files["building.ifc"], project, required_ifc)
    return {"schemaVersion": 1, "status": "passed" if ifc["status"] == "passed" else "partial", "kind": "independent-building-delivery-validation", "executedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(), "zipSHA256": hashlib.sha256(raw).hexdigest(), "sourceRevision": manifest["sourceRevision"], "projectId": project["id"], "files": len(files), "zipCRC": "passed", "fileSHA256": "passed", "obj": validate_obj(files["building.obj"], project), "svg": validate_drawings(files, project), "csv": validate_schedules(files, project), "ifc": ifc, "limitations": ["Synthetic/default project is not evidence of a surveyed real building.", "IfcOpenShell parsing and geometry checks do not constitute Revit/ArchiCAD/AutoCAD acceptance or professional engineering approval."]}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--zip", required=True, type=Path)
    parser.add_argument("--output", type=Path)
    parser.add_argument("--require-ifc", action="store_true")
    args = parser.parse_args()
    try:
        report = validate(args.zip, args.require_ifc or os.environ.get("TENSORARCHITECT_REQUIRE_IFC") == "1")
    except Exception as error:
        print(json.dumps({"status": "failed", "error": str(error)}, ensure_ascii=False), file=sys.stderr)
        return 1
    if args.output:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({key: report[key] for key in ("status", "files", "zipCRC", "fileSHA256", "sourceRevision")}, ensure_ascii=False))
    print(json.dumps({"ifc": {key: report["ifc"].get(key) for key in ("status", "readerVersion", "schemaErrors", "actualGeometryShapes")}}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
