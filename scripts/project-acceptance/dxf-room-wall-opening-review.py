"""Explicit nested DXF jamb pairs and their finite room-wall boundary relations."""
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


room_wall = load('dxf-room-wall-face-review')
opening = load('dxf-opening-span-review')
TOL = room_wall.TOL


def path_key(path):
    if not isinstance(path, list) or not 1 <= len(path) <= 33 or any(
            not isinstance(h, str) or not re.fullmatch('[0-9A-F]{1,32}', h) for h in path):
        raise ValueError('Invalid opening instance path')
    return tuple(path)


def pair_key(paths):
    if not isinstance(paths, list) or len(paths) != 2:
        raise ValueError('Two explicit LINE paths required')
    a, b = map(path_key, paths)
    if a == b:
        raise ValueError('Duplicate LINE path')
    return a, b


def read_selection(path, digest, report):
    s = room_wall.boundary.read_sidecar(path, digest, 'Opening selection')
    keys = ('sourceSHA256', 'unitEvidenceSHA256', 'projectionEvidenceSHA256',
            'boundarySelectionSHA256', 'wallSelectionSHA256')
    if not isinstance(s, dict) or set(s) != {*keys, 'selectionSource', 'openings'}:
        raise ValueError('Invalid opening selection fields')
    if any(s[k] != report[k] for k in keys):
        raise ValueError('Stale room/wall/opening selection binding')
    if not isinstance(s['selectionSource'], str) or not 0 < len(s['selectionSource'].strip()) <= 2000:
        raise ValueError('Explicit opening selection source required')
    if not isinstance(s['openings'], list) or len(s['openings']) > 128:
        raise ValueError('Invalid opening count')
    return s


def face_segment(strip, geom):
    """Nominal opening interval on each face, aligned to the strip centreline."""
    face, opposite = strip['sourceEndpointsMetres']
    p, q = strip['centerlineMetres']
    length = math.dist(p, q)
    def project(x):
        return sum((x[i]-p[i])*(q[i]-p[i])/length for i in range(2))
    def segment(line):
        a, b = sorted(line, key=project)
        x, y = project(a), project(b)
        if y-x <= TOL:
            raise ValueError('Degenerate wall face station')
        return [[a[i]+(b[i]-a[i])*(station-x)/(y-x) for i in range(3)]
                for station in geom['stationIntervalMetres']]
    return segment(face), segment(opposite)


def cross_host_conflicts(rows):
    """Compare intervals on the same directed, source-bound room edge.

    Distinct CAD hosts can cover the same boundary. Keep their competing
    opening witnesses separate; never merge the intervals or infer a door.
    """
    conflicts = []
    for i, first in enumerate(rows):
        for j in range(i+1, len(rows)):
            second = rows[j]
            if first['wallLinePaths'] == second['wallLinePaths']:
                continue
            for a in first['roomEdgeMatches']:
                for b in second['roomEdgeMatches']:
                    if (a['ringIndex'], a['edgeIndex']) != (b['ringIndex'], b['edgeIndex']):
                        continue
                    lo = max(a['intervalMetres'][0], b['intervalMetres'][0])
                    hi = min(a['intervalMetres'][1], b['intervalMetres'][1])
                    if hi-lo <= TOL:
                        continue
                    conflicts.append({'openingIndexes': [i, j],
                                      'ringIndex': a['ringIndex'], 'edgeIndex': a['edgeIndex'],
                                      'boundaryHandlePath': a['boundaryHandlePath'],
                                      'boundarySegmentIndex': a['boundarySegmentIndex'],
                                      'wallLinePaths': [first['wallLinePaths'], second['wallLinePaths']],
                                      'jambLinePaths': [first['jambLinePaths'], second['jambLinePaths']],
                                      'overlapIntervalMetres': [lo, hi], 'overlapLengthMetres': hi-lo})
                    for row in (first, second):
                        row.setdefault('localStatus', row['status'])
                        row['status'] = 'cross-host-room-edge-conflict-review'
    return conflicts


def inspect(source, selection, selection_sha, projection, projection_sha,
            wall_selection, wall_sha, opening_selection, opening_sha,
            unit_evidence=None, evidence_sha=None):
    report = room_wall.inspect(source, selection, selection_sha, projection, projection_sha,
                               wall_selection, wall_sha, unit_evidence, evidence_sha)
    s = read_selection(opening_selection, opening_sha, report)
    room, spatial = room_wall.boundary.inspect_with_spatial(source, selection, selection_sha,
                                                            projection, projection_sha, unit_evidence, evidence_sha)
    if room != report['roomBoundary']:
        raise ValueError('Room boundary changed during review')
    records = {tuple(r['handlePath']): r for r in spatial['records']}
    hosts = {pair_key(w['linePaths']): w for w in report['wallRecords']}
    used = {p for pair in hosts for p in pair}
    used.update(tuple(e['handlePath']) for r in room['rings'] for e in r['edges'])
    intervals, rows = {}, []
    for entry in s['openings']:
        if (not isinstance(entry, dict) or set(entry) != {'wallLinePaths', 'jambLinePaths', 'declaredKind'}
                or entry['declaredKind'] not in ('door', 'window', 'unspecified')):
            raise ValueError('Invalid explicit opening entry')
        host = pair_key(entry['wallLinePaths'])
        jambs = pair_key(entry['jambLinePaths'])
        if host not in hosts or any(j in used for j in jambs):
            raise ValueError('Unknown ordered wall host or reused LINE path')
        used.update(jambs)
        source_lines = [records.get(j) for j in jambs]
        strip = room_wall.wall.strip(*(room_wall.line(records.get(p)) for p in host))
        geom = opening.span(strip, [room_wall.line(r) for r in source_lines])
        lo, hi = geom['stationIntervalMetres']
        previous = intervals.setdefault(host, [])
        if any(not (hi < a-TOL or lo > b+TOL) for a, b in previous):
            raise ValueError('Overlapping or touching openings on one selected wall')
        previous.append((lo, hi))
        face, opposite = face_segment(strip, geom)
        matches = []
        for match in hosts[host]['matches']:
            ri, ei = match['ringIndex'], match['edgeIndex']
            edge = room['rings'][ri]['edges'][ei]
            a, b = edge['candidateEndpoints']
            relation = room_wall.overlap(a, b, face, opposite)
            if relation is None:
                continue
            matches.append({'ringIndex': ri, 'edgeIndex': ei, 'boundaryHandlePath': edge['handlePath'],
                            'boundarySegmentIndex': edge['segmentIndex'], **relation,
                            'extent': 'full' if abs(relation['lengthMetres']-geom['planWidthMetres']) <= TOL else 'partial'})
        if not matches:
            status = 'no-positive-room-boundary-overlap'
        elif len(matches) > 1:
            status = 'multiple-room-edges-review'
        elif matches[0]['localSide'] != 'outside-room-side':
            status = 'room-side-conflict-review'
        else:
            status = matches[0]['extent']+'-local-outside-face-review'
        rows.append({'wallLinePaths': entry['wallLinePaths'], 'jambLinePaths': entry['jambLinePaths'],
                     'declaredKind': entry['declaredKind'], 'kindVerified': False, 'jambSourceLines': source_lines,
                     **geom, 'roomFaceEndpointsMetres': face, 'oppositeFaceEndpointsMetres': opposite,
                     'roomEdgeMatches': matches, 'status': status, 'reviewRequired': True})
    conflicts = cross_host_conflicts(rows)
    return {**{k: report[k] for k in ('sourceSHA256', 'unitEvidenceSHA256', 'projectionEvidenceSHA256',
                                      'boundarySelectionSHA256', 'wallSelectionSHA256')},
            'openingSelectionSHA256': opening_sha, 'selectionSource': s['selectionSource'],
            'roomWallReview': report, 'openingRecords': rows, 'roomEdgeOpeningConflicts': conflicts,
            'candidateOnly': True, 'intakeReady': False, 'engineeringApproved': False,
            'scope': 'Nominal continuous wall strip and full-thickness jamb pairs; local room-face intervals only. No opening cut, quantity deduction, height, kind verification, connectivity, story or BIM write.'}


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('source', type=Path)
    for name in ('selection', 'projection', 'wall-selection', 'opening-selection'):
        p.add_argument('--'+name, type=Path, required=True)
        p.add_argument('--'+name+'-sha256', required=True)
    p.add_argument('--unit-evidence', type=Path)
    p.add_argument('--evidence-sha256')
    a = p.parse_args()
    print(json.dumps(inspect(a.source, a.selection, a.selection_sha256, a.projection, a.projection_sha256,
                             a.wall_selection, a.wall_selection_sha256, a.opening_selection,
                             a.opening_selection_sha256, a.unit_evidence, a.evidence_sha256), allow_nan=False, indent=2))
    return 2


if __name__ == '__main__':
    raise SystemExit(main())
