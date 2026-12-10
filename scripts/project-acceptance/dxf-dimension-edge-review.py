"""Cross-check explicitly paired modelspace LINE and DIMENSION definition geometry."""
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
_dims = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_dims)
TOL = 1e-8


def read_selection(path, expected_sha):
    with Path(path).open('rb') as stream:
        raw = stream.read(65537)
    if not raw or len(raw) > 65536 or hashlib.sha256(raw).hexdigest() != expected_sha:
        raise ValueError('Selection SHA256 mismatch or size exceeded')

    def unique(pairs):
        out = {}
        for k, v in pairs:
            if k in out:
                raise ValueError('Duplicate selection field')
            out[k] = v
        return out

    s = json.loads(raw.decode('utf-8'), object_pairs_hook=unique)
    if not isinstance(s, dict) or set(s) != {'sourceSHA256', 'selectionSource', 'pairs'}:
        raise ValueError('Invalid selection fields')
    if not isinstance(s['selectionSource'], str) or not s['selectionSource'].strip() or len(s['selectionSource']) > 2000:
        raise ValueError('Explicit selection source required')
    if not isinstance(s['pairs'], list) or not 1 <= len(s['pairs']) <= 512:
        raise ValueError('Invalid selection pair count')
    seen = set()
    for pair in s['pairs']:
        if not isinstance(pair, dict) or set(pair) != {'lineHandle', 'dimensionHandle'} or any(
                not isinstance(h, str) or not re.fullmatch('[0-9A-F]{1,32}', h) for h in pair.values()):
            raise ValueError('Invalid modelspace handles')
        if pair['dimensionHandle'] in seen:
            raise ValueError('Repeated dimension selection')
        seen.add(pair['dimensionHandle'])
    return s


def inspect(source, source_sha256, selection, selection_sha256):
    s = read_selection(selection, selection_sha256)
    with Path(source).open('rb') as stream:
        raw = stream.read(_dims.MAX_BYTES + 1)
    digest = hashlib.sha256(raw).hexdigest()
    if not raw or len(raw) > _dims.MAX_BYTES or digest != source_sha256 or digest != s['sourceSHA256']:
        raise ValueError('Source SHA256 mismatch or size outside scope')
    # Freeze one byte sequence for both readers; never compare different source revisions.
    with tempfile.TemporaryDirectory() as tmp:
        frozen = Path(tmp) / 'source.dxf'
        frozen.write_bytes(raw)
        dimensions = _dims.inspect(frozen, digest)
        doc = ezdxf.readfile(frozen, errors='strict')
    audit = doc.audit()
    if audit.errors or audit.fixes or doc.header.get('$INSUNITS') != dimensions['insunits']:
        raise ValueError('DXF audit or unit mismatch')
    factor = dimensions['metresPerUnit']
    lines = {e.dxf.handle: e for e in doc.modelspace() if e.dxftype() == 'LINE'}
    dim_records = {r['handle']: r for r in dimensions['records']}
    rows = []
    for pair in s['pairs']:
        e = lines.get(pair['lineHandle'])
        dim = dim_records.get(pair['dimensionHandle'])
        if e is None or dim is None:
            raise ValueError('Selected LINE or DIMENSION absent or unsupported')
        d = e.dxf
        layer = doc.layers.get(d.layer)
        if d.get('invisible', 0) or layer.is_off() or layer.is_frozen() or d.get('thickness', 0) != 0:
            raise ValueError('Hidden or thick selected LINE')
        p, q = [[float(v)*factor for v in d.get(k)] for k in ('start', 'end')]
        if any(not all(math.isfinite(v) and abs(v) <= 1e6 for v in x) or abs(x[2]) > 1e-10 for x in (p, q)):
            raise ValueError('Nonplanar or unbounded selected LINE')
        length = math.dist(p, q)
        if length <= TOL:
            raise ValueError('Degenerate selected LINE')
        a, b = dim['definitionPointsMetres']
        forward = [math.dist(p, a), math.dist(q, b)]
        reverse = [math.dist(p, b), math.dist(q, a)]
        reversed_order = max(reverse) < max(forward)
        errors = reverse if reversed_order else forward
        if dim['kind'] == 'aligned':
            projected = length
        else:
            t = math.radians(dim['angleDegrees'])
            projected = abs((q[0]-p[0])*math.cos(t)+(q[1]-p[1])*math.sin(t))
        delta = abs(projected - dim['geometricLengthMetres'])
        matches = max(errors) <= TOL and delta <= TOL
        rows.append({**pair, 'lineLayer': d.layer, 'lineEndpointsMetres': [p, q],
                     'lineLengthMetres': length, 'dimension': dim, 'reversedEndpoints': reversed_order,
                     'endpointErrorsMetres': errors, 'lineMeasurementMetres': projected,
                     'measurementDifferenceMetres': delta, 'geometryConsistent': matches,
                     'reviewRequired': True})
    return {'sourceSHA256': digest, 'sourceBytes': len(raw), 'selectionSHA256': selection_sha256,
            'selectionSource': s['selectionSource'], 'insunits': dimensions['insunits'],
            'metresPerUnit': factor, 'toleranceMetres': TOL, 'records': rows,
            'unselectedLineHandles': sorted(set(lines)-{p['lineHandle'] for p in s['pairs']}),
            'unselectedDimensionHandles': sorted(set(dim_records)-{p['dimensionHandle'] for p in s['pairs']}),
            'dimensionOmissions': dimensions['omissions'], 'allSelectedGeometryConsistent': all(r['geometryConsistent'] for r in rows),
            'scope': 'explicit modelspace LINE/linear DIMENSION pairs; no displayed values, association, full boundary or BIM semantics verified',
            'candidateOnly': True, 'intakeReady': False, 'engineeringApproved': False}


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('source', type=Path)
    p.add_argument('--source-sha256', required=True)
    p.add_argument('--selection', type=Path, required=True)
    p.add_argument('--selection-sha256', required=True)
    a = p.parse_args()
    print(json.dumps(inspect(a.source, a.source_sha256, a.selection, a.selection_sha256), allow_nan=False, indent=2))
    return 2


if __name__ == '__main__':
    raise SystemExit(main())
