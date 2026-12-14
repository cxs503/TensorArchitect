"""Independent public synthetic CAD receiver; no TensorArchitect imports.
Run: python receive_authored_combined_finishes.py combined.json outdir
"""
import csv,json,sys,math
from pathlib import Path
import numpy as np
import ezdxf
from shapely.geometry import Polygon,box
from shapely.ops import unary_union
TOL=1e-7
APP='TA_FINISH_RECEIPT'

def area(v):
    a=np.asarray(v,float);return float(np.linalg.norm(np.cross(a[1]-a[0],a[2]-a[0]))/2+np.linalg.norm(np.cross(a[2]-a[0],a[3]-a[0]))/2)
def close(a,b):
    assert abs(a-b)<TOL,(a,b)
def coords(e):return np.array([e.dxf.get('vtx'+str(i)) for i in range(4)])

def validate_room(case):
    """Reuse the independent single-room geometry and price reference without writing CAD."""
    if not __debug__:
        raise RuntimeError('independent room assertions must be enabled')
    p,o,r=case['p'],case['options'],case['result']; q=r['rooms'][0]; rid=o['spaceId'];a=p['bim']['authoring']; room=next(x for x in a['rooms'] if x['id']==rid);l=next(x for x in p['levels'] if x['id']==room['levelId']);b=next(x for x in p['buildings'] if x['id']==l['buildingId']);
    profile=np.array(room['profile'],float); u=profile[1]-profile[0];u/=np.linalg.norm(u);v=np.array([-u[1],u[0]]); origin=profile[0]+[b['x'],b['y']];
    points=(profile-profile[0])@np.array([u,v]).T; lo=points.min(0);hi=points.max(0);origin+=lo[0]*u+lo[1]*v;W,D=hi-lo;perim=2*(W+D)
    def local(vertices):return (np.asarray(vertices)[:,:2]-origin)@np.array([u,v]).T
    rows=[]; polygons={};max_delta=0.;max_coord=0.;
    def add(role,patch,host,opening='',edge=''):
        nonlocal max_delta
        ar=area(patch['vertices']);max_delta=max(max_delta,abs(ar-patch['areaM2']));close(ar,patch['areaM2']);rows.append(dict(id=f'{rid}:{role}:{len(rows)}',room=rid,role=role,host=host,opening=opening or '',edge=edge or '',areaM2=patch['areaM2'],vertices=patch['vertices']))
    for role in ('floor','ceiling'):
        f=q['horizontal'][role];z=l['elevation']+o[role]['offsetM']; expected=box(0,0,W,D).difference(unary_union([box(h['x'],h['y'],h['x']+h['width'],h['y']+h['depth']) for h in o[role]['exclusions']]));polys=[]
        for patch in f['patches']:
            xyz=np.asarray(patch['vertices']);assert np.max(abs(xyz[:,2]-z))<TOL; poly=Polygon(local(xyz));assert poly.is_valid;polys.append(poly);add(role,patch,rid)
        union=unary_union(polys);close(union.symmetric_difference(expected).area,0);close(sum(x.area for x in polys),expected.area);close(f['netAreaM2'],expected.area);polygons[role]=expected
    details=[(sel,x) for sel in o['selections'] for x in sel['revealDetails']];assert len(details)==1,'single declared opening required';sel,detail=details[0];opening=next(x for x in a['openings'] if x['id']==detail['openingId']);assert opening['wallId']==sel['wallId'] and opening['kind']=='door' and opening['sill']==0;typ=next(t for t in p['bim']['types'] if t['id']==opening['typeId']);width=typ['parameters']['width'];height=typ['parameters']['height'];top=o['ceiling']['offsetM'];bottom=o['floor']['offsetM'];sk=(perim-width)*o['skirtingHeightM'];gross=perim*(top-bottom);net=gross-width*height
    for d in q['wall']['details']:
        host=next(w for w in a['walls'] if w['id']==d['wallId']);nodes={n['id']:n for n in a['nodes']}; start=np.array([nodes[host['startNodeId']][k] for k in ('x','y')])+[b['x'],b['y']]; end=np.array([nodes[host['endNodeId']][k] for k in ('x','y')])+[b['x'],b['y']]; tangent=(end-start)/np.linalg.norm(end-start); normal=np.array([-tangent[1],tangent[0]]);side=1 if d['side']=='left' else -1
        for patch in d['patches']:
            xyz=np.array(patch['vertices']);assert xyz[:,2].min()>=l['elevation']+bottom-TOL and xyz[:,2].max()<=l['elevation']+top+TOL
            if patch['role']!='reveal':assert np.max(abs((xyz[:,:2]-start)@normal-side*host['thickness']/2))<TOL
            add(patch['role'],patch,d['wallId'],patch['openingId'],patch['edge'])
    totals={role:sum(x['areaM2'] for x in rows if x['role']==role) for role in ('floor','ceiling','wall','skirting','reveal')};depth=detail['depthM'];assert depth['sill']==0;expected={'floor':polygons['floor'].area,'ceiling':polygons['ceiling'].area,'wall':net-sk,'skirting':sk,'reveal':height*(depth['start']+depth['end'])+width*depth['head']}
    for role in totals:close(totals[role],expected[role])
    # Independently price each room/host/role using its declared quote, never
    # a fixture-wide default. Wall roles with exactly zero geometry cost zero
    # even if unquoted; a missing horizontal quote remains unknown.
    groups={}
    for role in ('floor','ceiling'):
        groups[('',role)]=(totals[role],o[role]['rate'])
    for sel in o['selections']:
        host=sel['wallId']
        for role in ('wall','skirting','reveal'):
            key=(host,role);assert key not in groups,'ambiguous repeated host segment'
            groups[key]=(sum(x['areaM2'] for x in rows if x['host']==host and x['role']==role),sel['rates'][role])
    price=0.;unpriced=0;seen=set()
    for line in r['lines']:
        key=(line.get('wallId',''),line['role']);assert key in groups and key not in seen;seen.add(key)
        qty,rate=groups[key];close(line['areaM2'],qty);assert line['rate']==rate
        amount=0. if key[0] and qty==0 else None if rate is None else qty*rate['value']
        if amount is None:
            assert line['amount'] is None;unpriced+=1
        else:
            close(line['amount'],amount);price+=amount
    assert seen==set(groups) and len(r['unpriced'])==unpriced
    close(r['knownSubtotal'],price)
    if unpriced:assert r['selectedScopeTotal'] is None
    else:close(r['selectedScopeTotal'],price)
    margin=top-bottom-o['requiredClearHeightM'];status='boundary-review' if abs(margin)<=1e-9 else 'above-target' if margin>0 else 'below-target'
    assert r['heightStatus']==status
    if unpriced or status!='above-target':assert r['heightAndPriceGatedSelectedScopeTotal'] is None
    else:close(r['heightAndPriceGatedSelectedScopeTotal'],price)
    return rows, totals, {'maxAreaErrorM2':max_delta,'subtotalCNY':price,'unpricedLines':unpriced,'heightStatus':status}

def run(case,output):
    p,o,r=case['p'],case['options'],case['result']; rid=o['spaceId'];top=o['ceiling']['offsetM']
    rows,totals,reference=validate_room(case);max_delta=reference['maxAreaErrorM2'];max_coord=0.
    name=f"{case['name']}-rev{p['revision']}-{rid}-top{top}"; prefix=output/name
    doc=ezdxf.new('R2013');doc.units=6;doc.appids.new(APP);m=doc.modelspace()
    for role in totals:doc.layers.new(role.upper())
    for x in rows:
        e=m.add_3dface(x['vertices'],dxfattribs={'layer':x['role'].upper()});e.set_xdata(APP,[(1000,x['id']),(1000,x['room']),(1000,x['host']),(1000,x['opening']),(1000,x['edge']),(1000,r['projectSHA256']),(1000,r['optionsSHA256'])])
    # Write receipt-bound CAD and schedule. Reopen both and verify every entity independently.
    with open(str(prefix)+'.csv','w',newline='') as f:
        fields=['id','room','role','host','opening','edge','areaM2','projectSHA256','optionsSHA256'];w=csv.DictWriter(f,fields);w.writeheader();w.writerows({**{k:x[k] for k in fields[:7]},'projectSHA256':r['projectSHA256'],'optionsSHA256':r['optionsSHA256']} for x in rows)
    with open(str(prefix)+'.csv') as f: table={x['id']:x for x in csv.DictReader(f)}
    assert len(table)==len(rows); expected_by_id={x['id']:x for x in rows}
    def receive(path):
        nonlocal max_delta,max_coord
        d=ezdxf.readfile(path);audit=d.audit();assert not audit.errors and not audit.fixes;assert d.units==6;faces=list(d.modelspace().query('3DFACE'));assert len(faces)==len(rows);seen=set()
        for e in faces:
            data=[x.value for x in e.get_xdata(APP)];key=data[0];assert key not in seen;seen.add(key);x=expected_by_id[key];t=table[key];assert data==[key,t['room'],t['host'],t['opening'],t['edge'],t['projectSHA256'],t['optionsSHA256']];assert e.dxf.layer==t['role'].upper();xyz=coords(e);delta=float(np.max(abs(xyz-np.array(x['vertices']))));assert delta<TOL;max_coord=max(max_coord,delta);ar=area(xyz);close(ar,float(t['areaM2']));max_delta=max(max_delta,abs(ar-float(t['areaM2'])))
        return d
    f=str(prefix)+'.dxf';doc.saveas(f);d=receive(f);d.modelspace().add_text('SYNTHETIC REVIEW ONLY',dxfattribs={'height':.1});review=str(prefix)+'-review.dxf';d.saveas(review);d=receive(review)
    first=next(iter(d.modelspace().query('3DFACE')));first.dxf.vtx0=first.dxf.vtx0+(0,0,.01);bad=str(prefix)+'-tampered.dxf';d.saveas(bad)
    try: receive(bad)
    except AssertionError: pass
    else: raise AssertionError('tampered CAD accepted')
    return {'case':name,'patches':len(rows),'maxAreaErrorM2':max_delta,'maxCoordErrorM':max_coord,'subtotalCNY':reference['subtotalCNY'],'unpricedLines':reference['unpricedLines'],'heightStatus':reference['heightStatus'],'tamperRejected':True}
if __name__=='__main__':
    cases=json.loads(Path(sys.argv[1]).read_text());out=Path(sys.argv[2]);out.mkdir(parents=True,exist_ok=True);res=[run(x,out) for x in cases];summary={'cases':res,'patches':sum(x['patches'] for x in res),'normalDXFPassed':len(res)*2,'tamperRejected':len(res),'maxAreaErrorM2':max(x['maxAreaErrorM2'] for x in res),'maxCoordErrorM':max(x['maxCoordErrorM'] for x in res)};(out/'summary.json').write_text(json.dumps(summary,indent=2));print(json.dumps(summary,indent=2))
