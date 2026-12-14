"""WP-016/018: review-only circular fitting STEP/DXF exchange, SI input, mm CAD.
Consumes existing BIM segment/world placement conventions. No shared schema writes,
manufacturer selection, hydraulic defaults, material takeoff or automatic topology.
"""
import csv, hashlib, json, math, re
from pathlib import Path
from itertools import combinations
import cadquery as cq
from OCP.BRepPrimAPI import BRepPrimAPI_MakeTorus
from OCP.gp import gp_Ax2, gp_Pnt, gp_Dir
import ezdxf
from ezdxf.math import OCS, Vec3
import numpy as np
from shapely.geometry import Polygon, box

TOL = .01  # mm; not an installation tolerance
VOL_TOL = 1e-2  # mm^3 absolute floor for OCC booleans
APP = 'TA_FITTING_TRIAL'


def digest(b): return hashlib.sha256(b).hexdigest()
def read(p): return json.loads(Path(p).read_bytes())
def dump(p, v): Path(p).write_text(json.dumps(v, indent=2, sort_keys=True, allow_nan=False)+'\n')
def vec(v):
    a = np.asarray(v, dtype=float)
    if a.shape != (3,) or not np.isfinite(a).all(): raise ValueError('invalid vector')
    return a

def unit(v):
    a=vec(v); n=np.linalg.norm(a)
    if n < 1e-12: raise ValueError('zero direction')
    return a/n

def mm(v): return vec(v)*1000

def positive(x):
    if isinstance(x,bool) or not isinstance(x,(int,float)) or not math.isfinite(x) or x<=0: raise ValueError('missing/nonpositive dimensions')
    return float(x)*1000

def name(v):
    if not isinstance(v,str) or not re.fullmatch(r'[A-Za-z0-9_-]{1,100}',v): raise ValueError('invalid stable ID')
    return v

def port(id_, p, n, r, ri):
    return dict(id=id_, center=list(map(float,p)), normal=list(map(float,unit(n))), outerRadius=float(r), innerRadius=float(ri))

def shell_cylinder(a,b,r,ri):
    n=unit(b-a); length=np.linalg.norm(b-a)
    return cq.Solid.makeCylinder(r,length,tuple(a),tuple(n)).cut(cq.Solid.makeCylinder(ri,length,tuple(a),tuple(n)))

def fitting(f):
    id_=name(f['id']); c=mm(f['center']); u=unit(f['axis']); v=unit(f['branch']) if f['kind']!='reducer' else None
    if v is not None and abs(u@v)>1e-8: raise ValueError('only orthogonal circular fittings supported')
    r=positive(f['outerRadius']); t=positive(f['wallThickness']); ri=r-t
    if ri<=0: raise ValueError('nonpositive bore')
    kind=f['kind']; points=[]
    if kind=='elbow':
        R=positive(f['bendRadius'])
        if R<=r: raise ValueError('bend radius <= outer radius')
        a=c+R*u; b=c+R*v; mid=c+R*(u+v)/math.sqrt(2)
        axes=gp_Ax2(gp_Pnt(*c),gp_Dir(*np.cross(u,v)),gp_Dir(*u))
        def torus(rad): return cq.Shape.cast(BRepPrimAPI_MakeTorus(axes,R,rad,math.pi/2).Shape())
        solid=torus(r).cut(torus(ri))
        ports=[port(id_+':A',a,-v,r,ri),port(id_+':B',b,-u,r,ri)]
        points=[c+R*(math.cos(q)*u+math.sin(q)*v) for q in np.linspace(0,math.pi/2,33)]
        volume=math.pi*(r*r-ri*ri)*math.pi*R/2
    elif kind=='tee':
        L=positive(f['runHalfLength']); B=positive(f['branchLength'])
        if min(L,B)<=r: raise ValueError('tee end faces intersect junction')
        a=c-L*u;b=c+L*u;d=c+B*v
        def body(rad):
            return cq.Solid.makeCylinder(rad,2*L,tuple(a),tuple(u)).fuse(cq.Solid.makeCylinder(rad,B,tuple(c),tuple(v)))
        solid=body(r).cut(body(ri)).clean()
        ports=[port(id_+':A',a,-u,r,ri),port(id_+':B',b,u,r,ri),port(id_+':C',d,v,r,ri)]
        points=[a,c,b,c,d]
        # Half of equal-radius perpendicular-cylinder Steinmetz intersection.
        volume=math.pi*(r*r-ri*ri)*(2*L+B)-8/3*(r**3-ri**3)
    elif kind=='reducer':
        L=positive(f['length']); r2=positive(f['otherOuterRadius']); t2=positive(f['otherWallThickness']); ri2=r2-t2
        if ri2<=0 or abs(r-r2)<TOL: raise ValueError('invalid reducer radii')
        a=c;b=c+L*u
        solid=cq.Solid.makeCone(r,r2,L,tuple(a),tuple(u)).cut(cq.Solid.makeCone(ri,ri2,L,tuple(a),tuple(u)))
        ports=[port(id_+':A',a,-u,r,ri),port(id_+':B',b,u,r2,ri2)]; points=[a,b]
        volume=math.pi*L/3*(r*r+r*r2+r2*r2-ri*ri-ri*ri2-ri2*ri2)
    else: raise ValueError('unsupported fitting')
    return solid,ports,points,volume


def pipe(e, model):
    id_=name(e['id']); g=e['geometry']; levels={x['id']:x for x in model['levels']}; buildings={x['id']:x for x in model['buildings']}
    l=levels[e['levelId']]; b=buildings[l['buildingId']]; origin=mm([b['x'],b['y'],l['elevation']])
    if e['category']!='pipe' or g['kind']!='segment' or g['section']!='circle' or e.get('phase')!='new': raise ValueError('only live circular pipe segments supported')
    a=origin+mm(g['start']); d=origin+mm(g['end']); n=unit(d-a); r=positive(g['diameter'])/2; ri=r-positive(g['wallThickness'])
    if ri<=0: raise ValueError('nonpositive pipe bore')
    return shell_cylinder(a,d,r,ri),[port(id_+':start',a,-n,r,ri),port(id_+':end',d,n,r,ri)],[a,d],math.pi*(r*r-ri*ri)*np.linalg.norm(d-a)


def records(model, request):
    if model.get('units')!='m' or request.get('units')!='m' or request.get('projectId')!=model.get('id') or request.get('revision')!=model.get('revision'): raise ValueError('source identity/units/revision mismatch')
    if not isinstance(request.get('groups'),list) or not 1<=len(request['groups'])<=20: raise ValueError('explicit bounded fitting groups required')
    es={x['id']:x for x in model['bim']['elements']}
    if len(es)!=len(model['bim']['elements']): raise ValueError('duplicate source object identity')
    systems={x['id'] for x in model['bim']['systems'] if x['discipline']=='plumbing'}
    rooms={x['id']:x for x in model['bim']['authoring']['rooms'] if x['phase']=='new'}; levels={x['id']:x for x in model['levels']}; buildings={x['id']:x for x in model['buildings']}
    result={}; errors={}; group_ids=set(); used=set()
    for g in request['groups']:
        if not isinstance(g.get('pipeIds'),list) or not 2<=len(g['pipeIds'])<=3: raise ValueError('explicit supported pipe IDs required')
        gid=name(g['id']); f=g['fitting']; fid=name(f['id']); ids=[fid]+[name(x) for x in g['pipeIds']]
        if gid in group_ids or len(ids)!=len(set(ids)) or used.intersection(ids) or fid in es: raise ValueError('duplicate group/object identity')
        group_ids.add(gid);used.update(ids)
        try:
            if f.get('status')!='candidate-only' or any(f.get(x) is not None for x in ('material','manufacturer','minorLoss','approvedSelection')): raise ValueError('candidate must not assert selection/material/loss')
            room=rooms[g['roomId']]; l=levels[g['levelId']]; b=buildings[l['buildingId']]
            if room['levelId']!=l['id'] or g['systemId'] not in systems: raise ValueError('room/level/system boundary')
            if not all(es[x]['systemId']==g['systemId'] and es[x]['levelId']==g['levelId'] for x in g['pipeIds']): raise ValueError('pipe system/level mismatch')
            rec={fid:fitting(f)}; rec.update({x:pipe(es[x],model) for x in g['pipeIds']})
            # Conservative projected bounding box of each solid must stay in its explicitly assigned room.
            poly=Polygon([(1000*(b['x']+x),1000*(b['y']+y)) for x,y in room['profile']], [[(1000*(b['x']+x),1000*(b['y']+y)) for x,y in h] for h in room['holes']])
            for s,ps,_,vol in rec.values():
                bb=s.BoundingBox()
                if not s.isValid() or len(s.Solids())!=1 or not poly.buffer(TOL).covers(box(bb.xmin,bb.ymin,bb.xmax,bb.ymax)) or bb.zmin<1000*l['elevation']-TOL or bb.zmax>1000*(l['elevation']+l['height'])+TOL: raise ValueError('solid or room envelope outside supported scope')
                if abs(s.Volume()-vol)>max(VOL_TOL,abs(vol)*1e-6): raise ValueError('independent volume mismatch')
            ports={p['id']:p for _,ps,_,_ in rec.values() for p in ps}; connected=set(); connected_pipes=set()
            if len(g['connections'])!=len(rec[fid][1]) or len(g['pipeIds'])!=len(rec[fid][1]): raise ValueError('missing or duplicate connection')
            for a,d in g['connections']:
                if a in connected or d in connected or not a.startswith(fid+':') or d.split(':')[0] not in g['pipeIds'] or d.split(':')[0] in connected_pipes: raise ValueError('invalid explicit connection identity')
                p,q=ports[a],ports[d];connected.update((a,d));connected_pipes.add(d.split(':')[0])
                if np.linalg.norm(vec(p['center'])-vec(q['center']))>TOL or np.linalg.norm(vec(p['normal'])+vec(q['normal']))>1e-7 or max(abs(p[k]-q[k]) for k in ('innerRadius','outerRadius'))>TOL: raise ValueError('port plane/normal/bore mismatch')
            result[gid]=rec
        except (ValueError,KeyError,TypeError) as e: errors[gid]=str(e)
    # No coincident endpoints are auto-connected across groups. All supplied solids, including cross-group, are checked.
    all_objects=[(gid,id_,v[0]) for gid,rec in result.items() for id_,v in rec.items()]; overlaps=[]
    for (g,a,s),(h,b,t) in combinations(all_objects,2):
        va=s.intersect(t).Volume()
        if va>VOL_TOL:
            overlaps.append(dict(a=a,b=b,volume_mm3=va));errors[g]='positive material overlap';errors[h]='positive material overlap'
    return result,errors,overlaps


def port_table(rec, group, source_sha, request_sha):
    links={p:q for a,b in group['connections'] for p,q in ((a,b),(b,a))}
    rows=[]
    for id_,(_,ps,_,_) in sorted(rec.items()):
        for p in ps:
            rows.append([id_,p['id'],group['systemId'],group['levelId'],group['roomId'],*map(str,p['center']),*map(str,p['normal']),str(p['outerRadius']),str(p['innerRadius']),links.get(p['id'],''),source_sha,request_sha,'candidate-only'])
    return [['objectId','portId','systemId','levelId','roomId','x_mm','y_mm','z_mm','nx','ny','nz','outerRadius_mm','innerRadius_mm','explicitMateId','sourceSHA256','requestSHA256','status'],*rows]


def write_dxf(path, rec):
    doc=ezdxf.new('R2013');doc.units=4;doc.appids.add(APP);m=doc.modelspace()
    for id_,(_,ps,points,_) in sorted(rec.items()):
        ent=m.add_polyline3d([tuple(x) for x in points]);ent.set_xdata(APP,[(1000,id_),(1000,'reference-centerline')])
        for p in ps:
            n=Vec3(p['normal']); center=OCS(n).from_wcs(Vec3(p['center']))
            for k in ('innerRadius','outerRadius'):
                ent=m.add_circle(center,p[k],dxfattribs={'extrusion':n});ent.set_xdata(APP,[(1000,p['id']),(1000,k)])
    doc.saveas(path)


def inspect_dxf(path, rec):
    doc=ezdxf.readfile(path)
    if doc.units!=4 or doc.audit().errors: raise ValueError('DXF unit/audit')
    expect={}
    for id_,(_,ps,points,_) in rec.items():
        expect[id_,'reference-centerline']=points
        for p in ps:
            for k in ('innerRadius','outerRadius'):expect[p['id'],k]=p
    for e in doc.modelspace():
        key=tuple(t.value for t in e.get_xdata(APP));v=expect.pop(key)
        if key[1]=='reference-centerline':
            actual=[vec(x.dxf.location) for x in e.vertices]
            if e.dxftype()!='POLYLINE' or not e.is_3d_polyline or len(actual)!=len(v) or max(np.linalg.norm(a-b) for a,b in zip(actual,v))>TOL: raise ValueError('DXF centerline mismatch')
        else:
            n=unit(e.dxf.extrusion);p=vec(OCS(Vec3(n)).to_wcs(e.dxf.center))
            if e.dxftype()!='CIRCLE' or np.linalg.norm(p-vec(v['center']))>TOL or np.linalg.norm(n-vec(v['normal']))>1e-7 or abs(e.dxf.radius-v[key[1]])>TOL: raise ValueError('DXF port mismatch')
    if expect: raise ValueError('DXF missing object/port')


def inspect_step(path, record):
    expected,ports,_,volume=record; obj=cq.importers.importStep(str(path)).val()
    if len(obj.Solids())!=1 or not obj.isValid(): raise ValueError('invalid STEP solid')
    if abs(obj.Volume()-volume)>max(VOL_TOL,abs(volume)*1e-6): raise ValueError('STEP volume mismatch')
    # Analytic face location, normal and annular area; then full solid symmetric difference.
    for p in ports:
        candidates=[f for f in obj.Faces() if f.geomType()=='PLANE' and np.linalg.norm(vec(f.Center().toTuple())-vec(p['center']))<=TOL and np.linalg.norm(vec(f.normalAt().toTuple())-vec(p['normal']))<=1e-7 and abs(f.Area()-math.pi*(p['outerRadius']**2-p['innerRadius']**2))<=.01]
        if len(candidates)!=1: raise ValueError('STEP port face mismatch')
    diff=obj.cut(expected).Volume()+expected.cut(obj).Volume()
    if diff>max(VOL_TOL,abs(volume)*1e-6): raise ValueError('STEP material geometry mismatch')
    return dict(volume_mm3=obj.Volume(),analytic_mm3=volume,volume_error_mm3=abs(obj.Volume()-volume),symmetric_difference_mm3=diff,portFaces=len(ports))


def load(source,req,source_sha,request_sha):
    sb=Path(source).read_bytes();rb=Path(req).read_bytes()
    if digest(sb)!=source_sha or digest(rb)!=request_sha: raise ValueError('authoritative source/request digest mismatch')
    return json.loads(sb),json.loads(rb)


def prepare(source,req,source_sha,request_sha,out):
    m,r=load(source,req,source_sha,request_sha); groups,errors,overlaps=records(m,r);out=Path(out);out.mkdir(parents=True,exist_ok=False)
    files={}; summaries={}
    for gid,rec in groups.items():
        d=out/gid;d.mkdir();write_dxf(d/'ports.dxf',rec)
        group=next(g for g in r['groups'] if g['id']==gid)
        with (d/'ports.csv').open('w',newline='') as f: csv.writer(f).writerows(port_table(rec,group,source_sha,request_sha))
        for id_,v in rec.items():cq.exporters.export(v[0],str(d/(id_+'.step')))
        summaries[gid]={'ports':[p for _,ps,_,_ in rec.values() for p in ps],'analyticReferenceVolume_mm3':{i:v[3] for i,v in rec.items()}}
    for p in out.rglob('*'):
        if p.is_file():files[p.relative_to(out).as_posix()]=digest(p.read_bytes())
    manifest=dict(sourceSHA256=source_sha,requestSHA256=request_sha,projectId=m['id'],revision=m['revision'],unit='mm',candidateOnly=True,engineeringApproved=False,quantityEligible=False,material=None,minorLoss=None,completeBudget=None,groups=summaries,errors=errors,overlaps=overlaps,files=files)
    dump(out/'manifest.json',manifest);return manifest


def receive(source,req,source_sha,request_sha,out):
    m,r=load(source,req,source_sha,request_sha);groups,errors,overlaps=records(m,r);out=Path(out);manifest=read(out/'manifest.json')
    if any(manifest.get(k)!=v for k,v in dict(sourceSHA256=source_sha,requestSHA256=request_sha,projectId=m['id'],revision=m['revision'],unit='mm',candidateOnly=True,engineeringApproved=False,quantityEligible=False,material=None,minorLoss=None,completeBudget=None,errors=errors,overlaps=overlaps).items()): raise ValueError('manifest identity/state mismatch')
    expected_files={f'{gid}/ports.{ext}' for gid in groups for ext in ('dxf','csv')}|{f'{gid}/{id_}.step' for gid,rec in groups.items() for id_ in rec}
    actual_files={p.relative_to(out).as_posix() for p in out.rglob('*') if p.is_file() and p!=out/'manifest.json'}
    global_errors=[]
    if set(manifest['files'])!=expected_files or actual_files!=expected_files: global_errors.append('file inventory mismatch')
    expect_groups={gid:{'ports':[p for _,ps,_,_ in rec.values() for p in ps],'analyticReferenceVolume_mm3':{i:v[3] for i,v in rec.items()}} for gid,rec in groups.items()}
    if manifest.get('groups')!=expect_groups: global_errors.append('manifest port/geometry metadata mismatch')
    receipts={}
    for gid,rec in groups.items():
        try:
            d=out/gid
            for p in [d/'ports.dxf',d/'ports.csv',*(d/(i+'.step') for i in rec)]:
                if digest(p.read_bytes())!=manifest['files'].get(p.relative_to(out).as_posix()): raise ValueError('file digest mismatch')
            group=next(g for g in r['groups'] if g['id']==gid)
            with (d/'ports.csv').open(newline='') as f:
                if list(csv.reader(f))!=port_table(rec,group,source_sha,request_sha): raise ValueError('port table mismatch')
            inspect_dxf(d/'ports.dxf',rec); rows={i:inspect_step(d/(i+'.step'),v) for i,v in rec.items()};receipts[gid]=rows
        except Exception as e:errors[gid]=f'{type(e).__name__}: {e}'
    return dict(selectedGeometryAccepted=not errors and not global_errors,engineeringApproved=False,quantityEligible=False,completeBudget=None,groupReceipts=receipts,errors=errors,globalErrors=global_errors,overlaps=overlaps)


if __name__ == '__main__':
    import argparse
    cli=argparse.ArgumentParser(description=__doc__)
    cli.add_argument('mode', choices=['prepare','receive'])
    for field in ('source','request','source_sha','request_sha','output'): cli.add_argument(field)
    args=cli.parse_args()
    result=(prepare if args.mode=='prepare' else receive)(args.source,args.request,args.source_sha,args.request_sha,args.output)
    print(json.dumps(result,indent=2,sort_keys=True,allow_nan=False))
    if args.mode=='receive' and not result['selectedGeometryAccepted']: raise SystemExit(2)
