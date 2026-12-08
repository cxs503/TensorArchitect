#!/usr/bin/env python3
"""Independently inspect an engineering CLI delivery, without modifying it.

Usage: python scripts/validate-engineering-delivery.py --directory OUTPUT_DIRECTORY --report REPORT.json
Numerical fixture oracles run only for the exact public synthetic workspace.
This checks file integrity and limited numerical evidence, not engineering approval.
"""
import argparse
from collections import Counter
from collections.abc import Mapping
from datetime import datetime, timezone
import hashlib
import json
import math
from numbers import Real
from pathlib import Path
import platform
import re
import sys
import zipfile

import ezdxf
from ezdxf.lldxf.tagwriter import TagCollector
from ezdxf.math import Vec2, Vec3
import ifcopenshell

REPO = Path(__file__).resolve().parent.parent
MAX_BYTES = 128 * 1024 * 1024
FLAGS = ("engineeringApproved", "regulatoryComplianceChecked", "readyForConstruction")


def require(condition, message):
    if not condition:
        raise ValueError(message)


def sha(path):
    with Path(path).open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def finite(value):
    if isinstance(value, Real) and not isinstance(value, bool):
        require(math.isfinite(value), "Non-finite numeric value")
    elif isinstance(value, Mapping):
        for child in value.values():
            finite(child)
    elif isinstance(value, (tuple, list, Vec2, Vec3)):
        for child in value:
            finite(child)


def pairs(items):
    result = {}
    for key, value in items:
        require(key not in result, "Duplicate JSON object key")
        result[key] = value
    return result


def read_json(path):
    require(Path(path).stat().st_size <= MAX_BYTES, "JSON file too large")
    def reject_constant(value):
        raise ValueError("Non-finite JSON constant")
    value = json.loads(Path(path).read_text(encoding="utf-8-sig"),
                       parse_constant=reject_constant, object_pairs_hook=pairs)
    finite(value)
    return value


def relative_path(root, name):
    require(isinstance(name, str) and bool(name), "Missing manifest file name")
    require(not name.startswith("/") and not re.search(r'[\\\x00-\x1f\x7f:*?"<>|]', name),
            "Unsafe manifest path")
    parts = name.split("/")
    require(all(part and part not in (".", "..") and not part.endswith((".", " "))
                and not re.match(r"^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)", part, re.I)
                for part in parts), "Unsafe manifest path component")
    current = root
    for part in parts:
        current = current / part
        require(not current.is_symlink(), "Symlinks are not delivery files")
    require(current.resolve().is_relative_to(root.resolve()), "Path escapes delivery")
    require(current.is_file(), "Missing delivery file: " + name)
    return current


def no_approval(value):
    if isinstance(value, dict):
        for key, child in value.items():
            if key in FLAGS:
                require(child is False, "Delivery must not claim " + key)
            no_approval(child)
    elif isinstance(value, list):
        for child in value:
            no_approval(child)


def inspect_dxf(path, name):
    before = sha(path)
    document = ezdxf.readfile(path)
    live = 0
    # Scan before audit can change decoded entities. Entitydb includes nested
    # ATTRIB/ATTDEF and block definitions. Exported tags additionally cover
    # polyline vertices and numerical values stored outside the DXF namespace.
    for entity in document.entitydb.values():
        if not entity.is_alive:
            continue
        live += 1
        finite(entity.dxf.all_existing_dxf_attribs())
        for tag in TagCollector.dxftags(entity, dxfversion=document.dxfversion):
            finite(tag.value)
    counts = Counter(entity.dxftype() for entity in document.modelspace())
    require(sum(counts.values()) > 0, "Empty DXF modelspace: " + name)
    require(document.header.get("$INSUNITS") == 4, "DXF must declare millimetres: " + name)
    audit = document.audit()
    require(not audit.errors and not audit.fixes, "DXF requires audit correction: " + name)
    require(sha(path) == before, "DXF source changed during inspection")
    return {"file": name, "sha256": before, "version": document.dxfversion,
            "insunits": 4, "modelspaceEntityCount": sum(counts.values()),
            "entityClasses": dict(sorted(counts.items())), "scannedLiveEntityCount": live,
            "nonFiniteNumericValues": 0, "auditErrors": 0, "auditFixes": 0,
            "sourceUnchanged": True}


def inspect_ifc(path, name):
    before = sha(path)
    model = ifcopenshell.open(str(path))
    classes = Counter()
    for entity in model:
        classes[entity.is_a()] += 1
        for value in entity:
            # Entity references are scanned separately by the outer iteration;
            # typed scalar wrappers have no persistent STEP entity id.
            if isinstance(value, ifcopenshell.entity_instance):
                if value.id() == 0 and hasattr(value, "wrappedValue"):
                    finite(value.wrappedValue)
            else:
                finite(value)
    elements = model.by_type("IfcElement")
    physical = [entity for entity in elements
                if not entity.is_a("IfcFeatureElement") and not entity.is_a("IfcVirtualElement")]
    represented = [entity for entity in physical if entity.Representation
                   and any(rep.Items for rep in entity.Representation.Representations)]
    require(physical and represented, "IFC has no represented physical elements")
    require(sha(path) == before, "IFC source changed during inspection")
    return {"file": name, "sha256": before, "schema": model.schema,
            "entityClasses": dict(sorted(classes.items())), "ifcElementCount": len(elements),
            "physicalElementCountIncludingAssemblies": len(physical),
            "representedPhysicalElementCount": len(represented),
            "physicalElementClasses": dict(sorted(Counter(e.is_a() for e in physical).items())),
            "notAnnotationOnly": True, "nonFiniteNumericValues": 0, "sourceUnchanged": True,
            "scope": "Parsed IFC attributes and physical representations; no full geometric or statutory validation"}


def close(actual, expected, name, unit):
    require(isinstance(actual, (float, int)) and not isinstance(actual, bool)
            and math.isfinite(actual) and math.isclose(actual, expected, rel_tol=1e-10, abs_tol=1e-12),
            "Synthetic numerical mismatch: " + name)
    return {"check": name, "actual": actual, "expected": expected, "unit": unit, "passed": True}


def check_calculations(root, workspace, report, names, synthetic):
    expected_tools = {"structure.frame3d.combinations", "energy.operational.calculate", "energy.operational.compare"}
    jobs = report["jobs"]
    if synthetic:
        require(len(jobs) == 3 and {job["toolId"] for job in jobs} == expected_tools,
                "Expected three distinct synthetic calculation tasks")
    require(len(jobs) > 0 and report["summary"]["jobCount"] == len(jobs)
            and report["summary"]["calculatedCount"] == len(jobs),
            "Calculation summary does not match tasks")
    for key in ("failedCount", "staleCount", "numericFailed", "numericBlocked"):
        require(report["summary"][key] == 0, "Calculation summary contains unresolved results")
    requests = {job["id"]: job for job in workspace["design"]["jobs"]}
    require(len(requests) == len(jobs), "Repeated or missing calculation input ids")
    books, results = [], {}
    for job in jobs:
        require(job["id"] in requests and job["status"] == "calculated" and isinstance(job["result"], dict),
                "Calculation task has no executed result")
        if synthetic:
            require(job["association"]["status"] == "independent"
                    and job["association"]["geometryEquivalenceVerified"] is False,
                    "Synthetic calculation must remain independent of BIM design")
        directory = "calculations/" + job["id"] + "/"
        required = ["input.json", "result.json"]
        if job["toolId"] in expected_tools:
            required.append("calculation-book.html")
        require(all(directory + filename in names for filename in required),
                "Missing task input, result or calculation book")
        require(read_json(relative_path(root, directory + "input.json")) == requests[job["id"]],
                "Calculation input differs from workspace")
        require(read_json(relative_path(root, directory + "result.json")) == job,
                "Calculation result differs from engineering report")
        if "calculation-book.html" in required:
            book = relative_path(root, directory + "calculation-book.html")
            require(book.stat().st_size > 200 and "<!doctype html" in book.read_text(encoding="utf-8").lower(),
                    "Invalid calculation book")
            books.append({"file": directory + "calculation-book.html", "sha256": sha(book)})
        results[job["toolId"]] = job["result"]

    if not synthetic:
        return {"taskCount": len(jobs), "calculationBookCount": len(books), "books": books,
                "independentSyntheticChecks": [], "scope": "Input/result/book consistency only; numerical fixture oracles do not apply"}

    # These constants are independent analytical/arithmetic oracles, and apply
    # only after the entire workspace equals the explicitly synthetic fixture.
    frame = results["structure.frame3d.combinations"]
    require(frame["converged"] is True and len(frame["loadCases"]) == 2 and len(frame["combinations"]) == 2,
            "Structural fixture was not solved")
    uz = lambda result: next(node for node in result["nodes"] if node["id"] == "B")["displacement"][2]
    expected_p = 3000 * 4 ** 3 / (3 * 200e9 * 2e-5) - 500 * 4 ** 2 / (2 * 200e9 * 2e-5)
    expected_g = -7850 * 0.02 * 9.81 * 4 ** 4 / (8 * 200e9 * 2e-5)
    checks = [close(uz(frame["loadCases"][0]), expected_p, "P: cantilever tip uz", "m"),
              close(uz(frame["loadCases"][1]), expected_g, "G: self-weight cantilever tip uz", "m"),
              close(uz(frame["combinations"][0]), 1.2 * expected_g + 1.5 * expected_p, "C1 = 1.2G + 1.5P: tip uz", "m"),
              close(uz(frame["combinations"][1]), expected_g - expected_p, "C2 = G - P: tip uz", "m")]
    for case in frame["loadCases"] + frame["combinations"]:
        require(case["converged"] is True, "Structural case did not converge")
        for field in ("relativeForce", "relativeMoment", "relativeGlobalForce", "relativeGlobalMoment"):
            require(case["residuals"][field] <= 1e-8, "Structural numerical residual too large")
    energy = results["energy.operational.calculate"]
    require(energy["status"] == "calculated" and energy["coverage"]["periodStatus"] == "partial-period"
            and energy["coverage"]["annualized"] is False, "Three-hour fixture must not claim annual energy")
    totals = energy["results"]["totals"]
    # Hour 1: 8/4 + 1.5 = 3.5; hours 2-3: 12/3 + 1.5 = 5.5.
    for field, expected, unit in [("electricDemandKWh", 14.5, "kWh"), ("gridImportKWh", 3.5, "kWh"),
                                  ("pvAvailableKWh", 16, "kWh"), ("pvSelfUseKWh", 11, "kWh"),
                                  ("pvExportKWh", 2, "kWh"), ("pvCurtailedKWh", 3, "kWh"),
                                  ("operationalKgCO2e", 1.75, "kgCO2e")]:
        checks.append(close(totals[field], expected, field, unit))
    checks.append(close(energy["coverage"]["suppliedHours"], 3, "Explicit time coverage", "h"))
    comparison = results["energy.operational.compare"]
    require(comparison["status"] == "compared", "Energy comparison was not executed")
    carbon = comparison["metrics"]["operationalKgCO2e"]
    checks += [close(carbon["baseline"], 10.25, "Baseline operational carbon", "kgCO2e"),
               close(carbon["design"], 1.75, "Design operational carbon", "kgCO2e"),
               close(carbon["reductionFraction"], (10.25 - 1.75) / 10.25, "Fixed-demand carbon reduction fraction", "1")]
    return {"taskCount": 3, "calculationBookCount": len(books), "books": books,
            "independentSyntheticChecks": checks,
            "scope": "Stored outputs checked against original inputs and independent fixture arithmetic; not an external structural solver replay"}


def source_hashes():
    pending = [REPO / "scripts/export-engineering-delivery.mjs"]
    files = set()
    while pending:
        path = pending.pop().resolve()
        if path in files:
            continue
        require(path.is_relative_to(REPO) and path.is_file(), "Missing local implementation dependency")
        files.add(path)
        for relative in re.findall(r"(?:from\s*|import\s*\()\s*['\"](\.[^'\"]+)['\"]", path.read_text(encoding="utf-8")):
            dependency = (path.parent / relative).resolve()
            if dependency.suffix in (".js", ".mjs"):
                pending.append(dependency)
    files.update([Path(__file__).resolve(), REPO / "examples/engineering-workspace.json", REPO / "package.json"])
    return [{"file": path.relative_to(REPO).as_posix(), "sha256": sha(path)} for path in sorted(files)]


def validate(root):
    sources = source_hashes()
    require(root.is_dir() and not root.is_symlink(), "Expected CLI output directory")
    manifest_path = relative_path(root, "manifest.json")
    manifest = read_json(manifest_path)
    require(manifest.get("format") == "tensorarchitect-engineering-delivery" and manifest.get("schemaVersion") == 1,
            "Unsupported engineering manifest")
    for key in ("engineeringApproved", "readyForConstruction"):
        require(manifest.get(key) is False, "Manifest must explicitly retain approval false")
    records = manifest["files"]
    require(isinstance(records, list) and 0 < len(records) <= 10000, "Invalid manifest file inventory")
    names = [row["name"] for row in records]
    require(len({name.casefold() for name in names}) == len(names), "Duplicate manifest file names")
    require("manifest.json" not in names and "engineering-delivery.zip" not in names, "Reserved manifest path")
    total_bytes = 0
    files, json_files = [], {}
    for row in records:
        path = relative_path(root, row["name"])
        require(type(row["bytes"]) is int and 0 <= row["bytes"] <= MAX_BYTES, "Invalid manifest byte count")
        total_bytes += row["bytes"]
        require(total_bytes <= MAX_BYTES, "Manifest package exceeds size bound")
        require(path.stat().st_size == row["bytes"] and sha(path) == row["sha256"], "File bytes or SHA256 mismatch: " + row["name"])
        files.append({"file": row["name"], "bytes": row["bytes"], "sha256": row["sha256"]})
        if path.suffix.lower() == ".json":
            json_files[row["name"]] = read_json(path)
            no_approval(json_files[row["name"]])
    actual = set()
    for path in root.rglob("*"):
        require(not path.is_symlink(), "Symlinks are not accepted in deliveries")
        if path.is_file():
            actual.add(path.relative_to(root).as_posix())
    require(actual == set(names) | {"manifest.json", "engineering-delivery.zip"}, "Directory differs from manifest inventory")
    archive_path = relative_path(root, "engineering-delivery.zip")
    with zipfile.ZipFile(archive_path) as archive:
        entries = archive.infolist()
        require(len(entries) == len(names) + 1 and {entry.filename for entry in entries} == set(names) | {"manifest.json"},
                "ZIP file inventory differs from manifest")
        require(sum(entry.file_size for entry in entries) <= MAX_BYTES + manifest_path.stat().st_size,
                "ZIP uncompressed size exceeds bound")
        for entry in entries:
            path = relative_path(root, entry.filename)
            require(entry.file_size == path.stat().st_size, "ZIP entry byte count mismatch")
            require(hashlib.sha256(archive.read(entry)).hexdigest() == sha(path), "ZIP content differs from directory")

    workspace = json_files["engineering-workspace.json"]
    # Fixed numeric values and three-task expectations apply only to this exact
    # explicitly synthetic fixture; arbitrary projects retain their own counts.
    synthetic = workspace == read_json(REPO / "examples/engineering-workspace.json")
    report = json_files["engineering-report.json"]
    require(report.get("format") == "tensorarchitect-engineering-execution", "Invalid engineering report")
    for key in FLAGS:
        require(report.get(key) is False, "Engineering report must explicitly retain " + key + " false")
    require(manifest["workspaceSHA256"] == report["workspaceSHA256"] == sha(root / "engineering-workspace.json"),
            "Workspace source hash mismatch")
    dxf_files = [name for name in names if name.lower().endswith(".dxf")]
    ifc_files = [name for name in names if name.lower().endswith(".ifc")]
    require(dxf_files and ifc_files, "Missing actual DXF or IFC files")
    dxfs = [inspect_dxf(relative_path(root, name), name) for name in dxf_files]
    ifcs = [inspect_ifc(relative_path(root, name), name) for name in ifc_files]
    calculations = check_calculations(root, workspace, report, set(names), synthetic)
    require(source_hashes() == sources, "Validator or implementation source changed during inspection; rerun required")
    for row in files:
        require(sha(relative_path(root, row["file"])) == row["sha256"], "Delivery changed during inspection")
    return {"format": "tensorarchitect-engineering-delivery-validation", "schemaVersion": 1,
            "validatedAt": datetime.now(timezone.utc).isoformat(), "status": "passed",
            "scope": "File integrity, independent CAD/BIM parsing; numerical oracles apply only to the exact synthetic fixture",
            "synthetic": synthetic, "engineeringApproved": False, "regulatoryComplianceChecked": False,
            "readyForConstruction": False,
            "runtime": {"python": platform.python_version(), "ezdxf": ezdxf.__version__, "ifcopenshell": ifcopenshell.version},
            "summary": {"manifestFileCount": len(records), "expandedFileCountIncludingManifest": len(records) + 1,
                        "dxfCount": len(dxfs), "dxfModelspaceEntityCount": sum(item["modelspaceEntityCount"] for item in dxfs),
                        "ifcCount": len(ifcs), "calculatedTaskCount": calculations["taskCount"],
                        "missingDeliverableCount": report["summary"]["missingDeliverableCount"]},
            "manifestSHA256": sha(manifest_path), "workspaceSHA256": manifest["workspaceSHA256"],
            "zip": {"sha256": sha(archive_path), "bytes": archive_path.stat().st_size, "allEntriesMatchExpandedFiles": True},
            "files": files, "dxfs": dxfs, "ifcs": ifcs, "calculations": calculations,
            "sourceHashes": sources, "sourceFilesUnchangedDuringValidation": True,
            "nativeDWG": {"status": "not-run-in-this-validator", "scope": "No native conversion or CAD application acceptance is implied"},
            "limitations": ["Synthetic fixture calculations are independent of the BIM; they do not constitute project-specific design.",
                            "DXF/IFC parsing and synthetic checks do not establish complete drawings, current-code compliance or engineering approval.",
                            "IFC physical representation presence is checked; no complete geometry equivalence or professional CAD visual review was performed."]}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--directory", type=Path, required=True)
    parser.add_argument("--report", dest="output", type=Path, help="Validation JSON outside the input delivery directory")
    args = parser.parse_args()
    root = args.directory.absolute()
    if args.output:
        require(not args.output.is_symlink() and not args.output.resolve().is_relative_to(root.resolve()),
                "Validation output must be outside the delivery and must not be a symlink")
    try:
        result = validate(root)
        code = 0
    except Exception as error:
        result = {"format": "tensorarchitect-engineering-delivery-validation", "schemaVersion": 1,
                  "status": "failed", "error": str(error), "engineeringApproved": False,
                  "regulatoryComplianceChecked": False, "readyForConstruction": False}
        code = 2
    text = json.dumps(result, ensure_ascii=False, indent=2, allow_nan=False) + "\n"
    if args.output:
        args.output.write_text(text, encoding="utf-8")
    print(json.dumps({"status": result["status"], "summary": result.get("summary"),
                      "zip": result.get("zip"), "error": result.get("error")}, ensure_ascii=False))
    return code


if __name__ == "__main__":
    sys.exit(main())
