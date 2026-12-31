import csv, hashlib, io, json, math, re, sys, zipfile
from collections import Counter, defaultdict
from pathlib import Path

# Independent, intentionally limited STEP parser for the emitted single-line IFC4 subset.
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
    assert not quoted and depth==0
    return out+[s[start:].strip()]
def refs(s): return [int(x) for x in re.findall(r'#(\d+)',re.sub(r"'(?:''|[^'])*'",'',s))]
def string(s):
    assert s.startswith("'") and s.endswith("'"); return s[1:-1].replace("''", "'")
def parse(data):
    s=data.decode('utf-8'); assert "FILE_SCHEMA(('IFC4'))" in s
    assert s.rstrip().endswith('END-ISO-10303-21;')
    entities={}
    for line in s.splitlines():
        if not line.startswith('#'): continue
        m=re.fullmatch(r'#(\d+)=(\w+)\((.*)\);',line); assert m,line[:160]
        i=int(m[1]); assert i not in entities; entities[i]=(m[2],split(m[3]))
    for typ,args in entities.values():
        assert all(x in entities for x in refs(','.join(args))), (typ,args)
    return entities
def vec(a): return tuple(float(x) for x in split(a[1:-1]))
def norm(x):return math.sqrt(sum(t*t for t in x))
def sub(a,b):return tuple(x-y for x,y in zip(a,b))
def add(a,b):return tuple(x+y for x,y in zip(a,b))
def mul(a,k):return tuple(x*k for x in a)
def cross(a,b):return (a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0])
def unit(a):return mul(a,1/norm(a))
def matapply(m,v):return tuple(sum(m[j][i]*v[j] for j in range(3)) for i in range(3))
I=((1,0,0),(0,1,0),(0,0,1)); Z=(0,0,0)
def sha(b):return hashlib.sha256(b).hexdigest()

def audit(q):
    assert q.testzip() is None
    manifest=json.loads(q.read('manifest.json'))
    for f in manifest['files']:
        data=q.read(f['name']);assert len(data)==f['bytes'] and sha(data)==f['sha256']
    pre='footing-stage/'
    r=json.loads(q.read(pre+'source-receipt.json'));model=json.loads(q.read(pre+'combined-candidate.tensorarchitect-building.json'))
    e=parse(q.read(pre+'combined-candidate.ifc')); orig=parse(q.read('bim-and-coordination/model-and-coordination/model.ifc'))
    def get(i,t):
        typ,a=e[int(i.lstrip('#')) if isinstance(i,str) else i];assert typ==t,(i,t,typ);return a
    def point(i):return vec(get(i,'IFCCARTESIANPOINT')[0])
    def axis(i):return unit(vec(get(i,'IFCDIRECTION')[0]))
    def placement(i):
        parent,local=get(i,'IFCLOCALPLACEMENT'); p,z,x=get(local,'IFCAXIS2PLACEMENT3D'); p=point(p); z=axis(z) if z!='$' else I[2]; x=axis(x) if x!='$' else I[0]; x=unit(sub(x,mul(z,sum(a*b for a,b in zip(x,z))))); M=(x,cross(z,x),z)
        if parent=='$':return p,M
        P,A=placement(parent); return add(P,matapply(A,p)),tuple(matapply(A,v) for v in M)
    levels={l['id']:l for l in model['levels']}; buildings={b['id']:b for b in model['buildings']}
    bars={b['id']:b for b in model['bim']['elements'] if b['category']=='rebar'}
    props=defaultdict(dict); containment=defaultdict(list)
    for i,(typ,a) in e.items():
        if typ=='IFCRELDEFINESBYPROPERTIES':
            p=e[refs(a[5])[0]]
            if p[0]!='IFCPROPERTYSET' or string(p[1][2])!='TA_Reinforcement':continue
            for obj in refs(a[4]):
                for prop in refs(p[1][4]):
                    name,_,value,_=get(prop,'IFCPROPERTYSINGLEVALUE'); key=string(name);assert key not in props[obj];props[obj][key]=value
        if typ=='IFCRELCONTAINEDINSPATIALSTRUCTURE':
            for obj in refs(a[4]):containment[obj].append(refs(a[5])[0])
    ids=set(); guids=set(); errors=Counter(); maxerr=defaultdict(float); perhost=Counter()
    for i,(typ,a) in e.items():
        if typ!='IFCREINFORCINGBAR':continue
        ident=string(a[7]);assert ident in bars and ident not in ids;ids.add(ident);guid=string(a[0]);assert guid not in guids;guids.add(guid);b=bars[ident];g=b['geometry'];l=levels[b['levelId']];building=buildings[l['buildingId']]
        # Compare independently composed absolute IFC placement to explicit level-local BIM segment.
        offset=(building['x'],building['y'],l['elevation']); start=add(offset,g['start']); end=add(offset,g['end']); expected_len=norm(sub(end,start)) 
        p,M=placement(a[5]); sh=get(a[6],'IFCPRODUCTDEFINITIONSHAPE'); sr=get(refs(sh[2])[0],'IFCSHAPEREPRESENTATION'); assert string(sr[2])=='SweptSolid'; solid=get(refs(sr[3])[0],'IFCEXTRUDEDAREASOLID');profile=get(solid[0],'IFCCIRCLEPROFILEDEF') 
        local,zz,xx=get(solid[1],'IFCAXIS2PLACEMENT3D'); assert norm(point(local))==0 and axis(zz)==I[2] and axis(xx)==I[0]; assert axis(solid[2])==I[2]
        depth=float(solid[3]); end2=add(p,mul(M[2],depth)); radius=float(profile[3]) 
        for key,val in [('start_m',norm(sub(start,p))),('end_m',norm(sub(end,end2))),('length_m',abs(expected_len-depth)),('diameter_m',abs(g['diameter']-2*radius)),('declared_diameter_m',abs(g['diameter']-float(a[9]))),('area_m2',abs(math.pi*radius**2-float(a[10]))),('declared_length_m',abs(expected_len-float(a[11])))]:
            maxerr[key]=max(maxerr[key],val); assert val<=1e-9,(ident,key,val)
        assert len(containment[i])==1 and e[containment[i][0]][0]=='IFCBUILDINGSTOREY' and string(e[containment[i][0]][1][2])==b['levelId']
        bp={x['name']:x['value'] for x in b['properties'] if x['set']=='TA_Reinforcement'}; pp=props[i]
        for k in ['HostId','SourceProjectSHA256','Status']:
            assert k in pp and string(pp[k].split('(',1)[1][:-1])==bp[k],(ident,k,pp.get(k))
        assert bp['SourceProjectSHA256']==r['projectSHA256'] and bp['Status']=='candidate-only'
        for k in ['EngineeringApproved','QuantityEligible','CompleteMemberDetailing']:
            assert bp[k] is False and pp[k]=='IFCBOOLEAN(.F.)',(ident,k,pp.get(k))
        perhost[bp['HostId']]+=1
    assert ids==set(bars) and len(ids)==r['barCount'] and len(perhost)==r['candidateHostCount']
    assert all(r[x] is False for x in ['engineeringApproved','readyForConstruction','quantityRelease','wholeBuildingVerified','modelAdopted']) and r['physicalCount']==0
    assert sum(t=='IFCREINFORCINGBAR' for t,a in orig.values())==0
    return {'bar_count':len(ids),'hosts':len(perhost),'entities':len(e),'original_entities':len(orig),'manifest_checks':len(manifest['files']),'max_error':dict(maxerr),'unmapped_analysis':r['unmappedAnalysisCount'],'candidate_only':True,'physical_source_rebar':0}

if __name__=='__main__':
    path=Path(sys.argv[1]); z=zipfile.ZipFile(path); assert z.testzip() is None; out={'input_sha256':sha(path.read_bytes()),'scope':'Independent emitted STEP subset geometry and provenance verification, not IFC schema validation, client acceptance or engineering signoff','cases':{}}
    for n in z.namelist():
        if n.startswith('stage-archives/') and n.endswith('.zip'):
            with zipfile.ZipFile(io.BytesIO(z.read(n))) as q: out['cases'][n]=audit(q)
    print(json.dumps(out,indent=2))
