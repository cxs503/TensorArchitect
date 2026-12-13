"""Fixed public WP-011 cross-host envelope review; no model adoption or solid approval."""
import csv, hashlib, json, sys, tempfile
from pathlib import Path
import numpy as np
from scipy.optimize import lsq_linear
import ezdxf

PIN = '6737ce8860815564f67b9f8c0f01ddbb9c130cccba69f7cfd7de542867ae352c'
GUARD = 1e-7


def need(ok, msg):
    if not ok:
        raise ValueError(msg)


def sha(p):
    return hashlib.sha256(p.read_bytes()).hexdigest()


def distance(a, b):
    # Exact finite segment minimum: four boundary optima and one interior optimum.
    p, q = a[:-1, None, :], b[None, :-1, :]
    u, v = np.diff(a, axis=0)[:, None, :], np.diff(b, axis=0)[None, :, :]
    w = p-q
    dot = lambda x, y: np.sum(x*y, axis=-1)
    A, B, C, D, E = dot(u,u), dot(u,v), dot(v,v), dot(u,w), dot(v,w)
    need(np.all(A>0) and np.all(C>0), 'zero segment')
    det = A*C-B*B
    t = np.divide(B*E-C*D, det, out=np.zeros_like(det), where=det>1e-12*A*C)
    s = np.divide(A*E-B*D, det, out=np.zeros_like(det), where=det>1e-12*A*C)
    best = (float('inf'), None, None, None, None)
    for T,S,valid in [(0,np.clip(E/C,0,1),True),(1,np.clip((E+B)/C,0,1),True),(np.clip(-D/A,0,1),0,True),(np.clip((B-D)/A,0,1),1,True),(t,s,(det>1e-12*A*C)&(t>=0)&(t<=1)&(s>=0)&(s<=1))]:
        P = p+np.asarray(T)[...,None]*u; Q = q+np.asarray(S)[...,None]*v
        d2 = np.where(valid,dot(P-Q,P-Q),np.inf)
        i,j = np.unravel_index(np.argmin(d2),d2.shape)
        if d2[i,j]<best[0]:
            best=(float(d2[i,j]),i,j,np.broadcast_to(P,w.shape)[i,j],np.broadcast_to(Q,w.shape)[i,j])
    return np.sqrt(best[0]), *best[1:]


def load(folder):
    p=Path(folder); need(sha(p/'receipt.json')==PIN,'untrusted trial receipt')
    r=json.loads((p/'receipt.json').read_text())
    for n,h in r['files'].items(): need(sha(p/n)==h,'modified '+n)
    g=json.loads((p/'candidate-geometry.json').read_text())
    need(g['trialHash']==r['trialHash'] and g['sourceModelSHA256']==r['sourceModelSHA256'] and g['engineeringApproved'] is False,'trial identity')
    with (p/'candidate-quantity.csv').open(encoding='utf-8-sig') as f: rows=list(csv.DictReader(f))
    table={(q['memberId'],q['barId']):q for q in rows}; need(len(table)==len(rows),'duplicate quantity')
    bars=[]
    def add(m,id,pts,diam,err):
        q=table.pop((m['memberId'],id)); need(q['objectId']==m['objectId'] and q['actionSHA256']==m['actionHash'] and q['trialSHA256']==g['trialHash'] and float(q['diameter_mm'])==diam,'bar identity')
        pts=np.asarray(pts,dtype=float); need(np.isfinite(pts).all(),'nonfinite geometry')
        bars.append((m['memberId'],m['objectId'],id,pts,diam/2,err))
    ring=g['ring']; xy=np.array(ring['centerlineMm']); xy=np.vstack([xy,xy[0]])
    # Fixed source ring has R20 mm arcs sampled at 10 degrees: sagitta 0.076106 mm < 0.1 mm.
    for m in g['members']:
        for b in m['longitudinal']: add(m,b['id'],[b['startMm'],b['endMm']],b['diameterMm'],0.)
        for i,t in enumerate(m['stationsMm']):
            a=m['axes']; pts=np.array(m['originMm'])+xy[:,0,None]*a['x']+xy[:,1,None]*a['y']+t*np.array(a['z'])
            add(m,f'H{i+1}',pts,ring['diameterMm'],.1)
    need(not table and len(bars)==3872 and len({b[0] for b in bars})==160,'coverage')
    return g,bars


def run(folder, output):
    out=Path(output); need(not out.exists(),'output exists'); g,bars=load(folder)
    # Exhaustive pair AABB screening: inflated bounds contain nominal swept capsules.
    lo=np.array([b[3].min(0)-b[4]-b[5]-GUARD for b in bars]); hi=np.array([b[3].max(0)+b[4]+b[5]+GUARD for b in bars]); hosts=np.array([b[1] for b in bars]); candidates=0; cross=0; checked=0; maxref=0.; issues=[]
    for i,a in enumerate(bars):
        other=hosts[i+1:]!=hosts[i]; cross+=int(other.sum())
        js=np.where(other & np.all(lo[i]<=hi[i+1:],axis=1) & np.all(hi[i]>=lo[i+1:],axis=1))[0]+i+1
        for j in js:
            b=bars[j]; candidates+=1; d,k,l,p,q=distance(a[3],b[3]); gap=d-a[4]-b[4]; error=a[5]+b[5]+GUARD
            if candidates%97==1 or gap+error<0 and checked<30:
                # Independent bounded least-squares for the selected segment pair.
                x,y=a[3][k:k+2]; z,w=b[3][l:l+2]; mat=np.column_stack([y-x,z-w]); ref=lsq_linear(mat,z-x,bounds=(0,1),tol=1e-13)
                err=abs(np.linalg.norm(mat@ref.x-(z-x))-d); maxref=max(maxref,err); checked+=1; need(err<1e-5,'distance reference disagreement')
            if gap-error<=0:
                issues.append([a[0],a[1],a[2],b[0],b[1],b[2],float(gap-error),float(gap+error),'nominal-envelope-overlap' if gap+error<0 else 'indeterminate',*p.tolist(),*q.tolist()])
    need(issues,'expected unresolved public joints'); header=['memberA','hostA','barA','memberB','hostB','barB','lowerGapMm','upperGapMm','status','ax','ay','az','bx','by','bz']
    doc=ezdxf.new('R2013'); doc.units=4; doc.appids.new('TA_JOINT'); m=doc.modelspace(); doc.layers.new('JOINT_REVIEW')
    for i,row in enumerate(issues):
        e=m.add_point(row[9:12],dxfattribs={'layer':'JOINT_REVIEW'}); e.set_xdata('TA_JOINT',[(1000,str(i+1)),(1000,row[0]),(1000,row[2]),(1000,row[3]),(1000,row[5]),(1000,g['trialHash'])])
    out.parent.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(dir=out.parent) as tmp:
        p=Path(tmp)/'result'; p.mkdir()
        with (p/'joint-issues.csv').open('w',newline='') as f: writer=csv.writer(f); writer.writerow(header); writer.writerows(issues)
        with (p/'joint-issues.csv').open() as f: need(len(list(csv.DictReader(f)))==len(issues),'CSV coverage')
        file=p/'joint-review.dxf'; doc.saveas(file)
        def readback(path):
            d=ezdxf.readfile(path); need(d.units==4 and not d.audit().errors,'CAD audit'); points=list(d.modelspace().query('POINT')); need(len(points)==len(issues),'CAD count')
            for i,(e,row) in enumerate(zip(points,issues)):
                need(np.linalg.norm(np.array(e.dxf.location)-row[9:12])<1e-8 and [v.value for v in e.get_xdata('TA_JOINT')]==[str(i+1),row[0],row[2],row[3],row[5],g['trialHash']],'CAD identity')
            return d
        d=readback(file); d.modelspace().add_text('PUBLIC SYNTHETIC JOINT REVIEW - NOT FOR CONSTRUCTION',dxfattribs={'height':100}); d.saveas(p/'joint-review-edited.dxf'); readback(p/'joint-review-edited.dxf')
        result={'sourceReceiptSHA256':PIN,'sourceModelSHA256':g['sourceModelSHA256'],'trialSHA256':g['trialHash'],'bars':len(bars),'hosts':160,'crossHostPairs':cross,'aabbCandidates':candidates,'issues':len(issues),'robustNominalEnvelopeOverlap':sum(r[8]=='nominal-envelope-overlap' for r in issues),'indeterminate':sum(r[8]=='indeterminate' for r in issues),'affectedHostPairs':len({(r[1],r[4]) for r in issues}),'affectedHosts':len({r[k] for r in issues for k in [1,4]}),'independentSegmentChecks':checked,'maxReferenceErrorMm':maxref,'minLowerGapMm':min(r[6] for r in issues),'cadPointsReadBack':len(issues),'adoptionAllowed':False,'engineeringApproved':False,'limitations':'Fixed nominal tube/capsule envelope only; not solid intersection, joint detailing, cover, anchorage, stiffness feedback or approval. Reference checks selected segment pair only, not independent global minimization. Actual project denominator unknown.','files':{x.name:sha(x) for x in p.iterdir()}}
        (p/'receipt.json').write_text(json.dumps(result,indent=2)+'\n'); p.rename(out)
    print(json.dumps(result,indent=2))


if __name__=='__main__': run(*sys.argv[1:])
