"""Read selected rectangular room finish quantities from an issued stage ZIP.
Requires adjacent check-stage-slab-ifc.py. No client or professional approval.
"""
import argparse
import csv
import io
import json
import runpy
import zipfile
from decimal import Decimal as D
from pathlib import Path

slab = runpy.run_path(str(Path(__file__).with_name('check-stage-slab-ifc.py')))
require, sha = slab['require'], slab['sha']


def dec(v):
    n = D(str(v))
    require(n.is_finite(), 'nonfinite number')
    return n


def check(a, b):
    require((a is None and b is None) or (a is not None and b is not None and abs(dec(a)-dec(b)) <= D('1e-8')), f'quantity mismatch {a} vs {b}')


def rect(x, y, w, h):
    x, y, w, h = map(dec, (x, y, w, h))
    require(w > 0 and h > 0, 'positive rectangle required')
    return (x, y, x+w, y+h)


def ring(vertices, z):
    require(len(vertices) == 4, 'four corners required')
    pts = [(dec(p[0]), dec(p[1])) for p in vertices]
    if z is not None:
        for p in vertices:
            check(p[2], z)
    xs, ys = sorted({p[0] for p in pts}), sorted({p[1] for p in pts})
    require(len(xs) == len(ys) == 2 and set(pts) == {(x,y) for x in xs for y in ys}, 'rectangle required')
    require(all(a[0] == b[0] or a[1] == b[1] for a,b in zip(pts,pts[1:]+pts[:1])), 'invalid corner order')
    return (xs[0],ys[0],xs[1],ys[1])


def same_rect(a, b):
    for x,y in zip(a,b):
        check(x,y)


def audit(project, inp, result, quantities, materials, slab_id, hole_index, space_id, surface, exclusion_id):
    require(inp['project'] == project, 'input project mismatch')
    opt = inp['horizontalFinish']
    require(opt['expectedRevision'] == result['projectRevision'] == project['revision'] and result['projectId'] == project['id'] and result['projectSHA256'] == opt['expectedProjectSHA256'], 'model identity mismatch')
    require(opt['currency'] == result['currency'] == 'CNY' and project['units'] == 'm' and 'geometryMode' not in opt, 'restricted rectangular metre/CNY scope')
    sel, = opt['selections']; room, = result['rooms']
    require(sel['spaceId'] == room['spaceId'] == space_id and result['wholeProjectBudget'] is None, 'one selected room only')
    s, = [x for x in project['spaces'] if x['id'] == space_id]
    host, = [x for x in project['bim']['elements'] if x['id'] == slab_id]
    require(host['category'] == 'slab' and host['levelId'] == s['levelId'] == room['levelId'], 'host level mismatch')
    lev, = [x for x in project['levels'] if x['id'] == s['levelId']]
    b, = [x for x in project['buildings'] if x['id'] == lev['buildingId']]
    require(room['buildingId'] == b['id'], 'building mismatch')
    x,y = dec(b['x'])+dec(s['x']),dec(b['y'])+dec(s['y'])
    outer = rect(x,y,s['width'],s['depth']); gross = dec(s['width'])*dec(s['depth'])
    g = host['geometry']; require(g['kind'] == 'extrusion' and 0 <= hole_index < len(g['holes']), 'explicit hole required')
    hole = ring([[dec(p[0])+dec(b['x']),dec(p[1])+dec(b['y'])] for p in g['holes'][hole_index]],None)
    require(surface in ('floor','ceiling'), 'explicit surface required')
    require(len(quantities) == 2 and len(materials) == sum(len(inp['materialLayers'][k]) for k in ('floor','ceiling')), 'CSV row count mismatch')
    require(len(result['materialTakeoff']['lines']) == len(materials), 'material result row count mismatch')
    rows = []; face_cost = []; layer_cost = []
    for side,label in [('floor','楼地面'),('ceiling','吊顶')]:
        v, out = sel[side],room[side]; z = dec(lev['elevation'])+dec(v['offsetM'])
        check(out['elevationM'],z); same_rect(ring(out['outerVertices'],z),outer)
        ex = v['exclusions']; require(len(ex) == (1 if side == surface else 0) and len(out['exclusions']) == len(ex), 'unsupported exclusion scope')
        cut = D(0)
        if ex:
            h = ex[0]; require(h['id'] == out['exclusions'][0]['id'] == exclusion_id and h['source'], 'explicit exclusion required')
            same_rect(rect(x+dec(h['x']),y+dec(h['y']),h['width'],h['depth']),hole)
            same_rect(ring(out['exclusions'][0]['vertices'],z),hole)
            check(z,dec(lev['elevation'])+dec(g['z'])+(dec(g['height']) if side=='floor' else 0))
            require(outer[0]<hole[0]<hole[2]<outer[2] and outer[1]<hole[1]<hole[3]<outer[3], 'hole outside room')
            cut=(hole[2]-hole[0])*(hole[3]-hole[1])
        net = gross-cut
        for a,c in [(out['grossAreaM2'],gross),(out['deductionM2'],cut),(out['netAreaM2'],net)]: check(a,c)
        # Independent rectangular patch coverage: every patch lies inside the room,
        # excludes the hole, and has no positive overlap. Sum must match net area.
        def overlap(a,b):
            return max(D(0),min(a[2],b[2])-max(a[0],b[0]))*max(D(0),min(a[3],b[3])-max(a[1],b[1]))
        patches=[]; covered=D(0)
        for p in out['patches']:
            r=ring(p['vertices'],z); area=(r[2]-r[0])*(r[3]-r[1]); check(overlap(r,outer),area)
            if ex: check(overlap(r,hole),0)
            for q in patches: check(overlap(r,q),0)
            check(p['areaM2'],area); covered+=area; patches.append(r)
        check(covered,net)
        rate=None if v['rate'] is None else dec(v['rate']['value']); cost=None if rate is None else net*rate
        require(out['rate']==v['rate'], 'rate provenance mismatch'); check(out['amount'],cost); face_cost.append(cost)
        row, = [r for r in quantities if r[:2]==[space_id,label]]
        for a,c in zip(row[2:],[z,gross,cut,net,rate,cost],strict=True): check(None if a=='' else a,c)
        for layer in inp['materialLayers'][side]:
            l, = [r for r in result['materialTakeoff']['lines'] if r['surface']==side and r['id']==layer['id'] and r['spaceId']==space_id]
            require(all(l[k]==layer[k] for k in ('materialId','source','rate','wasteFraction','thicknessM')), 'layer provenance mismatch')
            volume=net*dec(layer['thicknessM']); purchase=None if layer['wasteFraction'] is None else volume*(1+dec(layer['wasteFraction']))
            amount=None if purchase is None or layer['rate'] is None else purchase*dec(layer['rate']['valuePerM3'])
            for a,c in [(l['installedVolumeM3'],volume),(l['procurementVolumeM3'],purchase),(l['amount'],amount)]: check(a,c)
            m, = [r for r in materials if r[:2]==[layer['materialId'],side]]
            for a,c in zip(m[2:],[layer['thicknessM'],volume,purchase,amount],strict=True): check(None if a=='' else a,c)
            layer_cost.append(amount)
        rows.append({'surface':side,'netAreaM2':str(net),'deductionM2':str(cut),'patches':len(patches),'amount':None if cost is None else str(cost)})
    for costs,report,total in [(face_cost,result,'selectedScopeTotal'),(layer_cost,result['materialTakeoff'],'selectedMaterialTotal')]:
        subtotal=sum(c for c in costs if c is not None); check(report['knownSubtotal'],subtotal); check(report[total],None if None in costs else subtotal)
    return rows


def receive(path, pin, task_id, slab_id, hole_index, space_id, surface, exclusion_id):
    base=slab['receive'](path,pin,slab_id)
    with zipfile.ZipFile(path) as z:
        read=lambda n:json.loads(z.read(n))
        project=read('bim-and-coordination/model-and-coordination/project.tensorarchitect-building.json')
        prefix='tasks/'+task_id+'/'
        inp=read(prefix+'resolved-input.json'); e=read(prefix+'execution.json')
        report=read('production-report.json'); report_task, = [t for t in report['tasks'] if t['id']==task_id]
        require(report_task==e, 'production report mismatch')
        require(e['id']==task_id and e['toolId']=='interiors.finishes' and e['status']=='calculated' and e['input']==inp, 'task identity mismatch')
        require(e['result']['engineeringApproved'] is False and e['result']['readyForConstruction'] is False, 'candidate only')
        table=lambda n:list(csv.reader(io.StringIO(z.read(prefix+'tables/'+n).decode('utf-8-sig'))))[1:]
        rows=audit(project,inp,e['result']['results'],table('horizontal-finish-quantities.csv'),table('horizontal-finish-materials.csv'),slab_id,hole_index,space_id,surface,exclusion_id)
    require(sha(Path(path).read_bytes())==pin,'source archive changed')
    return {'projectId':base['projectId'],'revision':base['revision'],'taskId':task_id,'surfaces':rows,'engineeringApproved':False,'scope':'selected rectangular finish/CSV/price reconciliation only'}


if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__)
    for name in ('archive','pin','task_id','slab_id','space_id','surface','exclusion_id'): p.add_argument(name)
    p.add_argument('hole_index',type=int)
    a=p.parse_args(); print(json.dumps(receive(a.archive,a.pin,a.task_id,a.slab_id,a.hole_index,a.space_id,a.surface,a.exclusion_id),indent=2))
