"""Independent strain-energy quadrature and CAD receiving; public synthetic only."""
import csv, hashlib, json, pathlib, sys, tempfile, shutil
import numpy as np
from scipy.linalg import solve
import ezdxf

def need(ok,msg):
    if not ok: raise ValueError(msg)
def digest(p): return hashlib.sha256(p.read_bytes()).hexdigest()
def load(p): return json.loads(p.read_text())
root, draft, out=map(pathlib.Path,sys.argv[1:]); need(not out.exists(),'new directory')
r=load(draft/'draft.json'); need(r['independentAcceptance'] is False and r['adoptionAllowed'] is False,'state')
for k,v in r['pins'].items(): need(digest(root/k)==v,'source '+k)
for k,v in r['files'].items(): need(digest(draft/k)==v,'result '+k)
g=load(root/'trial/candidate-geometry.json'); c=load(root/'result/candidate.json'); old=load(root/'analysis/calculation-4.json')
need(r['analysisSHA256']==digest(draft/'offset-transformed.json') and r['sourceModelSHA256']==c['sourceModelSHA256'],'revision')
mat=old['input']['materials'][0]; alpha=g['section']['steel']['modulusMPa']*1e6/mat['E']-1
rr,rw=np.polynomial.legendre.leggauss(3); angles=np.arange(16)*2*np.pi/16; rr=(rr+1)*.005; weights=rw*.005*rr*2*np.pi/16
rule=list(zip(*np.polynomial.legendre.leggauss(3))); summary=[]; maxima=dict(section=0.,dof=0.,end=0.,residual=0.,moment=0.)
for variant in ['base.json','original-transformed.json','offset-transformed.json']:
    a=load(draft/variant); inp=a['input']; nodes=inp['nodes']; members=inp['members']; lookup={n['id']:i for i,n in enumerate(nodes)}; secs={s['id']:s for s in inp['sections']}
    need(all(inp[k]==old['input'][k] for k in ('nodes','loadCases','combinations','materials')),'boundary changed')
    K=np.zeros((6*len(nodes),6*len(nodes))); elements=[]
    for m,oldm in zip(members,old['input']['members']):
        need({k:v for k,v in m.items() if k!='sectionId'}=={k:v for k,v in oldm.items() if k!='sectionId'},'member changed')
        sec=secs[m['sectionId']]; ref=np.array([.16,.4**4/12,.4**4/12]); ixy=0.
        if variant!='base.json':
            patches=g['section']['patches'] if variant.startswith('original') else c['sectionPatchesByMember'][m['id']]
            for p in patches:
                x=p['xMm']/1000+rr[:,None]*np.cos(angles); y=p['yMm']/1000+rr[:,None]*np.sin(angles); w=np.broadcast_to(weights[:,None],x.shape)
                ref+=alpha*np.array([w.sum(),(w*y*y).sum(),(w*x*x).sum()]); ixy+=alpha*(w*x*y).sum()
        err=float(np.max(np.abs(ref-np.array([sec[k] for k in ('A','Iy','Iz')])))); maxima['section']=max(maxima['section'],err)
        need(err<1e-12 and abs(ixy)<1e-12 and sec['J']==old['input']['sections'][0]['J'],'section reference')
        i,j=(lookup[m[k]] for k in ('from','to')); p,q=[np.array(nodes[k]['position']) for k in (i,j)]; L=np.linalg.norm(q-p); x=(q-p)/L; y=np.array(m['localY'],float); y-=x*np.dot(x,y); y/=np.linalg.norm(y); z=np.cross(x,y)
        T=np.kron(np.eye(4),np.stack((x,y,z))); local=np.zeros((12,12))
        for xi,w in rule:
            t=(xi+1)/2; B=np.zeros((4,12)); B[0,[0,6]]=[-1/L,1/L]; B[1,[3,9]]=[-1/L,1/L]
            h=np.array([-6+12*t,(-4+6*t)*L,6-12*t,(-2+6*t)*L])/L**2
            B[2,[1,5,7,11]]=h; B[3,[2,4,8,10]]=h*[1,-1,1,-1]
            local+=w*L/2*(B.T@np.diag([mat['E']*sec['A'],mat['G']*sec['J'],mat['E']*sec['Iz'],mat['E']*sec['Iy']])@B)
        idx=np.r_[np.arange(6*i,6*i+6),np.arange(6*j,6*j+6)]; K[np.ix_(idx,idx)]+=T.T@local@T; elements.append((idx,T,local))
    free=np.flatnonzero(~np.array([n['restraints'] for n in nodes]).ravel()); F={}
    for ca in inp['loadCases']:
        need(not ca['memberLoads'] and ca['gravity'] is None,'nodal only'); f=np.zeros(len(K))
        for l in ca['nodalLoads']:
            i=lookup[l['nodeId']]; f[6*i:6*i+6]=l['forces']+l['moments']
        F[ca['id']]=f
    for co in inp['combinations']: F[co['id']]=sum(x['factor']*F[x['caseId']] for x in co['factors'])
    need(set(F)=={'G','X','GX'},'cases')
    for ca in a['loadCases']+a['combinations']:
        cid=ca['selection']['id']; f=F[cid]; u=np.zeros(len(K)); u[free]=solve(K[np.ix_(free,free)],f[free],assume_a='pos'); resid=K@u-f
        actual=np.array([n['displacement']+n['rotation'] for n in ca['nodes']]).ravel(); diff=float(np.max(np.abs(actual-u))); er=float(np.linalg.norm(resid[free])/np.linalg.norm(f[free])); need(diff<1e-10 and er<1e-8,'global solve')
        enderr=max(float(np.max(np.abs(local@T@u[idx]-m['localEndForces']))) for (idx,T,local),m in zip(elements,ca['members'])); need(enderr<1e-6,'end actions')
        p=np.array([n['position'] for n in nodes]); R=(resid+f).reshape(-1,6); force=R[:,:3].sum(0); moment=(R[:,3:]+np.cross(p-p[0],R[:,:3])).sum(0); scale=max(1.,np.abs(f).sum()); momenterr=float(np.linalg.norm(moment)/max(scale*np.max(np.linalg.norm(p-p[0],axis=1)),1))
        need(np.linalg.norm(force)/scale<1e-8 and momenterr<1e-8,'equilibrium')
        for k,v in [('dof',diff),('end',enderr),('residual',er),('moment',momenterr)]: maxima[k]=max(maxima[k],v)
        summary.append(dict(variant=variant,case=cid,maxDisplacementM=float(np.linalg.norm(u.reshape(-1,6)[:,:3],axis=1).max()),nodeDofDifference=diff,endActionDifference=enderr,relativeResidual=er))
# Independent section integration split at material breakpoints; no polygon clipping.
sec=g['section']; fc=sec['concrete']['strengthMPa']; ep=sec['concrete']['peakStrain']; fy=sec['steel']['yieldMPa']; Es=sec['steel']['modulusMPa']; ey=fy/Es
concrete=lambda v: 0. if v<=0 else fc if v>=ep else fc*(2*v/ep-(v/ep)**2)
steel=lambda v: max(-fy,min(fy,Es*v))
def rect(x0,x1,y0,y1,bands,stress,e,gx,gy):
    cuts=lambda a,b,extra:[a]+sorted(v for v in extra if a<v<b)+[b]
    xs=cuts(x0,x1,[(v-e-gy*y)/gx for v in bands for y in (y0,y1)] if gx else []); total=np.zeros(3)
    for lo,hi in zip(xs,xs[1:]):
        dx=(hi-lo)/2; cx=(lo+hi)/2
        for t,w in rule:
            x=cx+dx*t; ys=cuts(y0,y1,[(v-e-gx*x)/gy for v in bands] if gy else [])
            for lo2,hi2 in zip(ys,ys[1:]):
                dy=(hi2-lo2)/2; cy=(lo2+hi2)/2
                for q,z in rule:
                    y=cy+dy*q; f=dx*dy*w*z*stress(e+gx*x+gy*y); total+=f*np.array([1,y,x])
    return total
post=load(draft/'offset-transformed.json'); acts={(m['id'],ca['selection']['id'],s['x']):(m,s) for ca in post['loadCases']+post['combinations'] for m in ca['members'] for s in m['samples']}; max_nonlinear=0.; rows=list(csv.DictReader((draft/'section-recheck.csv').open(encoding='utf-8-sig')))
need(len(rows)==len(acts)==6240,'section denominator')
for v in rows:
    key=(v['memberId'],v['caseId'],float(v['station_m'])); m,s=acts.pop(key); need(v['candidateSHA256']==r['pins']['result/candidate.json'] and v['analysisSHA256']==r['analysisSHA256'] and v['objectId']==m['objectId'] and all(float(v[k])==s[k] for k in ('N','Vy','Vz','T','My','Mz')),'same action')
    e,gx,gy=(float(v[k]) for k in ('strain','gx_per_mm','gy_per_mm')); val=rect(-200,200,-200,200,[0,ep],concrete,e,gx,gy)
    for p in c['sectionPatchesByMember'][m['id']]:
        x,y,w,h=(p[k] for k in ('xMm','yMm','widthMm','depthMm')); bounds=(x-w/2,x+w/2,y-h/2,y+h/2); val+=rect(*bounds,[-ey,ey],steel,e,gx,gy)-rect(*bounds,[0,ep],concrete,e,gx,gy)
    target=np.array([-s['N']/1000,-s['My']/1000,s['Mz']/1000]); err=float(np.max(np.abs(val/np.array([1000,1e6,1e6])-target)/np.maximum(1,np.abs(target)))); max_nonlinear=max(max_nonlinear,err); need(err<=1e-8,'section equilibrium')
need(not acts,'missing station')
tmp=pathlib.Path(tempfile.mkdtemp(dir=out.parent,prefix='.receive-'))
try:
    d=ezdxf.new('R2013'); d.units=6; d.appids.new('TENSOR'); d.layers.new('CANDIDATE_ANALYSIS'); ms=d.modelspace(); inp=post['input']; nodes={n['id']:n['position'] for n in inp['nodes']}; expected={m['id']:(nodes[m['from']],nodes[m['to']]) for m in inp['members']}
    for mid,(p,q) in expected.items():
        ent=ms.add_line(p,q,dxfattribs={'layer':'CANDIDATE_ANALYSIS'}); ent.set_xdata('TENSOR',[(1000,mid),(1000,r['analysisSHA256']),(1000,r['pins']['result/candidate.json'])])
    d.saveas(tmp/'analysis.dxf')
    def readback(p):
        model=ezdxf.readfile(p); lines=list(model.modelspace().query('LINE[layer=="CANDIDATE_ANALYSIS"]')); need(len(lines)==160,'CAD count'); seen=set()
        for e in lines:
            tags=[x.value for x in e.get_xdata('TENSOR')]; mid=tags[0]; need(mid not in seen and tags[1:]==[r['analysisSHA256'],r['pins']['result/candidate.json']] and np.max(np.abs(np.array([e.dxf.start,e.dxf.end])-expected[mid]))<1e-10,'CAD identity/position'); seen.add(mid)
        return model
    d=readback(tmp/'analysis.dxf'); d.modelspace().add_text('CANDIDATE ONLY - NOT FOR CONSTRUCTION'); d.saveas(tmp/'analysis-review.dxf'); readback(tmp/'analysis-review.dxf')
    evidence=dict(independentAcceptance=True,adoptionAllowed=False,engineeringApproved=False,readyForConstruction=False,realProjectCoverageDenominator=None,analysisSHA256=r['analysisSHA256'],candidateSHA256=r['pins']['result/candidate.json'],draftSHA256=digest(draft/'draft.json'),maxima=maxima,maxIndependentSectionResidual=max_nonlinear,sectionRows=len(rows),cadLines=160,cadEditedReopened=True,summary=summary,files={p.name:digest(p) for p in tmp.iterdir()})
    (tmp/'receipt.json').write_text(json.dumps(evidence,indent=2)+'\n'); tmp.rename(out); print(json.dumps(evidence))
except BaseException:
    shutil.rmtree(tmp,ignore_errors=True); raise
