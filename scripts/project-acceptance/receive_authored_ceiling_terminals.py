"""Independent bounded synthetic receiver: physical IFC box placement and editable DXF
ceiling patches, using original native room profiles and declared exclusions. Not general IFC.
"""
import csv, hashlib, json, math, pathlib, re, sys
import ezdxf
import numpy as np
TOL=1e-7

def require(ok,msg):
    if not ok: raise ValueError(msg)
def close(a,b): return np.max(np.abs(np.asarray(a)-np.asarray(b)))<=TOL

def step_boxes(txt, all_equipment=False):
    """Read actual swept box geometry, optionally including every native equipment proxy."""
    ents={int(n):(k,a) for n,k,a in re.findall(r'^#(\d+)=(\w+)\((.*)\);$',txt,re.M)}
    def obj(n,k):
        a,b=ents[n];require(a==k,f'#{n}: expected {k} got {a}');return b
    def refs(a):return [int(n) for n in re.findall(r'#(\d+)',a)]
    def vec(n,k):return np.array([float(v) for v in obj(n,k).strip('()').split(',')])
    def frame(n):
        o,z,x=refs(obj(n,'IFCAXIS2PLACEMENT3D'));u=vec(x,'IFCDIRECTION');k=vec(z,'IFCDIRECTION');return vec(o,'IFCCARTESIANPOINT'),np.column_stack([u,np.cross(k,u),k])
    def placement(n):
        r=refs(obj(n,'IFCLOCALPLACEMENT'));o,R=frame(r[-1]);
        if len(r)==1:return o,R
        p,Q=placement(r[0]);return p+Q@o,Q@R
    out={}
    for entity,(typ,args) in ents.items():
        if typ!='IFCBUILDINGELEMENTPROXY':continue
        m=re.search(r",'equipment',#\d+,#\d+,'([^']+)',\.NOTDEFINED\.$" if all_equipment else r",'(TERMINAL-[^']+)',\.NOTDEFINED\.$",args)
        if not m:continue
        key=m[1];require(key not in out,'duplicate IFC terminal');p,shape=refs(args);origin,R=placement(p);rep,=refs(obj(shape,'IFCPRODUCTDEFINITIONSHAPE'));rep_args=obj(rep,'IFCSHAPEREPRESENTATION');rep_refs=refs(rep_args);require(len(rep_refs)==2 and "'Body','SweptSolid'" in rep_args,'expected exactly one swept solid');solid=rep_refs[-1];s=obj(solid,'IFCEXTRUDEDAREASOLID');profile,position,direction=refs(s);a,Q=frame(position);z=vec(direction,'IFCDIRECTION');require(close(a,[0,0,0]) and close(Q,np.eye(3)) and close(z,[0,0,1]),'unsupported extrusion');h=float(s.split(',')[-1]);pr=obj(profile,'IFCRECTANGLEPROFILEDEF');pl,=refs(pr);center,=refs(obj(pl,'IFCAXIS2PLACEMENT2D'));c=vec(center,'IFCCARTESIANPOINT');w,d=map(float,pr.split(',')[-2:]);require(w>0 and d>0 and h>0 and close(c,[w/2,d/2]),'expected positive min-corner box');corners=np.array([origin+R@np.array([x,y,z]) for z in [0,h] for x,y in [(0,0),(w,0),(w,d),(0,d)]]);out[key]={'corners':corners,'origin':origin,'dimensions':[w,d,h],'entity':entity,'placement':p}
    return out

def receiver(root):
    report=[];rejected=0
    for mode in ['clear','conflict','missing']:
        folder=root/mode;inp=json.loads((folder/'input.json').read_text());p=inp['project'];r=json.loads((folder/'coordination.json').read_text());manifest=json.loads((folder/'manifest.json').read_text());require(manifest['projectSHA256']==r['projectSHA256'] and manifest['inputsSHA256']==r['inputsSHA256'],'manifest identity')
        for f in manifest['files']:require(hashlib.sha256((folder/f['name']).read_bytes()).hexdigest()==f['sha256'],'file digest')
        actual=step_boxes((folder/'model.ifc').read_text());expected={e['id']:e for e in p['bim']['elements'] if e['category']=='equipment'};require(set(actual)==set(expected),'IFC terminal identity');ifcerr=0
        for k,e in expected.items():
            l=next(l for l in p['levels'] if l['id']==e['levelId']);b=next(b for b in p['buildings'] if b['id']==l['buildingId']);g=e['geometry'];a=np.array([b['x']+g['x'],b['y']+g['y'],l['elevation']+g['z']]);t=math.radians(g['rotation']);u=np.array([math.cos(t),math.sin(t),0]);v=np.array([-math.sin(t),math.cos(t),0]);q=np.array([a+x*u+y*v+[0,0,z] for z in [0,g['height']] for x,y in [(0,0),(g['width'],0),(g['width'],g['depth']),(0,g['depth'])]]);ifcerr=max(ifcerr,float(np.max(np.abs(q-actual[k]['corners']))));require(close(q,actual[k]['corners']),'physical IFC box corners')
        opts={o['spaceId']:o for pair in inp['finishOptions']['pairs'] for o in pair['rooms']};bindings={t['spaceId']:t for t in inp['terminals']};stats={};maxerr=0
        for plan in r['plans']:
            l=next(l for l in p['levels'] if l['id']==plan['levelId']);b=next(b for b in p['buildings'] if b['id']==l['buildingId']);rl=next(x for x in r['levels'] if x['levelId']==l['id']);rooms={o['id']:o for o in p['bim']['authoring']['rooms'] if o['levelId']==l['id']};source={}
            for key,room in rooms.items():
                o=opts[key];pts=np.array(room['profile'],dtype=float)+[b['x'],b['y']];origin=pts[0];u=pts[1]-origin;u/=np.linalg.norm(u);v=np.array([-u[1],u[0]]);basis=np.array([u,v]);ext=np.ptp((pts-origin)@basis.T,axis=0);hole=o['ceiling']['exclusions'];require(len(hole)<=1,'bounded fixture');z=l['elevation']+o['ceiling']['offsetM'];h=hole[0] if hole else None;xy=None if h is None else np.array([[h['x'],h['y']],[h['x']+h['width'],h['y']+h['depth']]]);gross=float(np.prod(ext));ded=0 if xy is None else float(np.prod(xy[1]-xy[0]));row=next(x for x in rl['rooms'] if x['spaceId']==key);require(close([gross,ded,gross-ded],[row['ceilingGrossM2'],row['ceilingDeductionM2'],row['ceilingNetM2']]),'independent area');require(close((gross-ded)*o['ceiling']['rate']['value'],row['ceilingAmount']),'independent cost');stats[key]=row
                source[key]=(origin,basis,ext,h,xy,z)
                if key in bindings:
                    t=bindings[key];a=actual[t['equipmentId']]['corners'];local=(a[:4,:2]-origin)@basis.T;gap=float(np.min(np.r_[local.min(axis=0)-xy[0],xy[1]-local.max(axis=0)]));require(close(gap,row['terminal']['minimumEdgeGapM']),'independent edge gap');require(close([z-a[0,2],a[4,2]-z],[row['terminal']['belowPlaneM'],row['terminal']['abovePlaneM']]),'plane crossing');status='fits-declared-opening' if gap>t['requiredEdgeGapM']+TOL else 'opening-envelope-conflict' if gap< -TOL else 'edge-gap-review';require(row['terminal']['status']==status,'terminal status')
            def verify(file):
                doc=ezdxf.readfile(file);audit=doc.audit();require(not audit.errors and not audit.fixes and doc.units==4,'DXF audit and mm');ents=list(doc.modelspace());geometry=[e for e in ents if e.dxftype()=='LINE'];require(len(geometry)==4*len(plan['groups']),'unmapped geometry');covered=set();patches={k:[] for k in rooms};ident={k:[] for k in rooms};err=0
                for group in plan['groups']:
                    k=group['spaceId'];origin,basis,ext,h,xy,z=source[k];i=group['firstEntityOrdinal']-1;seg=ents[i:i+4];require(len(seg)==4 and all(e.dxftype()=='LINE' and e.dxf.layer==group['layer'] for e in seg),'group semantics');require(not covered.intersection(range(i,i+4)),'duplicate line association');covered.update(range(i,i+4));starts=np.array([list(e.dxf.start) for e in seg])/1000;ends=np.array([list(e.dxf.end) for e in seg])/1000;require(close(starts[:,2],np.zeros(4)) and close(ends,np.roll(starts,-1,axis=0)),'closed world XY segments');vertices=starts[:,:2];local=(vertices-origin)@basis.T;kind=group['kind'];ident[k].append(kind)
                    def rect(lo,hi):return np.array([[lo[0],lo[1]],[hi[0],lo[1]],[hi[0],hi[1]],[lo[0],hi[1]]])
                    if kind=='room':want=rect([0,0],ext)
                    elif kind=='opening':require(h is not None and h['id']==group['openingId'],'opening association');want=rect(*xy)
                    elif kind=='equipment':require(k in bindings and bindings[k]['equipmentId']==group['equipmentId'],'equipment association');want=(actual[group['equipmentId']]['corners'][:4,:2]-origin)@basis.T
                    else:
                        require(kind=='finish-patch','unknown group');lo=local.min(axis=0);hi=local.max(axis=0);want=rect(lo,hi);require(np.all(lo>=-TOL) and np.all(hi<=ext+TOL) and np.all(hi-lo>TOL),'patch bounds');require(xy is None or np.any(np.minimum(hi,xy[1])-np.maximum(lo,xy[0])<=TOL),'patch enters opening');require(all(np.any(np.minimum(hi,b)-np.maximum(lo,a)<=TOL) for a,b in patches[k]),'overlapping patches');patches[k].append((lo,hi))
                    e=max(min(np.linalg.norm(v-w) for w in want) for v in local);err=max(err,e);require(e<TOL and len({int(np.argmin(np.linalg.norm(want-v,axis=1))) for v in local})==4,'actual CAD corners mismatch');require(close(vertices,np.array(group['verticesM'])[:,:2]),'manifest vertex mismatch')
                for k,items in patches.items():
                    _,_,ext,h,xy,_=source[k];require(ident[k].count('room')==1 and ident[k].count('opening')==int(h is not None) and ident[k].count('equipment')==int(k in bindings),'incomplete groups');require(close(sum(np.prod(b-a) for a,b in items),stats[k]['ceilingNetM2']),'CAD patch area not conserved')
                return doc,err
            file=folder/plan['name'];doc,err=verify(file);maxerr=max(maxerr,err);save=file.with_name(file.stem+'-review.dxf');doc.modelspace().add_text('Synthetic independent review',dxfattribs={'insert':(0,0),'height':10,'layer':'0'});doc.saveas(save);_,err=verify(save);maxerr=max(maxerr,err)
            if mode=='clear':
                e=doc.modelspace().query('LINE[layer=="TA_TABLE"]')[0];e.dxf.start=(e.dxf.start.x+10,e.dxf.start.y,e.dxf.start.z);bad=file.with_name(file.stem+'-tampered.dxf');doc.saveas(bad)
                try:verify(bad)
                except ValueError:rejected+=1
                else:raise ValueError('tampered DXF accepted')
        with (folder/'ceiling-quantities.csv').open(encoding='utf-8-sig') as f:
            data=list(csv.DictReader(f));require(len(data)==len(stats),'quantity row count');
            for q in data:
                a=stats[q['space']];require(q['modelSHA256']==r['projectSHA256'] and q['level']==a['levelId'] and close([float(q[k]) for k in ('gross_m2','deduction_m2','net_m2','known_ceiling_amount')],[a[k] for k in ('ceilingGrossM2','ceilingDeductionM2','ceilingNetM2','ceilingAmount')]),'quantity source binding')
        report.append({'mode':mode,'ifcBoxes':len(actual),'ifcCornerMaxErrorM':ifcerr,'cadCornerMaxErrorM':maxerr,'cadOriginalAndSaved':len(r['plans'])*2,'quantityRows':len(stats),'selectedFinishTotal':r['coordinatedSelectedFinishTotal']})
    require(rejected==2,'expected two CAD tamper rejections');return {'cases':report,'cadTamperRejected':rejected,'scope':'Synthetic bounded physical proxy-box STEP and editable ceiling DXF, no third-party general BIM acceptance'}
if __name__=='__main__':
    root=pathlib.Path(sys.argv[1]);r=receiver(root);print(json.dumps(r,indent=2));(root/'independent-receipt.json').write_text(json.dumps(r,indent=2)+'\n')
