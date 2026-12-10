"""Review pairwise nominal wall-strip footprint intersections; no automatic joins."""
import argparse
import importlib.util
import itertools
import json
import math
from pathlib import Path

_spec = importlib.util.spec_from_file_location('wall_strip', Path(__file__).with_name('dxf-wall-strip-candidates.py'))
_wall = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_wall)
TOL = _wall.TOL
AREA_TOL = 1e-8


def sub(a, b):
    return (a[0]-b[0], a[1]-b[1])


def cross(a, b):
    return a[0]*b[1]-a[1]*b[0]


def dot(a, b):
    return a[0]*b[0]+a[1]*b[1]


def rectangle(row, origin):
    # Reconstruct the declared nominal rectangle, not a snapped source polygon.
    p, q = [sub(v, origin) for v in row['sourceEndpointsMetres'][0]]
    r = sub(row['sourceEndpointsMetres'][1][0], origin)
    u = sub(q, p)
    length = math.hypot(*u)
    n = (-u[1]/length, u[0]/length)
    sign = 1 if dot(sub(r, p), n) > 0 else -1
    w = row['nominalThicknessMetres']
    delta = (sign*w*n[0], sign*w*n[1])
    corners = [p, q, (q[0]+delta[0], q[1]+delta[1]), (p[0]+delta[0], p[1]+delta[1])]
    return corners if sign > 0 else list(reversed(corners))


def axes(poly):
    for p, q in zip(poly, poly[1:]+poly[:1]):
        d = sub(q, p)
        length = math.hypot(*d)
        yield (-d[1]/length, d[0]/length)


def clip(subject, boundary):
    # Convex half-plane clipping, without inflating the footprint by tolerance.
    for p, q in zip(boundary, boundary[1:]+boundary[:1]):
        if not subject:
            break
        edge = sub(q, p)
        out = []
        a = subject[-1]
        da = cross(edge, sub(a, p))
        for b in subject:
            db = cross(edge, sub(b, p))
            if (da >= 0) != (db >= 0):
                t = da/(da-db)
                out.append((a[0]+t*(b[0]-a[0]), a[1]+t*(b[1]-a[1])))
            if db >= 0:
                out.append(b)
            a, da = b, db
        subject = out
    return subject


def area(poly):
    if len(poly) < 3:
        return 0.0
    return abs(math.fsum(cross(sub(p, poly[0]), sub(q, poly[0]))
                         for p, q in zip(poly[1:-1], poly[2:]))) / 2


def pair_review(a, b):
    origin = a['sourceEndpointsMetres'][0][0]
    p, q = rectangle(a, origin), rectangle(b, origin)
    gaps = []
    for axis in itertools.chain(axes(p), axes(q)):
        x, y = [dot(v, axis) for v in p], [dot(v, axis) for v in q]
        gaps.append(max(min(y)-max(x), min(x)-max(y)))
    gap = max(gaps)  # signed SAT projection gap, not Euclidean distance
    polygon = clip(p, q) if gap <= TOL else []
    overlap = area(polygon)
    if gap > TOL:
        relation = 'separated'
    elif gap < -TOL and overlap > AREA_TOL:
        relation = 'positive-area-overlap'
    else:
        relation = 'contact-or-small-overlap-review'
    return {'firstLineHandles': a['lineHandles'], 'secondLineHandles': b['lineHandles'],
            'relation': relation, 'signedProjectionGapMetres': gap,
            'nominalIntersectionAreaM2': overlap,
            'intersectionVerticesMetres': [[x+origin[0], y+origin[1], 0] for x, y in polygon],
            'reviewRequired': True}


def inspect(source, source_sha, selection, selection_sha, unit_evidence=None, evidence_sha256=None):
    result = _wall.inspect(source, source_sha, selection, selection_sha, unit_evidence, evidence_sha256)
    rows = result['records']
    if not 2 <= len(rows) <= 128:
        raise ValueError('Junction review requires 2 to 128 selected strips')
    pairs = [pair_review(a, b) for a, b in itertools.combinations(rows, 2)]
    return {**result, 'junctionPairs': pairs, 'areaToleranceM2': AREA_TOL,
            'scope': 'pairwise nominal XY rectangles only; no join, union, quantity deduction, wall identity, elevation, openings or approval'}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('--source-sha256', required=True)
    parser.add_argument('--selection', type=Path, required=True)
    parser.add_argument('--selection-sha256', required=True)
    parser.add_argument('--unit-evidence', type=Path)
    parser.add_argument('--evidence-sha256')
    a = parser.parse_args()
    print(json.dumps(inspect(a.source, a.source_sha256, a.selection, a.selection_sha256, a.unit_evidence, a.evidence_sha256), allow_nan=False, indent=2))
    raise SystemExit(2)
