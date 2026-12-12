"""Review explicit pairs of full-thickness opening jamb lines on finite wall strips."""
import argparse
import importlib.util
import json
import math
from pathlib import Path
import re
import tempfile

import ezdxf

spec = importlib.util.spec_from_file_location('wall_strips', Path(__file__).with_name('dxf-wall-strip-candidates.py'))
walls = importlib.util.module_from_spec(spec)
spec.loader.exec_module(walls)
TOL = walls.TOL


def pair(value):
    if not isinstance(value, list) or len(value) != 2 or any(
            not isinstance(h, str) or not re.fullmatch('[0-9A-F]{1,32}', h) for h in value) or value[0] == value[1]:
        raise ValueError('Two distinct LINE handles required')
    return tuple(value)


def span(wall, jambs):
    p, q = wall['centerlineMetres']
    length = math.dist(p, q)
    half = wall['nominalThicknessMetres']/2
    if length <= TOL:
        raise ValueError('Degenerate wall centreline')
    u = ((q[0]-p[0])/length, (q[1]-p[1])/length)
    n = (-u[1], u[0])
    def coord(point, axis):
        return (point[0]-p[0])*axis[0]+(point[1]-p[1])*axis[1]
    stations, residuals = [], []
    for a, b in jambs:
        x0, x1 = coord(a, u), coord(b, u)
        y0, y1 = sorted((coord(a, n), coord(b, n)))
        residual = max(abs(x1-x0), abs(y0+half), abs(y1-half))
        x = (x0+x1)/2
        if math.dist(a, b) <= TOL or not y0 < 0 < y1 or residual > TOL or min(x0, x1) <= TOL or max(x0, x1) >= length-TOL:
            raise ValueError('Jamb does not span both wall faces within the finite wall interior')
        stations.append(x)
        residuals.append(residual)
    lo, hi = sorted(stations)
    if hi-lo <= TOL:
        raise ValueError('Coincident opening stations')
    return {'stationIntervalMetres': [lo, hi], 'planWidthMetres': hi-lo,
            'nominalPlanStripAreaM2': (hi-lo)*2*half,
            'centerlineEndpointsMetres': [[p[0]+x*u[0], p[1]+x*u[1], 0] for x in (lo, hi)],
            'jambEndpointsMetres': jambs, 'maximumFitResidualMetres': max(residuals)}


def inspect(source, source_sha, wall_selection, wall_sha, opening_selection, opening_sha,
            unit_evidence=None, evidence_sha256=None):
    report = walls.inspect(source, source_sha, wall_selection, wall_sha, unit_evidence, evidence_sha256)
    chosen = json.loads(walls.checked_bytes(opening_selection, opening_sha, 65536), object_pairs_hook=walls.unique)
    if not isinstance(chosen, dict) or set(chosen) != {'sourceSHA256', 'wallSelectionSHA256', 'selectionSource', 'openings'} or chosen['sourceSHA256'] != source_sha or chosen['wallSelectionSHA256'] != wall_sha:
        raise ValueError('Stale source or wall selection')
    if not isinstance(chosen['selectionSource'], str) or not chosen['selectionSource'].strip() or len(chosen['selectionSource']) > 2000:
        raise ValueError('Explicit selection source required')
    if not isinstance(chosen['openings'], list) or not 1 <= len(chosen['openings']) <= 256:
        raise ValueError('Invalid opening count')
    hosts = {frozenset(w['lineHandles']): w for w in report['records']}
    used = set().union(*hosts)
    raw = walls.checked_bytes(source, source_sha, walls._units.MAX_BYTES)
    with tempfile.TemporaryDirectory() as tmp:
        frozen = Path(tmp)/'source.dxf'
        frozen.write_bytes(raw)
        doc = ezdxf.readfile(frozen, errors='strict')
    audit = doc.audit()
    if audit.errors or audit.fixes or doc.header.get('$INSUNITS') != report['insunits']:
        raise ValueError('DXF audit or unit mismatch')
    lines = {}
    for i, e in enumerate(doc.modelspace(), 1):
        if i > walls._units.MAX_ENTITIES:
            raise ValueError('Modelspace entity limit exceeded')
        if e.dxftype() == 'LINE':
            lines[e.dxf.handle] = e
    records, intervals = [], {}
    for entry in chosen['openings']:
        if not isinstance(entry, dict) or set(entry) != {'wallLineHandles', 'jambLineHandles', 'declaredKind'} or entry['declaredKind'] not in ('door', 'window', 'unspecified'):
            raise ValueError('Invalid explicit opening selection')
        host = frozenset(pair(entry['wallLineHandles']))
        jambs = pair(entry['jambLineHandles'])
        if host not in hosts or any(h in used for h in jambs):
            raise ValueError('Unknown wall or reused LINE handle')
        used.update(jambs)
        geom = span(hosts[host], [walls.endpoints(doc, lines.get(h), report['metresPerUnit']) for h in jambs])
        lo, hi = geom['stationIntervalMetres']
        existing = intervals.setdefault(host, [])
        if any(not (hi < a-TOL or lo > b+TOL) for a, b in existing):
            raise ValueError('Overlapping or touching opening intervals on selected wall')
        existing.append((lo, hi))
        records.append({'wallLineHandles': hosts[host]['lineHandles'], 'jambLineHandles': list(jambs),
                        'declaredKind': entry['declaredKind'], 'kindVerified': False, **geom, 'reviewRequired': True})
    return {'sourceSHA256': source_sha, 'sourceBytes': len(raw), 'wallSelectionSHA256': wall_sha,
            'openingSelectionSHA256': opening_sha, 'selectionSource': chosen['selectionSource'],
            'insunits': report['insunits'], 'effectiveInsunits': report['effectiveInsunits'],
            'unitEvidence': report['unitEvidence'], 'unitEvidenceSHA256': report['unitEvidenceSHA256'],
            'unitEvidenceState': report['unitEvidenceState'], 'unitEvidenceTrust': report['unitEvidenceTrust'],
            'coordinateBasis': report['coordinateBasis'], 'metresPerUnit': report['metresPerUnit'], 'toleranceMetres': TOL,
            'records': records, 'unselectedLineHandles': sorted(set(lines)-used), 'omissions': report['omissions'],
            'candidateOnly': True, 'intakeReady': False, 'engineeringApproved': False,
            'scope': 'explicit full-thickness jamb pairs on continuous rectangular wall candidates; no actual opening cut, height, material, junction, quantity deduction or code approval'}


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('source', type=Path)
    p.add_argument('--source-sha256', required=True)
    p.add_argument('--wall-selection', type=Path, required=True)
    p.add_argument('--wall-selection-sha256', required=True)
    p.add_argument('--opening-selection', type=Path, required=True)
    p.add_argument('--opening-selection-sha256', required=True)
    p.add_argument('--unit-evidence', type=Path)
    p.add_argument('--evidence-sha256')
    a = p.parse_args()
    print(json.dumps(inspect(a.source, a.source_sha256, a.wall_selection, a.wall_selection_sha256,
                             a.opening_selection, a.opening_selection_sha256, a.unit_evidence, a.evidence_sha256), allow_nan=False, indent=2))
    return 2


if __name__ == '__main__':
    raise SystemExit(main())
