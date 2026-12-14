"""Independent frame stiffness integration and simultaneous action receipt.
Uses explicit source materials and sections, not stored element matrices.
Does not independently re-formulate the wall and Mindlin plate elements.
"""
import csv, hashlib, json, sys
from pathlib import Path
import numpy as np


def check(ok, msg):
    if not ok: raise ValueError(msg)


def sha(p): return hashlib.sha256(p.read_bytes()).hexdigest()


def verify(request, assembly, output):
    model=json.loads(request.read_text())['model']; a=json.loads(assembly.read_text()); r=json.loads((output/'receipt.json').read_text())
    check(r['requestByteSHA256']==sha(request) and r['assemblyByteSHA256']==sha(assembly),'version mismatch')
    for n,h in r['files'].items(): check(sha(output/n)==h,'artifact digest mismatch '+n)
    source={}
    for b in model['blocks']:
        f=b['request']['model']['frame']; materials={x['id']:x for x in f['materials']}; sections={x['id']:x for x in f['sections']}
        for m in f['members']: source[b['id']+'/'+m['id']]=(m,materials[m['materialId']],sections[m['sectionId']])
    for m in model['bridges']: source['bridge/'+m['id']]=(m,m['material'],m['section'])
    nodes={x['id']:x for x in a['nodes']}; field={x['nodeId']:x for x in csv.DictReader((output/'nodes.csv').open())}
    rows={}; total=0
    for row in csv.DictReader((output/'concurrent-actions.csv').open()): rows.setdefault(row['memberId'],[]).append(row); total+=1
    check(set(source)==set(rows)=={x['id'] for x in a['members']} and set(nodes)==set(field),'coverage mismatch')
    mk=mt=ma=0.
    for e in a['members']:
        id=e['id']; m,mat,sec=source[id]; p,z=[np.asarray(nodes[k]['position'],float) for k in (e['from'],e['to'])]; L=np.linalg.norm(z-p); x=(z-p)/L; y=np.array(m['localY'],float);y-=x*(x@y);y/=np.linalg.norm(y); T=np.kron(np.eye(4),np.stack((x,y,np.cross(x,y))))
        D=np.diag([mat['E']*sec['A'],mat['G']*sec['J'],mat['E']*sec['Iz'],mat['E']*sec['Iy']]); K=np.zeros((12,12))
        for xi,w in zip(*np.polynomial.legendre.leggauss(3)):
            t=(xi+1)/2; B=np.zeros((4,12)); B[0,[0,6]]=[-1/L,1/L];B[1,[3,9]]=[-1/L,1/L];h=np.array([-6+12*t,(-4+6*t)*L,6-12*t,(-2+6*t)*L])/L**2;B[2,[1,5,7,11]]=h;B[3,[2,4,8,10]]=h*[1,-1,1,-1];K+=w*L/2*(B.T@D@B)
        mk=max(mk,float(np.max(abs(K-np.array(e['k'])))/max(1,np.max(abs(K))))); mt=max(mt,float(np.max(abs(T-np.array(e['T'])))))
        u=np.array([float(field[k][v]) for k in (e['from'],e['to']) for v in ['ux_m','uy_m','uz_m','rx_rad','ry_rad','rz_rad']]); q=K@T@u; group=rows[id];check(len(group)==13,'station coverage mismatch')
        for j,row in enumerate(group):
            s=L*j/12; check(abs(float(row['station_m'])-s)<1e-9 and row['caseId']==model['caseId'] and row['objectId']==e['objectId'],'station identity mismatch')
            expected=np.array([-q[0],q[1],q[2],-q[3],-q[4]-q[2]*s,-q[5]+q[1]*s]); actual=np.array([float(row[v]) for v in ['N_N','Vy_N','Vz_N','T_Nm','My_Nm','Mz_Nm']]);ma=max(ma,float(np.max(abs(actual-expected))))
            check(np.allclose(actual,expected,rtol=1e-8,atol=1e-6),'independent section force mismatch')
    check(max(mk,mt)<=1e-8,'independent element mismatch')
    return dict(caseId=model['caseId'],members=len(source),stations=total,maxLocalStiffnessRelativeError=mk,maxTransformError=mt,maxConcurrentActionDifferenceMixedSI=ma)


if __name__=='__main__': print(json.dumps(verify(*map(Path,sys.argv[1:])),indent=2))
