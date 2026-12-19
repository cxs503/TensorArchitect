"""Replay a pinned selection of raw DXF files through existing room evidence modules.

This is a candidate-only receiving entry, not a geometry author or approval.
Plan paths are relative to the plan directory. A separately supplied SHA256
pins the plan (including explicit source, unit, frame and native handle choices).
"""
import argparse
import hashlib
import importlib.util
import json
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
        receipts.append({"levelId": level, "sourceSHA256": expected_source,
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


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("plan", type=Path)
    parser.add_argument("plan_sha256")
    args = parser.parse_args()
    try:
        print(json.dumps(replay(args.plan, args.plan_sha256), ensure_ascii=True, allow_nan=False))
    except (OSError, ValueError, subprocess.SubprocessError) as exc:
        print("DXF room replay rejected: " + str(exc), file=sys.stderr)
        return 1
    return 2  # Candidate-only result is never formal intake success.


if __name__ == "__main__":
    raise SystemExit(main())
