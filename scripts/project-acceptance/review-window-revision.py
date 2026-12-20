"""Review one isolated window-width edit. All outputs are candidates in metres.

Raw mode uses two pinned review-projected-cad-room-batch plans. Explicit spans
support a provisional overlay even where no complete room can be recovered.
The latter never establishes native evidence or releases a finish quantity.
"""
import argparse
import importlib.util
import io
import json
import math
from pathlib import Path
import subprocess
import sys

import ezdxf

spec = importlib.util.spec_from_file_location(
    "projected", Path(__file__).with_name("review-projected-cad-room-batch.py"))
gate = importlib.util.module_from_spec(spec)
spec.loader.exec_module(gate)
EPS = gate.COMPARE_M
IDENTITY = ("projectId", "levelId", "frameId", "roomId", "openingId", "units")


def need(ok, why):
    if not ok:
        raise ValueError(why)


def label(v):
    return isinstance(v, str) and 0 < len(v.strip()) <= 240 and v.isprintable()


def path_key(v):
    need(isinstance(v, list) and 1 <= len(v) <= 33 and all(map(label, v)), "Invalid handle path")
    return tuple(v)


def segment(v):
    need(isinstance(v, list) and len(v) == 2 and all(
        isinstance(p, list) and len(p) == 2 and all(
            type(x) in (int, float) and math.isfinite(x) and abs(x) <= 1e6 for x in p)
        for p in v) and math.dist(*v) > EPS, "Invalid XY segment in metres")
    return v


def one(rows, **attrs):
    found = [r for r in rows if all(r[k] == v for k, v in attrs.items())]
    need(len(found) == 1, "Missing or ambiguous selected witness")
    return found[0]


def near(a, b):
    return math.dist(a, b) <= EPS


def axis(pair, p):
    a, b = pair
    u, v = [(b[i]-a[i])/math.dist(a, b) for i in (0, 1)]
    x, y = p[0]-a[0], p[1]-a[1]
    return x*u+y*v, x*v-y*u


def support(span, wall):
    for i, p in enumerate(span):
        for j, q in enumerate(wall):
            if near(p, q):
                t, error = axis([p, span[1-i]], wall[1-j])
                if t < -EPS and abs(error) <= EPS:
                    return i, wall[1-j]
    return None


def area(points):
    # Translated triangle sum avoids loss of accuracy at large drawing offsets.
    x, y = points[0]
    return abs(math.fsum((a[0]-x)*(b[1]-y)-(a[1]-y)*(b[0]-x)
                         for a, b in zip(points, points[1:]))) / 2


def profile(outer, holes):
    p = gate.ring_points(outer)
    return area(p) - math.fsum(area(gate.ring_points(h)) for h in holes)


def explicit(side):
    fields = {"revision", "sourceSHA256", "handlePath", "segmentM", "wallSegments"}
    need(set(side) in (fields, fields | {"roomRingM"}), "Unexpected explicit revision fields")
    gate.digest(side["sourceSHA256"])
    span = segment(side["segmentM"])
    opening = path_key(side["handlePath"])
    rows = side["wallSegments"]
    need(isinstance(rows, list) and len(rows) <= 8192, "Invalid wall selection")
    walls = {}
    for row in rows:
        need(set(row) == {"handlePath", "segmentM"}, "Unexpected wall fields")
        key = path_key(row["handlePath"])
        need(key != opening and key not in walls, "Reused witness")
        walls[key] = segment(row["segmentM"])
    issues = ["native-source-not-replayed"]
    ring, net = side.get("roomRingM"), None
    if not ring or not isinstance(ring, list) or ring[0] != ring[-1]:
        issues.append("no-closed-ring")
    else:
        try:
            for a, b in zip(ring, ring[1:]):
                segment([a, b])
            net = profile(ring, [])
            if not gate.covers_ring(span, gate.ring_points(ring)):
                issues.append("window-not-on-room-ring")
        except ValueError:
            issues.append("invalid-room-ring")
    return dict(revision=side["revision"], sourceSHA256=side["sourceSHA256"],
                handlePath=side["handlePath"], segmentM=span, roomRingM=ring,
                holes=[], netAreaM2=net, issues=issues), walls, None


def native(root, req, side):
    need(set(side) == {"revision", "plan", "planSHA256"}, "Unexpected native revision fields")
    path = gate.local_file(root, side["plan"])
    result = gate.replay(path, side["planSHA256"])
    plan = gate.pinned_json(path, side["planSHA256"])
    level, target = req["levelId"], req["openingId"]
    receipt = one(result["sourceReplayReceipts"], levelId=level).copy()
    need(receipt["frameId"] == req["frameId"], "Wrong projection frame")
    opening = one(result["openingRoomAssociations"], entityId=target, levelId=level)
    need(opening["kind"] == "window" and len(opening["segments"]) == 1,
         "One finite window segment required")
    continuity = one(result["openingWallContinuity"], entityId=target, levelId=level)
    span = segment(opening["segments"][0]["segmentM"])
    issues = list(opening["reasons"])
    if opening["status"] != "single-side-observed" or not any(
            x["roomId"] == req["roomId"] and x["completeFiniteSpan"]
            for x in opening["roomAssociations"]):
        issues.append("no-unique-selected-room-side")
    if continuity["status"] != "two-ended-planar-wall-support":
        issues.append(continuity["status"])
    rooms = [r for r in result["rooms"] if r["roomId"] == req["roomId"] and r["levelId"] == level]
    ring, holes, net = None, [], None
    if len(rooms) == 1 and rooms[0]["boundaryValid"]:
        room = rooms[0]
        boundary = room["boundaryRecovery"]["boundary"]
        ring, holes = boundary["vertices"], boundary["holes"]
        net = profile(ring, holes)
        need(math.isclose(net, room["boundaryAreaM2"], rel_tol=1e-10, abs_tol=1e-8),
             "Independent room area mismatch")
    else:
        issues.append("room-boundary-unresolved")
    # Compare pinned selection, units and actual basis, not frame names alone.
    controls = {("window-segment",): opening["segments"][0]["nativeSegmentIndex"]}
    walls = {}
    for floor in plan["floors"]:
        s = floor["selection"]
        def local(name):
            return gate.local_file(path.parent, floor[name])

        # Recheck the explicit header as well as the converted coordinates.
        with local("source").open("rb") as stream:
            raw = stream.read(gate.spatial.MAX_BYTES + 1)
        need(gate.sha(raw) == s["sourceSHA256"], "Source changed after replay")
        header = gate.spatial._planar.explicit_insunits(raw)
        controls[("header", s["levelId"])] = header
        plane = gate.pinned_json(local("projection"), s["projectionEvidenceSHA256"])
        unit = gate.pinned_json(local("unitEvidence"), s["unitEvidenceSHA256"]) if floor["unitEvidence"] else {}
        if s["levelId"] == level:
            receipt["effectiveInsunits"] = header or unit["insunits"]
            receipt["unitState"] = unit.get("reviewState", "explicit-header")
            receipt["projectionState"] = plane["reviewState"]
            if unit.get("reviewState", "confirmed") != "confirmed" or plane["reviewState"] != "confirmed":
                issues.append("provisional-basis")
        keys = ("sourceSHA256", "unitEvidenceSHA256", "projectionEvidenceSHA256")
        controls[("selection", s["levelId"])] = [
            {k: v for k, v in d.items() if k not in keys} for d in (s, plane, unit)]
    for b in result["sourceBindings"]:
        key = (b["levelId"], tuple(b["handlePath"]))
        if "labelId" in b:
            controls[("label", *key, b["labelId"])] = [b["anchorM"], b["text"]]
        for part in b.get("segments", []):
            witness = (*key, part["nativeSegmentIndex"], b["entityId"], b["kind"])
            if b["levelId"] == level and b["kind"] == "wall":
                walls[witness] = segment(part["segmentM"])
            elif b["levelId"] != level or b["entityId"] != target:
                controls[("geometry", *witness)] = part["segmentM"]
    controls[("excluded",)] = result["excluded"]
    return dict(revision=side["revision"], planSHA256=side["planSHA256"], **receipt,
                handlePath=opening["handlePath"], segmentM=span, roomRingM=ring, holes=holes,
                netAreaM2=net, issues=issues, openingAssociation=opening,
                openingWallContinuity=continuity), walls, controls


def check_walls(before, after, left, right):
    need(left.keys() == right.keys(), "Wall witness selection changed")
    changed = []
    for data, walls in ((before, left), (after, right)):
        endpoints = [[], []]
        gaps, overlaps = [[], []], []
        width = math.dist(*data["segmentM"])
        for key, wall in walls.items():
            match = support(data["segmentM"], wall)
            if match is not None:
                endpoints[match[0]].append({"witness": key, "segmentM": wall})
                continue
            (p, e0), (q, e1) = [axis(data["segmentM"], v) for v in wall]
            if max(abs(e0), abs(e1)) > EPS:
                continue
            low, high = sorted((p, q))
            overlap = min(high, width) - max(low, 0)
            if overlap > EPS:
                overlaps.append({"witness": key, "overlapM": overlap})
            elif high < -EPS or low > width + EPS:
                gaps[int(low > width)].append({"witness": key, "gapM": max(-high, low-width)})
        data["endpointWitnesses"] = endpoints
        data["collinearGaps"] = [g if not hits else [] for g, hits in zip(gaps, endpoints)]
        data["collinearOverlaps"] = overlaps
        if overlaps:
            data["issues"].append("selected-wall-overlaps-window")
        for i, hits in enumerate(endpoints):
            if len(hits) != 1:
                data["issues"].append(f"endpoint-{i}-" + ("ambiguous" if hits else "unsupported"))
    for key, old in left.items():
        new = right[key]
        if all(near(x, y) for x, y in zip(old, new)):
            continue
        a, b = support(before["segmentM"], old), support(after["segmentM"], new)
        need(a and b and a[0] == b[0] and near(a[1], b[1]),
             "Unrelated wall change or unsupported wall edit")
        changed.append({"witness": key, "beforeM": old, "afterM": new})
    return changed


def review(request, expected):
    request = Path(request).resolve(strict=True)
    need(request.stat().st_size <= gate.MAX_PLAN_BYTES, "Request exceeds size limit")
    req = gate.pinned_json(request, expected)
    keys = {*IDENTITY, "before", "after"}
    need(set(req) in (keys, keys | {"height"}) and all(label(req[k]) for k in IDENTITY)
         and req["units"] == "m", "Expected project, level, frame, room, window and metres")
    first, second = req["before"], req["after"].copy()
    previous = gate.digest(second.pop("previousSourceSHA256"))
    a, b = first["revision"], second["revision"]
    need((type(a) is int and type(b) is int and 0 <= a < b)
         or (label(a) and label(b) and a != b), "Distinct ordered revision identities required")
    replay = "plan" in first
    need(replay == ("plan" in second), "Mixed evidence modes")
    read = (lambda s: native(request.parent, req, s)) if replay else explicit
    before, left, control = read(first)
    need(previous == before["sourceSHA256"], "Wrong predecessor source")
    after, right, revised = read(second)
    need(before["handlePath"] == after["handlePath"], "Window path changed")
    if replay:
        need(before["sourceSHA256"] != after["sourceSHA256"], "Unchanged native source")
    need(control == revised, "Unrelated selected geometry, label, frame or selection changed")
    old, new = before["segmentM"], after["segmentM"]
    w0, w1 = math.dist(*old), math.dist(*new)
    delta = w1 - w0
    (lo, e0), (hi, e1) = [axis(old, p) for p in new]
    need(abs(delta) > EPS and max(abs(e0), abs(e1)) <= EPS and lo < hi,
         "Expected a width change on the same directed line")
    need(min(abs(lo), abs(hi-w0), abs(lo+hi-w0)/2) <= EPS,
         "Resize must preserve start, end or centre")
    changed = check_walls(before, after, left, right)
    area_delta = None
    if all(row["netAreaM2"] is not None for row in (before, after)):
        need(gate.same_room_profile({"vertices": before["roomRingM"], "holes": before["holes"]},
                                    {"profile": after["roomRingM"], "holes": after["holes"]}, [0, 0]),
             "Room geometry changed outside the window-width scope")
        area_delta = after["netAreaM2"] - before["netAreaM2"]
        need(abs(area_delta) <= 1e-8, "Window-only revision changed net plan area")
    height = req.get("height")
    missing = []
    deduction = None
    if height is not None:
        need(set(height) == {"valueM", "source", "state"} and label(height["source"])
             and height["state"] in ("confirmed", "provisional")
             and type(height["valueM"]) in (int, float) and 0 < height["valueM"] <= 1e6,
             "Invalid height evidence")
    if not height or height["state"] != "confirmed":
        missing.append("confirmed-window-height")
    else:
        deduction = delta * height["valueM"]
    supported = replay and not before["issues"] and not after["issues"]
    if supported:
        for old_end, new_end in zip(before["endpointWitnesses"], after["endpointWitnesses"]):
            need(old_end[0]["witness"] == new_end[0]["witness"], "Different supporting wall")
    if not supported:
        missing.append("native-single-room-and-two-wall-ends")
    # A geometric face delta assumes full rectangular coverage. No reveal,
    # material, sill, reduction policy or monetary result is inferred.
    face = -deduction if supported and deduction is not None else None
    for data, width in ((before, w0), (after, w1)):
        data["widthM"] = width
    return {**{k: req[k] for k in IDENTITY}, "kind": "window-revision-review/1",
            "requestSHA256": expected, "sourceReplayVerified": replay,
            "before": before, "after": after, "previousSourceSHA256": previous,
            "changedWalls": changed, "unchangedSelectedWallCount": len(left)-len(changed),
            "height": height, "twoEndedRoomSupport": supported,
            "impact": {"openingWidthDeltaM": delta, "roomPlanAreaDeltaM2": area_delta,
                       "rectangularOpeningAreaDeltaM2": deduction,
                       "singleFaceGeometricDeltaM2": face,
                       "budgetDelta": None, "missing": missing + ["finish-scope", "unit-rates"]},
            "obsoleteForNewRevision": ["old-window-width", "old-window-detail", "old-face-deduction"],
            "scope": "Selected planar witnesses only. One full rectangular face if supported. "
                     "No exterior, host, height, finish system, pricing or receiving approval inferred.",
            "candidateOnly": True, "hostWallConfirmed": False, "exteriorConfirmed": False,
            "engineeringApproved": False, "quantityEligible": False, "readyForConstruction": False}


def overlay(result, target):
    """Write only a new drawing, then audit coordinates, source pins and labels."""
    need(target.suffix.lower() == ".dxf", "Expected DXF output")
    doc = ezdxf.new("R2018", units=6)
    doc.appids.new("TA_WINDOW_REVIEW")
    expected = {}
    for side, sign, color in (("before", 1, 1), ("after", -1, 3)):
        row = result[side]
        a, b = row["segmentM"]
        w = row["widthM"]
        layer = "REVIEW_" + side.upper()
        doc.layers.new(layer, dxfattribs={"color": color})
        txt = f"REVIEW {side.upper()} W={w:.9f} m"
        pos = [(a[0]+b[0])/2-sign*(b[1]-a[1])*.12, (a[1]+b[1])/2+sign*(b[0]-a[0])*.12]
        angle = math.degrees(math.atan2(b[1]-a[1], b[0]-a[0]))
        binding = [result["requestSHA256"], row["sourceSHA256"], side]
        line = doc.modelspace().add_line(a, b, dxfattribs={"layer": layer})
        text = doc.modelspace().add_text(txt, dxfattribs={
            "height": w*.035, "rotation": angle, "layer": layer})
        text.set_placement(pos, align=ezdxf.enums.TextEntityAlignment.MIDDLE_CENTER)
        for entity in (line, text):
            entity.set_xdata("TA_WINDOW_REVIEW", [(1000, value) for value in binding])
        expected[layer] = (a, b, txt, binding)
    stream = io.StringIO()
    doc.write(stream)
    raw = stream.getvalue().encode("utf-8")
    with target.open("xb") as f:
        f.write(raw)
    reopened = ezdxf.readfile(target, errors="strict")
    audit = reopened.audit()
    need(not audit.errors and not audit.fixes and reopened.units == 6
         and len(reopened.modelspace()) == 4, "Overlay audit failed")
    for layer, (a, b, txt, binding) in expected.items():
        line, = reopened.modelspace().query(f'LINE[layer=="{layer}"]')
        note, = reopened.modelspace().query(f'TEXT[layer=="{layer}"]')
        need(near(tuple(line.dxf.start)[:2], a) and near(tuple(line.dxf.end)[:2], b)
             and note.dxf.text == txt and all(
                 [tag.value for tag in e.get_xdata("TA_WINDOW_REVIEW")] == binding
                 for e in (line, note)), "Overlay readback mismatch")
    need(target.read_bytes() == raw, "Overlay bytes changed")
    return {"sha256": gate.sha(raw), "bytes": len(raw),
            "units": "m", "readback": "ezdxf", "externalClientVerified": False}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("request", type=Path)
    parser.add_argument("sha256")
    parser.add_argument("--drawing", type=Path)
    args = parser.parse_args()
    try:
        receipt = review(args.request, args.sha256)
        if args.drawing is not None:
            receipt["drawing"] = overlay(receipt, args.drawing)
        print(json.dumps(receipt, allow_nan=False))
    except (ValueError, KeyError, TypeError, OSError, OverflowError, AttributeError,
            subprocess.SubprocessError, ezdxf.DXFError) as exc:
        print(str(exc), file=sys.stderr)
        sys.exit(1)
    sys.exit(2)
