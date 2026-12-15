"""Batch review of split m + superscript 2 CAD labels on one pinned level.

Both source curves and TEXT pairs are explicitly selected. Work in the project's
XY metres. Do not extrapolate, bridge a gap, tune a shape to its annotation,
or turn a review match into a quantity or a new BIM room.
"""
import argparse
from collections import Counter
import hashlib
import importlib.util
import json
import math
from pathlib import Path
import re
import tempfile

import ezdxf
from shapely import get_parts, intersection, STRtree, union_all
from shapely.geometry import LineString, Point, Polygon, box, mapping
from shapely.ops import polygonize


def sibling(name):
    spec = importlib.util.spec_from_file_location(name, Path(__file__).with_name(name + '.py'))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


intake = sibling('dxf-instance-intake')
wall = sibling('dxf-wall-strip-candidates')
GRID = 1e-7
HALF_DISPLAY_UNIT = .005
COLORS = {'model-review': 4, 'model-conflict': 1, 'shared-cell': 6, 'area-conflict': 1,
          'outline-review': 3, 'on-boundary': 2, 'no-cell': 30, 'inset': 8}


def require(ok, message):
    if not ok:
        raise ValueError(message)


def load(path, sha, maximum):
    return json.loads(wall.checked_bytes(path, sha, maximum), object_pairs_hook=wall.unique)


def finite(values, length):
    return isinstance(values, list) and len(values) == length and all(
        type(v) in (float, int) and math.isfinite(v) and abs(v) <= 1e6 for v in values)


def source_bytes(source, selection, evidence):
    raw = wall.checked_bytes(source, selection['sourceSHA256'], intake.MAX_BYTES)
    header = unit = intake.explicit_insunits(raw)
    state = 'explicit-header'
    if header == 0:
        require(evidence, 'Unitless drawing requires evidence')
        ev = intake.read_unit_evidence(evidence, selection['unitEvidenceSHA256'], selection['sourceSHA256'])
        frame = ev['coordinateFrame']
        require(frame['frameId'] == selection['levelId'] and frame['rotationDegrees'] == 0
                and frame['offsetMetres'] == selection['offsetM'], 'Evidence frame mismatch')
        unit, state = ev['insunits'], ev['reviewState']
    else:
        require(not evidence and selection['unitEvidenceSHA256'] is None, 'Header cannot be overridden')
    require(unit in intake.UNITS, 'Unsupported units')
    with tempfile.TemporaryDirectory() as d:
        f = Path(d)/'source.dxf'
        f.write_bytes(raw)
        doc = ezdxf.readfile(f, errors='strict')
    audit = doc.audit()
    require(not audit.errors and not audit.fixes and doc.header.get('$INSUNITS') == header,
            'DXF audit failed or header mismatch')
    return doc, intake.UNITS[unit], state


def read_frame(doc, s, scale):
    bounds = s['boundsM']
    require(finite(bounds, 4) and bounds[0] < bounds[2] and bounds[1] < bounds[3], 'Invalid bounds')
    frame = box(*bounds)
    entities = {e.dxf.handle:e for e in doc.modelspace()}
    used = set()

    def entity(h, allowed):
        require(isinstance(h,str) and h not in used and h in entities
                and entities[h].dxftype() in allowed, 'Missing, reused or unsupported entity')
        used.add(h)
        e = entities[h]
        layer = doc.layers.get(e.dxf.layer)
        require(not layer.is_off() and not layer.is_frozen() and not e.dxf.get('invisible',0)
                and not e.dxf.get('thickness',0) and tuple(e.dxf.extrusion) == (0,0,1),
                'Hidden, thick or non-planar entity')
        return e

    def xy(p):
        require(len(p)==2 or p[2]==0, 'Non-planar coordinate')
        coord = [float(p[i])*scale+s['offsetM'][i] for i in range(2)]
        require(finite(coord,2) and frame.covers(Point(coord)), 'Outside declared frame')
        return coord

    edges = []
    for h in s['edges']:
        e = entity(h, ('LINE','LWPOLYLINE'))
        if e.dxftype() == 'LINE':
            points = [xy(e.dxf.start), xy(e.dxf.end)]
        else:
            require(not e.has_arc and not e.has_width and not e.dxf.elevation, 'Unsupported polyline')
            points = [xy(p) for p in e.get_points('xy')]
            if e.closed and points[0]!=points[-1]:
                points.append(points[0])
        require(len(points)>1, 'Empty linework')
        for a,b in zip(points, points[1:]):
            require(math.dist(a,b)>GRID and len(edges)<4096, 'Degenerate or excessive linework')
            edges.append((h,LineString([a,b])))
    labels = []
    for pair in s['labels']:
        require(set(pair)=={'area','exponent','scope'} and pair['scope'] in ('plan','inset'), 'Bad label')
        a,b = (entity(pair[k],('TEXT',)).dxf for k in ('area','exponent'))
        require(a.layer == b.layer and a.style == b.style and
                all(not t.rotation and not t.halign and not t.valign and not t.text_generation_flag
                    and t.height > 0 for t in (a,b)), 'Unsupported text placement')
        match = re.fullmatch(r'([0-9]{1,6}\.\d{2})[mM]', a.text.strip())
        require(match and float(match[1])>0 and b.text=='2' and 0<b.height<a.height
                and .5 <= (b.insert.x-a.insert.x)/a.height <= 9
                and .1 < (b.insert.y-a.insert.y)/a.height < 1.5, 'Missing raised square-metre exponent')
        xy(b.insert)
        labels.append(dict(pair, point=Point(xy(a.insert)), areaM2=float(match[1])))
    return edges, labels


def profiles(model, s):
    require(model['id']==s['projectId'] and model['revision']==s['revision'] and model['units']=='m',
            'Stale project or revision')
    levels = [l for l in model['levels'] if l['id']==s['levelId']]
    require(len(levels)==1 and levels[0]['elevation']==s['elevationM'], 'Wrong level or elevation')
    buildings = [b for b in model['buildings'] if b['id']==levels[0]['buildingId']]
    require(len(buildings)==1, 'Ambiguous building')
    origin = buildings[0]
    phase = {a['objectId']:a.get('phase') for a in model['bim'].get('assignments',[])}
    active = {}
    for r in model['bim']['authoring']['rooms']:
        if r['levelId']!=s['levelId'] or (phase.get(r['id']) or r.get('phase'))=='demolished':
            continue
        rings = [[(x+origin['x'],y+origin['y']) for x,y in ring] for ring in [r['profile'],*r['holes']]]
        poly = Polygon(rings[0],rings[1:])
        require(poly.is_valid and poly.area>0 and r['id'] not in active, 'Invalid room inventory')
        active[r['id']] = poly
    return active


def endpoint_review(edges, network):
    """Report close source endpoints with degree one. Never join endpoints."""
    degree = Counter(pt for part in get_parts(network)
                     for pt in (part.coords[0],part.coords[-1]))
    original = {}
    for handle, line in edges:
        for p in line.coords:
            original.setdefault(p,set()).add(handle)
    candidates = sorted(original)
    tree = STRtree([Point(p) for p in candidates])
    ends = []
    for xy in sorted(k for k in degree if degree[k] == 1):
        refs = tree.query(Point(xy),predicate='dwithin',distance=GRID)
        if len(refs) == 1:
            ends.append(candidates[refs[0]])
    nodes = [Point(p) for p in ends]
    index = STRtree(nodes)
    pairs = []
    for i,pt in enumerate(nodes):
        for j in sorted(index.query(pt,predicate='dwithin',distance=.002)):
            if j <= i:
                continue
            a,b = ends[i],ends[j]
            require(len(pairs)<4096, 'Excessive endpoint pairs')
            pairs.append(dict(id=f'G{len(pairs)+1:03}',aM=a,bM=b,gapMm=math.dist(a,b)*1000,
                              aHandles=sorted(original[a]),bHandles=sorted(original[b])))
    return dict(degreeOne=sum(v == 1 for v in degree.values()),traceableEnds=len(ends),
                searchRadiusMm=2,automaticRepairs=0,pairs=pairs)


def classify(edges, labels, rooms, network):
    # Only actual finite selected segments participate. Holes stay in the face.
    cells = list(polygonize(network))
    rows = []
    for i, label in enumerate(labels,1):
        pt = label['point']
        row = dict(code=f'R{i:03}',areaHandle=label['area'],exponentHandle=label['exponent'],
                   annotatedAreaM2=label['areaM2'],anchorM=None,modelIds=[],outlineM=None,
                   areaM2=None,deltaM2=None,sourceEdges=[],competingLabels=[],status='inset')
        rows.append(row)
        if label['scope']=='inset':
            continue
        row['anchorM'] = list(pt.coords[0])
        hits = [k for k,g in rooms.items() if g.covers(pt)]
        row['modelIds'] = hits
        if len(hits)>1:
            row['status']='model-conflict'
            continue
        if hits:
            poly = rooms[hits[0]]
            if not poly.contains(pt):
                row['status']='on-boundary'
                continue
        else:
            if any(g.distance(pt)<=GRID for _,g in edges):
                row['status']='on-boundary'
                continue
            containing = [g for g in cells if g.contains(pt)]
            if len(containing)!=1:
                row['status']='no-cell'
                continue
            poly = containing[0]
            row['sourceEdges'] = sorted({h for h,g in edges if
                intersection(g,poly.boundary,grid_size=GRID).length > GRID})
        row['outlineM'] = mapping(poly)['coordinates']
        row['competingLabels'] = [other['area'] for other in labels if other is not label and
                                  other['scope']=='plan' and poly.covers(other['point'])]
        row['areaM2'] = poly.area
        row['deltaM2'] = poly.area-label['areaM2']
        if row['competingLabels']:
            row['status']='shared-cell'
        elif not hits and any(poly.intersection(r).area>1e-8 for r in rooms.values()):
            row['status']='model-conflict'
        elif abs(row['deltaM2']) >= HALF_DISPLAY_UNIT-1e-10:
            row['status']='model-conflict' if hits else 'area-conflict'
        else:
            row['status']='model-review' if hits else 'outline-review'
    return rows


# Diagnose crossing dashed pairs independently. Never use area agreement to
# identify a pair or select a preferred result. Distances are in model metres.
PAIR_MAX = .10
END_DRIFT = .001
PARALLEL_SINE = 1e-5
MAX_TRIALS = 16


def pair_spacing(a,b):
    start,end = a.coords
    p,q = b.coords
    ux,uy = ((end[i]-start[i])/a.length for i in range(2))
    if (q[0]-p[0])*ux+(q[1]-p[1])*uy < 0:
        p,q = q,p
    offsets = []
    for x,y in ((p[0]-start[0],p[1]-start[1]), (q[0]-end[0],q[1]-end[1])):
        if abs(x*ux+y*uy)>END_DRIFT:
            return None
        offsets.append(y*ux-x*uy)
    if (offsets[0]*offsets[1]<=0 or min(map(abs,offsets))<=GRID
            or max(map(abs,offsets))>PAIR_MAX+1e-12
            or abs(offsets[0]-offsets[1])>PARALLEL_SINE*b.length):
        return None
    return abs(sum(offsets))/2


def crossing_pairs(doc,edges):
    """Only explicit WINDOW/DASH LINEs crossing two distinct WALL LINEs.

    Require intersections strictly inside all finite segments. A return at
    an endpoint, a duplicate wall or a by-layer type is not sufficient.
    """
    walls, dashed = {}, {}
    for h,g in edges:
        e = doc.entitydb[h]
        if e.dxftype()!='LINE':
            continue
        if e.dxf.layer.upper()=='WALL':
            walls[h] = g
        if e.dxf.layer.upper()=='WINDOW' and e.dxf.linetype.upper()=='DASH':
            dashed[h] = g
    wall_ids = sorted(walls)
    index = STRtree([walls[h] for h in wall_ids])
    hits = {}
    for h,a in sorted(dashed.items()):
        inside = {}
        for i in index.query(a,predicate='crosses'):
            k = wall_ids[i]
            w = walls[k]
            pt = a.intersection(w)
            if min(pt.distance(a.boundary),pt.distance(w.boundary))>GRID:
                inside[k] = a.project(pt)
        if len(inside)>=2:
            hits[h] = inside
    choices = []
    degree = Counter()
    handles = sorted(hits)
    for i,h in enumerate(handles):
        for k in handles[i+1:]:
            spacing = pair_spacing(dashed[h],dashed[k])
            if spacing is None:
                continue
            common = sorted(hits[h].keys() & hits[k].keys())
            if len(common)<2:
                continue
            spans = [[hits[handle][w] for w in common] for handle in (h,k)]
            if any(max(s)-min(s)<=GRID for s in spans):
                continue
            degree.update((h,k))
            choices.append(dict(handles=[h,k],spacingMm=spacing*1000,wallHandles=common))
            if len(choices)>4096:
                return [],[],True
    pairs = [p for p in choices if all(degree[h]==1 for h in p['handles'])]
    return pairs, sorted(h for h,n in degree.items() if n>1), False


def sensitivity(doc,edges,labels,rooms,rows):
    pairs,ambiguous,overflow = crossing_pairs(doc,edges)
    result = dict(status='complete',ambiguousHandles=ambiguous,trials=[],appliedEdits=0,
                  eligibleForTakeoff=False,maxSpacingMm=PAIR_MAX*1000,maxEndDriftMm=END_DRIFT*1000,
                  maxParallelSine=PARALLEL_SINE,maxTrials=MAX_TRIALS)
    todo = []
    for pair in pairs:
        selected = [i for i,r in enumerate(rows)
                    if r['status'] in ('area-conflict','outline-review')
                    and set(pair['handles']).intersection(r['sourceEdges'])]
        if selected:
            todo.append((pair,selected))
    if overflow or len(todo)>MAX_TRIALS:
        result['status'] = 'limit-exceeded'
        return result
    for pair,selected in todo:
        kept = [(h,g) for h,g in edges if h not in pair['handles']]
        network = union_all([g for _,g in kept],grid_size=GRID)
        # Reclassify all anchors to keep collisions and BIM overlaps visible.
        alternative = classify(kept,labels,rooms,network)
        for i in selected:
            original,other = rows[i],alternative[i]
            change = None if other['areaM2'] is None else other['areaM2']-original['areaM2']
            trial = dict(pair,id=f"T{len(result['trials'])+1:03}",code=original['code'],
                         areaHandle=original['areaHandle'],originalStatus=original['status'],
                         originalAreaM2=original['areaM2'],changeM2=change,
                         comparison={k:other[k] for k in ('status','outlineM','areaM2','deltaM2',
                                                           'sourceEdges','competingLabels')})
            result['trials'].append(trial)
    return result


def review(source, project, selection, digest, evidence=None):
    s = load(selection,digest,524288)
    require(set(s)==set(('sourceSHA256 projectSHA256 unitEvidenceSHA256 projectId revision levelId '
                         'elevationM offsetM boundsM frameReference edges labels').split()), 'Bad fields')
    require(type(s['revision']) is int and type(s['elevationM']) in (float,int)
            and math.isfinite(s['elevationM']) and finite(s['offsetM'],2)
            and all(isinstance(s[k],str) and 0<len(s[k])<=160 and s[k].isprintable()
                    for k in ('projectId','levelId','frameReference'))
            and isinstance(s['edges'],list) and 1<=len(s['edges'])<=4096
            and isinstance(s['labels'],list) and 1<=len(s['labels'])<=256, 'Invalid selection')
    model = load(project,s['projectSHA256'],32*1024**2)
    rooms = profiles(model,s)
    doc,scale,state = source_bytes(source,s,evidence)
    edges,labels = read_frame(doc,s,scale)
    network = union_all([g for _,g in edges],grid_size=GRID)
    rows = classify(edges,labels,rooms,network)
    return dict(schema='ta.dxf-area-conflicts/1',selectionSHA256=digest,unitState=state,
                sourceSHA256=s['sourceSHA256'],projectSHA256=s['projectSHA256'],projectId=s['projectId'],
                revision=s['revision'],levelId=s['levelId'],elevationM=s['elevationM'],
                frameReference=s['frameReference'],offsetM=s['offsetM'],gridM=GRID,
                endpointReview=endpoint_review(edges,network),
                pairReview=sensitivity(doc,edges,labels,rooms,rows),
                selectedSegments=len(edges),counts=dict(Counter(r['status'] for r in rows)),rows=rows,
                readyForConstruction=False,engineeringApproved=False,quantityEligible=False,
                solverEligible=False),edges


def write_dxf(report,edges,path):
    doc=ezdxf.new('R2013',units=4)
    doc.appids.add('TA_AREA')
    doc.layers.add('TA_SOURCE',color=8)
    doc.layers.add('TA_REVIEW',color=7)
    doc.layers.add('TA_TEST_PAIR',color=30)
    doc.layers.add('TA_TEST_CELL',color=4)
    doc.layers.add('TA_OPEN_ENDS',color=5)
    for status,color in COLORS.items():
        doc.layers.add('TA_'+status.upper(),color=color)
    ms=doc.modelspace()

    def tag(e,role,handle='',room=''):
        data = [report['selectionSHA256'],report['sourceSHA256'],report['projectSHA256'],
                str(report['revision']),role,handle,room]
        e.set_xdata('TA_AREA',[(1000,x) for x in data])
        return e

    def mm(p):
        return tuple(v*1000 for v in p)

    for h,g in edges:
        tag(ms.add_line(*map(mm,g.coords),dxfattribs={'layer':'TA_SOURCE'}),'source',h)
    left=max(g.bounds[2] for _,g in edges)*1000+1500
    top=max(g.bounds[3] for _,g in edges)*1000
    head=f"REV {report['revision']}   {report['levelId']}   REVIEW ONLY   mm   |   ID  CAD  status  label m2  outline m2  delta m2"
    tag(ms.add_text(head,height=220,dxfattribs={'layer':'TA_REVIEW'}).set_placement((left,top+650)),'header')
    for i,r in enumerate(report['rows']):
        status=r['status']
        attrs={'layer':'TA_'+status.upper()}
        h,code=r['areaHandle'],r['code']
        if r['anchorM'] is not None:
            tag(ms.add_text(code,height=130,dxfattribs=attrs).set_placement(mm(r['anchorM'])),'anchor',h,code)
        for index,ring in enumerate(r['outlineM'] or []):
            tag(ms.add_lwpolyline([mm(p) for p in ring[:-1]],close=True,dxfattribs=attrs),
                'hole' if index else 'outer',h,code)
        values='--  --' if r['areaM2'] is None else f"{r['areaM2']:.6f}  {r['deltaM2']:+.6f}"
        line=f"{code}  {h}  {status}  {r['annotatedAreaM2']:.2f}  {values}"
        tag(ms.add_text(line,height=195,dxfattribs=attrs).set_placement((left,top-i*440)),'row',h,code)
    for pair in report['endpointReview']['pairs']:
        center = tuple((a+b)*500 for a,b in zip(pair['aM'],pair['bM']))
        layer = {'layer':'TA_OPEN_ENDS'}
        tag(ms.add_circle(center,75,dxfattribs=layer),'gap-location','',pair['id'])
        text = f"{pair['id']} {pair['gapMm']:.4f}mm"
        tag(ms.add_text(text,height=65,dxfattribs=layer).set_placement((center[0]+90,center[1]+90)),
            'gap-note','',pair['id'])
    by_handle = dict(edges)
    for i,test in enumerate(report['pairReview']['trials']):
        ident,code = test['id'],test['code']
        for handle in test['handles']:
            tag(ms.add_line(*map(mm,by_handle[handle].coords),dxfattribs={'layer':'TA_TEST_PAIR'}),
                'test-line',handle,ident)
        comp = test['comparison']
        for j,ring in enumerate(comp['outlineM'] or []):
            tag(ms.add_lwpolyline([mm(p) for p in ring[:-1]],close=True,
                                  dxfattribs={'layer':'TA_TEST_CELL'}),
                'test-hole' if j else 'test-outer',test['areaHandle'],ident)
        values = '--' if comp['areaM2'] is None else f"{comp['areaM2']:.6f}  {comp['deltaM2']:+.6f}"
        text = f"TEST ONLY  {ident}  {code}  omit {' + '.join(test['handles'])}  {comp['status']}  {values}"
        y = top-(len(report['rows'])+i+1)*440
        tag(ms.add_text(text,height=180,dxfattribs={'layer':'TA_TEST_CELL'}).set_placement((left,y)),
            'test-row',test['areaHandle'],ident)
    doc.saveas(path)


def render_atlas(cases):
    """Combine trusted in-memory results only for identical source and model bytes."""
    levels=set()
    data=[]
    for report,edges in cases:
        current=tuple(report[k] for k in ('sourceSHA256','projectSHA256','projectId','revision'))
        if not data:
            base=current
        require(current==base and report['levelId'] not in levels, 'Mixed or duplicate level packages')
        levels.add(report['levelId'])
        data.append(dict(report=report,edges=[[h,*g.coords] for h,g in edges]))
    require(data, 'Empty atlas')
    payload=json.dumps(data,ensure_ascii=True,allow_nan=False,separators=(',',':')).replace('<',r'\u003c')
    return Path(__file__).with_suffix('.html').read_text(encoding='utf-8').replace('__BOUND_DATA__',payload)


if __name__ == '__main__':
    cli=argparse.ArgumentParser(description=__doc__)
    for arg in ('source','project','selection','digest','output'):
        cli.add_argument(arg)
    cli.add_argument('--evidence')
    args=cli.parse_args()
    report, edges=review(args.source,args.project,args.selection,args.digest,args.evidence)
    out=Path(args.output)
    out.mkdir(exist_ok=False)
    target=out/'conflicts.dxf'
    write_dxf(report,edges,target)
    report['dxfSHA256']=hashlib.sha256(target.read_bytes()).hexdigest()
    (out/'review.json').write_text(json.dumps(report,indent=2,ensure_ascii=False,allow_nan=False)+'\n',encoding='utf-8')
    (out/'index.html').write_text(render_atlas([(report,edges)]),encoding='utf-8')
    print(json.dumps(report['counts']))
