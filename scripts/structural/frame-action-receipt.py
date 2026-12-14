"""Independent receipt of concurrent section actions from the retained public #320 frame.
Usage: python frame-action-receipt.py extracted/results output_dir
Nodal loads, straight prismatic linear-elastic members only; not a design check.
"""
import csv, hashlib, json, sys
from pathlib import Path
import numpy as np
from scipy.linalg import solve

KEYS = ('N', 'Vy', 'Vz', 'T', 'My', 'Mz')
BASE = 'e7198b11eb9734bc6df41fb95e2804e170ccecde'
MANIFEST = 'bfac5bb42017a904951ed6038c53574f0f12893e8370bc6ca94ccfc04dbac3f9'
CALC = 'f930b159cab115239e2014e70da02d9152c33d0a7a59dc5d9d8be748ec82f8c3'
def require(ok, msg):
    if not ok: raise ValueError(msg)
def sha(p): return hashlib.sha256(p.read_bytes()).hexdigest()
def indexed(rows, key='id'):
    result = {v[key]:v for v in rows}
    require(len(result)==len(rows),'duplicate identity'); return result
def near(a,b,msg):
    a,b=np.asarray(a,float),np.asarray(b,float)
    require(a.shape==b.shape and np.isfinite(a).all() and np.isfinite(b).all() and np.allclose(a,b,atol=1e-6,rtol=1e-8),msg)
    return float(np.max(np.abs(a-b)))
def check(root,c):
    p=root/'manifest-4.json'; require(sha(p)==MANIFEST,'manifest revision mismatch')
    manifest=json.loads(p.read_text()); entries=[e for e in manifest['files'] if e['name'].endswith('-solve/resolved-input.json')]
    require(len(entries)==1,'missing resolved input'); e=entries[0]; p=root/e['name'].replace('/','__')
    require(p.stat().st_size==e['bytes'] and sha(p)==e['sha256'],'resolved input mismatch')
    model=json.loads(p.read_text())['model']; require(model==c['input']==json.loads((root/'model-4.json').read_text()),'analysis input mismatch')
    identity=(model['id'],model['sourceRevision'],model['sourceModelHash']); require((c['modelId'],c['sourceRevision'],c['sourceModelHash'])==identity and c['converged'],'analysis identity/status mismatch')
    require(not any(c[k] for k in ('engineeringApproved','regulatoryComplianceChecked','readyForConstruction')),'unexpected approval')
    nodes=indexed(model['nodes']); members=indexed(model['members']); materials=indexed(model['materials']); sections=indexed(model['sections']); ids=list(nodes); nd=6*len(ids)
    require(indexed(c['objectMap'],'memberId')=={k:{'memberId':k,'objectId':v['objectId']} for k,v in members.items()},'object map mismatch')
    K=np.zeros((nd,nd)); element={}
    for k,m in members.items():
        i,j=map(ids.index,(m['from'],m['to'])); a,b=[np.array(nodes[ids[t]]['position'],float) for t in (i,j)]; L=np.linalg.norm(b-a); require(L>0,'zero member')
        x=(b-a)/L; y=np.array(m['localY'],float); y-=x*np.dot(x,y); y/=np.linalg.norm(y); z=np.cross(x,y); axes=np.stack((x,y,z)); T=np.kron(np.eye(4),axes)
        mat,sec=materials[m['materialId']],sections[m['sectionId']]; D=np.diag([mat['E']*sec['A'],mat['G']*sec['J'],mat['E']*sec['Iz'],mat['E']*sec['Iy']]); local=np.zeros((12,12))
        for xi,w in zip(*np.polynomial.legendre.leggauss(3)):
            t=(xi+1)/2; B=np.zeros((4,12)); B[0,[0,6]]=[-1/L,1/L]; B[1,[3,9]]=[-1/L,1/L]; h=np.array([-6+12*t,(-4+6*t)*L,6-12*t,(-2+6*t)*L])/L**2; B[2,[1,5,7,11]]=h; B[3,[2,4,8,10]]=h*[1,-1,1,-1]; local+=w*L/2*(B.T@D@B)
        ix=np.r_[np.arange(6*i,6*i+6),np.arange(6*j,6*j+6)]; K[np.ix_(ix,ix)]+=T.T@local@T; element[k]=(ix,T,local,L,a,x,axes)
    require(all(not any(n['prescribed']) for n in nodes.values()),'nonzero prescribed motion unsupported')
    free=np.flatnonzero(~np.array([n['restraints'] for n in nodes.values()]).ravel()); fields={}; loads={}
    for v in model['loadCases']:
        require(not v.get('memberLoads') and not v.get('uniformLoads'),'distributed load unsupported'); F=np.zeros(nd)
        for load in v['nodalLoads']:
            i=ids.index(load['nodeId']); F[6*i:6*i+6]+=load['forces']+load['moments']
        loads[v['id']]=F
    for v in model['combinations']:
        loads[v['id']]=sum(f['factor']*loads[f['caseId']] for f in v['factors'])
    rows=[]; maxend=maxcut=maxdof=maxreaction=maxres=0.; seen=set()
    for case in c['loadCases']+c['combinations']:
        cid=case['selection']['id']; require(cid in loads and cid not in seen,'unknown/duplicate case'); seen.add(cid)
        require((case['modelId'],case['sourceRevision'],case['sourceModelHash'])==identity and case['inputHash']==c['inputHash'] and case['converged'],'case identity/status mismatch')
        require(case['localEndForceOrder']==['FxI','FyI','FzI','MxI','MyI','MzI','FxJ','FyJ','FzJ','MxJ','MyJ','MzJ'],'force convention mismatch')
        actual=indexed(case['members']); actualnodes=indexed(case['nodes']); require(actual.keys()==members.keys() and actualnodes.keys()==nodes.keys(),'member/node coverage mismatch')
        F=loads[cid]; u=np.zeros(nd); u[free]=solve(K[np.ix_(free,free)],F[free],assume_a='pos'); R=K@u-F; fields[cid]=u
        maxres=max(maxres,float(np.linalg.norm(R[free])/max(1,np.linalg.norm(F[free])))); require(maxres<=1e-8,'free equilibrium failed')
        for i,k in enumerate(ids):
            n=actualnodes[k]; maxdof=max(maxdof,near(n['displacement']+n['rotation'],u[6*i:6*i+6],'nodal solution mismatch')); maxreaction=max(maxreaction,near(n['reactionForces']+n['reactionMoments'],R[6*i:6*i+6],'reaction mismatch'))
        for k,m in members.items():
            v=actual[k]; require(all(v[f]==m[f] for f in ('objectId','from','to','materialId','sectionId')),'member binding mismatch'); ix,T,local,L,a,x,axes=element[k]; near(v['length'],L,'member length'); near(v['localAxes'],axes,'member axes'); require(not any(v['uniformLoad']['forcePerLength']) and not v['uniformLoad']['torsionPerLength'],'nonzero distributed load')
            q=local@T@u[ix]; maxend=max(maxend,near(v['localEndForces'],q,'independent end actions mismatch')); s=v['samples']; require(len(s)==13 and all(abs(t['x']-L*i/12)<1e-9 for i,t in enumerate(s)),'station coverage mismatch')
            for t in s:
                d=t['x']; expected=[-q[0],q[1],q[2],-q[3],-q[4]-q[2]*d,-q[5]+q[1]*d]; values=[t[f] for f in KEYS]; maxcut=max(maxcut,near(values,expected,'independent simultaneous cut mismatch')); near(t['position'],a+d*x,'station position mismatch')
                rows.append([identity[1],identity[2],CALC,cid,k,m['objectId'],m['sectionId'],m['materialId'],d,*t['position'],*values])
    require(seen==loads.keys(),'case coverage mismatch'); return rows,dict(members=len(members),nodes=len(nodes),cases=len(seen),stations=len(rows),maxEndActionError=maxend,maxCutActionError=maxcut,maxDofError=maxdof,maxReactionError=maxreaction,maxFreeRelativeResidual=maxres)
def main(root,out):
    p=root/'calculation-4.json'; require(sha(p)==CALC,'retained calculation byte digest mismatch'); c=json.loads(p.read_text()); rows,report=check(root,c)
    negatives={}
    for name,change in [('wrong_revision',lambda v:v.update(sourceRevision=3)),('missing_member',lambda v:v['loadCases'][0]['members'].pop()),('changed_vector',lambda v:v['loadCases'][0]['members'][0]['samples'][0].update(N=123456)),('wrong_axes',lambda v:v['loadCases'][0]['members'][0]['localAxes'].reverse())]:
        v=json.loads(p.read_text()); change(v)
        try: check(root,v)
        except ValueError as err: negatives[name]=str(err)
        else: raise ValueError('negative accepted: '+name)
    out.mkdir(parents=True,exist_ok=True); target=out/'concurrent-actions.csv'; header=['sourceRevision','sourceModelSHA256','retainedCalculationSHA256','caseId','memberId','objectId','sectionId','materialId','station_m','worldX_m','worldY_m','worldZ_m','N_N','Vy_N','Vz_N','T_Nm','My_Nm','Mz_Nm']
    with target.open('w',newline='') as f: csv.writer(f).writerows([header,*rows])
    with target.open(newline='') as f: require(list(csv.reader(f))==[header,*[[str(x) for x in r] for r in rows]],'CSV readback mismatch')
    groups={}
    for r in rows: groups.setdefault((r[3],r[4]),[]).append(r)
    witnesses=[]
    for g in groups.values():
        for i,k in enumerate(KEYS):
            for mode,func in [('min',min),('max',max)]: witnesses.append([k+'_'+mode,*func(g,key=lambda r:r[12+i])])
    controls=out/'extrema-witness-vectors.csv'; h=['selector',*header]
    with controls.open('w',newline='') as f: csv.writer(f).writerows([h,*witnesses])
    with controls.open(newline='') as f: require(list(csv.reader(f))==[h,*[[str(x) for x in r] for r in witnesses]],'witness CSV readback mismatch')
    report.update(extremaWitnessRows=len(witnesses),extremaWitnessSHA256=sha(controls))
    report.update(base=BASE,syntheticOnly=True,manifestSHA256=MANIFEST,retainedCalculationSHA256=CALC,outputSHA256=sha(target),negativeCases=negatives,engineeringApproved=False,readyForConstruction=False,limitations=['Retained four-storey nodal-only linear elastic frame; no wall/plate/foundation, no stability/seismic, no capacity or reinforcement design.','Raw retained calculation byte digest identifies the local copy, not the original task result hash.','All station rows, not continuous resistance or fabricated componentwise maxima. No private project denominator.'])
    (out/'receipt.json').write_text(json.dumps(report,indent=2)+'\n'); print(json.dumps(report,indent=2))
if __name__=='__main__': main(Path(sys.argv[1]),Path(sys.argv[2]))
