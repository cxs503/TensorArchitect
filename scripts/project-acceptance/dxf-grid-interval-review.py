"""Review explicit finite DXF axis intervals against independent dimension definitions."""
import argparse
import hashlib
import importlib.util
import json
import math
from pathlib import Path
import re
import tempfile

import ezdxf

spec = importlib.util.spec_from_file_location('linear_dimensions', Path(__file__).with_name('dxf-linear-dimensions.py'))
dims = importlib.util.module_from_spec(spec)
spec.loader.exec_module(dims)
TOL = 1e-8
ANGLE_TOL = 1e-10


def selection(path, expected):
    with Path(path).open('rb') as stream:
        raw = stream.read(65537)
    if not raw or len(raw) > 65536 or hashlib.sha256(raw).hexdigest() != expected:
        raise ValueError('Invalid selection digest or size')

    def unique(pairs):
        result = {}
        for key, value in pairs:
            if key in result:
                raise ValueError('Duplicate selection field')
            result[key] = value
        return result

    s = json.loads(raw.decode('utf-8'), object_pairs_hook=unique)
    if not isinstance(s, dict) or set(s) != {'sourceSHA256', 'selectionSource', 'intervals'}:
        raise ValueError('Invalid selection fields')
    if not isinstance(s['selectionSource'], str) or not s['selectionSource'].strip() or len(s['selectionSource']) > 2000:
        raise ValueError('Selection source required')
    if not isinstance(s['intervals'], list) or not 1 <= len(s['intervals']) <= 512:
        raise ValueError('Invalid interval count')
    used_dims, used_pairs = set(), set()
    for row in s['intervals']:
        if not isinstance(row, dict) or set(row) != {'axisHandles', 'dimensionHandles'}:
            raise ValueError('Invalid interval fields')
        a, b = row['axisHandles'], row['dimensionHandles']
        if not isinstance(a, list) or len(a) != 2 or not isinstance(b, list) or not 1 <= len(b) <= 2:
            raise ValueError('Exactly two axes and one or two dimensions required')
        if any(not isinstance(h, str) or not re.fullmatch('[0-9A-F]{1,32}', h) for h in a+b):
            raise ValueError('Invalid handles')
        pair = tuple(sorted(a))
        if len(set(a+b)) != len(a+b) or pair in used_pairs or used_dims.intersection(b):
            raise ValueError('Duplicate pair or dimension')
        used_pairs.add(pair)
        used_dims.update(b)
    return s


def sub(a, b):
    return (a[0]-b[0], a[1]-b[1])


def dot(a, b):
    return a[0]*b[0]+a[1]*b[1]


def unit(v):
    length = math.hypot(*v)
    if length <= TOL:
        raise ValueError('Degenerate axis')
    return (v[0]/length, v[1]/length), length


def axis_symbol_review(path, expected, source_sha, selection_sha, unit_sha, selected):
    """Bind explicit human semantic references without authenticating or extending geometry."""
    if not isinstance(expected, str) or not re.fullmatch('[0-9a-f]{64}', expected):
        raise ValueError('Independent axis review SHA256 required')
    with Path(path).open('rb') as stream:
        raw = stream.read(65537)
    if not raw or len(raw) > 65536 or hashlib.sha256(raw).hexdigest() != expected:
        raise ValueError('Axis review digest mismatch or size outside scope')

    def unique(pairs):
        result = {}
        for k, v in pairs:
            if k in result:
                raise ValueError('Duplicate axis review field')
            result[k] = v
        return result

    def reference(value):
        return isinstance(value, str) and bool(value.strip()) and len(value) <= 2000

    review = json.loads(raw.decode('utf-8'), object_pairs_hook=unique)
    if not isinstance(review, dict) or set(review) != {
        'sourceSHA256', 'selectionSHA256', 'unitEvidenceSHA256', 'reviewSource', 'axes'
    }:
        raise ValueError('Invalid axis review fields')
    if (review['sourceSHA256'], review['selectionSHA256'], review['unitEvidenceSHA256']) != (
        source_sha, selection_sha, unit_sha
    ):
        raise ValueError('Axis review source/selection/unit evidence mismatch')
    if not reference(review['reviewSource']) or not isinstance(review['axes'], list) or len(review['axes']) != len(selected):
        raise ValueError('Axis review must explicitly cover every selected axis')
    roles = {}
    for row in review['axes']:
        if not isinstance(row, dict) or set(row) != {'handle', 'role', 'reference'}:
            raise ValueError('Invalid axis role fields')
        h = row['handle']
        if not isinstance(h, str) or h not in selected or h in roles:
            raise ValueError('Unknown or duplicate axis review handle')
        if row['role'] not in ('finite-axis', 'symbol-stub') or not reference(row['reference']):
            raise ValueError('Explicit axis role and reference required')
        roles[h] = row
    return review, roles


def inspect(source, source_sha256, selection_path, selection_sha256,
            unit_evidence=None, evidence_sha256=None,
            axis_review_path=None, axis_review_sha256=None):
    s = selection(selection_path, selection_sha256)
    with Path(source).open('rb') as stream:
        raw = stream.read(dims.MAX_BYTES+1)
    digest = hashlib.sha256(raw).hexdigest()
    if not raw or len(raw) > dims.MAX_BYTES or digest != source_sha256 or digest != s['sourceSHA256']:
        raise ValueError('Source SHA256 mismatch or size outside scope')
    if (axis_review_path is None) != (axis_review_sha256 is None):
        raise ValueError('Axis review path and independent SHA256 required together')
    selected = {h for row in s['intervals'] for h in row['axisHandles']}
    review, roles = (None, {}) if axis_review_path is None else axis_symbol_review(
        axis_review_path, axis_review_sha256, digest, selection_sha256, evidence_sha256, selected)
    with tempfile.TemporaryDirectory() as tmp:
        frozen = Path(tmp)/'source.dxf'
        frozen.write_bytes(raw)
        report = dims.inspect(frozen, digest, unit_evidence, evidence_sha256)
        doc = ezdxf.readfile(frozen, errors='strict')
    audit = doc.audit()
    if audit.errors or audit.fixes or doc.header.get('$INSUNITS') != report['insunits']:
        raise ValueError('DXF audit or unit mismatch')
    lines = {e.dxf.handle: e for e in doc.modelspace() if e.dxftype() == 'LINE'}
    dimensions = {r['handle']: r for r in report['records']}

    def axis(handle):
        if handle not in lines:
            raise ValueError('Selected axis absent or unsupported')
        d = lines[handle].dxf
        layer = doc.layers.get(d.layer)
        if d.get('invisible', 0) or layer.is_off() or layer.is_frozen() or d.get('thickness', 0):
            raise ValueError('Hidden or thick axis')
        p, q = [[float(v)*report['metresPerUnit'] for v in d.get(k)] for k in ('start', 'end')]
        if any(not all(math.isfinite(v) and abs(v) <= 1e6 for v in x) or abs(x[2]) > 1e-10 for x in (p, q)):
            raise ValueError('Nonplanar or unbounded axis')
        u, length = unit(sub(q, p))
        return p, q, u, length

    def distance(point, segment):
        p, q, u, length = segment
        t = max(0., min(length, dot(sub(point, p), u)))
        return math.hypot(point[0]-p[0]-t*u[0], point[1]-p[1]-t*u[1])

    def station_excess(point, segment):
        p, q, u, length = segment
        station = dot(sub(point, p), u)
        return max(0., -station, station-length)

    rows = []
    for choice in s['intervals']:
        a, b = [axis(h) for h in choice['axisHandles']]
        u = a[2]
        n = (-u[1], u[0])
        parallel = abs(dot(n, b[2]))
        offsets = [dot(sub(p, a[0]), n) for p in b[:2]]
        span = abs(sum(offsets)/2)
        if parallel > ANGLE_TOL or abs(offsets[0]-offsets[1]) > TOL or span <= TOL:
            raise ValueError('Nonparallel or coincident axes')
        checks = []
        for handle in choice['dimensionHandles']:
            if handle not in dimensions:
                raise ValueError('Selected dimension absent or unsupported')
            d = dimensions[handle]
            p, q = d['definitionPointsMetres']
            forward = [distance(p, a), distance(q, b)]
            reverse = [distance(q, a), distance(p, b)]
            # Keep the original finite-segment acceptance, even for reviewed symbol stubs.
            errors = min((forward, reverse), key=max)
            assigned = (p, q) if errors is forward else (q, p)
            excess = [station_excess(assigned[0], a), station_excess(assigned[1], b)]
            t = math.radians(d['angleDegrees'])
            orthogonal = abs(dot(u, (math.cos(t), math.sin(t))))
            delta = abs(d['geometricLengthMetres']-span)
            station_error = abs(dot(sub(q, p), u))
            checks.append({'dimension': d, 'axisDistanceErrorsMetres': errors,
                           'finiteAxisStationExcessMetres': excess,
                           'orthogonalityResidual': orthogonal, 'spanDifferenceMetres': delta,
                           'definitionStationDifferenceMetres': station_error,
                           'geometryConsistent': max(errors) <= TOL and orthogonal <= ANGLE_TOL and delta <= TOL and station_error <= TOL})
        difference = abs(checks[0]['dimension']['geometricLengthMetres']-checks[1]['dimension']['geometricLengthMetres']) if len(checks) == 2 else None
        # Independent opposite-side evidence requires distinct longitudinal stations.
        station_gap = abs(dot(sub(checks[0]['dimension']['definitionPointsMetres'][0], checks[1]['dimension']['definitionPointsMetres'][0]), u)) if len(checks) == 2 else None
        rows.append({**choice, 'axisEndpointsMetres': [list(a[:2]), list(b[:2])],
                     'spanMetres': span, 'parallelResidual': parallel, 'checks': checks,
                     'twoDimensionDifferenceMetres': difference, 'dimensionStationGapMetres': station_gap,
                     'axisRoles': [roles.get(h) for h in choice['axisHandles']],
                     'symbolStubHandles': [h for h in choice['axisHandles'] if roles.get(h, {}).get('role') == 'symbol-stub'],
                     'modelAxisEligible': False,
                     'geometryConsistent': all(c['geometryConsistent'] for c in checks) and (difference is None or difference <= TOL and station_gap > TOL),
                     'reviewRequired': True})
    return {'sourceSHA256': digest, 'sourceBytes': len(raw), 'selectionSHA256': selection_sha256,
            'selectionSource': s['selectionSource'], 'insunits': report['insunits'], 'metresPerUnit': report['metresPerUnit'],
            'effectiveInsunits': report['effectiveInsunits'], 'unitEvidence': report['unitEvidence'],
            'unitEvidenceSHA256': report['unitEvidenceSHA256'], 'unitEvidenceState': report['unitEvidenceState'],
            'coordinateBasis': report['coordinateBasis'], 'axisSemanticReview': review,
            'axisReviewSHA256': axis_review_sha256,
            'axisReviewTrust': 'caller-supplied semantic references, not authenticated' if review is not None else None,
            'toleranceMetres': TOL, 'directionTolerance': ANGLE_TOL, 'records': rows,
            'unselectedLineHandles': sorted(set(lines)-{h for r in rows for h in r['axisHandles']}),
            'unselectedDimensionHandles': sorted(set(dimensions)-{h for r in rows for h in r['dimensionHandles']}),
            'dimensionOmissions': report['omissions'], 'allSelectedGeometryConsistent': all(r['geometryConsistent'] for r in rows),
            'scope': 'selected modelspace finite parallel axes and dimension definitions; explicit optional axis role references do not extend geometry; not model grid, displayed values or approval',
            'candidateOnly': True, 'intakeReady': False, 'engineeringApproved': False}


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('source', type=Path)
    p.add_argument('--source-sha256', required=True)
    p.add_argument('--selection', type=Path, required=True)
    p.add_argument('--selection-sha256', required=True)
    p.add_argument('--unit-evidence', type=Path)
    p.add_argument('--evidence-sha256')
    p.add_argument('--axis-review', type=Path)
    p.add_argument('--axis-review-sha256')
    a = p.parse_args()
    print(json.dumps(inspect(a.source, a.source_sha256, a.selection, a.selection_sha256,
                             a.unit_evidence, a.evidence_sha256, a.axis_review, a.axis_review_sha256),
                     allow_nan=False, indent=2))
    return 2


if __name__ == '__main__':
    raise SystemExit(main())
