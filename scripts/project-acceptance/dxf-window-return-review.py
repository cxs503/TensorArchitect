"""Bind selected six-segment window symbols to real DXF jambs, for review only."""
import argparse
import hashlib
import importlib.util
import json
import math
from pathlib import Path
import tempfile

import ezdxf

_spec = importlib.util.spec_from_file_location(
    "jambs", Path(__file__).with_name("dxf-jamb-room-review.py"))
jambs = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(jambs)
require, intake, walls = jambs.require, jambs.intake, jambs.walls
TOL = jambs.MATCH


def compare(doc, insert, returns, xy, unit):
    """Match two endcaps and four rails at thirds. Return directions are arbitrary."""
    b, d = insert.block(), insert.dxf
    jambs.visible(doc, insert)
    require(b is not None and len(b) == 6 and not b.block.dxf.flags & 28
            and b.block_record.dxf.units in (0, unit) and insert.mcount == 1
            and d.row_count == 1 and d.column_count == 1
            and not intake.unsupported_insert_clip(insert)
            and all(math.isfinite(v) and abs(v) > 1e-9 for v in (d.xscale, d.yscale))
            and math.isfinite(d.rotation) and abs(d.insert.z) < 1e-10
            and abs(b.block.dxf.base_point.z) < 1e-10, "Invalid window INSERT")
    require(len(returns) == 2 and returns[0] is not returns[1], "Two distinct returns required")
    sides = []
    for r in returns:
        require(r.dxftype() == "LINE", "Expected direct jamb LINE")
        jambs.visible(doc, r)
        sides.append([xy(r.dxf.start), xy(r.dxf.end)])
    a, c = sides
    if math.dist(a[0], c[1]) < math.dist(a[0], c[0]):
        c.reverse()
    mid = [[(p[0][i]+p[1][i])/2 for i in (0, 1)] for p in sides]
    width, depth = math.dist(*mid), math.dist(*a)
    require(depth > 12*TOL and width > depth and abs(depth-math.dist(*c)) <= TOL,
            "Expected equal nondegenerate returns on a wider opening")
    u = [(mid[1][i]-mid[0][i])/width for i in (0, 1)]
    v = [(a[1][i]-a[0][i]) for i in (0, 1)]
    require(abs(sum(x*y for x, y in zip(u, v))) <= TOL
            and math.dist(v, [c[1][i]-c[0][i] for i in (0, 1)]) <= TOL,
            "Skew or mismatched returns")
    target = [a, c] + [[[(p[0][i]*(3-j)+p[1][i]*j)/3 for i in (0, 1)]
                         for p in sides] for j in range(4)]
    matrix = insert.matrix44()
    used, peak = {}, 0.
    for child in b:
        jambs.visible(doc, child)
        if child.dxftype() == "LINE":
            points = [child.dxf.start, child.dxf.end]
        else:
            require(child.dxftype() == "LWPOLYLINE" and len(child) == 2 and not child.closed
                    and not child.dxf.const_width and not child.dxf.elevation
                    and not any(any(p) for p in child.get_points("seb")),
                    "Expected straight, unweighted two-point segments")
            points = list(child.vertices_in_wcs())
        require(all(abs(p.z) < 1e-10 for p in points), "Nonplanar child")
        x, y = [xy(matrix.transform(p)) for p in points]
        matches = []
        for index, (p, q) in enumerate(target):
            err = min(max(math.dist(x, p), math.dist(y, q)),
                      max(math.dist(x, q), math.dist(y, p)))
            if err <= TOL:
                matches.append((index, err))
        require(len(matches) == 1 and matches[0][0] not in used,
                "Unmatched or reused rail or endcap")
        index, err = matches[0]
        used[index] = child.dxf.handle
        peak = max(peak, err)
    return dict(childHandles=[used[i] for i in range(6)], centrelineM=mid,
                widthM=width, depthM=depth, maximumFitResidualM=peak)


def review(source, project, selection, digest, evidence=None):
    raw = walls.checked_bytes(selection, digest, 65536)
    s = json.loads(raw, object_pairs_hook=walls.unique)
    fields = ("sourceSHA256 projectSHA256 projectId revision levelId elevationM "
              "unitEvidenceSHA256 offsetM selectionReference windows").split()
    require(isinstance(s, dict) and set(s) == set(fields)
            and all(jambs.valid_text(s[k]) for k in ("projectId", "levelId", "selectionReference"))
            and type(s["revision"]) is int and type(s["elevationM"]) in (int, float)
            and math.isfinite(s["elevationM"]) and jambs.point(s["offsetM"])
            and isinstance(s["windows"], list) and 1 <= len(s["windows"]) <= 128,
            "Invalid selection")
    src = walls.checked_bytes(source, s["sourceSHA256"], intake.MAX_BYTES)
    model = json.loads(walls.checked_bytes(project, s["projectSHA256"], 32*1024**2),
                       object_pairs_hook=walls.unique)
    levels = [v for v in model["levels"] if v["id"] == s["levelId"]]
    require(model["id"] == s["projectId"] and model["units"] == "m"
            and model["revision"] == s["revision"] and len(levels) == 1
            and levels[0]["elevation"] == s["elevationM"], "Stale project or level")
    header = unit = intake.explicit_insunits(src)
    state = "explicit-header"
    if unit == 0:
        require(evidence, "Unitless source requires evidence")
        ev = intake.read_unit_evidence(evidence, s["unitEvidenceSHA256"], s["sourceSHA256"])
        unit, state, fr = ev["insunits"], ev["reviewState"], ev["coordinateFrame"]
        require(fr["frameId"] == s["levelId"] and fr["rotationDegrees"] == 0
                and fr["offsetMetres"] == s["offsetM"], "Frame mismatch")
    else:
        require(evidence is None and s["unitEvidenceSHA256"] is None, "Cannot override header")
    require(unit in intake.UNITS, "Unsupported units")
    scale = intake.UNITS[unit]
    with tempfile.TemporaryDirectory() as tmp:
        local = Path(tmp)/"frozen.dxf"
        local.write_bytes(src)
        doc = ezdxf.readfile(local, errors="strict")
    audit = doc.audit()
    require(not audit.errors and not audit.fixes and doc.header["$INSUNITS"] == header
            and len(doc.modelspace()) <= intake.MAX_RECORDS, "Source audit failed")
    entities = {e.dxf.handle: e for e in doc.modelspace()}
    used = set()

    def xy(p):
        result = [float(p[i])*scale+s["offsetM"][i] for i in (0, 1)]
        require(abs(p.z*scale) < 1e-10 and jambs.point(result), "Nonplanar or invalid coordinates")
        return result

    def take(h, kind):
        require(isinstance(h, str) and h not in used and h in entities
                and entities[h].dxftype() == kind, "Bad or reused handle")
        used.add(h)
        return entities[h]

    results = []
    for entry in s["windows"]:
        require(isinstance(entry, dict) and set(entry) == {"symbol", "jambs"}
                and isinstance(entry["jambs"], list) and len(entry["jambs"]) == 2,
                "Invalid window selection")
        ins = take(entry["symbol"], "INSERT")
        ends = [take(h, "LINE") for h in entry["jambs"]]
        geometry = compare(doc, ins, ends, xy, unit)
        results.append({**entry, **geometry})
    return dict(kind="window-return-review/1", selectionSHA256=hashlib.sha256(raw).hexdigest(),
                selection=s, unitStatus=state, effectiveInsunits=unit, records=results,
                scope="Selected plan geometry only. No wall, occupancy, height or product inference.",
                physicalOpeningVerified=False, engineeringApproved=False, quantityEligible=False,
                solverEligible=False, readyForConstruction=False)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for arg in ("source", "project", "selection"):
        parser.add_argument(arg, type=Path)
    parser.add_argument("digest")
    parser.add_argument("--evidence", type=Path)
    print(json.dumps(review(**vars(parser.parse_args())), allow_nan=False, indent=2))
