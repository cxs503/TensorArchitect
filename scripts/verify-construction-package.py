#!/usr/bin/env python3
"""Read actual construction ZIP, IFC and DXF using independent native libraries.

The geometric oracle is the explicitly authored pixel reference and fixture
confirmations. No TensorArchitect JS geometry implementation is imported, and no
vision execution, professional engineering approval or statutory check is claimed.
"""
import argparse
import hashlib
import json
import math
import pathlib
import platform
import sys
import traceback
import zipfile
from datetime import datetime, timezone

import ezdxf
import ifcopenshell
import ifcopenshell.geom
import ifcopenshell.util.shape
import ifcopenshell.util.unit
import ifcopenshell.validate
import numpy as np
import shapely
from shapely.geometry import Polygon, box
from shapely.ops import unary_union

LENGTH_TOLERANCE = 1e-6
VOLUME_TOLERANCE = 1e-6
AREA_TOLERANCE = 1e-6
RELATIVE_TOLERANCE = 1e-7


def require(condition, message, **evidence):
    if not condition:
        raise AssertionError(message + (" | " + json.dumps(evidence, ensure_ascii=False) if evidence else ""))


def close(actual, expected, tolerance=LENGTH_TOLERANCE, label="numeric equality"):
    error = abs(actual - expected)
    require(math.isfinite(actual) and error <= max(tolerance, abs(expected) * RELATIVE_TOLERANCE),
            label, actual=actual, expected=expected, error=error, absoluteTolerance=tolerance)
    return error


def digest(filename):
    return hashlib.sha256(pathlib.Path(filename).read_bytes()).hexdigest()


def read_json(filename):
    return json.loads(pathlib.Path(filename).read_text(encoding="utf-8-sig"))


def oracle(candidate, confirmation):
    calibration = confirmation["calibration"]
    pixel_length = math.dist(calibration["start"], calibration["end"])
    require(pixel_length > 0 and calibration["confirmed"] is True, "explicit confirmed scale required")
    scale = calibration["metres"] / pixel_length
    walls = [wall for wall in candidate["walls"] if wall["selected"]]
    rooms = [room for room in candidate["spaces"] if room["selected"]]
    # Registration follows the documented sketch coordinate convention: x right,
    # y up, with a known 10 mm margin outside half the wall width.
    source_points = [point for wall in walls for point in (wall["start"], wall["end"])]
    source_points += [point for room in rooms for point in room["polygon"]]
    source_points += candidate["outline"]
    min_x = min(point[0] * scale for point in source_points)
    min_y = min(-point[1] * scale for point in source_points)
    thickness = confirmation["wallThickness"]
    padding = thickness / 2 + 0.01

    def point(pixel):
        return np.asarray([pixel[0] * scale - min_x + padding, -pixel[1] * scale - min_y + padding], dtype=float)

    expected_walls = []
    for index, wall in enumerate(walls):
        start, end = point(wall["start"]), point(wall["end"])
        length = float(np.linalg.norm(end - start))
        direction = (end - start) / length
        perpendicular = np.asarray([-direction[1], direction[0]])
        offset = perpendicular * thickness / 2
        footprint = Polygon([start + offset, end + offset, end - offset, start - offset])
        expected_walls.append({
            "id": "sketch-wall-" + str(index + 1), "sourceId": wall["id"], "start": start, "end": end,
            "length": length, "direction": direction, "perpendicular": perpendicular, "footprint": footprint,
        })
    outline = Polygon([point(pixel) for pixel in candidate["outline"]])
    require(outline.is_valid and not outline.is_empty, "reference outline must be a valid polygon")
    expected_rooms = [{
        "id": "sketch-room-" + str(index + 1), "name": room["name"],
        "footprint": Polygon([point(pixel) for pixel in room["polygon"]]),
    } for index, room in enumerate(rooms)]
    height = confirmation["levelHeight"] - confirmation["slabThickness"]
    return {
        "scale": scale, "walls": expected_walls, "rooms": expected_rooms, "outline": outline,
        "thickness": thickness, "height": height, "slabThickness": confirmation["slabThickness"],
        "rawPhysicalVolume": sum(wall["length"] * thickness * height for wall in expected_walls) + outline.area * confirmation["slabThickness"],
        "allocatedPhysicalVolume": unary_union([wall["footprint"] for wall in expected_walls]).area * height + outline.area * confirmation["slabThickness"],
    }


def check_package(directory, record):
    folder = directory / record["id"]
    package_path = directory / record["package"]
    require(digest(package_path) == record["packageSHA256"], "ZIP SHA-256 mismatch")
    require(package_path.stat().st_size == record["packageBytes"], "ZIP byte length mismatch")
    manifest = read_json(folder / "manifest.json")
    project = read_json(folder / "project.tensorarchitect-building.json")
    require(manifest["projectId"] == record["projectId"] == project["id"], "mixed project identities")
    require(manifest["projectRevision"] == record["projectRevision"] == project["revision"], "mixed project revisions")
    require(manifest["projectKey"] == record["projectKey"], "mixed project fingerprints")
    require(manifest["readyForConstruction"] is False and manifest["engineeringApproved"] is False,
            "software fixture cannot be marked ready or approved")
    require(manifest["regulatoryComplianceChecked"] is False, "must not claim statutory compliance")
    with zipfile.ZipFile(package_path) as archive:
        require(archive.testzip() is None, "ZIP CRC verification failed")
        names = archive.namelist()
        expected_names = [row["name"] for row in manifest["files"]] + ["manifest.json"]
        require(len(names) == len(set(names)) and set(names) == set(expected_names), "ZIP manifest file inventory mismatch")
        for row in manifest["files"]:
            content = archive.read(row["name"])
            require(hashlib.sha256(content).hexdigest() == row["sha256"], "file SHA mismatch", file=row["name"])
            require(len(content) == row["sizeBytes"], "file length mismatch", file=row["name"])
            require(row["projectRevision"] == project["revision"], "file revision mismatch", file=row["name"])
            require((folder / row["name"]).read_bytes() == content, "expanded file differs from actual ZIP", file=row["name"])
        require(archive.read("manifest.json") == (folder / "manifest.json").read_bytes(), "expanded manifest differs from ZIP")
    require(digest(folder / "project.tensorarchitect-building.json") == manifest["projectSHA256"], "project SHA mismatch")
    require(digest(folder / "construction-context.json") == manifest["contextSHA256"], "context SHA mismatch")
    return {"zipSHA256": record["packageSHA256"], "zipBytes": record["packageBytes"],
            "fileCount": len(expected_names), "allFileHashesAndRevisionsMatch": True, "crcErrors": 0}, project


def check_ifc(folder, reference):
    model = ifcopenshell.open(str(folder / "model.ifc"))
    logger = ifcopenshell.validate.json_logger()
    ifcopenshell.validate.validate(model, logger, express_rules=True)
    require(not logger.statements, "IFC schema validation failed", statements=logger.statements[:3])
    close(ifcopenshell.util.unit.calculate_unit_scale(model), 1.0, 1e-12, "IFC model length unit must be metres")
    settings = ifcopenshell.geom.settings()
    settings.set("use-world-coords", True)
    elements = {entity.Tag: entity for entity in model.by_type("IfcWall")}
    require(set(elements) == {wall["id"] for wall in reference["walls"]}, "IFC wall identities do not match reference")
    wall_checks = []
    for wall in reference["walls"]:
        entity = elements[wall["id"]]
        shape = ifcopenshell.geom.create_shape(settings, entity)
        vertices = np.asarray(shape.geometry.verts).reshape(-1, 3)
        local = vertices[:, :2] - wall["start"]
        along = local @ wall["direction"]
        across = local @ wall["perpendicular"]
        coordinate_error = max(
            close(float(along.min()), 0), close(float(along.max()), wall["length"]),
            close(float(across.min()), -reference["thickness"] / 2), close(float(across.max()), reference["thickness"] / 2),
            close(float(vertices[:, 2].min()), 0), close(float(vertices[:, 2].max()), reference["height"]))
        expected_volume = wall["length"] * reference["thickness"] * reference["height"]
        actual_volume = ifcopenshell.util.shape.get_volume(shape.geometry)
        volume_error = close(actual_volume, expected_volume, VOLUME_TOLERANCE, "IFC OCC wall volume")
        wall_checks.append({
            "objectId": wall["id"], "sourceWallId": wall["sourceId"], "sourceLengthMetres": wall["length"],
            "directionXY": wall["direction"].tolist(), "slanted": bool(abs(wall["direction"][0]) > 1e-8 and abs(wall["direction"][1]) > 1e-8),
            "occVolumeM3": actual_volume, "expectedVolumeM3": expected_volume,
            "volumeAbsoluteErrorM3": volume_error, "coordinateAbsoluteErrorMetres": coordinate_error,
        })
    slabs = model.by_type("IfcSlab")
    require(len(slabs) == 1 and slabs[0].Tag == "sketch-slab", "rectangular fallback or duplicate IFC slab")
    slab_shape = ifcopenshell.geom.create_shape(settings, slabs[0])
    slab_vertices = np.asarray(slab_shape.geometry.verts).reshape(-1, 3)
    close(float(slab_vertices[:, 2].min()), -reference["slabThickness"])
    close(float(slab_vertices[:, 2].max()), 0)
    triangles = np.asarray(slab_shape.geometry.faces).reshape(-1, 3)
    top_faces = [Polygon(slab_vertices[face, :2]) for face in triangles if np.all(np.abs(slab_vertices[face, 2]) < LENGTH_TOLERANCE)]
    require(top_faces, "OCC top slab triangulation missing")
    top_footprint = unary_union(top_faces)
    shape_error = top_footprint.symmetric_difference(reference["outline"]).area
    close(shape_error, 0, AREA_TOLERANCE, "IFC slab top footprint must preserve exact outline")
    slab_volume = ifcopenshell.util.shape.get_volume(slab_shape.geometry)
    volume_error = close(slab_volume, reference["outline"].area * reference["slabThickness"], VOLUME_TOLERANCE, "IFC OCC slab volume")
    spaces = model.by_type("IfcSpace")
    require(len(spaces) == len(reference["rooms"]), "IFC room count mismatch")
    space_checks = []
    for room in reference["rooms"]:
        matches = [space for space in spaces if space.Name == room["name"]]
        require(len(matches) == 1, "IFC reference space name mismatch", room=room["name"])
        room_shape = ifcopenshell.geom.create_shape(settings, matches[0])
        actual_volume = ifcopenshell.util.shape.get_volume(room_shape.geometry)
        error = close(actual_volume, room["footprint"].area * reference["height"], VOLUME_TOLERANCE, "IFC space volume")
        space_checks.append({"objectId": room["id"], "areaM2": room["footprint"].area, "occVolumeM3": actual_volume, "volumeAbsoluteErrorM3": error})
    bounding_area = box(*reference["outline"].bounds).area
    return {
        "ifcSHA256": digest(folder / "model.ifc"), "schema": model.schema, "schemaErrors": 0,
        "lengthUnitScaleToMetres": 1, "wallChecks": wall_checks,
        "slab": {"count": 1, "topAreaM2": top_footprint.area, "referenceAreaM2": reference["outline"].area,
                 "boundingRectangleAreaM2": bounding_area, "boundingRectangleExcessAreaM2": bounding_area - reference["outline"].area,
                 "referenceIsConcave": reference["outline"].convex_hull.area > reference["outline"].area + AREA_TOLERANCE,
                 "topFootprintSymmetricDifferenceM2": shape_error, "occVolumeM3": slab_volume, "volumeAbsoluteErrorM3": volume_error},
        "spaceChecks": space_checks,
    }


def metadata(entity):
    if not entity.has_xdata("TA_BIM"):
        return {}
    values = {}
    for tag in entity.get_xdata("TA_BIM"):
        if tag.code == 1000 and isinstance(tag.value, str) and "=" in tag.value:
            key, value = tag.value.split("=", 1)
            values[key] = value
    return values


def check_dxf(folder, project, reference):
    index = read_json(folder / "BIM-drawings-index.json")
    plan_sheets = [sheet for sheet in index["sheets"] if sheet["view"]["kind"] == "plan"]
    require(len(plan_sheets) == 1, "single fixture level must have one plan")
    plan_name = plan_sheets[0]["dxf"]
    plan = None
    sheet_checks = []
    for filename in sorted(folder.glob("*.dxf")):
        document = ezdxf.readfile(filename)
        auditor = document.audit()
        require(not auditor.errors, "DXF audit error", file=filename.name, errors=[str(error) for error in auditor.errors[:3]])
        require(document.header["$INSUNITS"] == 4, "DXF must explicitly use millimetres", file=filename.name)
        require(document.header["$MEASUREMENT"] == 1, "DXF must use metric measurement", file=filename.name)
        entities = list(document.modelspace())
        associated = [entity for entity in entities if metadata(entity)]
        require(associated, "DXF has no model object associations", file=filename.name)
        require(all(metadata(entity).get("projectId") == project["id"] for entity in associated), "DXF mixed project IDs", file=filename.name)
        sheet_checks.append({"file": filename.name, "sha256": digest(filename), "insunits": 4, "measurement": 1,
                             "auditErrors": 0, "auditFixes": len(auditor.fixes), "entityCount": len(entities),
                             "associatedEntityCount": len(associated)})
        if filename.name == plan_name:
            plan = document
    require(plan is not None, "indexed DXF plan file missing")
    require(len(sheet_checks) == len(index["sheets"]), "DXF count and drawing index disagree")
    wall_checks = []
    for wall in reference["walls"]:
        lines = [entity for entity in plan.modelspace() if entity.dxftype() == "LINE" and entity.dxf.layer == "TA_WALL" and metadata(entity).get("objectId") == wall["id"]]
        require(len(lines) >= 4, "plan lacks wall footprint lines", objectId=wall["id"], count=len(lines))
        points = np.asarray([[float(point.x) / 1000, float(point.y) / 1000] for entity in lines for point in (entity.dxf.start, entity.dxf.end)])
        local = points - wall["start"]
        along = local @ wall["direction"]
        across = local @ wall["perpendicular"]
        error = max(close(float(along.min()), 0), close(float(along.max()), wall["length"]),
                    close(float(across.min()), -reference["thickness"] / 2), close(float(across.max()), reference["thickness"] / 2))
        dimensions = [entity for entity in plan.modelspace() if entity.dxftype() == "TEXT" and metadata(entity).get("role") == "dimension-value" and metadata(entity).get("objectId") == wall["id"]]
        require(len(dimensions) == 1, "plan requires one associated centerline dimension per wall", objectId=wall["id"], count=len(dimensions))
        dimension = dimensions[0]
        close(float(metadata(dimension)["measurementMetres"]), wall["length"], 1e-8, "associated dimension exact metadata")
        displayed = float(dimension.dxf.text)
        require(abs(displayed - wall["length"] * 1000) <= 0.500001,
                "displayed dimension is not rounded source millimetres", objectId=wall["id"], displayed=displayed, expected=wall["length"] * 1000)
        wall_checks.append({"objectId": wall["id"], "lineCount": len(lines), "sourceLengthMetres": wall["length"],
                            "displayedDimensionMm": displayed, "coordinateAbsoluteErrorMetres": error})
    return {"planFile": plan_name, "sheetCount": len(sheet_checks), "sheets": sheet_checks, "wallChecks": wall_checks}


def check_quantities_and_budget(folder, reference):
    quantities = read_json(folder / "quantities.json")
    physical = [row for row in quantities["rows"] if row["physical"]]
    spaces = [row for row in quantities["rows"] if row["category"] == "space"]
    require(len(physical) == len(reference["walls"]) + 1, "duplicate or missing physical quantity rows")
    require(sum(row["category"] == "slab" for row in physical) == 1, "fallback slab was counted alongside authored slab")
    require(all(row["id"] != "slab-sketch-level" for row in quantities["rows"]), "suppressed rectangular planning slab is still present")
    require(len(spaces) == len(reference["rooms"]) and all(not row["physical"] for row in spaces), "spaces must be nonphysical quantity rows")
    raw_error = close(quantities["totals"]["netVolume"], reference["rawPhysicalVolume"], VOLUME_TOLERANCE, "physical volume must exclude rooms")
    room_area = sum(room["footprint"].area for room in reference["rooms"])
    close(quantities["totals"]["spaceArea"], room_area, AREA_TOLERANCE, "space area must be a separate total")
    measurement = read_json(folder / "measurement.json")
    require(measurement["totals"]["complete"] is True, "fixture allocation must be complete")
    require(measurement["rule"]["confirmed"] is True, "test allocation basis not confirmed")
    measured_spaces = [row for row in measurement["rows"] if row["id"].startswith("sketch-room-")]
    require(len(measured_spaces) == len(reference["rooms"]) and all(row["status"] == "excluded" and row["physical"] is False for row in measured_spaces), "spaces must be excluded from physical allocation")
    allocated_error = close(measurement["totals"]["measuredNetVolume"], reference["allocatedPhysicalVolume"], VOLUME_TOLERANCE,
                            "allocation must equal independent wall polygon union plus slab volume")
    close(measurement["totals"]["rawVolume"], reference["rawPhysicalVolume"], VOLUME_TOLERANCE, "allocation raw volume must exclude spaces")
    budget = read_json(folder / "budget.json")
    require(budget["status"] == "incomplete", "unquoted budget must be incomplete")
    require(budget["totalCost"] is None and budget["remaining"] is None, "missing budget must not become total zero")
    require(budget["knownCost"] == 0, "only the known subtotal may be zero")
    require(budget["rows"] and all(row["cost"] is None and row["unitRate"] is None for row in budget["rows"]), "unquoted row cost must remain null")
    require(any(row["code"] == "unit-rate-unknown" for row in budget["missing"]), "missing unit rate must be reported")
    review = read_json(folder / "construction-review.json")
    require(review["summary"]["budgetStatus"] == "incomplete" and review["summary"]["readyForConstruction"] is False,
            "incomplete reference must not be construction ready")
    require(review["summary"]["engineeringApproved"] is False and review["summary"]["regulatoryComplianceChecked"] is False,
            "geometry file readback must not claim engineering or statutory approval")
    return {
        "physicalRowCount": len(physical), "spaceRowCount": len(spaces), "physicalSlabCount": 1,
        "spaceAreaM2": room_area, "spaceRowsExcludedFromPhysicalVolume": True,
        "rawPhysicalVolumeM3": quantities["totals"]["netVolume"], "referenceRawPhysicalVolumeM3": reference["rawPhysicalVolume"],
        "rawPhysicalVolumeAbsoluteErrorM3": raw_error,
        "allocatedPhysicalVolumeM3": measurement["totals"]["measuredNetVolume"],
        "referenceUnionVolumeM3": reference["allocatedPhysicalVolume"], "allocatedVolumeAbsoluteErrorM3": allocated_error,
        "overlapDeductionM3": reference["rawPhysicalVolume"] - reference["allocatedPhysicalVolume"],
        "budgetStatus": budget["status"], "budgetTotalCost": budget["totalCost"], "knownSubtotal": budget["knownCost"],
        "allUnquotedRowsRemainNull": True, "readyForConstruction": False, "engineeringApproved": False,
    }


def verify_case(directory, repository, record):
    folder = directory / record["id"]
    candidate_path = directory / record["referenceCandidateFile"]
    confirmation_path = directory / record["confirmationFile"]
    require(digest(candidate_path) == record["referenceCandidateSHA256"], "reference candidate hash mismatch")
    require(digest(confirmation_path) == record["confirmationSHA256"], "confirmation hash mismatch")
    candidate, confirmation = read_json(candidate_path), read_json(confirmation_path)
    require(candidate["recognition"]["executed"] is False and record["visionExecuted"] is False,
            "reference fixtures must not be presented as actual vision responses")
    original = read_json(repository / record["sourceCandidate"])
    require(candidate["walls"] == original["walls"] and candidate["outline"] == original["outline"],
            "accounting variant must preserve source wall and slab geometry")
    require(digest(repository / record["sourceImage"]) == candidate["source"]["sha256"] == record["sourceImageSHA256"],
            "reference image binding mismatch")
    source_document = ezdxf.readfile(repository / record["sourceDXF"])
    require(source_document.header["$INSUNITS"] == 6, "source fixture DXF must use metres")
    reference = oracle(candidate, confirmation)
    close(reference["outline"].area, record["referenceOutlineAreaM2"], AREA_TOLERANCE, "source calibration outline area")
    package, project = check_package(directory, record)
    return {
        "id": record["id"], "status": "passed", "variant": record["variant"],
        "candidateProvenance": record["candidateProvenance"], "visionExecuted": False,
        "referenceMetresPerPixel": reference["scale"], "referenceOutlineAreaM2": reference["outline"].area,
        "package": package, "ifc": check_ifc(folder, reference),
        "dxf": check_dxf(folder, project, reference), "accounting": check_quantities_and_budget(folder, reference),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--directory", required=True)
    parser.add_argument("--repository", required=True)
    args = parser.parse_args()
    directory, repository = pathlib.Path(args.directory).resolve(), pathlib.Path(args.repository).resolve()
    generation = read_json(directory / "generation.json")
    source_checks = [{"path": name, "expectedSHA256": expected, "actualSHA256": digest(repository / name)}
                     for name, expected in generation["sourceHashes"].items()]
    mismatches = [check for check in source_checks if check["expectedSHA256"] != check["actualSHA256"]]
    report = {
        "format": "tensorarchitect-construction-independent-validation", "schemaVersion": 1,
        "status": "passed", "validatedAt": datetime.now(timezone.utc).isoformat(),
        "generationSHA256": digest(directory / "generation.json"), "visionExecuted": False,
        "method": "Explicit pixel/calibration oracle; native IfcOpenShell OCC and schema validation; ezdxf real DXF audit and coordinates; Shapely independent polygon union; zipfile CRC and hashlib SHA-256.",
        "versions": {"python": platform.python_version(), "ifcopenshell": ifcopenshell.version, "ezdxf": ezdxf.__version__,
                     "numpy": np.__version__, "shapely": shapely.__version__},
        "tolerance": {"absoluteLengthMetres": LENGTH_TOLERANCE, "absoluteAreaM2": AREA_TOLERANCE,
                      "absoluteVolumeM3": VOLUME_TOLERANCE, "relative": RELATIVE_TOLERANCE, "displayedDimensionMm": 0.500001},
        "sourceChecks": source_checks, "sourceHashMismatches": mismatches, "cases": [],
        "limitations": generation["limitations"] + [
            "This validates explicitly authored references; it does not measure vision recognition accuracy.",
            "DXF validation is native parser, unit, geometry and association readback; no commercial CAD user interface was exercised.",
            "The allocation rule is an explicit software-test convention, not a statutory measurement or pricing standard.",
            "Raw physical volume sums physical members and may include member intersections; allocated volume independently subtracts those intersections.",
        ],
    }
    if mismatches:
        report["status"] = "failed"
    for record in generation["cases"]:
        try:
            report["cases"].append(verify_case(directory, repository, record))
        except Exception as error:
            report["status"] = "failed"
            report["cases"].append({"id": record["id"], "status": "failed", "visionExecuted": False,
                                    "error": str(error), "traceback": traceback.format_exc()})
    passed = {case["id"]: case for case in report["cases"] if case["status"] == "passed"}
    if "l-plan" in passed and "l-plan-room" in passed:
        base, room = passed["l-plan"]["accounting"], passed["l-plan-room"]["accounting"]
        physical_unchanged = all(abs(base[key] - room[key]) <= VOLUME_TOLERANCE for key in
                                 ["rawPhysicalVolumeM3", "allocatedPhysicalVolumeM3", "physicalRowCount", "physicalSlabCount"])
        report["roomAccountingComparison"] = {"baseCase": "l-plan", "roomVariant": "l-plan-room",
                                             "physicalTotalsUnchanged": physical_unchanged,
                                             "spaceAreaAddedM2": room["spaceAreaM2"] - base["spaceAreaM2"]}
        if not physical_unchanged:
            report["status"] = "failed"
    changed_after = [name for name, expected in generation["sourceHashes"].items() if digest(repository / name) != expected]
    report["sourceUnchangedDuringReadback"] = not changed_after
    if changed_after:
        report["status"] = "failed"
        report["sourceChangedAfterReadback"] = changed_after
    report["summary"] = {
        "caseCount": len(report["cases"]), "passedCases": sum(case["status"] == "passed" for case in report["cases"]),
        "failedCases": sum(case["status"] == "failed" for case in report["cases"]), "sourceFilesBound": len(source_checks),
        "sourceHashMismatches": len(mismatches), "visionExecuted": False,
    }
    (directory / "independent-validation.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"status": report["status"], **report["summary"]}, ensure_ascii=False))
    for case in report["cases"]:
        if case["status"] == "failed":
            print(case["id"] + ": " + case["error"], file=sys.stderr)
    return 0 if report["status"] == "passed" else 1


if __name__ == "__main__":
    sys.exit(main())
