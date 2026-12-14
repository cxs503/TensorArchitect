"""Independent receiving gate for two-sided straight, full-height door reveal strips.
Only explicit public synthetic inputs; no approval or inference of door frame coverage.
Run: python receive_shared_opening_finishes.py CASES OUTPUT
"""
import copy,csv,json,sys,subprocess
from pathlib import Path
import numpy as np
import ezdxf
from shapely.geometry import Polygon,box
TOL=1e-7
APP='TA_REVEAL_RECEIVE'

def require(ok,msg):
    if not ok: raise ValueError(msg)
def digest(p):
    # Match production-data canonicalJSON number and key serialization using Node.
    code="const fs=require('fs'),c=require('crypto');const f=v=>v===null||typeof v!=='object'?JSON.stringify(v):Array.isArray(v)?'['+v.map(f).join(',')+']':'{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+f(v[k])).join(',')+'}';console.log(c.createHash('sha256').update(f(JSON.parse(fs.readFileSync(0,'utf8')))).digest('hex'))"
    return subprocess.check_output(['node','-e',code],input=json.dumps(p,allow_nan=False),text=True).strip()
def only(items,predicate,label):
    a=[x for x in items if predicate(x)];require(len(a)==1,label);return a[0]
def check(p,rooms,opening_id):
    sha=digest(p);a=p['bim']['authoring'];require(p['units']=='m','units');require(len(rooms)==2 and len({r['spaceId'] for r in rooms})==2,'two distinct rooms required')
    o=only(a['openings'],lambda x:x['id']==opening_id,'opening identity');w=only(a['walls'],lambda x:x['id']==o['wallId'],'wall identity')
    require(o['kind']=='door' and o['anchor']=='start' and abs(o['sill'])<TOL and not w['typeId'] and w['heightMode']=='fixed','unsupported host or opening')
    typ=only(p['bim']['types'],lambda x:x['id']==o['typeId'],'opening type')['parameters'];width,height=typ['width'],typ['height'];th=w['thickness'];off=o['offset']
    lv=only(p['levels'],lambda x:x['id']==w['levelId'],'level');building=only(p['buildings'],lambda x:x['id']==lv['buildingId'],'building');z=lv['elevation']
    nodes=[only(a['nodes'],lambda x:x['id']==w[k],'node') for k in ('startNodeId','endNodeId')];require(all(not n['gridXId'] and not n['gridYId'] and n['buildingId']==building['id'] for n in nodes),'unsupported grid node')
    A,B=[np.array([building['x']+n['x'],building['y']+n['y'],z]) for n in nodes];u=(B-A)/np.linalg.norm(B-A);n=np.array([-u[1],u[0],0]);k=np.array([0,0,1]);require(0<width and 0<height<=w['height'] and 0<th and off>=0 and off+width<=np.linalg.norm(B-A)+TOL,'opening extent')
    # Each reveal plane has its own origin, depth axis n and edge-length axis.
    planes={'start':(A+off*u-th/2*n,k,height),'end':(A+(off+width)*u-th/2*n,k,height),'head':(A+off*u+height*k-th/2*n,u,width)}
    groups={edge:[] for edge in planes};sides=set()
    for r in rooms:
        require(r['projectSHA256']==sha and r['projectRevision']==p['revision'] and r['projectId']==p['id'] and r['levelId']==lv['id'],'stale or foreign room result')
        only(a['rooms'],lambda x:x['id']==r['spaceId'] and x['levelId']==lv['id'],'room identity')
        d=only(r['details'],lambda x:x['wallId']==w['id'],'single host segment');side=d['side'];require(side in ('left','right') and side not in sides,'duplicate/invalid wall side');sides.add(side)
        # Validate the declared side against the original world coordinate substrate.
        expected=th/2 if side=='left' else -th/2
        require(all(abs(np.dot(np.array(v)-A,n)-expected)<TOL for v in d['worldEndpoints']),'wall side mismatch')
        patches=[q for q in d['patches'] if q['role']=='reveal' and q['openingId']==opening_id];require(len(patches)==3 and {q['edge'] for q in patches}==set(planes),'one explicit strip per reveal edge')
        for q in patches:
            edge=q['edge'];origin,v,L=planes[edge];pts=[]
            for point in q['vertices']:
                delta=np.array(point)-origin;x=float(delta@n);y=float(delta@v)
                require(np.linalg.norm(delta-x*n-y*v)<TOL,'off-plane patch');pts.append((x,y))
            poly=Polygon(pts);require(poly.is_valid and abs(poly.area-q['areaM2'])<TOL,'invalid or inconsistent patch area')
            lo,y0,hi,y1=poly.bounds;require(abs(y0)<TOL and abs(y1-L)<TOL and lo>=-TOL and hi<=th+TOL and poly.symmetric_difference(box(lo,0,hi,L)).area<TOL,'unsupported or out-of-bounds reveal strip')
            require(abs((hi if side=='left' else lo)-(th if side=='left' else 0))<TOL,'strip not attached to declared wall face')
            groups[edge].append((r['spaceId'],side,max(0,lo),min(th,hi)))
    rows=[];stats=[]
    for edge,(origin,v,L) in planes.items():
        strips=groups[edge];cuts=sorted([0,th]+[x for _,_,lo,hi in strips for x in (lo,hi)]);total=covered=gap=overlap=0.
        for lo,hi in zip(cuts,cuts[1:]):
            if hi-lo<TOL:continue
            owners=[rid for rid,side,a,b in strips if a-TOL<(lo+hi)/2<b+TOL];area=(hi-lo)*L;status='unassigned' if not owners else 'selected' if len(owners)==1 else 'overlap';total+=area
            if status=='selected':covered+=area
            elif status=='unassigned':gap+=area
            else:overlap+=area
            vertices=[(origin+x*n+y*v).tolist() for x,y in [(lo,0),(hi,0),(hi,L),(lo,L)]]
            rows.append(dict(id=f'{opening_id}:{edge}:{len(rows)}',wallId=w['id'],openingId=opening_id,edge=edge,status=status,roomIds='|'.join(owners),areaM2=area,vertices=vertices))
        require(abs(total-th*L)<TOL and abs(covered+gap+overlap-total)<TOL,'area conservation')
        stats.append(dict(edge=edge,totalM2=total,selectedM2=covered,unassignedM2=gap,overlapM2=overlap))
    return dict(projectId=p['id'],revision=p['revision'],projectSHA256=sha,openingId=opening_id,wallThicknessM=th,widthM=width,heightM=height,stats=stats,rows=rows,receivingComplete=all(s['unassignedM2']<TOL and s['overlapM2']<TOL for s in stats),engineeringApproved=False,wholeProjectBudget=None)

def write_cad(result,path):
    d=ezdxf.new('R2010');d.units=6;d.appids.new(APP)
    for status,color in [('selected',3),('unassigned',1),('overlap',6)]:d.layers.new(status,dxfattribs={'color':color})
    for r in result['rows']:
        e=d.modelspace().add_3dface(r['vertices'],dxfattribs={'layer':r['status']});e.set_xdata(APP,[(1000,r['id']),(1000,result['projectSHA256'])])
    d.saveas(path)
def receive(result,path):
    d=ezdxf.readfile(path);audit=d.audit();require(not audit.errors and not audit.fixes and d.units==6,'DXF audit or units');seen=set();maxerr=0
    for e in d.modelspace().query('3DFACE'):
        tags=e.get_xdata(APP);rid,sha=[t.value for t in tags];require(rid not in seen and sha==result['projectSHA256'],'DXF source/duplicate');seen.add(rid);r=only(result['rows'],lambda q:q['id']==rid,'CAD object');require(e.dxf.layer==r['status'],'CAD status')
        actual=np.array([list(getattr(e.dxf,f'vtx{i}')) for i in range(4)]);expected=np.array(r['vertices']);err=float(np.max(np.abs(actual-expected)));require(err<TOL,'CAD geometry differs');maxerr=max(maxerr,err)
        area=np.linalg.norm(np.cross(actual[1]-actual[0],actual[3]-actual[0]));require(abs(area-r['areaM2'])<TOL,'CAD area differs')
    require(len(seen)==len(result['rows']),'CAD missing object');return maxerr

def main(cases,out):
    out.mkdir(parents=True,exist_ok=True);summary=[];neg=[];sensitivity=[]
    for folder in sorted(cases.iterdir()):
        if not (folder/'finish-results.json').exists():continue
        versions=json.loads((folder/'finish-results.json').read_text())['versions']
        for idx,version in enumerate(versions):
            p=json.loads((folder/('out/model.json' if idx==0 else 'changed-model.json')).read_text());rooms=version['rooms'];r=check(p,rooms,'SHARED-D');prefix=out/f'{folder.name}-rev{r["revision"]}'
            # Independent analytic total, gaps, selected area for explicit 80mm strips.
            L=2*r['heightM']+r['widthM'];s=r['stats'];require(abs(sum(x['totalM2'] for x in s)-.2*L)<TOL and abs(sum(x['unassignedM2'] for x in s)-.04*L)<TOL and abs(sum(x['selectedM2'] for x in s)-.16*L)<TOL and not r['receivingComplete'],'analytic coverage')
            path=prefix.with_suffix('.dxf');write_cad(r,path);err=receive(r,path);d=ezdxf.readfile(path);d.modelspace().add_text('Independent review; unassigned is not a priced finish',dxfattribs={'height':.1,'insert':(0,0)});review=out/(prefix.name+'-review.dxf');d.saveas(review);err=max(err,receive(r,review))
            with prefix.with_suffix('.csv').open('w',newline='') as f:
                keys=['id','wallId','openingId','edge','status','roomIds','areaM2'];writer=csv.DictWriter(f,fieldnames=keys,extrasaction='ignore');writer.writeheader();writer.writerows(r['rows'])
            prefix.with_suffix('.json').write_text(json.dumps(r,indent=2));summary.append({k:v for k,v in r.items() if k!='rows'}|{'case':folder.name,'cadMaxCoordinateErrorM':err,'cadEntities':len(r['rows'])})
            # Perturb only the explicit selected depths; geometric sensitivity, not approved design.
            for scale,label in [(1.25,'100mm_each'),(1.5,'120mm_each')]:
                varied=copy.deepcopy(rooms)
                for rr in varied:
                    dd=next(x for x in rr['details'] if x['wallId']=='SHARED');a,b=map(np.array,dd['worldEndpoints']);u=(b-a)/np.linalg.norm(b-a);nn=np.array([-u[1],u[0],0])
                    for q in dd['patches']:
                        if q['role']!='reveal':continue
                        q['vertices']=[(np.array(v)+(scale-1)*np.dot(np.array(v)-a,nn)*nn).tolist() for v in q['vertices']];q['areaM2']*=scale
                v=check(p,varied,'SHARED-D');overlap=sum(x['overlapM2'] for x in v['stats']);gap=sum(x['unassignedM2'] for x in v['stats']);require(abs(gap)<TOL and abs(overlap-(0 if scale==1.25 else .04*L))<TOL and v['receivingComplete']==(scale==1.25) and not v['engineeringApproved'],'depth sensitivity')
                vp=out/(prefix.name+'-'+label+'.dxf');write_cad(v,vp);receive(v,vp);sensitivity.append(dict(case=folder.name,revision=r['revision'],label=label,overlapM2=overlap,unassignedM2=gap,geometryComplete=v['receivingComplete'],engineeringApproved=False))
            for label,mutate in [('stale',lambda x:x[0].update(projectRevision=-1)),('duplicate_room',lambda x:x.__setitem__(1,copy.deepcopy(x[0]))),('wrong_side',lambda x:next(y for y in x[0]['details'] if y['wallId']=='SHARED').update(side=next(y for y in x[1]['details'] if y['wallId']=='SHARED')['side'])),('bad_patch_area',lambda x:next(q for y in x[0]['details'] for q in y['patches'] if q['role']=='reveal').update(areaM2=999))]:
                bad=copy.deepcopy(rooms);mutate(bad)
                try:check(p,bad,'SHARED-D')
                except ValueError as e:neg.append([folder.name,r['revision'],label,str(e)])
                else:raise AssertionError(label+' accepted')
            d=ezdxf.readfile(path);e=next(iter(d.modelspace().query('3DFACE')));v=e.dxf.vtx0;e.dxf.vtx0=(v.x+.01,v.y,v.z);badpath=out/(prefix.name+'-tampered.dxf');d.saveas(badpath)
            try:receive(r,badpath)
            except ValueError as e:neg.append([folder.name,r['revision'],'cad_tamper',str(e)])
            else:raise AssertionError('tamper accepted')
    require(len(summary)==4,'expected four fixture versions');(out/'summary.json').write_text(json.dumps({'cases':summary,'rejectedNegatives':neg,'depthSensitivity':sensitivity,'scope':'Independent reference gate, no frame geometry/approval, no production integration'},indent=2));print(json.dumps({'cases':len(summary),'cadEntities':sum(x['cadEntities'] for x in summary),'negatives':len(neg),'maxCoordinateErrorM':max(x['cadMaxCoordinateErrorM'] for x in summary)},indent=2))
if __name__=='__main__':main(Path(sys.argv[1]),Path(sys.argv[2]))
