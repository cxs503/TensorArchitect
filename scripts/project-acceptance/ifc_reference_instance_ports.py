"""Reference-instance port candidate, using only the checked synthetic IFC profile.
Matches federation's metre translation + degree rotationZ and IFCREF:model:expressId.
Materialized IFC is a review export, NOT an admitted native project or general IFC merger.
"""
import json, math, re
from pathlib import Path
import numpy as np
import ifc_port_reference_receipt as ip
from circular_fitting_receipt import digest

PROFILE='candidate-ifc-reference-instances/1'
SHARED={'IFCPROJECT','IFCGEOMETRICREPRESENTATIONCONTEXT','IFCSIUNIT','IFCUNITASSIGNMENT'}

def sha(path): return digest(Path(path).read_bytes())
def read_json(path, expected):
    data=Path(path).read_bytes()
    if digest(data)!=expected: raise ValueError('authoritative request digest mismatch')
    return json.loads(data)

def transform(t):
    if set(t)!={'translation','rotationZ'} or not isinstance(t['translation'],list) or len(t['translation'])!=3: raise ValueError('invalid transform')
    vals=[*t['translation'],t['rotationZ']]
    if any(type(x) not in (int,float) or not math.isfinite(x) for x in vals) or abs(vals[-1])>36000: raise ValueError('invalid transform')
    a=math.radians(vals[-1]); c,s=math.cos(a),math.sin(a)
    return np.array(vals[:3]),np.array([[c,-s,0],[s,c,0],[0,0,1.]])

def instance_request(path, expected, source_sha, request_sha, ifc_sha, revision):
    req=read_json(path,expected)
    if set(req)!={'schema','sourceSHA256','requestSHA256','ifcSHA256','sourceRevision','instances'} or req['schema']!=PROFILE or (req['sourceSHA256'],req['requestSHA256'],req['ifcSHA256'],req['sourceRevision'])!=(source_sha,request_sha,ifc_sha,revision): raise ValueError('stale or unsupported instance request')
    instances=req['instances']; ids=set()
    if not isinstance(instances,list) or not 1<=len(instances)<=8: raise ValueError('instance count')
    for i in instances:
        if set(i)!={'id','transform'} or not isinstance(i['id'],str) or not re.fullmatch(r'[A-Za-z0-9_-]{1,40}',i['id']) or i['id'] in ids: raise ValueError('invalid or duplicate reference instance')
        ids.add(i['id']); transform(i['transform'])
    return req

def context_rows(r):
    """Copy the single project/context/units and context axis dependency once."""
    shared={n for n,(k,a) in r.rows.items() if k in SHARED}
    pending=list(shared)
    while pending:
        n=pending.pop()
        for x in re.findall(r'#[0-9]+',','.join(r.rows[n][1])):
            m=ip.rid(x)
            if m not in shared: shared.add(m);pending.append(m)
    return shared

def build(r,req):
    shared=context_rows(r); rows={n:(r.rows[n][0],r.rows[n][1].copy()) for n in sorted(shared)}; maps={}; nxt=max(r.rows)+1
    building,=r.by['IFCBUILDING']; bplace=ip.rid(r.get(building,'IFCBUILDING')[5]); parent,axis=r.get(bplace,'IFCLOCALPLACEMENT'); point,z,x=map(ip.rid,r.get(ip.rid(axis),'IFCAXIS2PLACEMENT3D'))
    if parent!='$' or {point,z,x}&shared: raise ValueError('unsupported building root')
    origin,R=r.place(bplace)
    for inst in req['instances']:
        iid=inst['id']; trans,rot=transform(inst['transform']); mapping={n:n for n in shared}
        for n in sorted(set(r.rows)-shared): mapping[n]=nxt;nxt+=1
        maps[iid]=mapping
        for n in sorted(set(r.rows)-shared):
            k,a=r.rows[n]; a=[re.sub(r'#[0-9]+',lambda m:ip.ref(mapping[ip.rid(m[0])]),v) for v in a]
            if k.startswith('IFCREL') or k in ('IFCBUILDING','IFCBUILDINGSTOREY','IFCSPACE','IFCDISTRIBUTIONSYSTEM','IFCPIPEFITTING','IFCPIPESEGMENT','IFCDISTRIBUTIONPORT'):
                a[0]=ip.quote(ip.guid('instance:'+iid+':'+ip.key(a[0])))
                a[2]=ip.quote(iid+':'+ip.key(a[2]))
            if n==point:a=[ip.vector(trans+rot@origin)]
            if n==z:a=[ip.vector((rot@R)[:,2])]
            if n==x:a=[ip.vector((rot@R)[:,0])]
            rows[mapping[n]]=(k,a)
    return rows,maps

def write(path, source, rows):
    header=Path(source).read_text().split('\nDATA;\n')[0]
    Path(path).write_text(header+'\nDATA;\n'+''.join(f'#{n}={k}({",".join(a)});\n' for n,(k,a) in sorted(rows.items()))+'ENDSEC;\nEND-ISO-10303-21;\n')

def inputs(source,request,source_sha,request_sha,ifc,ifc_sha,instances,instances_sha):
    result=ip.receive(source,request,source_sha,request_sha,ifc,ifc_sha)
    if not result['acceptedReference']: raise ValueError('source reference not accepted')
    req=instance_request(instances,instances_sha,source_sha,request_sha,ifc_sha,result['revision'])
    return ip.Reader(ifc),req,result

def prepare(source,request,source_sha,request_sha,ifc,ifc_sha,instances,instances_sha,out):
    r,req,_=inputs(source,request,source_sha,request_sha,ifc,ifc_sha,instances,instances_sha)
    rows,_=build(r,req);write(out,ifc,rows)
    return sha(out)

def receive(source,request,source_sha,request_sha,ifc,ifc_sha,instances,instances_sha,out,out_sha):
    if sha(out)!=out_sha:raise ValueError('output bytes not authoritative')
    r,req,base=inputs(source,request,source_sha,request_sha,ifc,ifc_sha,instances,instances_sha)
    expected,maps=build(r,req); actual=ip.Reader(out); shared=context_rows(r)
    errs={i['id']:[] for i in req['instances']}; global_errors=[]; ports=[]; links=[]; objects=[]
    if set(expected)!=set(actual.rows):global_errors.append('unexpected/missing IFC record inventory')
    if any(actual.rows.get(n)!=expected[n] for n in shared):global_errors.append('shared context changed')
    src_ports=r.named(['IFCDISTRIBUTIONPORT']); src_owners=r.named(['IFCPIPEFITTING','IFCPIPESEGMENT']); src_systems=r.named(['IFCDISTRIBUTIONSYSTEM']); req_groups=json.loads(Path(request).read_bytes())['groups']
    # Exact record-level ownership, plus readback of actual local placement chains.
    owner_of={v:i for i,m in maps.items() for n,v in m.items() if n not in shared}
    for n,(k,a) in actual.rows.items():
        if n not in owner_of:continue
        i=owner_of[n]
        for x in re.findall(r'#[0-9]+',','.join(a)):
            j=owner_of.get(ip.rid(x))
            if j is not None and j!=i:
                errs[i].append('cross-instance reference');errs[j].append('cross-instance reference')
    for inst in req['instances']:
        i=inst['id']; m=maps[i]; tr,R=transform(inst['transform']); local=[]; llinks=[]; lobjs=[]; errors=errs[i]
        for n,v in m.items():
            if n not in shared and actual.rows.get(v)!=expected[v]:errors.append(f'record #{v} differs from authoritative instance')
        for p in base['editableCandidatePorts']:
            try:
                pn=m[src_ports[p['portId']]];pa=actual.get(pn,'IFCDISTRIBUTIONPORT');pos,rot=actual.place(ip.rid(pa[5])); target=tr+R@p['worldPosition_m'];normal=R@p['outwardNormal'];error=float(np.linalg.norm(pos-target));ne=float(np.linalg.norm(rot[:,2]-normal))
                if error>1e-8 or ne>1e-8:raise ValueError('world port position/normal differs')
                o=src_owners[p['ownerId']]; ns=next(g['systemId'] for g in req_groups if g['id'] in base['groups'] and any(x['portId']==p['portId'] for x in base['groups'][g['id']]['ports']))
                local.append({'id':f'IFCREF:{i}:{src_ports[p["portId"]]}','referenceModelId':i,'sourceExpressId':src_ports[p['portId']],'sourceGuid':p['ifcGuid'],'materializedGuid':ip.key(pa[0]),'ownerId':f'IFCREF:{i}:{o}','systemNamespace':f'IFCREF:{i}:{src_systems[ns]}','worldPosition_m':pos.tolist(),'outwardNormal':rot[:,2].tolist(),'innerRadius_m':p['innerRadius_m'],'outerRadius_m':p['outerRadius_m'],'positionError_m':error,'normalError':ne})
            except (ValueError,KeyError,IndexError,StopIteration) as e:errors.append(str(e))
        for oid,n in src_owners.items():
            try:
                k,a=actual.rows[m[n]]; origin,rot=actual.place(ip.rid(a[5])); orig,oldrot=r.place(ip.rid(r.rows[n][1][5]));
                if np.linalg.norm(origin-(tr+R@orig))>1e-8 or np.max(np.abs(rot-R@oldrot))>1e-8:raise ValueError('object world placement mismatch')
                lobjs.append({'id':f'IFCREF:{i}:{n}','sourceGuid':ip.key(r.rows[n][1][0]),'materializedGuid':ip.key(a[0]),'sourceObjectId':oid,'referenceModelId':i})
            except (ValueError,KeyError,IndexError) as e:errors.append(str(e))
        for group in req_groups:
            for a,b in group['connections']:
                x,y=src_ports[a],src_ports[b]; llinks.append([f'IFCREF:{i}:{x}',f'IFCREF:{i}:{y}'])
        if not errors:ports.extend(local);links.extend(llinks);objects.extend(lobjs)
    if global_errors:
        # No instance can be admitted if the common graph/inventory is not authoritative.
        for errors in errs.values():errors.extend(global_errors)
        ports.clear();links.clear();objects.clear()
    return {'schema':PROFILE,'sourceSHA256':source_sha,'requestSHA256':request_sha,'sourceIfcSHA256':ifc_sha,'instanceRequestSHA256':instances_sha,'materializedIfcSHA256':out_sha,'sourceRevision':base['revision'],'acceptedReference':not global_errors and not any(errs.values()),'globalErrors':global_errors,'instances':{i:{'acceptedReference':not e,'errors':sorted(set(e))} for i,e in errs.items()},'ports':ports,'connections':links,'objects':objects,'engineeringApproved':False,'formalQuantity':None,'completeBudget':None,'quantityEligible':False}
