#!/usr/bin/env python3
"""Independently read a building delivery, including IFC schema and actual OCC geometry.

Usage: python scripts/validate-building-files.py --zip DELIVERY.zip --output report.json
Set TENSORARCHITECT_REQUIRE_IFC=1 to fail if IfcOpenShell is unavailable.
Set TENSORARCHITECT_REQUIRE_EZDXF=1 to require measured CAD verification.
The implementation reads actual file bytes; it does not import the JavaScript writer.
"""
import argparse
import base64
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
    # OBJ group names preserve canonical punctuation; no lossy ID substitution.
    sanitized = lambda value: value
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


DRAWING_RECT_ROLES = {
    "site-boundary", "user-setback", "building-footprint", "building-envelope", "space-boundary",
    "wall-cut", "wall-below-cut", "wall-elevation", "wall-section", "opening-cut", "opening-overhead",
    "opening-below", "opening-elevation", "opening-section", "slab-elevation", "slab-section",
    "stair-tread", "stair-landing", "slab-opening", "stair-section", "landing-section", "empty-building-reference",
}
DRAWING_LINE_ROLES = {"level-line", "section-marker", "north-arrow", "stair-direction"}
DRAWING_NOTE_ROLES = {"building-label","space-label","space-area","opening-label","level-label","north-label","missing-levels",
    "stair-direction-label","section-marker-label","dimension-line","dimension-extension","dimension-tick","dimension-text",
    "drawing-title","drawing-subtitle","drawing-note"}
DRAWING_CONTOUR_ROLES = {'wall-cut','wall-elevation','wall-section','slab-elevation','slab-section'}


def drawing_file_id(value):
    return value if re.fullmatch(r'[A-Za-z0-9-]+',value) else 'id_'+base64.urlsafe_b64encode(value.encode('utf-8')).decode('ascii').rstrip('=')


def remaining_intervals(start, end, voids):
    """Independent interval union/subtraction, without importing the JS writer."""
    merged = []
    for lo, hi in sorted(voids):
        lo, hi = max(start, lo), min(end, hi)
        if hi <= lo:
            continue
        if merged and lo <= merged[-1][1] + 1e-10:
            merged[-1][1] = max(merged[-1][1], hi)
        else:
            merged.append([lo, hi])
    result, cursor = [], start
    for lo, hi in merged:
        if lo > cursor + 1e-10:
            result.append((cursor, lo))
        cursor = max(cursor, hi)
    if cursor < end - 1e-10:
        result.append((cursor, end))
    return result


def drawing_wall_cells(wall, openings):
    length = math.hypot(wall["x2"]-wall["x1"], wall["y2"]-wall["y1"])
    heights = sorted({0, wall["height"], *(o["sill"] for o in openings), *(o["sill"]+o["height"] for o in openings)})
    cells = []
    for z0, z1 in zip(heights, heights[1:]):
        mid = (z0+z1)/2
        holes = [(o["offset"], o["offset"]+o["width"]) for o in openings if o["sill"] < mid < o["sill"]+o["height"]]
        cells.extend((u0, u1, z0, z1) for u0, u1 in remaining_intervals(0, length, holes))
    return cells


def drawing_wall_box(wall, start=0, end=None, thickness=None):
    length = math.hypot(wall["x2"]-wall["x1"], wall["y2"]-wall["y1"])
    ux, uy = (wall["x2"]-wall["x1"])/length, (wall["y2"]-wall["y1"])/length
    if end is None:
        end = length
    half = (wall["thickness"] if thickness is None else thickness)/2
    corners = [(wall["x1"]+ux*u-uy*v, wall["y1"]+uy*u+ux*v) for u in (start, end) for v in (-half, half)]
    return (min(p[0] for p in corners), min(p[1] for p in corners), max(p[0] for p in corners), max(p[1] for p in corners))


def drawing_slab_cells(building, holes):
    """Scan x strips and subtract the union of y intervals (not JS cell partitioning)."""
    xs = sorted({0, building["width"], *(h["x"] for h in holes), *(h["x"]+h["width"] for h in holes)})
    result = []
    for x0, x1 in zip(xs, xs[1:]):
        mid = (x0+x1)/2
        spans = [(h["y"], h["y"]+h["depth"]) for h in holes if h["x"] < mid < h["x"]+h["width"]]
        result.extend((x0,y0,x1,y1) for y0,y1 in remaining_intervals(0,building["depth"],spans))
    return result


def drawing_expected(project, view, stairs):
    """Source-derived measurable rectangles, levels, cuts and dimension values in mm."""
    rectangles, lines = {}, {}
    levels, buildings, walls = groups(project["levels"]), groups(project["buildings"]), groups(project["walls"])
    def rect(role, object_id, box):
        x0,y0,x1,y1 = box
        if x1-x0 > 1e-10 and y1-y0 > 1e-10:
            rectangles.setdefault((role,object_id),[]).append(tuple(v*1000 for v in box))
    def line(role, object_id, points):
        lines.setdefault((role,object_id),[]).append(tuple(tuple(v*1000 for v in point) for point in points))
    def footprint(item):
        return item["x"], item["y"], item["x"]+item["width"], item["y"]+item["depth"]
    kind = view["kind"]
    if kind == "site":
        site=project["site"];s=site["setbacks"]
        rect("site-boundary",site["id"],(0,0,site["width"],site["depth"]))
        rect("user-setback",site["id"],(s["west"],s["south"],site["width"]-s["east"],site["depth"]-s["north"]))
        for b in project["buildings"]:
            rect("building-footprint",b["id"],footprint(b))
        angle=math.radians(site["northDegrees"]);length=min(site["width"],site["depth"])*.1
        start=(site["width"]*.9,site["depth"]*.83)
        line("north-arrow",site["id"],[start,(start[0]+math.sin(angle)*length,start[1]+math.cos(angle)*length)])
        return rectangles,lines,[site["width"]*1000,site["depth"]*1000]
    building=buildings[view["buildingId"]]
    if kind == "plan":
        level=levels[view["levelId"]];assert level["buildingId"]==building["id"]
        cut=view["cutHeight"]
        rect("building-envelope",building["id"],(0,0,building["width"],building["depth"]))
        for space in project["spaces"]:
            if space["levelId"]==level["id"]:
                rect("space-boundary",space["id"],footprint(space))
        for wall in project["walls"]:
            if wall["levelId"]!=level["id"]:
                continue
            if wall["height"]<=cut+1e-8:
                rect("wall-below-cut",wall["id"],drawing_wall_box(wall))
            else:
                length=math.hypot(wall["x2"]-wall["x1"],wall["y2"]-wall["y1"])
                holes=[(o["offset"],o["offset"]+o["width"]) for o in project["openings"] if o["wallId"]==wall["id"] and o["sill"]<=cut+1e-8 and cut<o["sill"]+o["height"]-1e-8]
                for lo,hi in remaining_intervals(0,length,holes):
                    rect("wall-cut",wall["id"],drawing_wall_box(wall,lo,hi))
        for opening in project["openings"]:
            wall=walls[opening["wallId"]]
            if wall["levelId"]==level["id"]:
                state="overhead" if opening["sill"]>cut+1e-8 else "below" if opening["sill"]+opening["height"]<=cut+1e-8 else "cut"
                rect("opening-"+state,opening["id"],drawing_wall_box(wall,opening["offset"],opening["offset"]+opening["width"]))
        for stair in stairs["stairs"]:
            if level["id"] not in (stair["fromLevelId"],stair["toLevelId"]):
                continue
            for flight in stair["flights"]:
                for step in flight["boxes"]:
                    rect("stair-tread",flight["id"],footprint(step))
                line("stair-direction",flight["id"],[flight["start"],flight["end"]])
            for landing in stair["landings"]:
                rect("stair-landing",landing["id"],footprint(landing))
            if stair["toLevelId"]==level["id"]:
                rect("slab-opening",stair["opening"]["id"],footprint(stair["opening"]))
        flight=next((s["flights"][0]["boxes"][0] for s in stairs["stairs"] if s["buildingId"]==building["id"]),None)
        x=flight["x"]+flight["width"]/2 if flight else building["width"]/2
        line("section-marker",building["id"],[(x,0),(x,building["depth"])])
        line("section-marker",building["id"],[(0,building["depth"]/2),(building["width"],building["depth"]/2)])
        return rectangles,lines,[building["width"]*1000,building["depth"]*1000]
    elevation=kind=="elevation"
    side=view.get("side")
    horizontal=(side in ("south","north")) if elevation else view["axis"]=="y"
    span=building["width"] if horizontal else building["depth"]
    reverse=elevation and side in ("north","east")
    axis=("x" if side in ("west","east") else "y") if elevation else view["axis"]
    position=(building["width"] if side=="east" else building["depth"] if side=="north" else 0) if elevation else view["position"]
    def intersects(box):
        lo,hi=(box[0],box[2]) if axis=="x" else (box[1],box[3])
        return lo-1e-8<=position<=hi+1e-8
    def project_box(box,z,height,role,object_id):
        if not intersects(box):return
        a,b=(box[0],box[2]) if horizontal else (box[1],box[3])
        if reverse:a,b=span-b,span-a
        rect(role,object_id,(a,z,b,z+height))
    relevant=[l for l in project["levels"] if l["buildingId"]==building["id"]]
    for wall in project["walls"]:
        level=levels[wall["levelId"]]
        if level["buildingId"]!=building["id"] or (elevation and wall["kind"]!="external"):continue
        openings=[o for o in project["openings"] if o["wallId"]==wall["id"]]
        for u0,u1,z0,z1 in drawing_wall_cells(wall,openings):
            project_box(drawing_wall_box(wall,u0,u1),level["elevation"]+z0,z1-z0,"wall-elevation" if elevation else "wall-section",wall["id"])
    for level in relevant:
        slab_id="slab-"+level["id"]
        for box in drawing_slab_cells(building,[h for h in stairs["openings"] if h["slabId"]==slab_id]):
            project_box(box,level["elevation"]+level["height"]-level["slabThickness"],level["slabThickness"],"slab-elevation" if elevation else "slab-section",slab_id)
        line("level-line",level["id"],[(0,level["elevation"]),(span,level["elevation"])])
    for opening in project["openings"]:
        wall=walls[opening["wallId"]];level=levels[wall["levelId"]]
        if level["buildingId"]!=building["id"]:continue
        if elevation:
            parallel=abs(wall["y1"]-wall["y2"])<1e-8
            if wall["kind"]!="external" or parallel!=(side in ("south","north")) or not intersects(drawing_wall_box(wall)):continue
            box=drawing_wall_box(wall,opening["offset"],opening["offset"]+opening["width"])
            project_box(box,level["elevation"]+opening["sill"],opening["height"],"opening-elevation",opening["id"])
        else:
            box=drawing_wall_box(wall,opening["offset"],opening["offset"]+opening["width"],min(.05,wall["thickness"]/4))
            project_box(box,level["elevation"]+opening["sill"],opening["height"],"opening-section",opening["id"])
    if not elevation:
        for stair in stairs["stairs"]:
            if stair["buildingId"]!=building["id"]:continue
            for flight in stair["flights"]:
                for box in flight["boxes"]:
                    project_box(footprint(box),box["z"],box["height"],"stair-section",flight["id"])
            for box in stair["landings"]:
                project_box(footprint(box),box["z"],box["height"],"landing-section",box["id"])
    if not relevant:
        rect("empty-building-reference",building["id"],(0,-.4,span,.4))
        return rectangles,lines,[span*1000]
    bottom=min(0,*(l["elevation"] for l in relevant));top=max(l["elevation"]+l["height"] for l in relevant)
    return rectangles,lines,[span*1000,(top-bottom)*1000]


def drawing_rectangle(points):
    assert len(points)==4, "measured geometry must be a four-corner rectangle"
    xs,ys=[p[0] for p in points],[p[1] for p in points]
    x0,y0,x1,y1=min(xs),min(ys),max(xs),max(ys)
    assert x1>x0 and y1>y0 and all(math.isfinite(v) for v in (x0,y0,x1,y1))
    for x,y in points:
        assert min(abs(x-x0),abs(x-x1))<1e-3 and min(abs(y-y0),abs(y-y1))<1e-3, "nonrectangular drawing primitive"
    area=abs(sum(points[i][0]*points[(i+1)%4][1]-points[(i+1)%4][0]*points[i][1] for i in range(4))/2)
    near(area,(x1-x0)*(y1-y0),"drawing rectangle area",absolute=.01)
    return x0,y0,x1,y1


def drawing_same_region(actual, expected, label):
    """Compare planar occupied regions, allowing independent rectangle partitioning."""
    assert actual and expected, label+": missing rectangle geometry"
    # Rounding only joins numerical noise from physical SVG serialization (< .001 mm).
    xs=sorted({round(r[i],3) for r in actual+expected for i in (0,2)})
    ys=sorted({round(r[i],3) for r in actual+expected for i in (1,3)})
    def inside(rects,x,y):return any(r[0]-1e-4<x<r[2]+1e-4 and r[1]-1e-4<y<r[3]+1e-4 for r in rects)
    for x0,x1 in zip(xs,xs[1:]):
        if x1-x0<.001:continue
        for y0,y1 in zip(ys,ys[1:]):
            if y1-y0<.001:continue
            assert inside(actual,(x0+x1)/2,(y0+y1)/2)==inside(expected,(x0+x1)/2,(y0+y1)/2), f"{label}: occupied region differs near {(x0+x1)/2}, {(y0+y1)/2} mm"
    for axis in range(4):
        fn=min if axis<2 else max
        near(fn(r[axis] for r in actual),fn(r[axis] for r in expected),label+" bounds",absolute=.001)


def drawing_boundary(rectangles):
    """Independent occupied-grid perimeter; internal subdivisions are excluded."""
    xs=sorted({r[i] for r in rectangles for i in (0,2)})
    ys=sorted({r[i] for r in rectangles for i in (1,3)})
    occupied=set()
    for i in range(len(xs)-1):
        for j in range(len(ys)-1):
            x,y=(xs[i]+xs[i+1])/2,(ys[j]+ys[j+1])/2
            if any(r[0]<x<r[2] and r[1]<y<r[3] for r in rectangles):occupied.add((i,j))
    edges=[]
    for i,j in occupied:
        if (i-1,j) not in occupied:edges.append(((xs[i],ys[j]),(xs[i],ys[j+1])))
        if (i+1,j) not in occupied:edges.append(((xs[i+1],ys[j]),(xs[i+1],ys[j+1])))
        if (i,j-1) not in occupied:edges.append(((xs[i],ys[j]),(xs[i+1],ys[j])))
        if (i,j+1) not in occupied:edges.append(((xs[i],ys[j+1]),(xs[i+1],ys[j+1])))
    return edges


def drawing_same_boundary(actual, expected, label):
    def collect(edges):
        result={}
        for (x0,y0),(x1,y1) in edges:
            assert math.dist((x0,y0),(x1,y1))>1e-7,label+': zero boundary edge'
            vertical=abs(x1-x0)<1e-5
            assert vertical or abs(y1-y0)<1e-5,label+': non-orthogonal boundary'
            key=('v',round(x0,3)) if vertical else ('h',round(y0,3))
            lo,hi=sorted((y0,y1) if vertical else (x0,x1))
            result.setdefault(key,[]).append((lo,hi))
        return result
    a,b=collect(actual),collect(expected)
    assert set(a)==set(b),label+': missing/extra material boundary positions'
    for key in b:
        points=sorted({round(v,3) for intervals in (a[key],b[key]) for interval in intervals for v in interval})
        for lo,hi in zip(points,points[1:]):
            if hi-lo<.001:continue
            mid=(lo+hi)/2
            assert any(x-1e-4<mid<y+1e-4 for x,y in a[key])==any(x-1e-4<mid<y+1e-4 for x,y in b[key]),label+': material boundary differs'
        near(sum(y-x for x,y in a[key]),sum(y-x for x,y in b[key]),label+' boundary length',absolute=.001)


def check_drawing_entities(entities, expected, label, known_objects=None, cad_contours=False):
    rectangles,lines,dimension_values=expected
    actual_rects,actual_lines,actual_contours,dimension_lengths,dimension_texts={},{},{},[],[]
    ids=[]
    for e in entities:
        ids.append(e["id"])
        role=e["role"];key=role,e["objectId"]
        assert role in DRAWING_RECT_ROLES|DRAWING_LINE_ROLES|DRAWING_NOTE_ROLES,label+": unknown drawing role "+role
        if known_objects is not None:assert e['objectId'] in known_objects,label+": unknown source object "+e['objectId']
        if role=='stair-direction-label':assert e.get('text')=='UP',label+": stair direction label"
        if role in DRAWING_RECT_ROLES:
            if cad_contours and role in DRAWING_CONTOUR_ROLES:
                assert e['type']=='line' and len(e['points'])==2,label+': material contour must be an actual CAD line'
                actual_contours.setdefault(key,[]).append(e['points'])
            else:
                assert e["type"]=="polyline" and e.get("closed"), label+": rectangle type/closure"
                actual_rects.setdefault(key,[]).append(drawing_rectangle(e["points"]))
        if role in DRAWING_LINE_ROLES:
            assert len(e["points"])==2
            actual_lines.setdefault(key,[]).append(tuple(tuple(p) for p in e["points"]))
        if role=="dimension-line":
            assert len(e["points"])==2
            dimension_lengths.append(math.dist(*e["points"]))
        if role=="dimension-text":dimension_texts.append(float(e["text"]))
    assert len(ids)==len(set(ids)), label+": duplicate entity IDs"
    expected_contours={key for key in rectangles if cad_contours and key[0] in DRAWING_CONTOUR_ROLES}
    assert set(actual_contours)==expected_contours,label+': missing/extra material contour objects'
    for key in expected_contours:drawing_same_boundary(actual_contours[key],drawing_boundary(rectangles[key]),label+' '+str(key))
    rectangle_keys=set(rectangles)-expected_contours
    assert set(actual_rects)==rectangle_keys, label+": missing/extra semantic geometry "+str(set(actual_rects)^rectangle_keys)
    for key in rectangle_keys:drawing_same_region(actual_rects[key],rectangles[key],label+" "+str(key))
    assert set(actual_lines)==set(lines),label+": missing/extra measured lines"
    for key,expected_lines in lines.items():
        actual=actual_lines[key]
        assert len(actual)==len(expected_lines),label+": wrong line count "+str(key)
        for left,right in zip(sorted(actual),sorted(expected_lines)):
            for a,b in zip(left,right):
                for value,source in zip(a,b):near(value,source,label+" line "+str(key),absolute=.001)
    for values in (dimension_lengths,dimension_texts):
        assert len(values)==len(dimension_values),label+": dimension count"
        for actual,source in zip(sorted(values),sorted(dimension_values)):near(actual,source,label+" measured dimension",absolute=.001)
    return len(rectangles)+len(lines)


def validate_drawings(files, project, stairs=None, required_dxf=False):
    if stairs is None:
        stairs=json.loads(files["stair-geometry.json"])
    index=json.loads(files["drawing-index.json"])
    assert index["kind"]=="tensorarchitect-building-drawings" and index["units"]=="mm"
    assert index["projectId"]==project["id"] and index["revision"]==project["revision"]
    assert index["engineeringApproved"] is False and index["stage"]=="coordination-draft"
    assert index["paper"]=={"name":"A3","widthMm":420,"heightMm":297}
    marks={};counters={'door':0,'window':0}
    for opening in sorted(project['openings'],key=lambda o:o['id']):
        counters[opening['kind']]+=1
        marks[opening['id']]=('D' if opening['kind']=='door' else 'W')+str(counters[opening['kind']]).zfill(3)
    assert index['openingMarks']==marks,'drawing mark/source ID map'
    known_objects={project['id'],project['site']['id']}|{o['id'] for name in ('buildings','levels','spaces','walls','openings') for o in project[name]}|{'slab-'+l['id'] for l in project['levels']}
    for stair in stairs['stairs']:
        known_objects|={stair['id'],stair['opening']['id'],*(p['id'] for p in stair['flights']+stair['landings'])}
    source_openings,source_walls,source_levels=groups(project['openings']),groups(project['walls']),groups(project['levels'])
    def check_associations(entities,label):
        for entity in entities:
            if entity['role'].startswith('opening-'):
                opening=source_openings[entity['objectId']];wall=source_walls[opening['wallId']];level=source_levels[wall['levelId']]
                assert entity.get('hostId')==wall['id'] and entity.get('levelId')==level['id'],label+': opening host/level association'
                if entity['role']=='opening-label':assert entity.get('text','').startswith(marks[opening['id']]+' '),label+': printed opening mark'
    expected_ids={"site-plan"}|{"plan-"+drawing_file_id(l["id"]) for l in project["levels"]}
    expected_ids|={"elevation-"+drawing_file_id(b["id"])+"-"+side for b in project["buildings"] for side in ("south","north","east","west")}
    expected_ids|={"section-"+drawing_file_id(b["id"])+"-"+axis for b in project["buildings"] for axis in ("x","y")}
    assert {s["id"] for s in index["sheets"]}==expected_ids and len(index["sheets"])==len(expected_ids), "incomplete drawing set"
    assert {s["filename"] for s in index["sheets"]}=={name for name in files if name.endswith('.svg')}
    assert {s["dxfFilename"] for s in index["sheets"]}=={name for name in files if name.endswith('.dxf')}
    try:
        import ezdxf
    except ImportError:
        if required_dxf:raise RuntimeError("ezdxf is required for independent architectural DXF validation")
        ezdxf=None
    measured=0;dxf_count=0;entity_count=0;ns={"s":"http://www.w3.org/2000/svg"}
    for page,sheet in enumerate(index["sheets"],1):
        assert sheet["sheetNumber"]==page
        assert sheet["filename"]==sheet["id"]+'.svg' and sheet["dxfFilename"]==sheet["id"]+'.dxf'
        view=sheet["view"]
        if view["kind"]=="site":assert sheet["id"]=='site-plan'
        elif view["kind"]=="plan":assert sheet["id"]=='plan-'+drawing_file_id(view['levelId'])
        elif view["kind"]=="elevation":assert sheet["id"]=='elevation-'+drawing_file_id(view['buildingId'])+'-'+view['side']
        elif view["kind"]=="section":
            assert sheet["id"]=='section-'+drawing_file_id(view['buildingId'])+'-'+view['axis']
            building=groups(project['buildings'])[view['buildingId']]
            flight=next((s['flights'][0]['boxes'][0] for s in stairs['stairs'] if s['buildingId']==building['id']),None)
            position=(flight['x']+flight['width']/2 if flight else building['width']/2) if view['axis']=='x' else building['depth']/2
            near(view['position'],position,'section and plan marker coordinate')
        else:raise AssertionError('unknown drawing view kind')
        if view['kind'] in ('elevation','section'):
            has_levels=any(l['buildingId']==view['buildingId'] for l in project['levels'])
            assert sheet['status']==('generated' if has_levels else 'no-levels')
        if view["kind"]=="plan":near(view["cutHeight"]*1000,index["cutHeightMm"],"declared plan cut height")
        expected=drawing_expected(project,view,stairs)
        raw=files[sheet["filename"]]
        assert b"<script" not in raw.lower() and b"javascript:" not in raw.lower()
        root=ET.fromstring(raw)
        assert root.attrib["width"]=='420mm' and root.attrib["height"]=='297mm' and root.attrib['viewBox']=='0 0 420 297', "A3 physical paper dimensions"
        assert root.attrib["data-drawing-id"]==sheet["id"] and root.attrib["data-units"]=='mm'
        scale=float(root.attrib['data-scale']);assert scale>=sheet["preferredScale"] and scale>0
        near(scale,sheet['scale'],"SVG/index scale")
        origin_x=float(root.attrib['data-origin-x-mm']);origin_y=float(root.attrib['data-origin-y-mm'])
        near(origin_x,sheet['originX'],"SVG paper origin x");near(origin_y,sheet['originY'],"SVG paper origin y")
        scale_text=root.find('.//s:text[@data-role="sheet-scale"]',ns)
        assert scale_text is not None and scale_text.text.startswith('1:'+format(scale,'.12g')+' · A3'), "printed drawing scale"
        entities=[]
        for element in root.findall('.//*[@data-entity-id]'):
            a=element.attrib;tag=element.tag.rsplit('}',1)[-1]
            assert a.get('display')!='none' and a.get('visibility')!='hidden' and a.get('opacity')!='0'
            record={"id":a['data-entity-id'],"objectId":a['data-object-id'],"role":a['data-role'],"type":"text" if tag=='text' else "polyline","closed":tag=='polygon',"levelId":a.get('data-level-id'),"hostId":a.get('data-host-id')}
            if tag=='text':record.update(text=element.text or '',points=[(float(a['x']),float(a['y']))])
            else:
                paper_points=[tuple(map(float,pair.split(','))) for pair in a['points'].split()]
                assert all(10<=x<=410 and 37<=y<=252 for x,y in paper_points), "drawing geometry exceeds physical sheet viewport"
                record['points']=[((x-origin_x)*scale,(origin_y-y)*scale) for x,y in paper_points]
            entities.append(record)
        check_associations(entities,'SVG '+sheet['id'])
        measured+=check_drawing_entities(entities,expected,'SVG '+sheet['id'],known_objects)
        if ezdxf:
            doc=ezdxf.read(io.StringIO(files[sheet['dxfFilename']].decode('utf-8')))
            assert doc.dxfversion=='AC1021' and doc.units==4, "DXF must use millimetres"
            audit=doc.audit();assert not audit.errors and not audit.fixes, "DXF requires repair"
            entities=[];headers={}
            for entity in doc.modelspace():
                assert entity.dxftype() in ('LINE','LWPOLYLINE','TEXT'),"unexpected CAD primitive"
                assert entity.dxf.layer in doc.layers and entity.dxf.layer.startswith('TA_')
                assert entity.has_xdata('TA_BUILDING'),"CAD entity missing source association"
                metadata=dict(str(tag.value).split('=',1) for tag in entity.get_xdata('TA_BUILDING') if tag.code==1000)
                assert metadata['projectId']==project['id'] and metadata['viewId']==sheet['id']
                record={"id":metadata['entityId'],"objectId":metadata['objectId'],"role":metadata['role'],"levelId":metadata.get('levelId'),"hostId":metadata.get('hostId')}
                if entity.dxftype()=='LWPOLYLINE':record.update(type='polyline',closed=entity.closed,points=[(pt[0],pt[1]) for pt in entity.get_points('xy')])
                elif entity.dxftype()=='LINE':record.update(type='line',points=[tuple(entity.dxf.start)[:2],tuple(entity.dxf.end)[:2]])
                else:record.update(type='text',text=entity.dxf.text,points=[tuple(entity.dxf.insert)[:2]])
                if record['role'].startswith('drawing-'):headers[record['role']]=record.get('text')
                entities.append(record)
            assert headers.get('drawing-title')==sheet['title'] and headers.get('drawing-subtitle')==sheet['subtitle'],"CAD view/cut declaration"
            check_associations(entities,'DXF '+sheet['id'])
            check_drawing_entities(entities,expected,'DXF '+sheet['id'],known_objects,cad_contours=True);dxf_count+=1;entity_count+=len(entities)
    html=files['drawing-book.html'].decode('utf-8')
    assert '@page{size:A3 landscape;margin:0}' in html and 'window.print()' in html
    embedded=re.findall(r'<svg\b[\s\S]*?</svg>',html)
    assert len(embedded)==len(index['sheets'])
    for text,sheet in zip(embedded,index['sheets']):assert text.strip()==files[sheet['filename']].decode('utf-8').strip(),"print book differs from measured sheet"
    return {"status":"passed","plans":len(project['levels']),"svgFiles":len(index['sheets']),"measuredGeometryGroups":measured,"paper":"A3 420 x 297 mm","scaleChecks":len(index['sheets']),"printBook":"passed","dxf":{"status":"passed" if ezdxf else "not-run","parser":"ezdxf" if ezdxf else None,"parserVersion":ezdxf.__version__ if ezdxf else None,"files":dxf_count,"entities":entity_count,"units":"mm","professionalApplicationAcceptance":"not-run"}}


def validate_schedules(files, project):
    rooms = list(csv.DictReader(io.StringIO(files["space-schedule.csv"].decode("utf-8-sig"))))
    openings = list(csv.DictReader(io.StringIO(files["opening-schedule.csv"].decode("utf-8-sig"))))
    assert len(rooms) == len(project["spaces"]) and len(openings) == len(project["openings"])
    room_map = {row["space_id"]: row for row in rooms}
    levels,walls=groups(project['levels']),groups(project['walls'])
    assert set(room_map)=={s['id'] for s in project['spaces']}
    for s in project["spaces"]:
        row=room_map[s['id']];level=levels[s['levelId']]
        assert row['level_id']==level['id'] and row['building_id']==level['buildingId'] and row['kind']==s['kind']
        for column,key in (('x_local_m','x'),('y_local_m','y'),('width_m','width'),('depth_m','depth')):near(float(row[column]),s[key],'CSV room '+column)
        near(float(row['floor_elevation_m']),level['elevation'],'CSV room floor elevation')
        near(float(row["geometric_net_area_m2"]), s["width"] * s["depth"], "CSV net area")
    opening_map = {row["opening_id"]: row for row in openings}
    assert set(opening_map)=={o['id'] for o in project['openings']}
    marks=json.loads(files['drawing-index.json'])['openingMarks']
    levels, walls = groups(project["levels"]), groups(project["walls"])
    for opening in project["openings"]:
        row = opening_map[opening["id"]]
        level=levels[walls[opening['wallId']]['levelId']]
        assert row["wall_id"] == opening["wallId"] and row['level_id']==level['id'] and row['building_id']==level['buildingId']
        assert row['kind']==opening['kind'] and row['drawing_mark']==marks[opening['id']]
        for column,key in (('width_m','width'),('height_m','height'),('offset_from_wall_start_m','offset'),('sill_above_floor_m','sill')):near(float(row[column]),opening[key],'CSV opening '+column)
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


def validate(path, required_ifc=False, required_dxf=False):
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
    drawings=validate_drawings(files,project,stairs,required_dxf)
    return {"schemaVersion": 2, "status": "passed" if ifc["status"] == "passed" and drawings['dxf']['status']=='passed' else "partial", "kind": "independent-building-delivery-validation", "executedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(), "validatorSHA256":hashlib.sha256(Path(__file__).read_bytes()).hexdigest(), "zipSHA256": hashlib.sha256(raw).hexdigest(), "sourceRevision": manifest["sourceRevision"], "projectId": project["id"], "files": len(files), "zipCRC": "passed", "fileSHA256": "passed", "obj": validate_obj(files["building.obj"], project,stairs), "svg": drawings, "dxf":drawings['dxf'], "csv": validate_schedules(files, project), "ifc": ifc, "stairs":{"modeledConnections":len(stairs["stairs"]),"openingCount":len(stairs["openings"]),"engineeringApproved":False}, "limitations": ["Synthetic/default project is not evidence of a surveyed real building.", "Independent DXF/SVG measurements and IfcOpenShell parsing do not constitute Revit/ArchiCAD/AutoCAD acceptance or professional engineering approval.", "CAD dimensions are editable lines/text, not associative DIMENSION entities; printed scale requires actual-size printing.", "Stair dimensions follow a disclosed software design basis; railings, structure and applicable statutory criteria remain unverified."]}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--zip", required=True, type=Path)
    parser.add_argument("--output", type=Path)
    parser.add_argument("--require-ifc", action="store_true")
    parser.add_argument("--require-ezdxf", action="store_true")
    args = parser.parse_args()
    try:
        report = validate(args.zip, args.require_ifc or os.environ.get("TENSORARCHITECT_REQUIRE_IFC") == "1", args.require_ezdxf or os.environ.get("TENSORARCHITECT_REQUIRE_EZDXF") == "1")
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
