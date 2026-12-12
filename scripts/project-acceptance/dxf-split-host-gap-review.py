"""Review explicitly selected gaps between two finite, collinear DXF wall strips."""
import argparse
import importlib.util
import json
import math
from pathlib import Path
import tempfile

import ezdxf

spec = importlib.util.spec_from_file_location('junctions', Path(__file__).with_name('dxf-wall-junction-review.py'))
junctions = importlib.util.module_from_spec(spec)
spec.loader.exec_module(junctions)
walls = junctions._wall
TOL = walls.TOL


def dot(a, b):
    return math.fsum(x*y for x, y in zip(a, b))


def sub(a, b):
    return [x-y for x, y in zip(a, b)]


def end_face(row, jamb):
    """Match the actual end vertices, not an infinite projected wall."""
    p, q = row['centerlineMetres']
    a, b = row['sourceEndpointsMetres']
    if math.dist(*jamb) <= TOL:
        raise ValueError('Degenerate end edge')
    length = math.dist(p, q)
    axis = [v/length for v in sub(q, p)]
    # Orient second source side along the first, independently of LINE direction.
    if dot(sub(b[1], b[0]), axis) < 0:
        b = b[::-1]
    matches = []
    for i, (x, y) in enumerate(zip(a, b)):
        error = min(max(math.dist(jamb[0], x), math.dist(jamb[1], y)),
                    max(math.dist(jamb[1], x), math.dist(jamb[0], y)))
        if error <= TOL:
            matches.append((i, error))
    if len(matches) != 1:
        raise ValueError('End edge does not uniquely match both actual host side endpoints')
    i, error = matches[0]
    return row['centerlineMetres'][i], row['centerlineMetres'][1-i], i, error


def gap_geometry(first, second, jambs):
    p, far_p, i, e1 = end_face(first, jambs[0])
    q, far_q, j, e2 = end_face(second, jambs[1])
    length = math.dist(p, far_p)
    u = [v/length for v in sub(p, far_p)]
    n = [-u[1], u[0], 0]
    width = dot(sub(q, p), u)
    w1, w2 = first['nominalThicknessMetres'], second['nominalThicknessMetres']
    residual = max(abs(dot(sub(q, p), n)), abs(dot(sub(far_q, p), n)), abs(w1-w2), e1, e2)
    if width <= TOL or dot(sub(far_q, q), u) <= TOL or residual > TOL:
        raise ValueError('Hosts must face a positive collinear equal-thickness gap')
    # Nominal gap along the first wall axis; keep both actual end edges separately.
    end = [x+width*v for x, v in zip(p, u)]
    def offset(point, sign):
        return [x+sign*w1*v/2 for x, v in zip(point, n)]
    a, b = [offset(x, -1) for x in (p, end)], [offset(x, 1) for x in (p, end)]
    return {'hostEndIndices': [i, j], 'actualCenterlineEndpointsMetres': [p, q],
            'planWidthMetres': width, 'nominalThicknessMetres': w1,
            'nominalPlanStripAreaM2': width*w1, 'nominalGapCornersMetres': [a[0], a[1], b[1], b[0]],
            'maximumFitResidualMetres': residual, 'endEdgeEndpointsMetres': jambs}, {
                'sourceEndpointsMetres': [a, b], 'nominalThicknessMetres': w1, 'lineHandles': []}


def inspect(source, source_sha, wall_selection, wall_sha, gap_selection, gap_sha,
            unit_evidence=None, evidence_sha256=None):
    report = walls.inspect(source, source_sha, wall_selection, wall_sha, unit_evidence, evidence_sha256)
    selected = json.loads(walls.checked_bytes(gap_selection, gap_sha, 65536), object_pairs_hook=walls.unique)
    if not isinstance(selected, dict) or set(selected) != {'sourceSHA256', 'wallSelectionSHA256', 'selectionSource', 'gaps'} or selected['sourceSHA256'] != source_sha or selected['wallSelectionSHA256'] != wall_sha:
        raise ValueError('Invalid or stale gap selection')
    if not isinstance(selected['selectionSource'], str) or not selected['selectionSource'].strip() or len(selected['selectionSource']) > 2000:
        raise ValueError('Explicit selection source required')
    if not isinstance(selected['gaps'], list) or not 1 <= len(selected['gaps']) <= 128:
        raise ValueError('Invalid gap count')
    hosts = {frozenset(w['lineHandles']): w for w in report['records']}
    if not 2 <= len(hosts) <= 128:
        raise ValueError('Review requires 2 to 128 selected hosts')
    used = set().union(*hosts)
    raw = walls.checked_bytes(source, source_sha, walls._units.MAX_BYTES)
    with tempfile.TemporaryDirectory() as tmp:
        frozen = Path(tmp)/'source.dxf'
        frozen.write_bytes(raw)
        doc = ezdxf.readfile(frozen, errors='strict')
    audit = doc.audit()
    if audit.errors or audit.fixes or doc.header.get('$INSUNITS') != report['insunits']:
        raise ValueError('DXF audit or unit mismatch')
    lines = {e.dxf.handle: e for e in doc.modelspace() if e.dxftype() == 'LINE'}
    records, footprints, ends = [], [], set()
    for entry in selected['gaps']:
        if not isinstance(entry, dict) or set(entry) != {'hostWallLineHandles', 'endEdgeLineHandles', 'declaredKind'} or entry['declaredKind'] not in ('door', 'window', 'unspecified'):
            raise ValueError('Invalid gap entry')
        pairs, handles = entry['hostWallLineHandles'], entry['endEdgeLineHandles']
        if not isinstance(pairs, list) or len(pairs) != 2 or any(not isinstance(x, list) or len(x) != 2 or any(not isinstance(h, str) for h in x) for x in pairs):
            raise ValueError('Two explicit wall LINE pairs required')
        keys = [frozenset(x) for x in pairs]
        if keys[0] == keys[1] or any(k not in hosts for k in keys):
            raise ValueError('Distinct known hosts required')
        if not isinstance(handles, list) or len(handles) != 2 or any(not isinstance(h, str) or h in used or h not in lines for h in handles) or handles[0] == handles[1]:
            raise ValueError('Distinct unused direct LINE end edges required')
        geom, footprint = gap_geometry(*(hosts[k] for k in keys), [walls.endpoints(doc, lines[h], report['metresPerUnit']) for h in handles])
        new_ends = set(zip(keys, geom['hostEndIndices']))
        if ends & new_ends:
            raise ValueError('Host end already selected')
        for other in [w for k, w in hosts.items() if k not in keys] + footprints:
            if junctions.pair_review(footprint, other)['relation'] != 'separated':
                raise ValueError('Gap touches or overlaps another selected wall or gap')
        used.update(handles)
        ends.update(new_ends)
        footprints.append(footprint)
        records.append({'hostWallLineHandles': [hosts[k]['lineHandles'] for k in keys],
                        'endEdgeLineHandles': handles, 'declaredKind': entry['declaredKind'],
                        'kindVerified': False, 'reviewRequired': True, **geom})
    return {**report, 'wallSelectionSHA256': wall_sha, 'gapSelectionSHA256': gap_sha,
            'selectionSource': selected['selectionSource'], 'records': records,
            'unselectedLineHandles': sorted(set(lines)-used),
            'scope': 'selected finite wall gap candidates only; unselected walls, block symbols, height, physical openings, cut geometry, quantities and engineering approval not verified'}


if __name__ == '__main__':
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('source', type=Path)
    p.add_argument('--source-sha256', required=True)
    p.add_argument('--wall-selection', type=Path, required=True)
    p.add_argument('--wall-selection-sha256', required=True)
    p.add_argument('--gap-selection', type=Path, required=True)
    p.add_argument('--gap-selection-sha256', required=True)
    p.add_argument('--unit-evidence', type=Path)
    p.add_argument('--evidence-sha256')
    a = p.parse_args()
    print(json.dumps(inspect(a.source, a.source_sha256, a.wall_selection, a.wall_selection_sha256,
                             a.gap_selection, a.gap_selection_sha256, a.unit_evidence, a.evidence_sha256), allow_nan=False, indent=2))
    raise SystemExit(2)
