"""Diagnostic native annotation centerlines; never promote to strict room intake."""
import argparse
import hashlib
import json
import importlib.util
import math
from pathlib import Path
import re
import tempfile
from decimal import Decimal

import ezdxf
from ezdxf.math import Vec3
from shapely.geometry import LineString, Point, mapping
from shapely.ops import polygonize_full, unary_union

_spec = importlib.util.spec_from_file_location('areas', Path(__file__).with_name('dxf-room-area-evidence.py'))
_areas = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_areas)
_spatial = _areas._boundary._spatial
TOL = _areas.TOL


def faces(lines):
    polygons, cuts, dangles, invalid = polygonize_full(unary_union(lines))
    return list(polygons.geoms), [mapping(g) for g in (cuts, dangles, invalid)]


def ring_area(ring):
    pts = list(ring.coords)
    x, y = pts[0]
    return abs(math.fsum((a-x)*(d-y)-(b-y)*(c-x) for (a,b),(c,d) in zip(pts, pts[1:])))/2


def split_area_label(group, records, polygon):
    """Explicit ordered TEXT glyphs, never automatic grouping or inferred units."""
    sources = []
    for path in group:
        record = records.get(tuple(path))
        status = 'unsupported-or-hidden'
        if record and record['type'] == 'TEXT' and not record.get('hiddenOrUnresolvedDisplay') and not record.get('invisible'):
            anchor = record['projection']['anchorMetres']
            point = Point(anchor['uvMetres'])
            if abs(anchor['signedDistanceMetres']) > TOL: status = 'off-plane'
            elif polygon is None: status = 'no-raw-face'
            elif polygon.boundary.distance(point) <= TOL: status = 'boundary'
            elif polygon.contains(point): status = 'strict-interior'
            else: status = 'outside'
        sources.append({'handlePath':path,'status':status,'sourceRecord':record})
    result = {'handlePaths':group,'sources':sources,'status':'unsupported-split-area',
              'annotatedAreaM2':None,'signedDifferenceM2':None,'matchesRawArea':None}
    if any(item['status'] != 'strict-interior' for item in sources):
        result['status'] = 'split-anchor-rejected'
        return result
    tokens = [item['sourceRecord']['text'].strip() for item in sources]
    if not re.fullmatch(r'[0-9]{1,9}(?:\.[0-9]{1,6})?', tokens[0]): return result
    if not (len(tokens)==2 and tokens[1] in ('m²','m2','㎡') or len(tokens)==3 and tokens[1]=='m' and tokens[2] in ('2','²')):
        return result
    try:
        value, half = _areas.literal_area(tokens[0]+' m²')
    except ValueError:
        return result
    diff = Decimal(str(polygon.area))-value
    result.update(status='interior-area',annotatedAreaM2=str(value),signedDifferenceM2=float(diff),
                  matchesRawArea=abs(diff)<=half+Decimal('0.000000001'))
    return result


def single_area_label(path, records, p):
    """Retain explicit literal sources even when no native face exists."""
    a=records.get(tuple(path)); status='unsupported-or-hidden'; value=None; difference=None; matches=None
    if a and a['type'] in ('TEXT','ATTRIB','MTEXT') and not a.get('hiddenOrUnresolvedDisplay') and not a.get('invisible'):
        anchor=a['projection']['anchorMetres']
        if abs(anchor['signedDistanceMetres'])>TOL: status='off-plane'
        elif p is None: status='no-raw-face'
        elif p.boundary.distance(Point(anchor['uvMetres']))<=TOL: status='boundary'
        elif p.contains(Point(anchor['uvMetres'])):
            try:
                literal,half=_areas.literal_area(a['text']); value=str(literal); status='interior-area'
                diff=Decimal(str(p.area))-literal; difference=float(diff); matches=abs(diff)<=half+Decimal('0.000000001')
            except ValueError: status='unsupported-area'
        else: status='outside'
    return {'handlePath':path,'status':status,'annotatedAreaM2':value,'signedDifferenceM2':difference,'matchesRawArea':matches,'sourceRecord':a}


def inspect(source, selection, selection_sha256, projection, projection_sha256,
            unit_evidence=None, evidence_sha256=None):
    if projection is None or projection_sha256 is None:
        raise ValueError('Explicit projection evidence required')
    s = _areas._boundary.read_sidecar(selection, selection_sha256, 'Annotation selection')
    keys = 'sourceSHA256 unitEvidenceSHA256 projectionEvidenceSHA256 handle snapGridM areaPaths'
    _areas.fields(s, keys + (' areaPathGroups' if 'areaPathGroups' in s else ''))
    handle = s['handle']
    grid = s['snapGridM']
    paths = s['areaPaths']
    if not isinstance(handle,str) or not re.fullmatch('[0-9A-F]{1,32}',handle):
        raise ValueError('Explicit top-level handle required')
    if type(grid) not in (int,float) or not TOL <= grid <= .001:
        raise ValueError('Diagnostic grid outside supported range')
    if not isinstance(paths,list) or len(paths)>32 or any(not isinstance(p,list) or not 1<=len(p)<=33 or any(not isinstance(h,str) or not re.fullmatch('[0-9A-F]{1,32}',h) for h in p) for p in paths):
        raise ValueError('Invalid area paths')
    groups = s.get('areaPathGroups', [])
    if not isinstance(groups,list) or len(groups)>32 or any(not isinstance(g,list) or len(g) not in (2,3) for g in groups):
        raise ValueError('Invalid split area groups')
    glyphs = [p for g in groups for p in g]
    if any(not isinstance(p,list) or not 1<=len(p)<=33 or any(not isinstance(h,str) or not re.fullmatch('[0-9A-F]{1,32}',h) for h in p) for p in glyphs):
        raise ValueError('Invalid split area path')
    if any(len({tuple(p[:-1]) for p in g}) != 1 for g in groups):
        raise ValueError('Split area paths must share instance context')
    if len({tuple(p) for p in paths+glyphs}) != len(paths+glyphs):
        raise ValueError('Repeated area path')
    with Path(source).open('rb') as stream:
        raw = stream.read(_spatial.MAX_BYTES+1)
    if not raw or len(raw)>_spatial.MAX_BYTES or hashlib.sha256(raw).hexdigest()!=s['sourceSHA256']:
        raise ValueError('Source SHA256 mismatch or size exceeded')
    with tempfile.TemporaryDirectory() as tmp:
        frozen = Path(tmp)/'source.dxf'; frozen.write_bytes(raw)
        r = _spatial.inspect(frozen,unit_evidence,evidence_sha256,projection,projection_sha256)
        doc = ezdxf.readfile(frozen,errors='strict')
    for k in ('sourceSHA256','unitEvidenceSHA256','projectionEvidenceSHA256'):
        if r[k]!=s[k]: raise ValueError('Annotation binding mismatch: '+k)
    e = doc.entitydb.get(handle)
    if e is None or e not in doc.modelspace() or e.dxftype()!='LWPOLYLINE':
        raise ValueError('Only explicit top-level lightweight polyline supported')
    d=e.dxf; layer=doc.layers.get(d.layer) if d.layer in doc.layers else None
    if layer is None or layer.is_off() or layer.is_frozen() or d.get('invisible',0) or tuple(d.extrusion) not in ((0,0,1),(0,0,-1)) or d.thickness!=0:
        raise ValueError('Hidden, unresolved or nonplanar annotation')
    if not 2<=len(e)<=256: raise ValueError('Annotation vertex budget exceeded')
    plane=r['projectionEvidence']; origin,u,v=(Vec3(plane[k]) for k in ('originMetres','uAxis','vAxis')); n=u.cross(v)
    pts=[]; widths=[]; world=[]
    if not math.isfinite(d.const_width) or d.const_width<0: raise ValueError('Invalid display width')
    for x,y,a,b,bulge in e.get_points('xyseb'):
        if not all(math.isfinite(q) for q in (x,y,a,b,bulge)) or min(a,b)<0 or bulge:
            raise ValueError('Curved or invalid annotation segment')
        w=e.ocs().to_wcs(Vec3(x,y,d.elevation))*r['metresPerUnit']; delta=w-origin
        if any(not math.isfinite(q) or abs(q)>_spatial.MAX_COORD for q in w) or abs(delta.dot(n))>TOL:
            raise ValueError('Annotation outside evidenced plane')
        pts.append((delta.dot(u),delta.dot(v))); world.append(list(w)); widths.append([a,b])
    pairs=list(zip(pts,pts[1:]+pts[:1])) if e.closed else list(zip(pts,pts[1:]))
    lines=[LineString(pair) for pair in pairs]
    if any(l.length<=TOL for l in lines): raise ValueError('Degenerate native segment')
    polygons,left=faces(lines)
    union=unary_union([p.boundary for p in polygons])
    segments=[{'segmentIndex':i,'endpointsUVMetres':list(pair),'endpointsWorldMetres':[world[i],world[(i+1)%len(world)]],
               'displayWidthsSourceUnits':widths[i],'usedLengthM':l.intersection(union).length,
               'unusedGeometry':mapping(l.difference(union))} for i,(pair,l) in enumerate(zip(pairs,lines))]
    overlaps=[{'segments':[j,i],'lengthM':length} for i,l in enumerate(lines) for j,m in enumerate(lines[:i]) if (length:=l.intersection(m).length)>TOL]
    snap=[tuple(round(q/grid)*grid for q in p) for p in pts]
    snap_pairs=list(zip(snap,snap[1:]+snap[:1])) if e.closed else list(zip(snap,snap[1:]))
    snap_lines=[LineString(p) for p in snap_pairs if p[0]!=p[1]]
    snapped,_=faces(snap_lines) if snap_lines else ([],[])
    records={tuple(x['handlePath']):x for x in r['records']}
    reports=[]
    for p in polygons:
        labels=[single_area_label(path,records,p) for path in paths]
        labels.extend(split_area_label(g, records, p) for g in groups)
        independent=ring_area(p.exterior)-math.fsum(ring_area(h) for h in p.interiors)
        if not math.isclose(independent,p.area,rel_tol=1e-10,abs_tol=1e-10): raise ValueError('Independent area mismatch')
        count=sum(l['status']=='interior-area' for l in labels)
        reports.append({'geometry':mapping(p),'rawAreaM2':p.area,'independentAreaM2':independent,'labels':labels,
                        'labelStatus':'competing' if count>1 else 'unique-selected' if count==1 else 'missing'})
    return {'sourceSHA256':s['sourceSHA256'],'selectionSHA256':selection_sha256,'projectionEvidenceSHA256':projection_sha256,
            'unitEvidenceSHA256':s['unitEvidenceSHA256'],'handle':handle,'nativeClosedFlag':bool(e.closed),'constantDisplayWidthSourceUnits':d.const_width,
            'sourceSegments':segments,'sourceOverlaps':overlaps,'rawFaces':reports,
            'unassignedAreaPaths':[single_area_label(path,records,None) for path in paths] if not polygons else [],
            'unassignedSplitAreaGroups':[split_area_label(g,records,None) for g in groups] if not polygons else [],'rawAreaM2':sum(p.area for p in polygons),
            'rawUnpolygonized':left,'openEndpointDistanceM':None if e.closed else math.dist(pts[0],pts[-1]),
            'endToEarlierSegmentsM':None if e.closed or len(lines)<2 else min(Point(pts[-1]).distance(l) for l in lines[:-1]),
            'snapGridM':grid,'snapAreaM2':sum(p.area for p in snapped),'snapFaceCount':len(snapped),'snapCollapsedSegments':len(lines)-len(snap_lines),
            'maxGridDisplacementM':max(math.dist(a,b) for a,b in zip(pts,snap)), 'snapDiagnosticOnly':True,
            'reviewStatus':'pending','candidateOnly':True,'intakeReady':False,'quantityAllowed':False,'engineeringApproved':False}


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('source',type=Path)
    for name in ('selection','projection','unit-evidence'):
        p.add_argument('--'+name,type=Path,required=name!='unit-evidence')
        p.add_argument('--'+('evidence' if name=='unit-evidence' else name)+'-sha256',required=name!='unit-evidence')
    a=p.parse_args()
    print(json.dumps(inspect(a.source,a.selection,a.selection_sha256,a.projection,a.projection_sha256,a.unit_evidence,a.evidence_sha256),ensure_ascii=False,allow_nan=False,indent=2))
    return 2


if __name__=='__main__':
    raise SystemExit(main())
