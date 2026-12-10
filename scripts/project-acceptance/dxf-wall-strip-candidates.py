"""Read explicitly selected, finite rectangular wall-strip candidates from DXF LINE pairs."""
import argparse
import hashlib
import importlib.util
import json
import math
from pathlib import Path
import re
import tempfile

import ezdxf

_spec = importlib.util.spec_from_file_location('linear_dimensions', Path(__file__).with_name('dxf-linear-dimensions.py'))
_units = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_units)
TOL = 1e-8


def checked_bytes(path, digest, limit):
    with Path(path).open('rb') as stream:
        raw = stream.read(limit + 1)
    if not raw or len(raw) > limit or hashlib.sha256(raw).hexdigest() != digest:
        raise ValueError('SHA256 mismatch or size outside scope')
    return raw


def unique(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError('Duplicate JSON field')
        result[key] = value
    return result


def selection_data(path, digest, source_sha):
    s = json.loads(checked_bytes(path, digest, 65536), object_pairs_hook=unique)
    if not isinstance(s, dict) or set(s) != {'sourceSHA256', 'selectionSource', 'pairs'} or s['sourceSHA256'] != source_sha:
        raise ValueError('Invalid selection or stale source')
    if not isinstance(s['selectionSource'], str) or not s['selectionSource'].strip() or len(s['selectionSource']) > 2000:
        raise ValueError('Explicit selection source required')
    if not isinstance(s['pairs'], list) or not 1 <= len(s['pairs']) <= 512:
        raise ValueError('Invalid pair count')
    seen = set()
    for pair in s['pairs']:
        if not isinstance(pair, list) or len(pair) != 2:
            raise ValueError('Each pair must contain two LINE handles')
        for h in pair:
            if not isinstance(h, str) or not re.fullmatch('[0-9A-F]{1,32}', h) or h in seen:
                raise ValueError('Invalid or reused LINE handle')
            seen.add(h)
    return s, seen


def endpoints(doc, entity, factor):
    if entity is None:
        raise ValueError('Selected modelspace LINE missing')
    d = entity.dxf
    layer = doc.layers.get(d.layer)
    if d.get('invisible', 0) or layer.is_off() or layer.is_frozen() or d.get('thickness', 0) != 0:
        raise ValueError('Hidden or thick selected LINE')
    points = [[float(v)*factor for v in d.get(k)] for k in ('start', 'end')]
    if any(not all(math.isfinite(v) and abs(v) <= 1e6 for v in p) or abs(p[2]) > 1e-10 for p in points):
        raise ValueError('Nonplanar or unbounded LINE')
    return points


def strip(a, b):
    p, q = a
    r, s = b
    dx, dy = q[0]-p[0], q[1]-p[1]
    length = math.hypot(dx, dy)
    if length <= TOL:
        raise ValueError('Degenerate first LINE')
    u = (dx/length, dy/length)
    n = (-u[1], u[0])
    def coord(point, axis):
        return (point[0]-p[0])*axis[0]+(point[1]-p[1])*axis[1]
    if coord(r, u) > coord(s, u):
        r, s = s, r
    x0, x1 = coord(r, u), coord(s, u)
    y0, y1 = coord(r, n), coord(s, n)
    residual = max(abs(x0), abs(x1-length), abs(y1-y0))
    width = (y0+y1)/2
    if residual > TOL or abs(width) <= TOL or y0*y1 <= 0 or math.dist(r, s) <= TOL:
        raise ValueError('LINE pair is not a nondegenerate rectangular strip')
    center = [[p[i]+(r[i]-p[i])/2 for i in range(3)], [q[i]+(s[i]-q[i])/2 for i in range(3)]]
    return {'sourceEndpointsMetres': [a, b], 'centerlineMetres': center,
            'edgeLengthMetres': length, 'endWidthsMetres': [abs(y0), abs(y1)],
            'nominalThicknessMetres': abs(width), 'nominalRectangleAreaM2': length*abs(width),
            'rectangularResidualMetres': residual, 'reviewRequired': True}


def inspect(source, source_sha, selection, selection_sha, unit_evidence=None, evidence_sha256=None):
    raw = checked_bytes(source, source_sha, _units.MAX_BYTES)
    chosen, seen = selection_data(selection, selection_sha, source_sha)
    if (unit_evidence is None) != (evidence_sha256 is None):
        raise ValueError('Unit evidence path and independent SHA256 required together')
    evidence = None
    if unit_evidence is None:
        declared_unit = unit = _units.header_unit(raw)
    else:
        spec = importlib.util.spec_from_file_location('dxf_planar_intake', Path(__file__).with_name('dxf-instance-intake.py'))
        planar = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(planar)
        declared_unit = planar.explicit_insunits(raw)
        if declared_unit != 0:
            raise ValueError('External unit evidence cannot override nonzero INSUNITS')
        evidence = planar.read_unit_evidence(unit_evidence, evidence_sha256, source_sha)
        unit = evidence['insunits']
    factor = _units.UNITS[unit]
    with tempfile.TemporaryDirectory() as tmp:
        frozen = Path(tmp) / 'source.dxf'
        frozen.write_bytes(raw)
        doc = ezdxf.readfile(frozen, errors='strict')
    audit = doc.audit()
    if audit.errors or audit.fixes or doc.header.get('$INSUNITS') != declared_unit:
        raise ValueError('DXF audit or unit mismatch')
    lines, omitted = {}, []
    for i, entity in enumerate(doc.modelspace(), 1):
        if i > _units.MAX_ENTITIES:
            raise ValueError('Modelspace entity limit exceeded')
        if entity.dxftype() == 'LINE':
            lines[entity.dxf.handle] = entity
        else:
            omitted.append({'handle': entity.dxf.handle, 'type': entity.dxftype()})
    rows = []
    for pair in chosen['pairs']:
        sides = [endpoints(doc, lines.get(h), factor) for h in pair]
        rows.append({'lineHandles': pair, 'lineLayers': [lines[h].dxf.layer for h in pair], **strip(*sides)})
    return {'sourceSHA256': source_sha, 'sourceBytes': len(raw), 'selectionSHA256': selection_sha,
            'selectionSource': chosen['selectionSource'], 'insunits': declared_unit, 'effectiveInsunits': unit,
            'unitEvidence': evidence, 'unitEvidenceSHA256': evidence_sha256,
            'unitEvidenceState': evidence['reviewState'] if evidence is not None else 'explicit-header',
            'unitEvidenceTrust': 'caller-supplied review reference, not authenticated' if evidence is not None else None,
            'coordinateBasis': 'source-local metric XY; evidence frame not applied', 'metresPerUnit': factor,
            'toleranceMetres': TOL, 'records': rows, 'unselectedLineHandles': sorted(set(lines)-seen),
            'omissions': omitted, 'candidateOnly': True, 'intakeReady': False, 'engineeringApproved': False,
            'scope': 'individual selected modelspace LINE pairs; no wall identity, joins, overlaps, height, material, openings or paper/block contents verified'}


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('source', type=Path)
    p.add_argument('--source-sha256', required=True)
    p.add_argument('--selection', type=Path, required=True)
    p.add_argument('--selection-sha256', required=True)
    p.add_argument('--unit-evidence', type=Path)
    p.add_argument('--evidence-sha256')
    a = p.parse_args()
    print(json.dumps(inspect(a.source, a.source_sha256, a.selection, a.selection_sha256, a.unit_evidence, a.evidence_sha256), allow_nan=False, indent=2))
    return 2


if __name__ == '__main__':
    raise SystemExit(main())
