"""Read-only, independent validation of the saved architectural Blender scene.

Example (run after the model is frozen):
  blender --background artifacts/blender-render/TensorArchitect_Courtyard_Learning_Centre.blend \
    --python-exit-code 1 --python scripts/blender/validate_architectural_scene.py -- --phase final

No builder/asset module is imported and no .blend is saved. Source structure is
compared geometrically, including polygon topology, rather than trusting tags or
object counts. The furniture entry test is a conservative, discrete, 2D bounding
box approximation with an explicitly chosen 0.70 m test width. It is NOT a fire,
egress, accessibility, daylight, structural or construction acceptance test.
"""
import argparse
from collections import Counter, defaultdict, deque
from datetime import datetime, timezone
import hashlib
import itertools
import json
import math
from pathlib import Path
import sys
import traceback

import bpy
from mathutils import Vector
from mathutils.bvhtree import BVHTree


ROOT = Path(__file__).resolve().parents[2]
GEOMETRY_TOLERANCE_M = 0.00001
ROOM_TOLERANCE_M = 0.002
TEST_PATH_WIDTH_M = 0.70
GRID_STEP_M = 0.15
PATH_REACH_M = 1.50
BODY_HEIGHT_M = 2.0
STRUCTURE_KINDS = {"wall", "floor", "roof", "stair-flight", "stair-landing"}
SIDES = {"north", "south", "east", "west"}
CHECKS = []
DETAILS = {"sourceGeometry": [], "openings": [], "furnishedRooms": []}


def arguments():
    tail = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project", type=Path, default=ROOT / "artifacts/blender-source/courtyard-learning-centre.presentation.tensorarchitect-building.json")
    parser.add_argument("--blend", type=Path, default=ROOT / "artifacts/blender-render/TensorArchitect_Courtyard_Learning_Centre.blend")
    parser.add_argument("--output", type=Path)
    parser.add_argument("--phase", choices=("preview", "final"), default="preview")
    return parser.parse_args(tail)


def digest(path):
    h = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def check(code, passed, message, source_ids=(), objects=(), **details):
    item = {"code": code, "status": "pass" if passed else "fail", "message": message}
    if source_ids:
        item["sourceIds"] = list(source_ids)
    if objects:
        item["objects"] = list(objects)
    if details:
        item["details"] = details
    CHECKS.append(item)
    return passed


def finite(values):
    return all(math.isfinite(float(v)) for v in values)


def cycle(sequence):
    """Cyclic permutation is harmless; reversed face winding is not accepted."""
    seq = tuple(sequence)
    return min(seq[i:] + seq[:i] for i in range(len(seq))) if seq else ()


class PointClusters:
    """Tolerance-aware spatial clustering, retaining multiplicity separately."""
    def __init__(self, tolerance):
        self.tol = tolerance
        self.points = []
        self.bins = defaultdict(list)

    def key(self, point):
        return tuple(math.floor(float(v) / self.tol) for v in point)

    def nearest(self, point):
        key = self.key(point)
        best, distance = None, float("inf")
        for shift in itertools.product((-1, 0, 1), repeat=3):
            for index in self.bins.get(tuple(key[j] + shift[j] for j in range(3)), ()):
                delta = max(abs(float(point[j]) - self.points[index][j]) for j in range(3))
                if delta <= self.tol and delta < distance:
                    best, distance = index, delta
        return best, distance

    def add(self, point):
        index, _ = self.nearest(point)
        if index is None:
            index = len(self.points)
            self.points.append(tuple(float(v) for v in point))
            self.bins[self.key(point)].append(index)
        return index


def compare_geometry(expected_vertices, expected_faces, actual_vertices, actual_faces):
    errors = []
    if len(expected_vertices) != len(actual_vertices):
        errors.append("vertex count differs: expected %d, found %d" % (len(expected_vertices), len(actual_vertices)))
    if len(expected_faces) != len(actual_faces):
        errors.append("polygon count differs: expected %d, found %d" % (len(expected_faces), len(actual_faces)))
    clusters = PointClusters(GEOMETRY_TOLERANCE_M)
    expected_ids = [clusters.add(v) for v in expected_vertices]
    actual_ids, unmatched, maximum = [], [], 0.0
    for index, vertex in enumerate(actual_vertices):
        if not finite(vertex):
            actual_ids.append(None)
            unmatched.append({"vertex": index, "reason": "non-finite coordinate"})
            continue
        cluster, delta = clusters.nearest(vertex)
        actual_ids.append(cluster)
        if cluster is None:
            if len(unmatched) < 8:
                unmatched.append({"vertex": index, "worldPosition": list(vertex)})
        else:
            maximum = max(maximum, delta)
    if None in actual_ids:
        errors.append("world vertices are missing from the source within tolerance")
    if Counter(expected_ids) != Counter(actual_ids):
        errors.append("source vertex multiplicities do not match")
    expected_polygons = Counter(cycle(expected_ids[i] for i in face) for face in expected_faces)
    actual_polygons = Counter()
    for face in actual_faces:
        if any(i < 0 or i >= len(actual_ids) or actual_ids[i] is None for i in face):
            continue
        actual_polygons[cycle(actual_ids[i] for i in face)] += 1
    if expected_polygons != actual_polygons:
        errors.append("polygon boundary, multiplicity or winding differs from the source")
    return {"passed": not errors, "errors": errors, "expectedVertices": len(expected_vertices),
            "actualVertices": len(actual_vertices), "expectedPolygons": len(expected_faces),
            "actualPolygons": len(actual_faces), "maximumMatchedCoordinateErrorM": maximum,
            "unmatchedVertexExamples": unmatched}


def world_geometry(obj, depsgraph):
    evaluated = obj.evaluated_get(depsgraph)
    mesh = evaluated.to_mesh()
    try:
        vertices = [tuple(evaluated.matrix_world @ v.co) for v in mesh.vertices]
        faces = [tuple(p.vertices) for p in mesh.polygons]
    finally:
        evaluated.to_mesh_clear()
    return vertices, faces


def world_bounds(obj):
    points = [obj.matrix_world @ Vector(corner) for corner in obj.bound_box]
    return tuple(min(p[i] for p in points) for i in range(3)), tuple(max(p[i] for p in points) for i in range(3))


def descendants(collection):
    result = {collection}
    for child in collection.children:
        result.update(descendants(child))
    return result


def glass_material(obj):
    for material in obj.data.materials if obj.type == "MESH" else ():
        if not material or not material.use_nodes:
            continue
        for node in material.node_tree.nodes:
            if node.type != "BSDF_PRINCIPLED":
                continue
            transmission = node.inputs.get("Transmission Weight") or node.inputs.get("Transmission")
            if transmission and float(transmission.default_value) >= 0.5:
                return True
    return False


def wall_frame(wall, levels, buildings, offset):
    level = levels[wall["levelId"]]
    building = buildings[level["buildingId"]]
    dx, dy = wall["x2"] - wall["x1"], wall["y2"] - wall["y1"]
    length = math.hypot(dx, dy)
    u = Vector((dx / length, dy / length, 0))
    n = Vector((-u.y, u.x, 0))
    origin = Vector((building["x"] + wall["x1"] - offset[0], building["y"] + wall["y1"] - offset[1], level["elevation"]))
    return origin, u, n


def opening_bounds(obj, opening, origin, u, n):
    """Object envelope expressed in the actual host aperture's u/n/z frame."""
    values = []
    for corner in obj.bound_box:
        local = obj.matrix_world @ Vector(corner) - origin
        values.append((local.dot(u) - opening["offset"], local.dot(n), local.z - opening["sill"]))
    return [min(v[i] for v in values) for i in range(3)], [max(v[i] for v in values) for i in range(3)]


def check_opening_assembly(opening, wall, members, origin, u, n, expected_building, expected_level):
    errors = []
    kind = "window-detail" if opening["kind"] == "window" else "door-detail"
    objects = [obj for obj in members if obj.get("component_kind") == kind and obj.type == "MESH"]
    jambs = [obj for obj in objects if " / Jamb" in obj.name]
    rails = [obj for obj in objects if " / Rail" in obj.name]
    glasses = [obj for obj in objects if glass_material(obj)]
    if len(jambs) != 2 or len(rails) != 2:
        errors.append("each aperture needs two distinct jamb objects and two rail objects")
    width, height = opening["width"], opening["height"]
    frames = jambs + rails
    for obj in objects:
        if obj.get("building_id") != expected_building or obj.get("level_id") != expected_level or obj.get("wall_id") != wall["id"]:
            errors.append("incorrect host/building/level metadata: " + obj.name)
        if obj.get("engineering_approved") is not False:
            errors.append("detail does not retain engineering_approved=false: " + obj.name)
        if not obj.data.vertices or not obj.data.polygons or any(d <= 0 for d in obj.dimensions):
            errors.append("empty or degenerate detail object: " + obj.name)
    frame_bounds = [(obj, *opening_bounds(obj, opening, origin, u, n)) for obj in frames]
    for obj, lo, hi in frame_bounds:
        if lo[0] < -ROOM_TOLERANCE_M or hi[0] > width + ROOM_TOLERANCE_M or lo[2] < -ROOM_TOLERANCE_M or hi[2] > height + ROOM_TOLERANCE_M:
            errors.append("frame falls outside the actual aperture: " + obj.name)
        if abs((lo[1] + hi[1]) / 2) > wall["thickness"] / 2 + .02:
            errors.append("frame is detached from the host wall: " + obj.name)
    if len(jambs) == 2:
        centers = sorted((lo[0] + hi[0]) / 2 for obj, lo, hi in frame_bounds if obj in jambs)
        if centers[0] > .12 or centers[1] < width - .12:
            errors.append("jambs do not border both sides of the actual aperture")
    if len(rails) == 2:
        centers = sorted((lo[2] + hi[2]) / 2 for obj, lo, hi in frame_bounds if obj in rails)
        if centers[0] > .12 or centers[1] < height - .12:
            errors.append("rails do not border the bottom and top of the actual aperture")
    glazed = opening["kind"] == "window" or wall["kind"] == "external"
    glass_area, glass_rects = 0.0, []
    if glazed:
        if not glasses:
            errors.append("no independent transmissive glass mesh")
        for obj in glasses:
            lo, hi = opening_bounds(obj, opening, origin, u, n)
            if obj in frames:
                errors.append("glass and frame are not separate mesh objects")
            if lo[0] < -ROOM_TOLERANCE_M or hi[0] > width + ROOM_TOLERANCE_M or lo[2] < -ROOM_TOLERANCE_M or hi[2] > height + ROOM_TOLERANCE_M:
                errors.append("glass falls outside its actual source opening: " + obj.name)
            if abs((lo[1] + hi[1]) / 2) > wall["thickness"] / 2 + .02:
                errors.append("glass is detached from the actual source opening: " + obj.name)
            glass_area += max(0, hi[0] - lo[0]) * max(0, hi[2] - lo[2])
            glass_rects.append((lo, hi, obj.name))
        for i, (lo, hi, name) in enumerate(glass_rects):
            for other_lo, other_hi, other_name in glass_rects[i + 1:]:
                area = max(0, min(hi[0], other_hi[0]) - max(lo[0], other_lo[0])) * max(0, min(hi[2], other_hi[2]) - max(lo[2], other_lo[2]))
                if area > .0001:
                    errors.append("glass panels overlap in aperture projection: " + name + "; " + other_name)
        if glass_area < width * height * .65:
            errors.append("independent glass does not cover at least 65% of the aperture projection")
    if opening["kind"] == "door":
        handles = [obj for obj in objects if " / Pull" in obj.name or " / Lever" in obj.name]
        leaves = [obj for obj in objects if " / Oak door leaf" in obj.name]
        if not handles:
            errors.append("door handle/lever mesh missing")
        if not glazed and not leaves:
            errors.append("independent door leaf mesh missing")
        for obj in leaves:
            lo, hi = opening_bounds(obj, opening, origin, u, n)
            if lo[0] < -.002 or hi[0] > width + .002 or lo[2] < -.002 or hi[2] > height + .002:
                errors.append("door leaf lies outside its source aperture: " + obj.name)
    check("opening-detail", not errors, "Independent frame/glass or door-leaf/handle geometry at its actual source aperture",
          [opening["id"]], [obj.name for obj in objects], errors=errors, frameObjects=len(frames), glassObjects=len(glasses), glassProjectedAreaM2=glass_area)
    return {"id": opening["id"], "kind": opening["kind"], "wallId": wall["id"], "detailObjects": len(objects), "frames": len(frames), "glassPanels": len(glasses), "passed": not errors}


def actual_room_door(space, project, walls):
    candidates = []
    for opening in project["openings"]:
        if opening["kind"] != "door":
            continue
        wall = walls[opening["wallId"]]
        if wall["levelId"] != space["levelId"] or wall["kind"] == "external":
            continue
        dx, dy = wall["x2"] - wall["x1"], wall["y2"] - wall["y1"]
        length = math.hypot(dx, dy)
        ux, uy = dx / length, dy / length
        px = wall["x1"] + ux * (opening["offset"] + opening["width"] / 2)
        py = wall["y1"] + uy * (opening["offset"] + opening["width"] / 2)
        distances = {"south": abs(py - space["y"]), "north": abs(py - space["y"] - space["depth"]),
                     "west": abs(px - space["x"]), "east": abs(px - space["x"] - space["width"])}
        side = min(distances, key=distances.get)
        if distances[side] > wall["thickness"] / 2 + .02:
            continue
        if side in {"north", "south"} and abs(uy) > .0001:
            continue
        if side in {"east", "west"} and abs(ux) > .0001:
            continue
        center = (px - space["x"]) if side in {"north", "south"} else (py - space["y"])
        extent = space["width"] if side in {"north", "south"} else space["depth"]
        overlap = min(center + opening["width"] / 2, extent) - max(center - opening["width"] / 2, 0)
        if overlap < min(.5, opening["width"] * .5):
            continue
        candidates.append((overlap, -distances[side], opening, side, center))
    if not candidates:
        return None
    _, _, door, side, center = max(candidates, key=lambda item: item[:2])
    return {"id": door["id"], "side": side, "centerAlongSide": center, "width": door["width"]}


def entry_path(space, door, obstacles, room_origin):
    """Grid BFS around expanded furniture AABBs; not a statutory route check."""
    radius = TEST_PATH_WIDTH_M / 2
    width, depth = space["width"], space["depth"]
    if width <= 2 * radius or depth <= 2 * radius:
        return {"passed": False, "reason": "room smaller than the explicit software test body"}
    nx = max(1, math.ceil((width - 2 * radius) / GRID_STEP_M))
    ny = max(1, math.ceil((depth - 2 * radius) / GRID_STEP_M))
    step_x, step_y = (width - 2 * radius) / nx, (depth - 2 * radius) / ny
    blocked = set()
    body_obstacles = []
    for name, lo, hi in obstacles:
        if hi[2] <= room_origin[2] + .05 or lo[2] >= room_origin[2] + BODY_HEIGHT_M:
            continue
        xmin, xmax = lo[0] - room_origin[0] - radius, hi[0] - room_origin[0] + radius
        ymin, ymax = lo[1] - room_origin[1] - radius, hi[1] - room_origin[1] + radius
        ix0, ix1 = max(0, math.ceil((xmin - radius) / step_x - 1e-7)), min(nx, math.floor((xmax - radius) / step_x + 1e-7))
        iy0, iy1 = max(0, math.ceil((ymin - radius) / step_y - 1e-7)), min(ny, math.floor((ymax - radius) / step_y + 1e-7))
        for ix in range(ix0, ix1 + 1):
            for iy in range(iy0, iy1 + 1):
                blocked.add((ix, iy))
        body_obstacles.append((name, xmin, ymin, xmax, ymax))
    def point(cell):
        return radius + cell[0] * step_x, radius + cell[1] * step_y
    side = door["side"]
    clear_half = door["width"] / 2 - radius - .08
    if clear_half <= 0:
        return {"passed": False, "reason": "source doorway minus frame allowance cannot admit the explicit software test body", "doorId": door["id"]}
    edge_cells = [(i, 0 if side == "south" else ny) for i in range(nx + 1)] if side in {"north", "south"} else [(0 if side == "west" else nx, i) for i in range(ny + 1)]
    candidates = []
    for cell in edge_cells:
        x, y = point(cell)
        along = x if side in {"north", "south"} else y
        if abs(along - door["centerAlongSide"]) <= clear_half + 1e-7:
            candidates.append(cell)
    starts = [cell for cell in candidates if cell not in blocked]
    near_blockers = sorted({name for name, x0, y0, x1, y1 in body_obstacles if any(x0 <= point(c)[0] <= x1 and y0 <= point(c)[1] <= y1 for c in candidates)})
    if not starts:
        return {"passed": False, "reason": "all sampled body centres immediately inside the actual door are obstructed", "doorId": door["id"], "blockingObjects": near_blockers, "sampledEntranceCenters": [point(c) for c in candidates]}
    queue, parents = deque(starts), {cell: None for cell in starts}
    start_center = {"south": (door["centerAlongSide"], radius), "north": (door["centerAlongSide"], depth - radius),
                    "west": (radius, door["centerAlongSide"]), "east": (width - radius, door["centerAlongSide"])}[side]
    goal, max_distance, deepest = None, 0.0, 0.0
    while queue:
        cell = queue.popleft()
        x, y = point(cell)
        distance = math.hypot(x - start_center[0], y - start_center[1])
        max_distance = max(max_distance, distance)
        normal_depth = {"south": y, "north": depth - y, "west": x, "east": width - x}[side]
        deepest = max(deepest, normal_depth)
        if goal is None and distance >= PATH_REACH_M:
            goal = cell
        for sx, sy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            nxt = cell[0] + sx, cell[1] + sy
            if 0 <= nxt[0] <= nx and 0 <= nxt[1] <= ny and nxt not in blocked and nxt not in parents:
                parents[nxt] = cell
                queue.append(nxt)
    route = []
    cell = goal
    while cell is not None:
        x, y = point(cell)
        route.append([room_origin[0] + x, room_origin[1] + y, room_origin[2]])
        cell = parents[cell]
    route.reverse()
    return {"passed": goal is not None, "reason": "a discrete body-centre path reaches the explicit 1.50 m entrance-vicinity target" if goal else "entrance component cannot reach the explicit 1.50 m target",
            "doorId": door["id"], "entrySide": side, "testBodyWidthM": TEST_PATH_WIDTH_M, "testBodyHeightM": BODY_HEIGHT_M,
            "gridStepMaximumM": GRID_STEP_M, "targetReachM": PATH_REACH_M, "reachableGridNodes": len(parents),
            "maximumDistanceFromEntryM": max_distance, "maximumNormalRoomDepthReachedM": deepest,
            "pathWorldMeters": route, "blockingObjectsAtSomeEntranceSamples": near_blockers,
            "scope": "furniture bounding-box entry access approximation; ignores door operation and professional route criteria; not egress or accessibility acceptance"}


def run(args):
    source_path, blend_path = args.project.resolve(), args.blend.resolve()
    source_prefix = str(source_path).removesuffix(".tensorarchitect-building.json")
    mesh_path, stairs_path = Path(source_prefix + ".mesh.json"), Path(source_prefix + ".stairs.json")
    project = json.loads(source_path.read_text())
    mesh = json.loads(mesh_path.read_text())
    stair_data = json.loads(stairs_path.read_text())
    # Reopen even when -b already loaded this path, so a hash taken before opening
    # and another after validation bind the evidence to one stable disk snapshot.
    blend_hash_at_open = digest(blend_path)
    bpy.ops.wm.open_mainfile(filepath=str(blend_path))
    scene = bpy.context.scene
    depsgraph = bpy.context.evaluated_depsgraph_get()
    buildings = {item["id"]: item for item in project["buildings"]}
    levels = {item["id"]: item for item in project["levels"]}
    walls = {item["id"]: item for item in project["walls"]}
    offset = [(min(b["x"] for b in buildings.values()) + max(b["x"] + b["width"] for b in buildings.values())) / 2,
              (min(b["y"] for b in buildings.values()) + max(b["y"] + b["depth"] for b in buildings.values())) / 2, 0]
    check("source-units", project.get("units") == "m" and mesh.get("units") == "m", "Source geometry is in metres")
    check("scene-units", scene.unit_settings.system == "METRIC" and scene.unit_settings.length_unit == "METERS" and abs(scene.unit_settings.scale_length - 1) < 1e-9, "Blender uses metre units and scale_length=1")
    check("coordinate-offset", list(scene.get("source_coordinate_offset_m", [])) == offset == [42.0, 36.0, 0], "Source world geometry is centred by subtracting X0=42 m and Y0=36 m", expected=offset, recorded=list(scene.get("source_coordinate_offset_m", [])))
    check("source-project-hash", scene.get("source_project_sha256") == digest(source_path), "The saved model names the exact input project hash", recorded=scene.get("source_project_sha256"), actual=digest(source_path))
    check("engineering-state", scene.get("engineering_approved") is False and stair_data.get("engineeringApproved") is False, "Engineering approval remains explicitly false")
    by_source = defaultdict(list)
    for obj in scene.objects:
        if obj.get("source_id"):
            by_source[obj["source_id"]].append(obj)
    # Landscape, trees, lights and other presentation additions legitimately need no source ID.
    floor_collections = {}
    for bid, building in buildings.items():
        name = bid + " / " + building["name"]
        wing = bpy.data.collections.get(name)
        check("building-collection", wing is not None and wing.name in scene.collection.children, "Each source wing has a top-level collection", [bid], [name])
        for lid, level in levels.items():
            if level["buildingId"] != bid:
                continue
            floor_name = lid + " / " + level["name"]
            floor = bpy.data.collections.get(floor_name)
            good = floor is not None and wing is not None and floor.name in wing.children
            check("level-collection", good, "Each source level is nested in its own source wing", [lid], [floor_name])
            if good:
                floor_collections[lid] = descendants(floor)
    cameras = [obj for obj in scene.objects if obj.type == "CAMERA"]
    camera_views = Counter(obj.get("view_name") for obj in cameras)
    expected_views = {"exterior", "courtyard", "cutaway", "interior"}
    check("cameras", len(cameras) == 4 and set(camera_views) == expected_views and all(v == 1 for v in camera_views.values()) and all(finite(obj.matrix_world.to_translation()) and obj.data.clip_end > obj.data.clip_start > 0 for obj in cameras), "Four distinct usable architectural cameras are present", objects=[o.name for o in cameras], views=dict(camera_views))

    groups = defaultdict(list)
    for item in mesh["objects"]:
        if item["kind"] in STRUCTURE_KINDS:
            groups[(item["id"], item["kind"])].append(item)
    counts = Counter(kind for _, kind in groups)
    expected_counts = {"wall": 96, "floor": 4, "roof": 4, "stair-flight": 16, "stair-landing": 8}
    check("source-structure-counts", dict(counts) == expected_counts, "Frozen courtyard source contains 96 walls, 8 slabs/roofs, 16 flights and 8 landings", expected=expected_counts, actual=dict(counts))
    metadata = {wid: (levels[wall["levelId"]]["buildingId"], wall["levelId"]) for wid, wall in walls.items()}
    metadata.update({"slab-" + lid: (level["buildingId"], lid) for lid, level in levels.items()})
    for stair in stair_data["stairs"]:
        for component in stair["flights"] + stair["landings"]:
            metadata[component["id"]] = (component["buildingId"], component["levelId"])
    check("stair-source-ids", all((c["id"], "stair-flight") in groups for s in stair_data["stairs"] for c in s["flights"]) and all((c["id"], "stair-landing") in groups for s in stair_data["stairs"] for c in s["landings"]), "Every independently derived flight and landing ID exists in the mesh source")
    bvhs, structure_objects = {}, {}
    for (source_id, kind), parts in groups.items():
        candidates = [obj for obj in by_source[source_id] if obj.get("component_kind") == kind]
        if not check("source-object", len(candidates) == 1 and candidates[0].type == "MESH", "Exactly one merged mesh retains this source component ID and kind", [source_id], [obj.name for obj in candidates], kind=kind):
            continue
        obj = candidates[0]
        structure_objects[source_id] = obj
        expected_vertices, expected_faces = [], []
        for part in parts:
            first, index_offset = part["vertexStart"], len(expected_vertices)
            expected_vertices.extend(tuple(v[i] - offset[i] for i in range(3)) for v in mesh["vertices"][first:first + part["vertexCount"]])
            expected_faces.extend(tuple(i - first + index_offset for i in face["indices"]) for face in mesh["faces"][part["faceStart"]:part["faceStart"] + part["faceCount"]])
        actual_vertices, actual_faces = world_geometry(obj, depsgraph)
        result = compare_geometry(expected_vertices, expected_faces, actual_vertices, actual_faces)
        bid, lid = metadata[source_id]
        result.update({"sourceId": source_id, "kind": kind, "object": obj.name})
        DETAILS["sourceGeometry"].append(result)
        check("source-mesh-geometry", result["passed"], "World vertices, multiplicity and oriented polygon topology preserve the actual source, including holes", [source_id], [obj.name], **{k: v for k, v in result.items() if k not in {"passed", "sourceId", "kind", "object"}})
        check("source-metadata-and-visibility", obj.get("building_id") == bid and obj.get("level_id") == lid and obj.get("engineering_approved") is False and bool(set(obj.users_collection) & floor_collections.get(lid, set())) and not obj.hide_render,
              "Source object retains its actual wing/level, is render-visible and carries no engineering approval", [source_id], [obj.name], expectedBuilding=bid, expectedLevel=lid, renderHidden=obj.hide_render)
        if actual_vertices and actual_faces and all(finite(v) for v in actual_vertices):
            bvhs[source_id] = BVHTree.FromPolygons([Vector(v) for v in actual_vertices], actual_faces, all_triangles=False)
    unexpected = [obj.name for obj in scene.objects if obj.get("component_kind") in STRUCTURE_KINDS and (obj.get("source_id"), obj.get("component_kind")) not in groups]
    check("no-unmatched-structural-tags", not unexpected, "Structural source-tagged objects all correspond to the frozen source", objects=unexpected)

    for opening in project["openings"]:
        wall = walls[opening["wallId"]]
        level = levels[wall["levelId"]]
        origin, u, n = wall_frame(wall, levels, buildings, offset)
        detail = check_opening_assembly(opening, wall, by_source[opening["id"]], origin, u, n, level["buildingId"], level["id"])
        hits = []
        tree = bvhs.get(wall["id"])
        if tree is not None:
            for fu, fz in itertools.product((.2, .5, .8), repeat=2):
                center = origin + u * (opening["offset"] + opening["width"] * fu) + Vector((0, 0, opening["sill"] + opening["height"] * fz))
                start = center - n * (wall["thickness"] / 2 + .15)
                hit, _, polygon, distance = tree.ray_cast(start, n, wall["thickness"] + .30)
                if hit is not None:
                    hits.append({"sample": [fu, fz], "position": list(hit), "polygon": polygon, "distance": distance})
        check("actual-host-wall-hole", tree is not None and not hits, "Nine interior aperture samples pass through the actual host-wall mesh; detail glazing is deliberately excluded", [opening["id"], wall["id"]], [structure_objects[wall["id"]].name] if wall["id"] in structure_objects else [], wallIntersections=hits)
        detail["actualHostHoleSamplesClear"] = tree is not None and not hits
        DETAILS["openings"].append(detail)
    for opening in stair_data["openings"]:
        building = buildings[opening["buildingId"]]
        tree = bvhs.get(opening["slabId"])
        hits = []
        if tree is not None:
            for fx, fy in itertools.product((.2, .5, .8), repeat=2):
                start = Vector((building["x"] + opening["x"] + opening["width"] * fx - offset[0], building["y"] + opening["y"] + opening["depth"] * fy - offset[1], opening["z"] - .1))
                hit, _, polygon, _ = tree.ray_cast(start, Vector((0, 0, 1)), opening["thickness"] + .2)
                if hit is not None:
                    hits.append({"sample": [fx, fy], "position": list(hit), "polygon": polygon})
        check("actual-stair-slab-hole", tree is not None and not hits, "Nine interior stair-opening samples penetrate the actual source slab", [opening["id"], opening["slabId"]], intersections=hits)

    furniture = defaultdict(list)
    for obj in scene.objects:
        if obj.get("component_kind") == "interior-furniture" or obj.get("asset_kind") == "room-furniture":
            furniture[obj.get("source_id")].append(obj)
    space_ids = {s["id"] for s in project["spaces"]}
    unmatched_furniture = [obj.name for source_id, objects in furniture.items() if source_id not in space_ids for obj in objects]
    check("furniture-room-source", not unmatched_furniture, "Room furniture must identify an actual source room; this rule does not apply to site furniture or trees", objects=unmatched_furniture)
    for space in project["spaces"]:
        if space["kind"] in {"stair", "circulation"}:
            continue
        lid, sid = space["levelId"], space["id"]
        level = levels[lid]
        building = buildings[level["buildingId"]]
        origin = (building["x"] + space["x"] - offset[0], building["y"] + space["y"] - offset[1], level["elevation"])
        upper = (origin[0] + space["width"], origin[1] + space["depth"], origin[2] + level["height"] - level["slabThickness"])
        objects, failures, obstacles = furniture[sid], [], []
        for obj in objects:
            if obj.type != "MESH":
                failures.append({"object": obj.name, "reason": "furniture must have actual mesh geometry"})
                continue
            lo, hi = world_bounds(obj)
            obstacles.append((obj.name, lo, hi))
            outside = [axis for axis in range(3) if lo[axis] < origin[axis] - ROOM_TOLERANCE_M or hi[axis] > upper[axis] + ROOM_TOLERANCE_M]
            if not finite(lo + hi) or outside:
                failures.append({"object": obj.name, "reason": "world bounding box outside the source room", "axes": outside, "actualMin": lo, "actualMax": hi})
            if obj.get("building_id") != building["id"] or obj.get("level_id") != lid or obj.get("room_name") != sid or obj.get("engineering_approved") is not False:
                failures.append({"object": obj.name, "reason": "incorrect source room/wing/level or engineering metadata"})
            if space.get("programId") is None and not obj.get("new_use_assumption"):
                failures.append({"object": obj.name, "reason": "furnished reserve must explicitly retain its new-use assumption"})
        check("furniture-room-bounds", bool(objects) and not failures, "All furniture world envelopes fit the unchanged source room, including height", [sid], furnitureObjects=len(objects), roomMin=origin, roomMax=upper, failures=failures)
        door = actual_room_door(space, project, walls)
        entries = {obj.get("room_entry_side") for obj in objects}
        orientations = {obj.get("furniture_orientation") for obj in objects}
        direction_ok = door is not None and entries == {door["side"]} and len(orientations) == 1 and orientations <= SIDES
        check("furniture-actual-door-orientation", direction_ok, "Furniture metadata agrees with the actual geometrically adjacent internal door", [sid] + ([door["id"]] if door else []), actualDoor=door, taggedEntrySides=sorted(str(v) for v in entries), furnitureOrientations=sorted(str(v) for v in orientations))
        classroom = any(obj.get("room_kind") == "classroom" for obj in objects)
        if classroom and len(orientations) == 1 and orientations <= SIDES:
            board = [obj for obj in objects if ".teaching-board" in obj.name]
            direction = next(iter(orientations))
            expected_board_wall = {"north": "south", "south": "north", "east": "west", "west": "east"}[direction]
            board_sides = []
            for obj in board:
                lo, hi = world_bounds(obj)
                cx, cy = (lo[0] + hi[0]) / 2 - origin[0], (lo[1] + hi[1]) / 2 - origin[1]
                distance = {"south": cy, "north": space["depth"] - cy, "west": cx, "east": space["width"] - cx}
                board_sides.append(min(distance, key=distance.get))
            check("classroom-teaching-orientation", bool(board) and set(board_sides) == {expected_board_wall} and not (space["width"] > space["depth"] * 1.2 and door and door["side"] in {"north", "south"} and direction not in {"east", "west"}),
                  "Teaching-board location physically agrees with furniture orientation; long rooms use the side-facing teaching arrangement", [sid], [obj.name for obj in board], expectedBoardWall=expected_board_wall, actualBoardWalls=board_sides)
        path = entry_path(space, door, obstacles, origin) if door else {"passed": False, "reason": "no actual adjacent internal source door found"}
        check("approximate-furniture-entry-path", path["passed"], "A 0.70 m software test body has a sampled furniture-clear path from the actual door into the entrance vicinity; not egress approval", [sid] + ([door["id"]] if door else []), **{k: v for k, v in path.items() if k != "passed"})
        DETAILS["furnishedRooms"].append({"sourceId": sid, "programId": space.get("programId"), "furnitureObjects": len(objects), "boundsPass": bool(objects) and not failures, "actualDoor": door, "orientationMetadataPass": direction_ok, "entryPath": path})

    analysis_path = Path(source_prefix + ".analysis.json")
    source_analysis = json.loads(analysis_path.read_text()) if analysis_path.exists() else {}
    blend_hash_at_finish = digest(blend_path)
    check("saved-file-stable", blend_hash_at_open == blend_hash_at_finish, "The saved .blend did not change while it was independently inspected", hashAtOpen=blend_hash_at_open, hashAtFinish=blend_hash_at_finish)
    return {"blenderVersion": bpy.app.version_string, "phase": args.phase, "finalEvidence": args.phase == "final",
            "input": {"blend": {"path": str(blend_path), "sha256": blend_hash_at_finish, "bytes": blend_path.stat().st_size},
                      "project": {"path": str(source_path), "sha256": digest(source_path)},
                      "mesh": {"path": str(mesh_path), "sha256": digest(mesh_path)},
                      "stairs": {"path": str(stairs_path), "sha256": digest(stairs_path)},
                      "validatorSha256": digest(Path(__file__))},
            "coordinateOffsetM": offset, "sourceStructureCounts": dict(counts),
            "sceneCounts": {"objects": len(scene.objects), "collections": len(bpy.data.collections), "cameras": len(cameras), "sourceStructure": len(structure_objects), "furnishedRooms": len(DETAILS["furnishedRooms"]), "roomFurnitureObjects": sum(len(v) for v in furniture.values())},
            "sourceAnalysisSummary": source_analysis.get("analysis", {}).get("summary"),
            "sourceProfessionalPending": [c for c in source_analysis.get("analysis", {}).get("checks", []) if c.get("status") == "pending"],
            "sourceFacadeAudit": {k: source_analysis.get("facadeAudit", {}).get(k) for k in ("roomsWithoutDirectExteriorWindows", "limitation")}}


def main():
    args = arguments()
    output = (args.output or ROOT / ("artifacts/blender-render/model-validation.json" if args.phase == "final" else "artifacts/blender-render/model-validation.preview.json")).resolve()
    report = {}
    try:
        report = run(args)
    except Exception as exc:
        check("validator-execution", False, "Validator could not complete; no successful validation is inferred", exception=repr(exc), traceback=traceback.format_exc())
    failures = [c for c in CHECKS if c["status"] == "fail"]
    report.update({"format": "tensorarchitect-blender-model-validation", "schemaVersion": 1,
                   "generatedAt": datetime.now(timezone.utc).isoformat(), "phase": args.phase, "finalEvidence": args.phase == "final",
                   "status": "fail" if failures else "pass", "technicalValidationPassed": not failures,
                   "engineeringApproved": False, "checks": CHECKS, "details": DETAILS,
                   "summary": {"passedChecks": sum(c["status"] == "pass" for c in CHECKS), "failedChecks": len(failures), "failureCodes": dict(Counter(c["code"] for c in failures))},
                   "policy": {"sourceGeometryToleranceM": GEOMETRY_TOLERANCE_M, "furnitureBoundsToleranceM": ROOM_TOLERANCE_M, "pathTestWidthM": TEST_PATH_WIDTH_M, "pathGridStepM": GRID_STEP_M, "pathTargetReachM": PATH_REACH_M,
                              "tolerancesAreSoftwareChecksNotRegulatoryThresholds": True},
                   "limitations": ["This validates preservation and selected presentation-model geometry, not a complete construction BIM or professional design approval.",
                                   "The furniture path uses expanded axis-aligned world bounding boxes and a discrete grid. It does not test door swings, full building evacuation, fire separation, occupant loads or accessibility.",
                                   "Source rooms without direct exterior windows and all original professional pending checks remain unresolved.",
                                   "Site planting, trees and other presentation additions are not required to carry a source building-element ID.",
                                   "This script does not modify or save the Blender model. Final evidence binds the exact saved .blend hash read in this run."]})
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n")
    print("TENSORARCHITECT_MODEL_VALIDATION " + json.dumps({"status": report["status"], "phase": args.phase, "output": str(output), **report["summary"], "engineeringApproved": False}, ensure_ascii=False))
    if failures:
        print(json.dumps(failures[:12], ensure_ascii=False, indent=2))
        raise RuntimeError("Independent Blender model validation failed; see " + str(output))


if __name__ == "__main__":
    main()
