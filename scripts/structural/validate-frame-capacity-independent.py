"""Independent FE quadrature and DXF read/edit/reopen for synthetic capacity replay."""
import json, sys, pathlib, time, hashlib
import numpy as np
from scipy.linalg import solve
import ezdxf
root=pathlib.Path(sys.argv[1]); report={}
for stories in (4,5):
    v={k:x['value'] for k,x in json.loads((root/f'conditions-{stories}.json').read_text()).items()}
    nodes=v['nodes']; members=v['memberAssignments']; lookup={n['id']:i for i,n in enumerate(nodes)}
    material=v['materials'][0]; sec=v['sections'][0]; E,G=material['E'],material['G']; nd=6*len(nodes)
    K=np.zeros((nd,nd)); start=time.perf_counter()
    for m in members:
        i,j=(lookup[m[k]] for k in ('from','to')); a,b=[np.array(nodes[k]['position']) for k in (i,j)]
        L=np.linalg.norm(b-a); x=(b-a)/L; y=np.array(m['localY'],float); y-=x*np.dot(x,y); y/=np.linalg.norm(y); z=np.cross(x,y)
        T=np.kron(np.eye(4),np.stack((x,y,z))); local=np.zeros((12,12))
        # Independent strain energy quadrature of axial, torsional, Hermite bending fields.
        for xi,w in zip(*np.polynomial.legendre.leggauss(3)):
            t=(xi+1)/2; weight=w*L/2
            B=np.zeros((4,12)); B[0,[0,6]]=[-1/L,1/L]; B[1,[3,9]]=[-1/L,1/L]
            h=np.array([-6+12*t,(-4+6*t)*L,6-12*t,(-2+6*t)*L])/L**2
            B[2,[1,5,7,11]]=h; B[3,[2,4,8,10]]=h*[1,-1,1,-1]
            local+=weight*(B.T@np.diag([E*sec['A'],G*sec['J'],E*sec['Iz'],E*sec['Iy']])@B)
        idx=np.r_[np.arange(6*i,6*i+6),np.arange(6*j,6*j+6)]; K[np.ix_(idx,idx)]+=T.T@local@T
    free=np.flatnonzero(np.logical_not(np.array([n['restraints'] for n in nodes]).ravel())); fixed=np.setdiff1d(np.arange(nd),free)
    cases={}; fields={}
    for case in v['loadCases']:
        F=np.zeros(nd)
        for load in case['nodalLoads']:
            i=lookup[load['nodeId']]; F[6*i:6*i+6]=load['forces']+load['moments']
        u=np.zeros(nd); u[free]=solve(K[np.ix_(free,free)],F[free],assume_a='pos'); R=K@u-F
        resid=float(np.linalg.norm(R[free])/np.linalg.norm(F[free])); assert resid<1e-8
        fields[case['id']]=u.reshape(-1,6)
        cases[case['id']]={'topCornerDisplacementM':u[6*lookup[f'N-{stories}-0-0']:6*lookup[f'N-{stories}-0-0']+3].tolist(),'baseReactionN':R.reshape(-1,6)[fixed[::6]//6,:3].sum(0).tolist(),'freeResidualRelative':resid}
    expected=-10000*3.6/(E*sec['A'])*np.array([int(n['id'].split('-')[1])*(stories+1)-int(n['id'].split('-')[1])*(int(n['id'].split('-')[1])+1)/2 for n in nodes]); err=float(np.max(np.abs(fields['G'][:,2]-expected))); assert err<1e-10
    rec={'nodes':len(nodes),'members':len(members),'freeDofs':len(free),'denseMatrixBytes':K.nbytes,'elapsedSeconds':time.perf_counter()-start,'cases':cases,'maxAxialAnalyticalErrorM':err}
    if stories==4:
        source=json.loads((root/'calculation-4.json').read_text()); diffs={}
        for case in source['loadCases']:
            actual=np.array([n['displacement']+n['rotation'] for n in case['nodes']]); diff=float(np.max(np.abs(actual-fields[case['selection']['id']]))); assert diff<1e-10; diffs[case['selection']['id']]=diff
        rec['nodeSolverMaxDofDifference']=diffs
    report[str(stories)]=rec
# Separate non-destructive DXF edit on a copy. Preserve original digest.
files=sorted(root.glob('bim-and-coordination__disciplines__structure__*.dxf')); checks=[]
for f in files:
    original=hashlib.sha256(f.read_bytes()).hexdigest(); d=ezdxf.readfile(f); m=d.modelspace(); count=len(m); m.add_line((0,0,0),(1,0,0),dxfattribs={'layer':'0'}); target=root/('reopen-'+f.name); d.saveas(target); reread=ezdxf.readfile(target); assert len(reread.modelspace())==count+1 and hashlib.sha256(f.read_bytes()).hexdigest()==original
    checks.append({'name':f.name,'entities':count,'afterEdit':len(reread.modelspace()),'originalSHA256':original,'editedSHA256':hashlib.sha256(target.read_bytes()).hexdigest()})
report['dxfReadEditReopen']=checks
(root/'independent-receipt.json').write_text(json.dumps(report,indent=2)+'\n'); print(json.dumps(report))
