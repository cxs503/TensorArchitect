"""WP-016/018 restricted IFC4 reference port graph, not a general IFC parser.
Reuse circular fitting receipt's checked candidate solids and explicit connections.
Ports have outward +Z axes. IFC length unit m. No inference of connections/approval.
Unsupported placement/graph/shape outside this producer's subset fails closed.
"""
import json, math, re, uuid
from functools import lru_cache
from pathlib import Path
from collections import Counter, defaultdict
import numpy as np
from circular_fitting_receipt import records, digest

TOL=1e-5
BASE64='0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$'
def guid(s):
    n=uuid.uuid5(uuid.NAMESPACE_URL,'tensorarchitect:public:ports:'+s).int
    return ''.join(BASE64[(n>>(6*i))&63] for i in range(21,-1,-1))
def quote(s):
    if not re.fullmatch(r'[A-Za-z0-9_$:. -]{1,160}',s): raise ValueError('unsupported text')
    return "'"+s+"'"
def num(x):
    if not math.isfinite(x):raise ValueError('nonfinite')
    return f'{x:.12f}'
def tup(xs):return '('+','.join(xs)+')'
def ref(n):return '#'+str(n)
def vector(v):return tup(map(num,v))
def key(s):return s.strip("'")
def split(s):
    result=[];start=0;depth=0;quoted=False
    for i,c in enumerate(s):
        if c=="'":quoted=not quoted
        elif not quoted:
            if c=='(':depth+=1
            elif c==')':depth-=1
            elif c==',' and depth==0:result.append(s[start:i]);start=i+1
    if quoted or depth:raise ValueError('invalid STEP args')
    return result+[s[start:]]
def rid(s):
    if not re.fullmatch(r'#[1-9][0-9]*',s):raise ValueError('bad reference')
    return int(s[1:])
def refs(s):
    if not s.startswith('(') or not s.endswith(')'):raise ValueError('bad reference list')
    return [rid(x) for x in split(s[1:-1])]
def floats(s):
    if not s.startswith('(') or not s.endswith(')'):raise ValueError('bad vector')
    a=np.array([float(x) for x in split(s[1:-1])]);
    if a.shape!=(3,) or not np.isfinite(a).all():raise ValueError('bad vector')
    return a
def frame(z,x):
    z=np.asarray(z,float); x=np.asarray(x,float)
    if abs(np.linalg.norm(z)-1)>1e-7 or abs(np.linalg.norm(x)-1)>1e-7 or abs(z@x)>1e-7:raise ValueError('nonorthonormal frame')
    return np.column_stack([x,np.cross(z,x),z])
def axis_x(z):
    a=np.array([1.,0.,0.]) if abs(z[0])<.9 else np.array([0.,1.,0.]);a-=z*(a@z);return a/np.linalg.norm(a)
def mesh(solid):
    vs,fs=solid.tessellate(.5,.12) # mm chord and radians, reference approximation only
    weld={}; vertices=[]; remap=[]
    for v in vs:
        p=tuple(round(float(x)/1000,10) for x in v.toTuple())
        if p not in weld:weld[p]=len(vertices)+1;vertices.append(p)
        remap.append(weld[p])
    triangles=[tuple(remap[i] for i in f) for f in fs]
    if any(len(set(t))!=3 for t in triangles):raise ValueError('degenerate reference triangle')
    # Verify watertight oriented triangulation; don't assert Closed for open mesh.
    edges=Counter((a,b) for t in triangles for a,b in zip(t,t[1:]+t[:1]))
    if any(n!=1 or edges[b,a]!=1 for (a,b),n in edges.items()):raise ValueError('nonmanifold reference mesh')
    return vertices,triangles

def expected(source,request,source_sha,request_sha):
    sb=Path(source).read_bytes(); rb=Path(request).read_bytes()
    if digest(sb)!=source_sha or digest(rb)!=request_sha:raise ValueError('authoritative source/request digest mismatch')
    return _expected(sb,rb)

@lru_cache(maxsize=2)
def _expected(sb,rb):
    model,req=json.loads(sb),json.loads(rb)
    rec,errors,overlaps=records(model,req)
    if errors or overlaps:raise ValueError('source candidate invalid: '+str(errors))
    return model,req,rec

class Writer:
    def __init__(self):self.rows=[]
    def add(self,k,*a):self.rows.append((k,a));return ref(len(self.rows))
    def point(self,p):return self.add('IFCCARTESIANPOINT',vector(p))
    def direction(self,p):return self.add('IFCDIRECTION',vector(p))
    def axis(self,p,z,x):return self.add('IFCAXIS2PLACEMENT3D',self.point(p),self.direction(z),self.direction(x))
    def placement(self,parent,p,z=(0,0,1),x=(1,0,0)):return self.add('IFCLOCALPLACEMENT',parent,self.axis(p,z,x))
    def root(self,k,id,*a):return self.add(k,quote(guid(id)),'$',quote(id),'$',*a)
    def relation(self,k,id,*a):return self.root(k,id,*a)
    def write(self,path):
        Path(path).write_text("ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('Synthetic port-reference subset; no certified MVD'),'2;1');\nFILE_NAME('synthetic.ifc','2026-12-14T00:00:00',('TensorArchitect'),('TensorArchitect'),'candidate','candidate','');\nFILE_SCHEMA(('IFC4'));\nENDSEC;\nDATA;\n"+''.join(f'#{i}={k}({",".join(a)});\n' for i,(k,a) in enumerate(self.rows,1))+'ENDSEC;\nEND-ISO-10303-21;\n')

def prepare(source,request,source_sha,request_sha,path):
    model,req,rec=expected(source,request,source_sha,request_sha);w=Writer()
    root=w.placement('$',(0,0,0));world=w.axis((0,0,0),(0,0,1),(1,0,0))
    ctx=w.add('IFCGEOMETRICREPRESENTATIONCONTEXT','$',"'Model'",'3','0.000001',world,'$')
    unit=w.add('IFCSIUNIT','*','.LENGTHUNIT.','$','.METRE.');units=w.add('IFCUNITASSIGNMENT',tup([unit]))
    project=w.root('IFCPROJECT','PublicPortTrial','$','$','$',tup([ctx]),units)
    building=w.root('IFCBUILDING','PublicBuilding','$',root,'$','$','.ELEMENT.','$','$','$')
    w.relation('IFCRELAGGREGATES','project-building',project,tup([building]))
    levels={};rooms={};systems={};owners={};ports={};index={}
    for g in req['groups']:
        lid,room,sys=g['levelId'],g['roomId'],g['systemId']
        if lid not in levels:
            l=next(l for l in model['levels'] if l['id']==lid);lp=w.placement(root,(0,0,l['elevation']));lev=w.root('IFCBUILDINGSTOREY',lid,'$',lp,'$','$','.ELEMENT.',num(l['elevation']));levels[lid]=(lev,lp,l['elevation']);w.relation('IFCRELAGGREGATES','building-'+lid,building,tup([lev]))
        lev,lp,elev=levels[lid]
        if room not in rooms:
            rp=w.placement(lp,(0,0,0));rr=w.root('IFCSPACE',room,'$',rp,'$','$','.ELEMENT.','.INTERNAL.','$');rooms[room]=(rr,rp);w.relation('IFCRELAGGREGATES','level-'+room,lev,tup([rr]))
        rr,rp=rooms[room]
        if sys not in systems:systems[sys]=w.root('IFCDISTRIBUTIONSYSTEM',sys,'$','$','.NOTDEFINED.')
        group_owners=[]
        for oid,(solid,ps,_,_) in rec[g['id']].items():
            # Nontrivial owner placement: rotated by 90 deg around Z, at first port.
            origin=np.array(ps[0]['center'])/1000;R=frame((0,0,1),(0,1,0));pl=w.placement(rp,origin-np.array([0,0,elev]),(0,0,1),(0,1,0))
            v,t=mesh(solid);local=[R.T@(np.array(p)-origin) for p in v]
            points=w.add('IFCCARTESIANPOINTLIST3D',tup(vector(p) for p in local))
            fs=w.add('IFCTRIANGULATEDFACESET',points,'$','.T.',tup(tup(map(str,tr)) for tr in t),'$')
            sr=w.add('IFCSHAPEREPRESENTATION',ctx,"'Body'","'Tessellation'",tup([fs]));shape=w.add('IFCPRODUCTDEFINITIONSHAPE','$','$',tup([sr]))
            is_f=oid==g['fitting']['id'];cl='IFCPIPEFITTING' if is_f else 'IFCPIPESEGMENT';kind={'elbow':'.BEND.','tee':'.JUNCTION.','reducer':'.TRANSITION.'}[g['fitting']['kind']] if is_f else '.RIGIDSEGMENT.'
            o=w.root(cl,oid,"'candidate-only'",pl,shape,quote(oid),kind);owners[oid]=o;group_owners.append(o);local_ports=[]
            for p in ps:
                pid=p['id'];z=R.T@np.array(p['normal']);x=axis_x(z);pos=R.T@(np.array(p['center'])/1000-origin);pp=w.placement(pl,pos,z,x)
                pr=w.root('IFCDISTRIBUTIONPORT',pid,'$',pp,'$','.NOTDEFINED.','.PIPE.','.NOTDEFINED.');ports[pid]=pr;local_ports.append(pr);index[pid]={'port':pr,'placement':pp,'owner':o}
            w.relation('IFCRELNESTS','nest-'+oid,o,tup(local_ports))
        w.relation('IFCRELCONTAINEDINSPATIALSTRUCTURE','contain-'+g['id'],tup(group_owners),rr)
        w.relation('IFCRELASSIGNSTOGROUP','system-'+g['id'],tup(group_owners),'$',systems[sys])
        for a,b in g['connections']:w.relation('IFCRELCONNECTSPORTS','connect-'+a+'-'+b,ports[a],ports[b],'$')
    w.write(path);return index

# Explicitly bounded by this fixture profile, never an arbitrary external IFC validator.
ARITY={'IFCCARTESIANPOINT':1,'IFCDIRECTION':1,'IFCAXIS2PLACEMENT3D':3,'IFCLOCALPLACEMENT':2,
       'IFCGEOMETRICREPRESENTATIONCONTEXT':6,'IFCSIUNIT':4,'IFCUNITASSIGNMENT':1,'IFCPROJECT':9,
       'IFCBUILDING':12,'IFCBUILDINGSTOREY':10,'IFCSPACE':11,'IFCDISTRIBUTIONSYSTEM':7,
       'IFCCARTESIANPOINTLIST3D':1,'IFCTRIANGULATEDFACESET':5,'IFCSHAPEREPRESENTATION':4,
       'IFCPRODUCTDEFINITIONSHAPE':3,'IFCPIPEFITTING':9,'IFCPIPESEGMENT':9,'IFCDISTRIBUTIONPORT':10,
       'IFCRELAGGREGATES':6,'IFCRELNESTS':6,'IFCRELCONTAINEDINSPATIALSTRUCTURE':6,
       'IFCRELASSIGNSTOGROUP':7,'IFCRELCONNECTSPORTS':7}
class Reader:
    def __init__(self,path):
        s=Path(path).read_text();
        if len(s)>32_000_000 or "FILE_SCHEMA(('IFC4'));" not in s:raise ValueError('unsupported IFC schema/size')
        body=s.split('\nDATA;\n',1)[1].split('\nENDSEC;',1)[0];self.rows={};self.by=defaultdict(list)
        for line in body.splitlines():
            m=re.fullmatch(r'#([1-9][0-9]*)=([A-Z0-9]+)\((.*)\);',line)
            if not m:raise ValueError('outside bounded single-line fixture grammar')
            n=int(m[1]);k=m[2];a=split(m[3]);
            if n in self.rows:raise ValueError('duplicate STEP identity')
            if ARITY.get(k)!=len(a):raise ValueError('unsupported entity or arity: '+k)
            self.rows[n]=(k,a);self.by[k].append(n)
        for k,a in self.rows.values():
            for x in re.findall(r'#[0-9]+',','.join(a)):
                if rid(x) not in self.rows:raise ValueError('dangling IFC reference')
        if len(self.by['IFCSIUNIT'])!=1 or self.get(self.by['IFCSIUNIT'][0],'IFCSIUNIT')!=['*','.LENGTHUNIT.','$','.METRE.']:raise ValueError('unsupported length units')
        roots=[a[0] for k,a in self.rows.values() if k in ('IFCPIPEFITTING','IFCPIPESEGMENT','IFCDISTRIBUTIONPORT','IFCDISTRIBUTIONSYSTEM','IFCSPACE','IFCBUILDINGSTOREY','IFCBUILDING','IFCPROJECT') or k.startswith('IFCREL')]
        if len(roots)!=len(set(roots)):raise ValueError('duplicate IFC GUID')
        project,=self.by['IFCPROJECT'];unit_assignment,=self.by['IFCUNITASSIGNMENT'];ctx,=self.by['IFCGEOMETRICREPRESENTATIONCONTEXT']
        if self.get(project,'IFCPROJECT')[7:]!=[tup([ref(ctx)]),ref(unit_assignment)] or self.get(unit_assignment,'IFCUNITASSIGNMENT')!=[tup([ref(self.by['IFCSIUNIT'][0])])]:raise ValueError('wrong project context/units')
        c=self.get(ctx,'IFCGEOMETRICREPRESENTATIONCONTEXT');p,z,x=self.get(rid(c[4]),'IFCAXIS2PLACEMENT3D')
        if c[:4]!=['$',"'Model'",'3','0.000001'] or c[5]!='$' or np.linalg.norm(floats(self.get(rid(p),'IFCCARTESIANPOINT')[0]))>1e-12 or np.max(np.abs(frame(floats(self.get(rid(z),'IFCDIRECTION')[0]),floats(self.get(rid(x),'IFCDIRECTION')[0]))-np.eye(3)))>1e-12:raise ValueError('unsupported context frame')
    def get(self,n,k):
        kind,a=self.rows[n]
        if k!=kind:raise ValueError('unexpected '+kind+' expected '+k)
        return a
    def place(self,n,seen=()):
        if n in seen or len(seen)>32:raise ValueError('placement cycle')
        parent,axis=self.get(n,'IFCLOCALPLACEMENT');p,z,x=self.get(rid(axis),'IFCAXIS2PLACEMENT3D');v=floats(self.get(rid(p),'IFCCARTESIANPOINT')[0]);R=frame(floats(self.get(rid(z),'IFCDIRECTION')[0]),floats(self.get(rid(x),'IFCDIRECTION')[0]));
        if parent=='$':return v,R
        a,b=self.place(rid(parent),seen+(n,));return a+b@v,b@R
    def named(self,kinds):
        result={}
        for k in kinds:
            for n in self.by[k]:
                a=self.get(n,k);id_=key(a[2]);
                if id_ in result or a[0]!=quote(guid(id_)):raise ValueError('unknown/duplicate candidate identity')
                result[id_]=n
        return result

def receive(source,request,source_sha,request_sha,path,ifc_sha):
    if digest(Path(path).read_bytes())!=ifc_sha:raise ValueError('IFC bytes not authoritative')
    model,req,rec=expected(source,request,source_sha,request_sha);r=Reader(path)
    owners=r.named(['IFCPIPEFITTING','IFCPIPESEGMENT']);ports=r.named(['IFCDISTRIBUTIONPORT']);rooms=r.named(['IFCSPACE']);systems=r.named(['IFCDISTRIBUTIONSYSTEM']);levels=r.named(['IFCBUILDINGSTOREY']);
    nest=defaultdict(list);conn=Counter();contain=defaultdict(list);membership=defaultdict(list);parent=defaultdict(list)
    for n in r.by['IFCRELNESTS']:
        a=r.get(n,'IFCRELNESTS');
        for p in refs(a[5]):nest[p].append(rid(a[4]))
    for n in r.by['IFCRELCONNECTSPORTS']:
        a=r.get(n,'IFCRELCONNECTSPORTS');conn[tuple(sorted([rid(a[4]),rid(a[5])]))]+=1
    for n in r.by['IFCRELCONTAINEDINSPATIALSTRUCTURE']:
        a=r.get(n,'IFCRELCONTAINEDINSPATIALSTRUCTURE');
        for o in refs(a[4]):contain[o].append(rid(a[5]))
    for n in r.by['IFCRELASSIGNSTOGROUP']:
        a=r.get(n,'IFCRELASSIGNSTOGROUP');
        for o in refs(a[4]):membership[o].append(rid(a[6]))
    for n in r.by['IFCRELAGGREGATES']:
        a=r.get(n,'IFCRELAGGREGATES');
        for o in refs(a[5]):parent[o].append(rid(a[4]))
    known_o=set();known_p=set();results={};candidate=[];wanted_links=set();global_errors=[]
    for g in req['groups']:
        errors=[];got=[];gid=g['id'];group_p=set();group_o=set()
        for oid,(solid,ps,_,_) in rec[gid].items():
            known_o.add(oid);known_p.update(p['id'] for p in ps)
            try:
                o=owners[oid];group_o.add(o);k,a=r.rows[o]
                kind={'elbow':'.BEND.','tee':'.JUNCTION.','reducer':'.TRANSITION.'}[g['fitting']['kind']] if oid==g['fitting']['id'] else '.RIGIDSEGMENT.'
                if a[7:]!=[quote(oid),kind] or k!=('IFCPIPEFITTING' if oid==g['fitting']['id'] else 'IFCPIPESEGMENT') or a[4]!="'candidate-only'" or contain[o]!=[rooms[g['roomId']]] or membership[o]!=[systems[g['systemId']]] or parent[rooms[g['roomId']]]!=[levels[g['levelId']]]:raise ValueError('owner class/scope/approval')
                origin,R=r.place(rid(a[5]));shape=r.get(rid(a[6]),'IFCPRODUCTDEFINITIONSHAPE');sr=r.get(refs(shape[2])[0],'IFCSHAPEREPRESENTATION');fs=r.get(refs(sr[3])[0],'IFCTRIANGULATEDFACESET');points=r.get(rid(fs[0]),'IFCCARTESIANPOINTLIST3D')[0];vv=[origin+R@floats(x) for x in split(points[1:-1])];tt=[tuple(map(int,split(x[1:-1]))) for x in split(fs[3][1:-1])];ev,et=mesh(solid)
                if len(refs(shape[2]))!=1 or sr[1:3]!=["'Body'","'Tessellation'"] or len(refs(sr[3]))!=1 or fs[1]!='$' or fs[4]!='$' or fs[2]!='.T.' or tt!=et or len(vv)!=len(ev) or np.max(np.abs(np.array(vv)-np.array(ev)))>TOL:raise ValueError('reference mesh differs from source candidate')
                for p in ps:
                    pid=p['id'];pn=ports[pid];group_p.add(pn);pa=r.get(pn,'IFCDISTRIBUTIONPORT');
                    if nest[pn]!=[o] or r.get(rid(pa[5]),'IFCLOCALPLACEMENT')[0]!=a[5] or pa[7:]!=['.NOTDEFINED.','.PIPE.','.NOTDEFINED.']:raise ValueError('port owner/placement/approval')
                    pos,rot=r.place(rid(pa[5]));err=float(np.linalg.norm(pos-np.array(p['center'])/1000));ne=float(np.linalg.norm(rot[:,2]-p['normal']))
                    if err>TOL or ne>1e-7:raise ValueError('port position/normal mismatch '+pid)
                    got.append(dict(portId=pid,ifcGuid=key(pa[0]),ownerId=oid,ownerGuid=key(a[0]),systemNamespace=guid('PublicPortTrial')+':'+guid(g['systemId']),referenceVersionNamespace=ifc_sha,dimensionSource='authoritative-source-request',roomId=g['roomId'],levelId=g['levelId'],worldPosition_m=pos.tolist(),outwardNormal=rot[:,2].tolist(),positionError_m=err,normalError=ne,innerRadius_m=p['innerRadius']/1000,outerRadius_m=p['outerRadius']/1000))
            except (KeyError,ValueError,IndexError) as e:errors.append(oid+': '+str(e))
        try:
            links={tuple(sorted([ports[a],ports[b]])) for a,b in g['connections']};wanted_links.update(links)
            actual={pair for pair in conn if any(p in group_p for p in pair)}
            if actual!=links or any(conn[p]!=1 for p in actual):raise ValueError('missing/duplicate/cross-scope explicit connection')
            byid={x['portId']:x for x in got}
            for a,b in g['connections']:
                p,q=byid[a],byid[b]
                if np.linalg.norm(np.array(p['worldPosition_m'])-q['worldPosition_m'])>TOL or np.linalg.norm(np.array(p['outwardNormal'])+q['outwardNormal'])>1e-7:raise ValueError('connected ports not opposite/coincident')
        except (KeyError,ValueError) as e:errors.append(str(e))
        results[gid]={'acceptedReference':not errors,'errors':errors,'ports':got,'connections':g['connections'] if not errors else []}
        if not errors:candidate.extend(got)
    if set(owners)-known_o or set(ports)-known_p or set(conn)-wanted_links:global_errors.append('unclaimed objects or connections')
    if set(rooms)!=set(g['roomId'] for g in req['groups']) or set(systems)!=set(g['systemId'] for g in req['groups']) or set(levels)!=set(g['levelId'] for g in req['groups']):global_errors.append('unexpected scope inventory')
    if set(nest)-set(ports.values()) or set(contain)-set(owners.values()) or set(membership)-set(owners.values()):global_errors.append('unclaimed graph relation')
    return dict(schema='candidate-ifc-port-reference/1',sourceSHA256=source_sha,requestSHA256=request_sha,ifcSHA256=ifc_sha,revision=model['revision'],acceptedReference=not global_errors and all(x['acceptedReference'] for x in results.values()),globalErrors=global_errors,groups=results,editableCandidatePorts=candidate,quantityEligible=False,engineeringApproved=False,approvedSelection=None,formalQuantity=None,completeBudget=None,geometry='reference-tessellation; exact STEP retained separately',unsupported='arbitrary external IFC / production native admission not evaluated')


if __name__ == '__main__':
    import argparse
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('mode',choices=['prepare','receive'])
    for field in ('source','request','source_sha','request_sha','ifc'):parser.add_argument(field)
    parser.add_argument('--ifc-sha')
    args=parser.parse_args();common=(args.source,args.request,args.source_sha,args.request_sha,args.ifc)
    if args.mode=='prepare':
        prepare(*common);result={'ifcSHA256':digest(Path(args.ifc).read_bytes()),'engineeringApproved':False}
    else:
        if not args.ifc_sha:parser.error('receive requires authoritative --ifc-sha')
        result=receive(*common,args.ifc_sha)
    print(json.dumps(result,indent=2,sort_keys=True,allow_nan=False))
    if args.mode=='receive' and not result['acceptedReference']:raise SystemExit(2)
