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


def slab_net_area(building, holes):
    """Independent scanline union area, not the JavaScript slab-cell algorithm."""
    cuts = sorted({0.0, building["width"], *(h["x"] for h in holes), *(h["x"] + h["width"] for h in holes)})
    removed = 0.0
    for lo, hi in zip(cuts, cuts[1:]):
        mid = (lo + hi) / 2
        spans = sorted((h["y"], h["y"] + h["depth"]) for h in holes if h["x"] < mid < h["x"] + h["width"])
        union = []
        for a, b in spans:
            if union and a <= union[-1][1]:
                union[-1][1] = max(union[-1][1], b)
            else:
                union.append([a, b])
        removed += (hi-lo) * sum(b-a for a, b in union)
    return building["width"] * building["depth"] - removed


def horizontal_surfaces_at(vertices, triangles, x, y):
    result = []
    for indices in triangles:
        a, b, c = (vertices[i] for i in indices)
        if max(a[2], b[2], c[2]) - min(a[2], b[2], c[2]) > 1e-6:
            continue
        det = (b[1]-c[1])*(a[0]-c[0])+(c[0]-b[0])*(a[1]-c[1])
        if abs(det) < 1e-10:
            continue
        u = ((b[1]-c[1])*(x-c[0])+(c[0]-b[0])*(y-c[1]))/det
        v = ((c[1]-a[1])*(x-c[0])+(a[0]-c[0])*(y-c[1]))/det
        if min(u, v, 1-u-v) >= -1e-7:
            result.append(a[2])
    return result


def validate_stair_record(project, record):
    """Check supplied derived design against source levels and spaces independently.

    The record is an exchange schedule, not acceptance evidence. The independent
    readers below then check actual OBJ and OCC surfaces against every tread.
    """
    if record is None:
        return {"status": "legacy-no-stair-geometry", "stairs": [], "openings": []}
    assert record["engineeringApproved"] is False and record["units"] == "m"
    # These are the disclosed v1 software design assumptions, not legal limits.
    # Bind the schedule to its declared kernel rather than accepting a rewritten
    # basis that makes an incorrect output appear self-consistent.
    assert record["kernelVersion"] == "1.0.0"
    expected_basis={"maxRiser":.175,"treadDepth":.28,"flightWidth":1.2,"landingDepth":1.2,"centralGap":.1,"waistThickness":.15,"landingThickness":.18,"minHeadroom":2.0}
    for key,value in expected_basis.items():
        near(record["assumptions"][key],value,"declared stair basis "+key)
    stairs, openings = record["stairs"], record["openings"]
    assert len(openings) == len(stairs)
    assert len({s["id"] for s in stairs}) == len(stairs)
    spaces, levels = groups(project["spaces"]), groups(project["levels"])
    doors, walls = groups(project["openings"]), groups(project["walls"])
    for s in stairs:
        assert s["status"] == "pass"
        lower, upper = levels[s["fromLevelId"]], levels[s["toLevelId"]]
        a, b = spaces[s["lowerSpaceId"]], spaces[s["upperSpaceId"]]
        assert a["kind"] == b["kind"] == "stair"
        assert a["levelId"] == lower["id"] and b["levelId"] == upper["id"]
        assert lower["buildingId"] == upper["buildingId"] == s["buildingId"]
        for name in ("x", "y", "width", "depth"):
            near(a[name], b[name], "aligned stair source spaces")
        near(lower["elevation"] + lower["height"], upper["elevation"], "stair source level continuity")
        near(s["rise"], upper["elevation"] - lower["elevation"], "stair source rise")
        assert s["kind"] in ("half-turn","straight")
        assert len(s["flights"]) == (2 if s["kind"]=="half-turn" else 1)
        assert len(s["landings"]) == (1 if s["kind"]=="half-turn" else 0)
        expected_risers=2*math.ceil(s["rise"]/(2*expected_basis["maxRiser"])-1e-10) if s["kind"]=="half-turn" else math.ceil(s["rise"]/expected_basis["maxRiser"]-1e-10)
        near(s["riserCount"],expected_risers,"stair count from source rise and design basis")
        near(s["riserHeight"],s["rise"]/expected_risers,"stair uniform riser")
        near(s["flights"][0]["startElevation"],lower["elevation"],"stair first flight bound to source floor")
        near(s["flights"][-1]["endElevation"],upper["elevation"],"stair last flight bound to source floor")
        for previous,following in zip(s["flights"],s["flights"][1:]):
            near(previous["endElevation"],following["startElevation"],"stair intermediate flight continuity")
        if s["landings"]:
            landing=s["landings"][0]
            near(landing["z"]+landing["height"],lower["elevation"]+s["rise"]/2,"stair mid-landing bound to source rise")
            near(landing["topElevation"],landing["z"]+landing["height"],"stair landing top metadata")
            near(landing["topElevation"],s["flights"][0]["endElevation"],"first flight meets mid-landing")
            near(landing["topElevation"],s["flights"][1]["startElevation"],"second flight starts at mid-landing")
            near(landing["height"],expected_basis["landingThickness"],"landing declared geometric thickness")
        for key, level in (("entryDoorId", lower), ("exitDoorId", upper)):
            door = doors[s[key]]
            assert door["kind"] == "door" and walls[door["wallId"]]["levelId"] == level["id"]
            near(door["sill"], 0, "stair door threshold")
        near(sum(f["risers"] * f["riserHeight"] for f in s["flights"]), s["rise"], "sum of real flight rises")
        near(sum(f["risers"] for f in s["flights"]), s["riserCount"], "stair riser count")
        for flight in s["flights"]:
            assert isinstance(flight["risers"], int) and flight["risers"] >= 2
            near(flight["risers"],expected_risers/len(s["flights"]),"flight riser count")
            near(flight["riserHeight"],s["riserHeight"],"flight uniform riser height")
            near(flight["treadDepth"],expected_basis["treadDepth"],"flight declared tread depth")
            near(flight["width"],expected_basis["flightWidth"],"flight declared width")
            assert flight["treads"] == flight["risers"]-1 == len(flight["boxes"])
            near(flight["endElevation"]-flight["startElevation"], flight["risers"]*flight["riserHeight"], "flight rise")
            for index, box in enumerate(flight["boxes"], 1):
                assert min(box["width"], box["depth"], box["height"]) > 0
                near(box["z"]+box["height"], flight["startElevation"]+index*flight["riserHeight"], "each stepped tread height")
                assert (math.isclose(box["width"], flight["width"], abs_tol=1e-6) and math.isclose(box["depth"], flight["treadDepth"], abs_tol=1e-6)) or (math.isclose(box["depth"], flight["width"], abs_tol=1e-6) and math.isclose(box["width"], flight["treadDepth"], abs_tol=1e-6))
        for box in [q for f in s["flights"] for q in f["boxes"]] + s["landings"] + [s["opening"]]:
            assert box["x"] >= a["x"]-1e-6 and box["y"] >= a["y"]-1e-6
            assert box["x"]+box["width"] <= a["x"]+a["width"]+1e-6
            assert box["y"]+box["depth"] <= a["y"]+a["depth"]+1e-6
        hole = next(h for h in openings if h["stairId"] == s["id"])
        assert hole == s["opening"] and hole["slabId"] == "slab-"+lower["id"]
        near(hole["z"], upper["elevation"]-lower["slabThickness"], "stair void slab bottom")
        near(hole["thickness"], lower["slabThickness"], "stair void slab thickness")
    return record


def check_stair_part_geometry(vertices, triangles, boxes, building, label):
    expected_volume = sum(b["width"]*b["depth"]*b["height"] for b in boxes)
    measured = volume(vertices, triangles)
    near(measured, expected_volume, label+" volume", absolute=3e-5)
    for box in boxes:
        x, y = building["x"]+box["x"]+box["width"]/2, building["y"]+box["y"]+box["depth"]/2
        zs = horizontal_surfaces_at(vertices, triangles, x, y)
        assert zs, label+" has no actual horizontal tread surface"
        near(max(zs), box["z"]+box["height"], label+" actual tread/landing top")
        near(min(zs), box["z"], label+" actual tread/landing bottom")
    return {"expectedVolumeM3": expected_volume, "measuredVolumeM3": measured, "treadSurfaceChecks": len(boxes)}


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


def validate_obj(data, project, stairs):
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
        holes=[h for h in stairs["openings"] if h["slabId"] == "slab-"+level["id"]]
        near(volume(vertices, triangles), slab_net_area(b,holes) * level["slabThickness"], f"OBJ slab volume {level['id']}")
        for h in holes:
            assert not horizontal_surfaces_at(vertices, triangles, b["x"]+h["x"]+h["width"]/2, b["y"]+h["y"]+h["depth"]/2), "OBJ slab still caps stair opening"
        z_values = [vertices[i][2] for tri in triangles for i in tri]
        near(min(z_values), level["elevation"] + level["height"] - level["slabThickness"], "OBJ slab bottom")
        near(max(z_values), level["elevation"] + level["height"], "OBJ slab top")
    stair_checks=[]
    for stair in stairs["stairs"]:
        building=buildings[stair["buildingId"]]
        for flight in stair["flights"]:
            triangles=faces_by_group["stair-flight_"+sanitized(flight["id"])]
            stair_checks.append({"id":flight["id"],**check_stair_part_geometry(vertices,triangles,flight["boxes"],building,"OBJ flight")})
        for landing in stair["landings"]:
            triangles=faces_by_group["stair-landing_"+sanitized(landing["id"])]
            stair_checks.append({"id":landing["id"],**check_stair_part_geometry(vertices,triangles,[landing],building,"OBJ landing")})
    return {"status": "passed", "vertices": len(vertices), "groups": len(faces_by_group), "wallVolumeChecks": wall_checks, "stairPartChecks":stair_checks,"stairVoidChecks":len(stairs["openings"])}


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


def validate_ifc(data, project, required, stairs):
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
        expected_counts = {"IfcProject": 1, "IfcSite": 1, "IfcBuilding": len(project["buildings"]), "IfcBuildingStorey": len(project["levels"]), "IfcSpace": len(project["spaces"]), "IfcWall": len(project["walls"]), "IfcSlab": len(project["levels"])+sum(len(s["landings"]) for s in stairs["stairs"]), "IfcOpeningElement": len(project["openings"])+len(stairs["openings"]), "IfcDoor": sum(o["kind"] == "door" for o in project["openings"]), "IfcWindow": sum(o["kind"] == "window" for o in project["openings"]), "IfcStair":len(stairs["stairs"]),"IfcStairFlight":sum(len(s["flights"]) for s in stairs["stairs"])}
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
        for slab in [item for item in model.by_type("IfcSlab") if item.PredefinedType != "LANDING"]:
            level_id = slab.Tag.removeprefix("slab-")
            level = levels[level_id]
            building = buildings[level["buildingId"]]
            vs, fs = geometry(slab)
            near(min(v[2] for v in vs), level["elevation"] + level["height"] - level["slabThickness"], "IFC slab bottom")
            near(max(v[2] for v in vs), level["elevation"] + level["height"], "IFC slab top")
            holes=[h for h in stairs["openings"] if h["slabId"] == slab.Tag]
            near(volume(vs, fs), slab_net_area(building,holes) * level["slabThickness"], "IFC actual Boolean slab net volume", absolute=3e-5)
            for h in holes:
                assert not horizontal_surfaces_at(vs,fs,building["x"]+h["x"]+h["width"]/2,building["y"]+h["y"]+h["depth"]/2), "IFC slab still caps stair void"
        stair_checks=[]
        for stair in stairs["stairs"]:
            item=next(s for s in model.by_type("IfcStair") if s.Tag == stair["id"])
            assert item.Representation is None, "stair assembly must not duplicate child bodies"
            assert len(item.ContainedInStructure)==1 and item.ContainedInStructure[0].RelatingStructure==ifc_levels[stair["fromLevelId"]]
            assert len(item.ReferencedInStructures)==1 and item.ReferencedInStructures[0].RelatingStructure==ifc_levels[stair["toLevelId"]]
            assert item.PredefinedType == ("HALF_TURN_STAIR" if stair["kind"]=="half-turn" else "STRAIGHT_RUN_STAIR")
            children=[child for relation in item.IsDecomposedBy for child in relation.RelatedObjects]
            assert {child.Tag for child in children} == {part["id"] for part in stair["flights"]+stair["landings"]}
            building=buildings[stair["buildingId"]]
            for flight in stair["flights"]:
                part=next(c for c in children if c.Tag==flight["id"])
                assert part.is_a("IfcStairFlight") and not part.ContainedInStructure
                assert part.PredefinedType=="STRAIGHT"
                assert all(getattr(part,name) is None for name in ("NumberOfRisers","NumberOfTreads","RiserHeight","TreadLength")), "deprecated IFC4 flight attributes must be NIL"
                psets=[r.RelatingPropertyDefinition for r in part.IsDefinedBy if r.RelatingPropertyDefinition.Name=="Pset_StairFlightCommon"]
                assert len(psets)==1
                props={p.Name:p.NominalValue.wrappedValue for p in psets[0].HasProperties}
                for name,key in (("NumberOfRisers","risers"),("NumberOfTreads","treads"),("RiserHeight","riserHeight"),("TreadLength","treadDepth")):
                    near(props[name],flight[key],"IFC flight property "+name)
                vs,fs=geometry(part)
                stair_checks.append({"id":flight["id"],**check_stair_part_geometry(vs,fs,flight["boxes"],building,"IFC flight")})
            for landing in stair["landings"]:
                part=next(c for c in children if c.Tag==landing["id"])
                assert part.is_a("IfcSlab") and part.PredefinedType=="LANDING" and not part.ContainedInStructure
                vs,fs=geometry(part)
                stair_checks.append({"id":landing["id"],**check_stair_part_geometry(vs,fs,[landing],building,"IFC landing")})
            hole=stair["opening"]
            void=next(v for v in model.by_type("IfcOpeningElement") if v.Tag==hole["id"])
            assert not void.ContainedInStructure and not void.HasFillings
            assert len(void.VoidsElements)==1 and void.VoidsElements[0].RelatingBuildingElement.Tag==hole["slabId"]
            vs,fs=geometry(void)
            near(volume(vs,fs),hole["width"]*hole["depth"]*(hole["thickness"]+.02),"IFC stair penetration volume")
            for axis,origin,extent in ((0,building["x"]+hole["x"],hole["width"]),(1,building["y"]+hole["y"],hole["depth"]),(2,hole["z"]-.01,hole["thickness"]+.02)):
                near(min(v[axis] for v in vs),origin,"IFC stair void minimum")
                near(max(v[axis] for v in vs),origin+extent,"IFC stair void maximum")
        return {"status": "passed", "reader": "IfcOpenShell", "readerVersion": ifcopenshell.version, "schema": model.schema, "schemaErrors": len(logger.statements), "metresPerLengthUnit": 1.0, "counts": expected_counts, "actualGeometryShapes": shape_count, "spaceAreaChecks": space_area_checks, "wallBooleanVolumeChecks": wall_checks, "stairPartChecks":stair_checks,"stairVoidChecks":len(stairs["openings"]),"professionalApplicationAcceptance": "not-run"}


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
    stairs=validate_stair_record(project,json.loads(files["stair-geometry.json"]) if "stair-geometry.json" in files else None)
    ifc = validate_ifc(files["building.ifc"], project, required_ifc,stairs)
    return {"schemaVersion": 1, "status": "passed" if ifc["status"] == "passed" else "partial", "kind": "independent-building-delivery-validation", "executedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(), "zipSHA256": hashlib.sha256(raw).hexdigest(), "sourceRevision": manifest["sourceRevision"], "projectId": project["id"], "files": len(files), "zipCRC": "passed", "fileSHA256": "passed", "obj": validate_obj(files["building.obj"], project,stairs), "svg": validate_drawings(files, project), "csv": validate_schedules(files, project), "ifc": ifc, "stairs":{"modeledConnections":len(stairs["stairs"]),"openingCount":len(stairs["openings"]),"engineeringApproved":False}, "limitations": ["Synthetic/default project is not evidence of a surveyed real building.", "IfcOpenShell parsing and geometry checks do not constitute Revit/ArchiCAD/AutoCAD acceptance or professional engineering approval.", "Stair dimensions follow a disclosed software design basis; railings, structure and applicable statutory criteria remain unverified."]}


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
