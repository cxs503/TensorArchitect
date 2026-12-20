"""Replay a pinned selection of raw DXF files through existing room evidence modules.

This is a candidate-only receiving entry, not a geometry author or approval.
Plan paths are relative to the plan directory. A separately supplied SHA256
pins the plan (including explicit source, unit, frame and native handle choices).
"""
import argparse
import hashlib
import importlib.util
import json
import math
from pathlib import Path
import re
import subprocess
import sys

HERE = Path(__file__).resolve().parent
MODULE = HERE.parents[1] / "dist/core/source-adapters/multilevel-cad-evidence-index.js"
MAX_PLAN_BYTES = 4 * 1024 * 1024
MAX_BATCH_RECORDS = 100_000
MAX_BATCH_POINTS = 250_000
MAX_BATCH_BYTES = 128 * 1024 * 1024

_spec = importlib.util.spec_from_file_location("room_batch_spatial", HERE / "dxf-spatial-candidates.py")
spatial = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(spatial)


def digest(value):
    if not isinstance(value, str) or not re.fullmatch(r"[0-9a-f]{64}", value):
        raise ValueError("Independent expected SHA256 required")
    return value


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def unique(pairs):
    out = {}
    for key, value in pairs:
        if key in out:
            raise ValueError("Duplicate selection plan field")
        out[key] = value
    return out


def invalid_constant(value):
    raise ValueError("Nonfinite selection plan field")


def local_file(root, value):
    if not isinstance(value, str) or not value or Path(value).is_absolute():
        raise ValueError("Plan inputs must be relative paths")
    path = (root / value).resolve(strict=True)
    if not path.is_relative_to(root) or not path.is_file():
        raise ValueError("Plan input outside its directory or not a file")
    return path


def replay(plan_path, expected_sha):
    plan_path = Path(plan_path).resolve(strict=True)
    with plan_path.open("rb") as stream:
        raw = stream.read(MAX_PLAN_BYTES + 1)
    if not raw or len(raw) > MAX_PLAN_BYTES or sha(raw) != digest(expected_sha):
        raise ValueError("Selection plan SHA256 mismatch or size outside supported range")
    plan = json.loads(raw.decode("utf-8", errors="strict"), object_pairs_hook=unique,
                      parse_constant=invalid_constant)
    if not isinstance(plan, dict) or set(plan) != {"schemaVersion", "floors"} or type(plan["schemaVersion"]) is not int or plan["schemaVersion"] != 1:
        raise ValueError("Invalid selection plan schema")
    floors = plan["floors"]
    if not isinstance(floors, list) or not 1 <= len(floors) <= 128:
        raise ValueError("Invalid floor batch size")
    root = plan_path.parent
    items, receipts = [], []
    total_records = total_points = total_bytes = 0
    seen_levels = set()
    for floor in floors:
        if not isinstance(floor, dict) or set(floor) != {"source", "projection", "unitEvidence", "selection"}:
            raise ValueError("Invalid floor input fields")
        selected = floor["selection"]
        if not isinstance(selected, dict):
            raise ValueError("Explicit floor selection required")
        level = selected.get("levelId")
        if not isinstance(level, str) or not level.strip() or level in seen_levels:
            raise ValueError("Invalid or duplicate floor identity")
        seen_levels.add(level)
        expected_source = digest(selected.get("sourceSHA256"))
        expected_projection = digest(selected.get("projectionEvidenceSHA256"))
        source = local_file(root, floor["source"])
        if source.suffix.lower() != ".dxf":
            raise ValueError("Only original DXF inputs are supported")
        projection = local_file(root, floor["projection"])
        unit_sha = selected.get("unitEvidenceSHA256")
        unit = floor["unitEvidence"]
        if (unit is None) != (unit_sha is None):
            raise ValueError("Unit evidence path and SHA256 must be paired")
        if unit is not None:
            unit = local_file(root, unit)
            digest(unit_sha)
        # The existing reader freezes and hashes exact source bytes, audits DXF,
        # verifies unit/projection sidecars, and expands native block paths.
        rules = selected.get('openingBoundaryLayers', [])
        include_swing_arcs = isinstance(rules, list) and any(
            isinstance(rule, dict) and 'thresholdChildLayer' in rule for rule in rules)
        report = spatial.inspect(source, unit, unit_sha, projection, expected_projection,
                                 include_swing_arcs=include_swing_arcs)
        if (report["sourceSHA256"] != expected_source or
                report["projectionEvidenceSHA256"] != expected_projection or
                report["unitEvidenceSHA256"] != unit_sha):
            raise ValueError("Replayed DXF source or evidence SHA256 mismatch")
        total_records += report["visitedEntities"]
        total_points += report["examinedPoints"]
        total_bytes += report["sourceBytes"]
        if (total_records > MAX_BATCH_RECORDS or total_points > MAX_BATCH_POINTS or
                total_bytes > MAX_BATCH_BYTES):
            raise ValueError("Aggregate DXF replay budget exceeded")
        # JSON serialization is versioned as Python sorted compact JSON, not
        # presented as the SHA256 of the original CAD file or an external signature.
        report_bytes = json.dumps(report, ensure_ascii=True, allow_nan=False,
                                  sort_keys=True, separators=(",", ":")).encode("utf-8")
        receipts.append({"levelId": level, "frameId": selected["frameId"],
                         "elevationM": selected["elevationM"], "sourceSHA256": expected_source,
                         "sourceBytes": report["sourceBytes"],
                         "projectionEvidenceSHA256": expected_projection,
                         "unitEvidenceSHA256": unit_sha,
                         "replayedReportSHA256": sha(report_bytes),
                         "reportDigestMethod": "python-sorted-compact-json/1",
                         "visitedEntities": report["visitedEntities"],
                         "omissionCount": len(report["omissions"])})
        items.append({"report": report, "selection": selected})

    # No caller-provided module path, code, report, inferred geometry or approval.
    # A dynamic import is required for a runtime URL; no eval of input data.
    node = """
import {pathToFileURL} from 'node:url';
const {reviewProjectedCADRoomBatch} = await import(pathToFileURL(process.argv[1]).href);
let input = '';
for await (const chunk of process.stdin) input += chunk;
process.stdout.write(JSON.stringify(reviewProjectedCADRoomBatch(JSON.parse(input))));
"""
    proc = subprocess.run(["node", "--input-type=module", "-e", node, str(MODULE)],
                          input=json.dumps(items, ensure_ascii=True, allow_nan=False),
                          capture_output=True, text=True, encoding="utf-8", timeout=120,
                          check=True)
    result = json.loads(proc.stdout)
    if (result.get("sourceReplayVerified") is not False or
            result.get("engineeringApproved") is not False or
            result.get("quantityEligible") is not False):
        raise ValueError("Room evidence module returned unexpected approval state")
    result.update(sourceReplayVerified=True, selectionPlanSHA256=expected_sha,
                  sourceReplayReceipts=receipts, candidateOnly=True, intakeReady=False,
                  scope="Pinned raw DXF replay and explicit finite room candidate review only; no authoring, quantity or engineering approval.")
    return result



# Comparison tolerance is for floating-point readback only, not geometric repair.
COMPARE_M = 1e-9


def ring_points(value):
    if not isinstance(value, list) or not 3 <= len(value) <= 513:
        raise ValueError("Invalid room comparison ring")
    out = []
    for p in value:
        if (not isinstance(p, list) or len(p) != 2 or
                any(type(x) not in (int, float) or not math.isfinite(x) for x in p)):
            raise ValueError("Invalid room comparison coordinate")
        out.append(tuple(p))
    if out[0] == out[-1]:
        out.pop()
    if len(out) < 3 or len(set(out)) != len(out):
        raise ValueError("Invalid room comparison ring identity")
    if any(math.dist(a, b) <= COMPARE_M for a, b in zip(out, out[1:] + out[:1])):
        raise ValueError("Degenerate room comparison edge")
    edges = list(zip(out, out[1:] + out[:1]))

    def side(a, b, p):
        d = math.dist(a, b)
        return ((b[0] - a[0]) * (p[1] - a[1]) -
                (b[1] - a[1]) * (p[0] - a[0])) / d

    def touches(a, b, c, d):
        if any(max(a[k], b[k]) + COMPARE_M < min(c[k], d[k]) or
               max(c[k], d[k]) + COMPARE_M < min(a[k], b[k]) for k in (0, 1)):
            return False
        x, y = side(a, b, c), side(a, b, d)
        z, w = side(c, d, a), side(c, d, b)
        return (min(x, y) <= COMPARE_M and max(x, y) >= -COMPARE_M and
                min(z, w) <= COMPARE_M and max(z, w) >= -COMPARE_M)

    # Segment-set equality alone would accept a boundary traversed backwards
    # and forwards over itself. Require a simple ring, allowing straight
    # subdivisions but never a reversal or nonadjacent intersection.
    for i, (a, b) in enumerate(edges):
        c = edges[(i + 1) % len(edges)][1]
        if abs(side(a, b, c)) <= COMPARE_M and (
                (b[0] - a[0]) * (c[0] - b[0]) +
                (b[1] - a[1]) * (c[1] - b[1])) < 0:
            raise ValueError("Backtracking room comparison ring")
        for j in range(i + 2, len(edges)):
            if i == 0 and j == len(edges) - 1:
                continue
            if touches(a, b, *edges[j]):
                raise ValueError("Self-intersecting room comparison ring")
    return out


def covers_ring(a, b):
    """Each finite segment is covered by actual collinear segments of the other ring."""
    for p, q in zip(a, a[1:] + a[:1]):
        length = math.dist(p, q)
        ux, uy = (q[0] - p[0]) / length, (q[1] - p[1]) / length
        spans = []
        for c, d in zip(b, b[1:] + b[:1]):
            xy = [(v[0] - p[0], v[1] - p[1]) for v in (c, d)]
            if any(abs(x * uy - y * ux) > COMPARE_M for x, y in xy):
                continue
            lo, hi = sorted(x * ux + y * uy for x, y in xy)
            lo, hi = max(0., lo), min(length, hi)
            if hi > lo:
                spans.append((lo, hi))
        end = 0.
        for lo, hi in sorted(spans):
            if lo > end + COMPARE_M:
                break
            end = max(end, hi)
        if end < length - COMPARE_M:
            return False
    return True


def same_ring(a, b):
    return covers_ring(a, b) and covers_ring(b, a)


def same_room_profile(boundary, authored, translation):
    # This reader compares explicit profiles only. A wall-derived room may
    # override its stored profile/holes during production normalization.
    for field in ("boundary", "holeBoundaries", "extraHoles"):
        if field in authored and (not isinstance(authored[field], list) or authored[field]):
            raise ValueError("Unsupported derived room geometry field: " + field)

    def placed(ring):
        return [(x + translation[0], y + translation[1]) for x, y in ring_points(ring)]

    outer = placed(boundary["vertices"])
    if not same_ring(outer, ring_points(authored["profile"])):
        return False
    holes = [placed(h) for h in boundary["holes"]]
    actual = [ring_points(h) for h in authored["holes"]]
    if len(holes) != len(actual):
        return False
    for hole in holes:
        matches = [i for i, other in enumerate(actual) if same_ring(hole, other)]
        if len(matches) != 1:
            return False
        actual.pop(matches[0])
    return not actual


def pinned_json(path, expected):
    with Path(path).open("rb") as stream:
        raw = stream.read(MAX_BATCH_BYTES + 1)
    if len(raw) > MAX_BATCH_BYTES or sha(raw) != digest(expected):
        raise ValueError("Delivery file SHA256 mismatch or size outside supported range")
    data = json.loads(raw.decode("utf-8", errors="strict"), object_pairs_hook=unique,
                      parse_constant=invalid_constant)
    if not isinstance(data, dict):
        raise ValueError("Expected delivery JSON object")
    return data


def repeated_area_witnesses(result):
    """Verify unambiguous native labels for the delivery comparison only.

    Preserve the raw index's conflict. Require distinct native text entities,
    strict interior placement and independently measured, separated rooms.
    Unsupported shapes or any additional conflict stay unresolved.
    """
    def check(condition):
        if not condition:
            raise ValueError("Unresolved recovered room or area evidence")

    rooms = {room["roomId"]: room for room in result["rooms"]}
    labels = result["labels"]
    bindings = [b for b in result["sourceBindings"] if "labelId" in b]
    by_label = {b["labelId"]: b for b in bindings}
    receipts = {r["levelId"]: r for r in result["sourceReplayReceipts"]}
    check(not result["excluded"] and not result["crossLevelSourceConflicts"])
    check(len(labels) == len(rooms) == len(bindings) == len(by_label) == result["selectedRoomCount"])
    check(len(set(a["labelId"] for a in labels)) == len(labels))
    check({a["candidateRoomId"] for a in labels} == set(rooms))
    check(sum(a["status"] == "reviewable-source-match" for a in labels) == result["summary"]["reviewable"])
    paths, boxes, witnesses = set(), [], {}
    for a in labels:
        label_id = a["labelId"]
        b = by_label.get(label_id)
        rid = a["candidateRoomId"]
        r = rooms[rid]
        receipt = receipts.get(r["levelId"])
        check(b and receipt and b["roomId"] == rid and b["text"] == a["text"] and
              b["anchorM"] == a["point"] and b["levelId"] == r["levelId"] == a["levelId"] and
              b["frameId"] == r["frameId"] == a["frameId"] == receipt["frameId"] and
              b["sourceSHA256"] == receipt["sourceSHA256"] and
              b["projectionEvidenceSHA256"] == receipt["projectionEvidenceSHA256"])
        path = (b["sourceSHA256"], tuple(b["handlePath"]))
        check(path[1] and path not in paths)
        paths.add(path)
        if a["status"] == "reviewable-source-match":
            check(not a["conflicts"])
            continue
        peers = sorted(x["labelId"] for x in labels if
                       (x["levelId"], x["frameId"], x["text"]) == (a["levelId"], a["frameId"], a["text"]))
        check(len(peers) > 1 and a["status"] == "isolated-conflict" and
              a["conflicts"] == [{"code": "duplicate-area-label-text", "labelIds": peers}])
        check(r["boundaryValid"] and not r["sourceEvidenceIssues"] and
              r["boundaryWitness"]["status"] == "complete-reviewable-geometry" and
              r["boundaryRecovery"]["seedM"] == a["point"] and r["holeCount"] == 0)
        boundary = r["boundaryRecovery"]["boundary"]
        check(boundary["closed"] and not boundary.get("holes"))
        ring = ring_points(boundary["vertices"])
        box = [(min(v[k] for v in ring), max(v[k] for v in ring)) for k in range(2)]
        for level, other in boxes:
            if level == r["levelId"]:
                check(any(hi + COMPARE_M < left or right + COMPARE_M < lo
                          for (lo, hi), (left, right) in zip(box, other)))
        boxes.append((r["levelId"], box))
        x, y = a["point"]
        inside = False
        terms = []
        for (x0, y0), (x1, y1) in zip(ring, ring[1:] + ring[:1]):
            cross = (x0 - x) * (y1 - y) - (y0 - y) * (x1 - x)
            terms.append(cross)
            if (min(x0, x1) - COMPARE_M <= x <= max(x0, x1) + COMPARE_M and
                    min(y0, y1) - COMPARE_M <= y <= max(y0, y1) + COMPARE_M):
                check(abs(cross) > COMPARE_M * math.hypot(x1 - x0, y1 - y0))
            if (y0 > y) != (y1 > y) and (cross > 0) == (y1 > y0):
                inside = not inside
        area = abs(math.fsum(terms)) / 2
        stated = re.fullmatch(r"\s*(\d+(?:\.\d+)?)\s*m[²2]\s*", a["text"])
        check(inside and stated and area > 0 and math.isfinite(area) and
              abs(area - float(stated[1])) <= 1e-9 and abs(area - r["boundaryAreaM2"]) <= 1e-9)
        witnesses[rid] = {"roomId": rid, "labelId": label_id, "handlePath": b["handlePath"],
                          "anchorM": a["point"], "areaM2": area, "rawConflicts": a["conflicts"]}
    check(len(witnesses) == result["summary"]["isolated"] and witnesses)
    return witnesses


def verify_delivered_rooms(result, model_path, model_sha, map_path, map_sha):
    """Check current admitted rooms against independently replayed raw source faces.

    This does not replace the existing delivery/source replay verifier, nor approve
    walls, openings, quantities, retained historical rooms or the engineering model.
    """
    model, source_map = pinned_json(model_path, model_sha), pinned_json(map_path, map_sha)
    if (result.get("sourceReplayVerified") is not True or
            result.get("candidateOnly") is not True or result.get("engineeringApproved") is not False or
            source_map.get("engineeringApproved") is not False or
            source_map["modelSHA256"] != model_sha or
            source_map["projectId"] != model["id"] or
            source_map["projectRevision"] != model["revision"]):
        raise ValueError("Current source replay/model revision binding mismatch")
    rooms = result["rooms"]
    if not rooms or result["excluded"]:
        raise ValueError("Unresolved recovered room or area evidence")
    witnesses = (repeated_area_witnesses(result) if result["summary"]["reviewable"] != len(rooms) else {})
    authored = model["bim"]["authoring"]["rooms"]
    mapping = [m for m in source_map["mapping"] if m["category"] == "space"]
    by_room = {r["id"]: r for r in authored}
    by_mapping = {m["objectId"]: m for m in mapping}
    by_level = {r["levelId"]: r for r in result["sourceReplayReceipts"]}
    levels = {l["id"]: l for l in model["levels"]}
    ids = {r["roomId"] for r in rooms}
    if (len(by_room) != len(authored) or len(by_mapping) != len(mapping) or
            len(ids) != len(rooms) or ids != set(by_mapping)):
        raise ValueError("Current admitted room identity/scope mismatch")
    checked = []
    for room in rooms:
        rid, level = room["roomId"], room["levelId"]
        target, binding, receipt = by_room.get(rid), by_mapping[rid], by_level.get(level)
        recovery = room.get("boundaryRecovery", {})
        labels = [l for l in result["labels"] if l["candidateRoomId"] == rid]
        if (not target or not receipt or level not in levels or
                target["levelId"] != level or binding["levelId"] != level or
                room["frameId"] != receipt["frameId"] or
                abs(levels[level]["elevation"] - receipt["elevationM"]) > COMPARE_M or
                room["sourceEvidenceStatus"] != "reviewable-source-evidence" or
                recovery.get("status") != "candidate-only" or
                len(labels) != 1 or (labels[0]["status"] != "reviewable-source-match" and rid not in witnesses) or
                any(binding[k] != receipt[k] for k in
                    ("sourceSHA256", "projectionEvidenceSHA256", "unitEvidenceSHA256"))):
            raise ValueError("Recovered room source/level/label mismatch: " + rid)
        translation = binding["translation"]
        if (not isinstance(translation, list) or len(translation) != 2 or
                any(type(x) not in (int, float) or not math.isfinite(x) for x in translation)):
            raise ValueError("Invalid admitted room translation")
        if not same_room_profile(recovery["boundary"], target, translation):
            raise ValueError("Recovered room boundary differs from delivered profile: " + rid)
        checked.append({"roomId": rid, "levelId": level, "sourceSHA256": receipt["sourceSHA256"],
                        "projectionEvidenceSHA256": receipt["projectionEvidenceSHA256"],
                        "netAreaM2": room["boundaryAreaM2"], "holeCount": room["holeCount"],
                        "translationM": translation})
    return {"modelSHA256": model_sha, "sourceMapSHA256": map_sha,
            "projectId": model["id"], "projectRevision": model["revision"],
            "selectionPlanSHA256": result["selectionPlanSHA256"], "rooms": checked,
            "comparisonToleranceM": COMPARE_M, "engineeringApproved": False,
            "repeatedAreaWitnesses": list(witnesses.values()),
            "quantityEligible": False,
            "scope": "Current admitted explicit-profile room geometry only; derived boundary/hole inputs, retained history, walls, openings and professional approval are outside scope."}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("plan", type=Path)
    parser.add_argument("plan_sha256")
    parser.add_argument("--verify-delivery", nargs=4, metavar=("MODEL", "MODEL_SHA", "MAP", "MAP_SHA"))
    args = parser.parse_args()
    try:
        result = replay(args.plan, args.plan_sha256)
        if args.verify_delivery:
            result["deliveredRoomCrosscheck"] = verify_delivered_rooms(result, *args.verify_delivery)
        print(json.dumps(result, ensure_ascii=True, allow_nan=False))
    except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError) as exc:
        print("DXF room replay rejected: " + str(exc), file=sys.stderr)
        return 1
    return 2  # Candidate-only result is never formal intake success.


if __name__ == "__main__":
    raise SystemExit(main())
