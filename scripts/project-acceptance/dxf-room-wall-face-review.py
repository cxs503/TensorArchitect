"""Review explicit DXF room boundary / rectangular wall face associations, not BIM intake."""
import argparse
import importlib.util
import json
import math
from pathlib import Path
import re


def load(name):
    spec = importlib.util.spec_from_file_location(name, Path(__file__).with_name(name+'.py'))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


boundary = load('dxf-boundary-candidates')
wall = load('dxf-wall-strip-candidates')
TOL = boundary.TOL


def read_selection(path, digest, room):
    s = boundary.read_sidecar(path, digest, 'Wall selection')
    bindings = ('sourceSHA256', 'unitEvidenceSHA256', 'projectionEvidenceSHA256')
    if not isinstance(s, dict) or set(s) != {*bindings, 'boundarySelectionSHA256', 'selectionSource', 'pairs'}:
        raise ValueError('Invalid wall selection fields')
    if any(s[k] != room[k] for k in bindings) or s['boundarySelectionSHA256'] != room['selectionSHA256']:
        raise ValueError('Wall selection binding mismatch')
    if not isinstance(s['selectionSource'], str) or not 0 < len(s['selectionSource'].strip()) <= 2000:
        raise ValueError('Explicit wall selection source required')
    if not isinstance(s['pairs'], list) or not 1 <= len(s['pairs']) <= 128:
        raise ValueError('Invalid wall pair count')
    seen = set()
    for pair in s['pairs']:
        if not isinstance(pair, list) or len(pair) != 2:
            raise ValueError('Select room-facing LINE then opposite LINE')
        for p in pair:
            if not isinstance(p, list) or not 1 <= len(p) <= 33 or any(not isinstance(h, str) or not re.fullmatch('[0-9A-F]{1,32}', h) for h in p):
                raise ValueError('Invalid wall instance path')
            if tuple(p) in seen:
                raise ValueError('Reused wall instance path')
            seen.add(tuple(p))
    return s


def line(record):
    if not record or record['type'] != 'LINE' or record.get('hiddenOrUnresolvedDisplay'):
        raise ValueError('Selected wall LINE absent, unsupported or hidden')
    points = record['projection']['pointsMetres']
    if any(abs(p['signedDistanceMetres']) > TOL for p in points):
        raise ValueError('Selected wall LINE outside evidenced plane')
    return [[*p['uvMetres'], 0.] for p in points]


def overlap(a, b, face, opposite):
    length = math.dist(a, b)
    ux, uy = (b[0]-a[0])/length, (b[1]-a[1])/length
    def local(p):
        x, y = p[0]-a[0], p[1]-a[1]
        return x*ux+y*uy, -x*uy+y*ux
    p, q = map(local, face)
    residual = max(abs(p[1]), abs(q[1]))
    if residual > TOL:
        return None
    lo = max(0., min(p[0], q[0]))
    hi = min(length, max(p[0], q[0]))
    if hi-lo <= TOL:
        return None
    offsets = [local(x)[1] for x in opposite]
    side = ('outside-room-side' if max(offsets) < -TOL else
            'inside-room-side' if min(offsets) > TOL else 'indeterminate-side')
    return {'intervalMetres': [lo, hi], 'lengthMetres': hi-lo,
            'faceResidualMetres': residual, 'oppositeSignedOffsetsMetres': offsets, 'localSide': side}


def coverage(length, intervals):
    # Sweep all endpoints: count union only once and preserve multiply-covered spans.
    points = sorted({0., length, *(x for span in intervals for x in span)})
    covered, duplicate, gaps = 0., 0., []
    for a, b in zip(points, points[1:]):
        mid = a+(b-a)/2
        n = sum(lo <= mid <= hi for lo, hi in intervals)
        if n:
            covered += b-a
            if n > 1:
                duplicate += b-a
        elif b-a > TOL:
            gaps.append([a, b])
    return {'coveredMetres': covered, 'multiplyCoveredMetres': duplicate,
            'uncoveredMetres': length-covered, 'gapsMetres': gaps}


def inspect(source, selection, selection_sha, projection, projection_sha,
            wall_selection, wall_sha, unit_evidence=None, evidence_sha=None):
    room, spatial = boundary.inspect_with_spatial(source, selection, selection_sha, projection, projection_sha, unit_evidence, evidence_sha)
    chosen = read_selection(wall_selection, wall_sha, room)
    records = {tuple(r['handlePath']): r for r in spatial['records']}
    edges = []
    for ri, ring in enumerate(room['rings']):
        for ei, edge in enumerate(ring['edges']):
            if records[tuple(edge['handlePath'])].get('hiddenOrUnresolvedDisplay'):
                raise ValueError('Selected room boundary hidden or unresolved')
            a, b = edge['candidateEndpoints']
            edges.append((ri, ei, edge, a, b, []))
    rows = []
    for pair in chosen['pairs']:
        rec = [records.get(tuple(p)) for p in pair]
        face, opposite = map(line, rec)
        strip = wall.strip(face, opposite)
        matches = []
        for ri, ei, edge, a, b, intervals in edges:
            relation = overlap(a, b, face, opposite)
            if relation is None:
                continue
            matches.append({'ringIndex': ri, 'edgeIndex': ei, 'boundaryHandlePath': edge['handlePath'],
                            'boundarySegmentIndex': edge['segmentIndex'], **relation})
            if relation['localSide'] == 'outside-room-side':
                intervals.append(relation['intervalMetres'])
        rows.append({'linePaths': pair, 'sourceLines': rec, 'nominalThicknessMetres': strip['nominalThicknessMetres'],
                     'faceLengthMetres': strip['edgeLengthMetres'], 'rectangularResidualMetres': strip['rectangularResidualMetres'],
                     'matches': matches, 'status': 'review-local-side' if matches else 'no-collinear-positive-overlap'})
    edge_reports = []
    for ri, ei, edge, a, b, intervals in edges:
        length = math.dist(a, b)
        edge_reports.append({'ringIndex': ri, 'edgeIndex': ei, 'boundaryHandlePath': edge['handlePath'],
                             'boundarySegmentIndex': edge['segmentIndex'], 'lengthMetres': length, **coverage(length, intervals)})
    return {'sourceSHA256': room['sourceSHA256'], 'unitEvidenceSHA256': room['unitEvidenceSHA256'],
            'projectionEvidenceSHA256': room['projectionEvidenceSHA256'], 'boundarySelectionSHA256': selection_sha,
            'wallSelectionSHA256': wall_sha, 'wallSelectionSource': chosen['selectionSource'],
            'roomBoundary': room, 'wallRecords': rows, 'edgeCoverage': edge_reports,
            'candidateOnly': True, 'intakeReady': False, 'engineeringApproved': False,
            'scope': 'Local collinear straight face overlap and side only; no full wall-volume intersection, ownership, opening, story or construction verification.'}


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('source', type=Path)
    for name in ('selection', 'projection', 'wall-selection'):
        p.add_argument('--'+name, type=Path, required=True)
        p.add_argument('--'+name+'-sha256', required=True)
    p.add_argument('--unit-evidence', type=Path)
    p.add_argument('--evidence-sha256')
    a = p.parse_args()
    print(json.dumps(inspect(a.source, a.selection, a.selection_sha256, a.projection, a.projection_sha256,
                             a.wall_selection, a.wall_selection_sha256, a.unit_evidence, a.evidence_sha256), allow_nan=False, indent=2))
    return 2


if __name__ == '__main__':
    raise SystemExit(main())
