"""Independent bounded STEP/OCCT check of synthetic straight surface rebar.
Not a general IFC reader, code compliance checker, or engineering approval.
Usage: python surface-bar-junction-trial.py sample.ifc > report.json
Requires cadquery and numpy. Exit 2 on geometric findings, 1 on unsupported input.
"""
import sys, re, json, math, hashlib, itertools
from collections import Counter
from pathlib import Path
import numpy as np
import cadquery as cq


def split(s):
    out=[]; start=0; depth=0; quoted=False; i=0
    while i<len(s):
        c=s[i]
        if c=="'":
            if quoted and i+1<len(s) and s[i+1]=="'": i+=2; continue
            quoted=not quoted
        elif not quoted:
            if c=='(': depth+=1
            elif c==')': depth-=1
            elif c==',' and depth==0: out.append(s[start:i].strip()); start=i+1
        i+=1
    if depth or quoted: raise ValueError('Unbalanced STEP arguments')
    return out+[s[start:].strip()]


def audit(path, trial=False):
    raw=Path(path).read_bytes()
    if hashlib.sha256(raw).hexdigest()!='290c11a5925a858b5225f17d3a2116a5e4a96e14dce4eb68e8f9199ed1a05bad': raise ValueError('Only the exact public synthetic IFC is supported')
    s=raw.decode('ascii'); entities={}
    for line in s.splitlines():
        if not line.startswith('#'): continue
        m=re.fullmatch(r'#(\d+)=(IFC[A-Z0-9_]+)\((.*)\);',line)
        if not m: raise ValueError('Unsupported STEP entity line')
        k=int(m[1]);
        if k in entities: raise ValueError('Duplicate STEP label')
        entities[k]=(m[2],split(m[3]))
    if "FILE_SCHEMA(('IFC4'))" not in s or not any(t=='IFCSIUNIT' and a==['*','.LENGTHUNIT.','$','.METRE.'] for t,a in entities.values()): raise ValueError('Expected IFC4 metre units')
    def ref(v):
        if not re.fullmatch(r'#\d+',v): raise ValueError('Expected reference: '+v)
        return int(v[1:])
    def args(v,t):
        k=ref(v) if isinstance(v,str) else v
        typ,a=entities[k]
        if typ!=t: raise ValueError(f'Expected {t}, got {typ} #{k}')
        return a
    def seq(v):
        if not v.startswith('(') or not v.endswith(')'): raise ValueError('Expected list')
        return split(v[1:-1])
    def one(v):
        a=seq(v)
        if len(a)!=1: raise ValueError('Expected one item')
        return a[0]
    def vec(v,t): return np.array([float(x) for x in seq(args(v,t)[0])])
    def unit(x):
        n=np.linalg.norm(x)
        if not np.isfinite(n) or n<1e-12: raise ValueError('Invalid direction')
        return x/n
    def axis3(v):
        a=args(v,'IFCAXIS2PLACEMENT3D'); p=vec(a[0],'IFCCARTESIANPOINT'); z=unit(vec(a[1],'IFCDIRECTION')) if a[1]!='$' else np.array([0.,0.,1.]); x=vec(a[2],'IFCDIRECTION') if a[2]!='$' else np.array([1.,0.,0.]); x=unit(x-z*np.dot(x,z)); y=np.cross(z,x); m=np.eye(4);m[:3,:3]=np.column_stack((x,y,z));m[:3,3]=p; return m
    def local(v,seen=()):
        k=ref(v)
        if k in seen or len(seen)>=32: raise ValueError('Placement cycle or depth')
        a=args(k,'IFCLOCALPLACEMENT');m=axis3(a[1]);return m if a[0]=='$' else local(a[0],seen+(k,))@m
    def axis2(v):
        if v=='$': return np.eye(3)
        a=args(v,'IFCAXIS2PLACEMENT2D');p=vec(a[0],'IFCCARTESIANPOINT');x=unit(vec(a[1],'IFCDIRECTION')) if a[1]!='$' else np.array([1.,0.]);m=np.eye(3);m[:2,:2]=np.column_stack((x,[-x[1],x[0]]));m[:2,2]=p;return m
    def transform(m,p): return tuple((m@np.array([*p,1.]))[:3])
    def solid_spec(k):
        a=entities[k][1]; rep=args(a[6],'IFCPRODUCTDEFINITIONSHAPE'); shape=args(one(rep[2]),'IFCSHAPEREPRESENTATION'); ex=args(one(shape[3]),'IFCEXTRUDEDAREASOLID'); m=local(a[5])@axis3(ex[1]); d=unit(m[:3,:3]@unit(vec(ex[2],'IFCDIRECTION'))); depth=float(ex[3]);
        if depth<=0: raise ValueError('Nonpositive extrusion')
        return ref(ex[0]),m,d,depth
    def make(k):
        profile,m,d,h=solid_spec(k);t,a=entities[profile]
        if t=='IFCCIRCLEPROFILEDEF':
            p=axis2(a[2])[:2,2];r=float(a[3]);origin=transform(m,(*p,0));return cq.Solid.makeCylinder(r,h,origin,tuple(d)),r,h
        if t=='IFCRECTANGLEPROFILEDEF':
            w,l=map(float,a[3:5]); xy=[(-w/2,-l/2),(w/2,-l/2),(w/2,l/2),(-w/2,l/2)];p2=axis2(a[2]);xy=[tuple((p2@[*p,1])[:2]) for p in xy]
        elif t=='IFCARBITRARYCLOSEDPROFILEDEF':
            xy=[tuple(vec(v,'IFCCARTESIANPOINT')) for v in seq(args(a[2],'IFCPOLYLINE')[0])]
            if xy[0]!=xy[-1]: raise ValueError('Open profile')
            xy=xy[:-1]
        else: raise ValueError('Unsupported profile '+t)
        wire=cq.Wire.makePolygon([cq.Vector(*transform(m,(*p,0))) for p in xy],close=True)
        return cq.Solid.extrudeLinear(wire,[],cq.Vector(*(d*h))),None,h
    bars={k:a for k,(t,a) in entities.items() if t=='IFCREINFORCINGBAR'}
    if not bars or len(bars)>500: raise ValueError('No bars or bar budget exceeded')
    hosts={}
    for t,a in entities.values():
        if t=='IFCRELASSIGNSTOPRODUCT' and a[2]=="'Reinforcement host'":
            for v in seq(a[4]):
                k=ref(v)
                if k not in bars: continue
                if k in hosts: raise ValueError('Duplicate host association')
                hosts[k]=ref(a[6])
    if hosts.keys()!=bars.keys(): raise ValueError('Missing host association')
    host_shapes={}
    for k in set(hosts.values()):
        if entities[k][0] not in ('IFCWALL','IFCSLAB'): raise ValueError('Unsupported host type')
        if any(t=='IFCRELVOIDSELEMENT' and ref(a[4])==k for t,a in entities.values()): raise ValueError('Host with opening not supported')
        host_shapes[k]=make(k)[0]
    # Synthetic trial only. The unchanged reference file remains authoritative; this is not IFC writeback.
    shifts={}; geometry={}
    for k,a in bars.items():
        pf,m,d,h=solid_spec(k); r=float(entities[pf][1][3]); p=m[:3,3].copy(); name=a[7].strip("'"); delta=np.zeros(3)
        if trial:
            if name=='SLAB-bottomX-1': delta[1]=.018
            if name.startswith('WALL:minus:V:'):
                i=int(name.rsplit(':',1)[1])-1
                target=15.035+.196*i if i<5 else 15.015+.197*5-.015+.196*(i-5)
                delta[0]=target-p[0]
            if name=='WALL:minus:U:16': delta[2]=-.030
        if np.linalg.norm(delta)>1e-10: shifts[name]={'host':entities[hosts[k]][1][7].strip("'"),'old_start_m':p.tolist(),'new_start_m':(p+delta).tolist(),'old_end_m':(p+d*h).tolist(),'new_end_m':(p+d*h+delta).tolist(),'delta_m':delta.tolist()}
        geometry[k]=(p+delta,d,h,r,name,delta)
    # Independent per-layer spacing and double edge distances (the original layout's conservative rule).
    groups={}
    for k,(p,d,h,r,name,delta) in geometry.items():
        group=name.rsplit('-' if name.startswith('SLAB-') else ':',1)[0]; station_axis=1 if group.endswith('X') else 0 if group.endswith(('Y',':V')) else 2
        B=host_shapes[hosts[k]].BoundingBox(); axis='xyz'[station_axis]; lo=getattr(B,axis+'min'); hi=getattr(B,axis+'max'); groups.setdefault(group,[]).append((float(p[station_axis]),lo,hi))
    group_checks={}
    for group,g in groups.items():
        stations=sorted(x[0] for x in g); gaps=np.diff(stations); lo=g[0][1];hi=g[0][2]; effective=max(max(gaps),2*(stations[0]-lo),2*(hi-stations[-1]));group_checks[group]={'count':len(g),'min_pitch_mm':float(min(gaps)*1000),'max_effective_pitch_mm':float(effective*1000),'area_mm2_per_m_per_face':float(math.pi*25/effective),'edge_cover_mm':float(min(stations[0]-lo,hi-stations[-1])*1000-5)}
    shapes={}; errors=[]; outside=[]; collisions=[]; total=0.; length=0.; clearances=[]
    for k,a in bars.items():
        sh,r,h=make(k); sh=sh.translate(tuple(geometry[k][-1])); volume=sh.Volume();expected=math.pi*r*r*h; total+=volume;length+=h;shapes[k]=sh
        if not sh.isValid() or abs(volume-expected)>1e-10 or abs(float(a[9])-2*r)>1e-9 or abs(float(a[10])-math.pi*r*r)>1e-12 or abs(float(a[11])-h)>1e-9: errors.append(k)
        common=sh.intersect(host_shapes[hosts[k]]).Volume(); loss=max(0.,volume-common)
        if loss>1e-10: outside.append({'bar':a[7], 'outside_m3':loss})
    def overlaps(a,b):
        A=a.BoundingBox();B=b.BoundingBox();return all(min(getattr(A,ax+'max'),getattr(B,ax+'max'))-max(getattr(A,ax+'min'),getattr(B,ax+'min'))>1e-10 for ax in 'xyz')
    candidates=0
    min_cover={'SLAB':1e9,'WALL':1e9}
    for k,sh in shapes.items():
        A=sh.BoundingBox(); B=host_shapes[hosts[k]].BoundingBox(); host=geometry[k][4].split('-' if geometry[k][4].startswith('SLAB') else ':')[0]; c=min(min(getattr(A,ax+'min')-getattr(B,ax+'min'),getattr(B,ax+'max')-getattr(A,ax+'max')) for ax in 'xyz');min_cover[host]=min(min_cover[host],c*1000)
    for i,j in itertools.combinations(bars,2):
        A=shapes[i].BoundingBox();B=shapes[j].BoundingBox(); lower=math.sqrt(sum(max(0,getattr(A,ax+'min')-getattr(B,ax+'max'),getattr(B,ax+'min')-getattr(A,ax+'max'))**2 for ax in 'xyz'))
        need=.005 if geometry[i][4].startswith('SLAB') or geometry[j][4].startswith('SLAB') else .002
        if lower<need+1e-8:
            gap=shapes[i].distance(shapes[j]);
            if gap<need-1e-7: clearances.append({'bars':[geometry[i][4],geometry[j][4]],'distance_mm':gap*1000,'required_mm':need*1000})
        if not overlaps(shapes[i],shapes[j]): continue
        candidates+=1;v=shapes[i].intersect(shapes[j]).Volume()
        if v>1e-10: collisions.append({'bars':[bars[i][7],bars[j][7]],'same_host':hosts[i]==hosts[j],'overlap_m3':v})
    report={'scope':'synthetic IFC4 straight circular bars and unvoided extruded hosts; OCCT solids, not full IFC schema', 'sha256':hashlib.sha256(raw).hexdigest(),'entities':len(entities),'bars':len(bars),'host_counts':dict(Counter(entities[k][1][7] for k in hosts.values())), 'length_m':length,'volume_m3':total,'mass_at_7850_kg':total*7850,'invalid_or_quantity_mismatch':errors,'outside_host':outside,'pairs_total':len(bars)*(len(bars)-1)//2,'bbox_candidates':candidates,'collision_pairs':len(collisions),'collision_pairs_same_host':sum(x['same_host'] for x in collisions),'collision_volume_sum_m3':sum(x['overlap_m3'] for x in collisions),'collisions':collisions,'tolerance_m3':1e-10,'cadquery_version':cq.__version__}
    report.update(trial=trial,shifts=shifts,group_checks=group_checks,minimum_host_cover_mm=min_cover,clearance_violations=clearances)
    return report

if __name__=='__main__':
    old=audit(sys.argv[1]); new=audit(sys.argv[1],True)
    assert old['collision_pairs']==32
    assert old['bars']==new['bars']==98
    assert abs(old['length_m']-new['length_m'])<1e-10 and abs(old['volume_m3']-new['volume_m3'])<1e-10
    for g,v in new['group_checks'].items():
        assert v['count']==old['group_checks'][g]['count']
        assert v['max_effective_pitch_mm']<=old['group_checks'][g]['max_effective_pitch_mm']+1e-6, (g,v,old['group_checks'][g])
    assert new['minimum_host_cover_mm']['SLAB']>=10-1e-6 and new['minimum_host_cover_mm']['WALL']>=15-1e-6
    print(json.dumps({'original':old,'trial':new},indent=2));sys.exit(2 if new['collision_pairs'] or new['clearance_violations'] or new['outside_host'] or new['invalid_or_quantity_mismatch'] else 0)
