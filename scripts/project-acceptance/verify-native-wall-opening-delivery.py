"""Independent planar wall/jamb check of an existing reviewed-floor delivery."""
import math
import json
import sys
from pathlib import Path
import importlib.util

spec = importlib.util.spec_from_file_location('room_gate', Path(__file__).with_name('review-projected-cad-room-batch.py'))

def require(ok, message):
    if not ok:
        raise ValueError(message)


def scalar(x):
    require(type(x) in (int, float) and math.isfinite(x), 'Nonfinite dimension')
    return x


def point(p):
    require(isinstance(p, list) and len(p) == 2, 'Invalid XY')
    return tuple(map(scalar, p))


TOL = 1e-9


def same_segment(a, b):
    return any(all(math.dist(p, q) <= TOL for p, q in zip(a, v)) for v in (b, b[::-1]))


def check_pair(actual, expected):
    require(len(actual) == len(expected) == 2, 'Expected two finite native lines')
    require(any(all(same_segment(a, b) for a, b in zip(actual, e)) for e in (expected, expected[::-1])),
            'Native paired line geometry differs from delivered model')


def verify_geometry(model, mapping, read_pair):
    """read_pair returns actual projected lines in delivered model XY metres."""
    a = model['bim']['authoring']
    def index(rows, name):
        by = {r['id']: r for r in rows}
        require(len(by) == len(rows), 'Duplicate '+name)
        return by
    walls, openings, nodes = (index(a[k], k) for k in ('walls', 'openings', 'nodes'))
    levels = index(model['levels'], 'levels')
    types = index(model['bim']['types'], 'types')
    assignments = {r['objectId']: r['typeId'] for r in model['bim'].get('assignments', [])}
    require(len(assignments) == len(model['bim'].get('assignments', [])), 'Duplicate type assignment')
    def effective_type(obj):
        tid = assignments.get(obj['id'], obj.get('typeId'))
        return types[tid] if tid is not None else {}
    by = {m['objectId']: m for m in mapping}
    require(len(by) == len(mapping), 'Duplicate mapped object')
    frames, checked = {}, []
    for m in mapping:
        if m['category'] != 'wall':
            continue
        w = walls[m['objectId']]; level = levels[m['levelId']]
        require(w['levelId'] == m['levelId'], 'Wall level mismatch')
        n, z = (nodes[w[k]] for k in ('startNodeId', 'endNodeId'))
        require(all(q['buildingId'] == level['buildingId'] and not q.get('gridXId') and not q.get('gridYId') for q in (n,z)), 'Unsupported wall node binding')
        p, q = (point([v['x'],v['y']]) for v in (n,z))
        length = math.dist(p,q)
        layers = effective_type(w).get('construction', {}).get('layers', [])
        thick = sum(scalar(v['thickness']) for v in layers) if layers else scalar(w['thickness'])
        require(length > TOL and thick > TOL, 'Degenerate wall')
        ux,uy = (q[0]-p[0])/length,(q[1]-p[1])/length
        def at(s,t,p=p,ux=ux,uy=uy):
            return p[0]+s*ux-t*uy,p[1]+s*uy+t*ux
        faces = [[at(0,t),at(length,t)] for t in (-thick/2,thick/2)]
        check_pair(read_pair(m),faces)
        frames[w['id']] = (at,length,thick,m)
        checked.append({'objectId':w['id'],'category':'wall','lengthM':length,'thicknessM':thick})
    for m in mapping:
        if m['category'] not in ('door','window'):
            continue
        o = openings[m['objectId']]
        require(o['kind'] == m['category'] and o['wallId'] == m['hostId'], 'Opening host/kind mismatch')
        at,length,thick,host = frames[o['wallId']]
        require(all(m[k] == host[k] for k in ('levelId','sourceSHA256','projectionEvidenceSHA256','unitEvidenceSHA256','translation')), 'Opening host source/frame mismatch')
        width = scalar(effective_type(o).get('parameters', {}).get('width',o['width']))
        offset = scalar(o['offset'])
        require(o['anchor'] == 'start' and width > TOL and offset >= 0 and offset+width <= length+TOL, 'Unsupported opening placement')
        jambs = [[at(s,t) for t in (-thick/2,thick/2)] for s in (offset,offset+width)]
        check_pair(read_pair(m),jambs)
        checked.append({'objectId':o['id'],'category':o['kind'],'widthM':width,'offsetM':offset,'hostId':o['wallId']})
    require(frames, 'No admitted walls checked')
    return checked


def verify(plan_path, plan_sha, model_path, model_sha, map_path, map_sha):
    gate = importlib.util.module_from_spec(spec); spec.loader.exec_module(gate)
    result = gate.replay(plan_path, plan_sha)
    room_check = gate.verify_delivered_rooms(result, model_path, model_sha, map_path, map_sha)
    model, source_map = gate.pinned_json(model_path,model_sha),gate.pinned_json(map_path,map_sha)
    plan = gate.pinned_json(plan_path,plan_sha)
    root = Path(plan_path).resolve().parent
    reports = {}
    for f in plan['floors']:
        s = f['selection']; source = gate.local_file(root,f['source']); projection = gate.local_file(root,f['projection'])
        unit = gate.local_file(root,f['unitEvidence']) if f['unitEvidence'] is not None else None
        r = gate.spatial.inspect(source,unit,s['unitEvidenceSHA256'],projection,s['projectionEvidenceSHA256'])
        require(all(r[k] == s[k] for k in ('sourceSHA256','unitEvidenceSHA256','projectionEvidenceSHA256')), 'Re-read source digest mismatch')
        records = {tuple(v['handlePath']):v for v in r['records']}
        require(len(records) == len(r['records']), 'Duplicate native path')
        reports[s['levelId']] = (s,records,[tuple(v['handlePath']) for v in r['omissions']])
    def read_pair(m):
        s,records,omitted = reports[m['levelId']]
        require(all(m[k] == s[k] for k in ('sourceSHA256','unitEvidenceSHA256','projectionEvidenceSHA256')), 'Mapped native source mismatch')
        translation = point(m['translation']); paths = [tuple(v) for v in m['sourcePaths']]
        require(len(paths)==2 and len(set(paths))==2, 'Two distinct source paths required')
        for v in m.get('reviewBindings', []):
            require(set(map(tuple,v['sourcePaths']))==set(paths) and all(v[k]==m[k] for k in ('levelId','sourceSHA256','unitEvidenceSHA256','projectionEvidenceSHA256','translation')), 'Conflicting shared source binding')
        pair=[]
        for path in paths:
            r=records[path]
            require(r['type']=='LINE' and not r.get('hiddenOrUnresolvedDisplay') and not r.get('invisible') and not any(path[:len(v)]==v for v in omitted), 'Unusable native line')
            pts=r['projection']['pointsMetres']; require(len(pts)==2, 'Invalid native line')
            line=[]
            for v in pts:
                require(abs(scalar(v['signedDistanceMetres']))<=TOL,'Nonplanar native line')
                p=point(v['uvMetres']); line.append(tuple(x+y for x,y in zip(p,translation)))
            pair.append(line)
        return pair
    return {'roomCrosscheck':room_check,'checkedObjects':verify_geometry(model,source_map['mapping'],read_pair),
            'engineeringApproved':False,'quantityEligible':False,'scope':'Current mapped planar wall faces and jambs only; no height/sill or receiving application approval.'}


if __name__=='__main__':
    try:
        require(len(sys.argv)==7,'Usage: PLAN SHA MODEL SHA MAP SHA')
        print(json.dumps(verify(*sys.argv[1:]),allow_nan=False))
    except (ValueError,KeyError,TypeError,OSError) as exc:
        print(str(exc),file=sys.stderr);sys.exit(1)
    sys.exit(2)
