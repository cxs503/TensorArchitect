"""Recover explicit, source-bound planar boundary candidates from straight DXF instances."""
import argparse
import hashlib
import importlib.util
import json
import math
from pathlib import Path
import re

_spec = importlib.util.spec_from_file_location('spatial', Path(__file__).with_name('dxf-spatial-candidates.py'))
_spatial = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_spatial)
TOL = 1e-8
MAX_EDGES = 512


def read_sidecar(path, digest, label):
    if not isinstance(digest, str) or not re.fullmatch(r'[0-9a-f]{64}', digest):
        raise ValueError('Independent ' + label.lower() + ' SHA256 required')
    with Path(path).open('rb') as stream:
        raw = stream.read(65537)
    if not raw or len(raw) > 65536 or hashlib.sha256(raw).hexdigest() != digest:
        raise ValueError(label + ' SHA256 mismatch or size exceeded')

    def unique(pairs):
        out = {}
        for k, v in pairs:
            if k in out:
                raise ValueError('Duplicate ' + label.lower() + ' field')
            out[k] = v
        return out

    return json.loads(raw.decode('utf-8', errors='strict'), object_pairs_hook=unique)


def read_selection(path, digest):
    s = read_sidecar(path, digest, 'Selection')
    fields = {'sourceSHA256', 'unitEvidenceSHA256', 'projectionEvidenceSHA256', 'selectionSource', 'outer', 'holes'}
    if not isinstance(s, dict) or set(s) != fields:
        raise ValueError('Invalid selection fields')
    if not isinstance(s['selectionSource'], str) or not s['selectionSource'].strip() or len(s['selectionSource']) > 2000:
        raise ValueError('Explicit selection source required')
    if not isinstance(s['holes'], list) or len(s['holes']) > 20:
        raise ValueError('Invalid hole selection')
    whole, partial = set(), {}
    count = 0
    for ring in [s['outer'], *s['holes']]:
        if not isinstance(ring, list) or not ring:
            raise ValueError('Each ring requires explicit instance paths or finite subsegments')
        for item in ring:
            path, segment, interval, _ = selection_item(item)
            key = tuple(path)
            if segment is None:
                if key in whole or key in partial:
                    raise ValueError('Repeated selected instance path')
                whole.add(key)
            else:
                if key in whole:
                    raise ValueError('Whole instance and subsegment selection overlap')
                intervals = partial.setdefault(key, {}).setdefault(segment, [])
                if any(max(a, interval[0]) < min(b, interval[1]) for a,b in intervals):
                    raise ValueError('Overlapping selected source intervals')
                intervals.append(interval)
            count += 1
            if count > MAX_EDGES:
                raise ValueError('Selection budget exceeded')
    return s


def selection_item(item):
    """Legacy whole path or explicit, independently witnessed native segment interval."""
    if isinstance(item, dict):
        if set(item) != {'handlePath','segmentIndex','interval','expectedEndpointsMetres'}:
            raise ValueError('Unsupported boundary selection item; reviewed gap links are not native segments')
        path, segment, interval, expected = (item[k] for k in ('handlePath','segmentIndex','interval','expectedEndpointsMetres'))
        def finite(v):
            return type(v) in (int,float) and math.isfinite(v)
        if type(segment) is not int or segment < 0:
            raise ValueError('Invalid native segment index')
        if not isinstance(interval,list) or len(interval)!=2 or not all(finite(t) for t in interval) or not 0 <= interval[0] < interval[1] <= 1:
            raise ValueError('Invalid bounded source interval')
        if not isinstance(expected,list) or len(expected)!=2 or any(not isinstance(p,list) or len(p)!=2 or not all(finite(x) for x in p) for p in expected):
            raise ValueError('Independent ordered UV endpoint witness required')
    else:
        path, segment, interval, expected = item, None, None, None
    if not isinstance(path,list) or not 1 <= len(path) <= 33 or any(not isinstance(k,str) or not re.fullmatch('[0-9A-F]{1,32}',k) for k in path):
        raise ValueError('Invalid canonical instance path')
    return path, segment, interval, expected


def finite_edge(edge, interval, expected):
    a,b = edge['projection']; w,z = edge['world']
    def lerp(a,b,t):
        return [x+t*(y-x) for x,y in zip(a,b)]
    uv = [lerp(a['uvMetres'],b['uvMetres'],t) for t in interval]
    if math.dist(*uv) <= TOL or any(math.dist(p,q)>TOL for p,q in zip(uv,expected)):
        raise ValueError('Degenerate subsegment or independent endpoint mismatch')
    return {**edge, 'projection':[{'uvMetres':p,'signedDistanceMetres':a['signedDistanceMetres']+t*(b['signedDistanceMetres']-a['signedDistanceMetres'])} for p,t in zip(uv,interval)],
            'world':[lerp(w,z,t) for t in interval], 'nativeSegmentInterval':interval,
            'nativeSegmentProjection':edge['projection'], 'nativeSegmentWorldMetres':edge['world'],
            'expectedEndpointsMetres':expected}


def cross(a, b, c):
    return (b[0]-a[0])*(c[1]-a[1]) - (b[1]-a[1])*(c[0]-a[0])


def point_segment(p, a, b):
    d = (b[0]-a[0], b[1]-a[1])
    t = max(0., min(1., ((p[0]-a[0])*d[0]+(p[1]-a[1])*d[1])/(d[0]**2+d[1]**2)))
    return math.dist(p, (a[0]+t*d[0], a[1]+t*d[1]))


def contact(a, b, c, d):
    # Proper crossing or contact/near-contact of endpoints with the opposite segment.
    u, v, x, y = cross(a,b,c), cross(a,b,d), cross(c,d,a), cross(c,d,b)
    if (u < 0 < v or v < 0 < u) and (x < 0 < y or y < 0 < x):
        return True
    return min(point_segment(a,c,d),point_segment(b,c,d),point_segment(c,a,b),point_segment(d,a,b)) <= TOL


def signed_area(ring):
    a = ring[0]
    return math.fsum(cross(a, ring[i], ring[i+1]) for i in range(1, len(ring)-1))/2


def sides(ring):
    return list(zip(ring, ring[1:]+ring[:1]))


def inside(p, ring):
    return sum((a[1]>p[1]) != (b[1]>p[1]) and p[0] < a[0]+(p[1]-a[1])*(b[0]-a[0])/(b[1]-a[1])
               for a,b in sides(ring)) % 2 == 1


def ring_candidate(edges, clockwise):
    points = [tuple(p['uvMetres']) for e in edges for p in e['projection']]
    parent = list(range(len(points)))

    def root(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    for i,p in enumerate(points):
        for j in range(i):
            if math.dist(p, points[j]) <= TOL:
                parent[root(i)] = root(j)
    groups = {}
    for i,p in enumerate(points):
        groups.setdefault(root(i), []).append(p)
    # Never let chained near-neighbours weld endpoints farther apart than tolerance.
    if any(math.dist(a,b)>TOL for g in groups.values() for a in g for b in g):
        raise ValueError('Ambiguous transitive endpoint weld')
    representative = {k:min(g) for k,g in groups.items()}
    adj, seen = {}, set()
    for i in range(len(edges)):
        a,b = representative[root(2*i)],representative[root(2*i+1)]
        if math.dist(a,b)<=TOL:
            raise ValueError('Degenerate boundary edge')
        key = frozenset((a,b))
        if key in seen:
            raise ValueError('Duplicate boundary edge')
        seen.add(key)
        adj.setdefault(a,[]).append((b,i,False))
        adj.setdefault(b,[]).append((a,i,True))
    if len(adj)<3 or any(len(v)!=2 for v in adj.values()):
        raise ValueError('Open or branched boundary')

    def walk(reverse):
        start = min(adj)
        p, used, ring, ordered = start,set(),[],[]
        while True:
            options = sorted((x for x in adj[p] if x[1] not in used),reverse=reverse)
            if not options:
                raise ValueError('Incomplete boundary walk')
            q,i,flip = options[0]
            used.add(i)
            ring.append(p)
            e = edges[i]
            source = list(reversed(e['projection'])) if flip else e['projection']
            world = list(reversed(e['world'])) if flip else e['world']
            ordered.append({'handlePath':e['handlePath'],'segmentIndex':e['segmentIndex'],
                            'sourceProjection':source,'sourceWorldMetres':world,
                            'candidateEndpoints':[p,q],
                            'endpointDisplacementM':[math.dist(source[0]['uvMetres'],p),math.dist(source[1]['uvMetres'],q)],
                            **({k:e[k] for k in ('nativeSegmentInterval','nativeSegmentProjection','nativeSegmentWorldMetres','expectedEndpointsMetres')} | {'reversedFromNativeDirection':flip} if 'nativeSegmentInterval' in e else {})})
            p=q
            if p==start:
                break
        if len(used)!=len(edges):
            raise ValueError('Disconnected boundary cycles')
        return ring,ordered

    ring,ordered=walk(False)
    if (signed_area(ring)<0)!=clockwise:
        ring,ordered=walk(True)
    segments=sides(ring)
    for i,(a,b) in enumerate(segments):
        for j,(c,d) in enumerate(segments[:i]):
            if i==j+1 or (i==len(segments)-1 and j==0):
                # Adjacent sides may share just their common endpoint, never backtrack.
                left=set((a,b))-set((c,d)); right=set((c,d))-set((a,b))
                if len(left)!=1 or len(right)!=1 or point_segment(next(iter(left)),c,d)<=TOL or point_segment(next(iter(right)),a,b)<=TOL:
                    raise ValueError('Overlapping adjacent boundary sides')
            elif contact(a,b,c,d):
                raise ValueError('Self-intersecting or touching boundary')
    perimeter=math.fsum(math.dist(a,b) for a,b in segments)
    area=abs(signed_area(ring))
    if area<=TOL*perimeter:
        raise ValueError('Degenerate boundary area')
    return {'profile':ring,'edges':ordered,'areaM2':area,'perimeterM':perimeter}


def inspect(source, selection, selection_sha256, projection, projection_sha256, unit_evidence=None, evidence_sha256=None):
    report, _ = inspect_with_spatial(source, selection, selection_sha256, projection, projection_sha256,
                                     unit_evidence, evidence_sha256)
    return report


def inspect_with_spatial(source, selection, selection_sha256, projection, projection_sha256,
                         unit_evidence=None, evidence_sha256=None):
    s=read_selection(selection, selection_sha256)
    if projection is None or projection_sha256 is None:
        raise ValueError('Explicit projection evidence required')
    r=_spatial.inspect(source,unit_evidence,evidence_sha256,projection,projection_sha256)
    for field in ('sourceSHA256','unitEvidenceSHA256','projectionEvidenceSHA256'):
        if s[field]!=r[field]:
            raise ValueError('Selection binding mismatch: '+field)
    records={tuple(e['handlePath']):e for e in r['records']}
    total=0
    rings=[]
    for i,paths in enumerate([s['outer'],*s['holes']]):
        edges=[]
        for item in paths:
            path, segment, interval, expected = selection_item(item)
            e=records.get(tuple(path))
            if e is None or e['type'] not in ('LINE','LWPOLYLINE','POLYLINE'):
                raise ValueError('Selected instance absent or unsupported: '+str(path))
            uv=e['projection']['pointsMetres'];world=e['pointsMetres']
            if any(abs(p['signedDistanceMetres'])>TOL for p in uv):
                raise ValueError('Selected boundary outside evidenced plane')
            n=len(uv) if e.get('closed',False) else len(uv)-1
            if segment is not None and (segment>=n or e.get('hiddenOrUnresolvedDisplay')):
                raise ValueError('Selected finite segment absent or hidden')
            indices=range(n) if segment is None else [segment]
            total+=len(indices)
            if total>MAX_EDGES:
                raise ValueError('Expanded boundary edge budget exceeded')
            for j in indices:
                k=(j+1)%len(uv)
                edge={'handlePath':path,'segmentIndex':j,'projection':[uv[j],uv[k]],'world':[world[j],world[k]]}
                edges.append(edge if segment is None else finite_edge(edge,interval,expected))
        rings.append(ring_candidate(edges,i>0))
    for i,h in enumerate(rings[1:],1):
        for j,k in enumerate(rings[:i]):
            if any(contact(a,b,c,d) for a,b in sides(h['profile']) for c,d in sides(k['profile'])):
                raise ValueError('Touching or crossing rings')
            if j==0:
                if not inside(h['profile'][0],k['profile']):
                    raise ValueError('Hole outside outer ring')
            elif inside(h['profile'][0],k['profile']) or inside(k['profile'][0],h['profile']):
                raise ValueError('Nested or overlapping holes')
    net=rings[0]['areaM2']-math.fsum(h['areaM2'] for h in rings[1:])
    perimeter=math.fsum(h['perimeterM'] for h in rings)
    if net<=TOL*perimeter:
        raise ValueError('Degenerate net area')
    selected = {tuple(selection_item(item)[0]) for ring in [s['outer'], *s['holes']] for item in ring}
    unselected = [
        {'handlePath': e['handlePath'], 'type': e['type'], 'effectiveLayer': e['effectiveLayer'],
         'closedPolyline': e.get('closed', False)}
        for path, e in records.items()
        if e['type'] in ('LINE', 'LWPOLYLINE', 'POLYLINE') and path not in selected
    ]
    # Report every unselected part of partially selected instances, including untouched segments.
    partial = {}
    for ring in [s['outer'], *s['holes']]:
        for item in ring:
            path, segment, interval, _ = selection_item(item)
            if segment is not None:
                partial.setdefault(tuple(path),{}).setdefault(segment,[]).append(interval)
    for path,segments in partial.items():
        e=records[path]
        n=len(e['pointsMetres']) if e.get('closed',False) else len(e['pointsMetres'])-1
        gaps=[]
        for j in range(n):
            end=0.
            for lo,hi in sorted(segments.get(j,[])):
                if lo>end:
                    gaps.append({'segmentIndex':j,'interval':[end,lo]})
                end=hi
            if end<1:
                gaps.append({'segmentIndex':j,'interval':[end,1.]})
        if gaps:
            unselected.append({'handlePath':list(path),'type':e['type'],'effectiveLayer':e['effectiveLayer'],
                               'closedPolyline':e.get('closed',False),'unselectedSegments':gaps})
    return {'sourceSHA256':r['sourceSHA256'],'unitEvidenceSHA256':r['unitEvidenceSHA256'],
            'projectionEvidenceSHA256':r['projectionEvidenceSHA256'],'selectionSHA256':selection_sha256,
            'selectionSource':s['selectionSource'],'projectionEvidence':r['projectionEvidence'],
            'insunits':r['insunits'],'effectiveInsunits':r['effectiveInsunits'],'metresPerUnit':r['metresPerUnit'],
            'projectionCoordinateBasis':r['projectionCoordinateBasis'],
            'unitEvidence':r['unitEvidence'],'profile':rings[0]['profile'],'holes':[h['profile'] for h in rings[1:]],
            'rings':rings,'netAreaM2':net,'perimeterM':perimeter,'weldToleranceM':TOL,
            'selectionScope':{'selectedGeometryCount':len(selected),'unselectedGeometry':unselected,
                              'completeRoomBoundaryReviewed':False},
            'sourceOmissions':r['omissions'],'candidateOnly':True,'reviewStatus':'pending',
            'intakeReady':False,'engineeringApproved':False}, r


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('source',type=Path)
    p.add_argument('--selection',type=Path,required=True)
    p.add_argument('--selection-sha256',required=True)
    p.add_argument('--projection',type=Path,required=True)
    p.add_argument('--projection-sha256',required=True)
    p.add_argument('--unit-evidence',type=Path)
    p.add_argument('--evidence-sha256')
    a=p.parse_args()
    print(json.dumps(inspect(a.source,a.selection,a.selection_sha256,a.projection,a.projection_sha256,a.unit_evidence,a.evidence_sha256),allow_nan=False,indent=2))
    return 2


if __name__=='__main__':
    raise SystemExit(main())
