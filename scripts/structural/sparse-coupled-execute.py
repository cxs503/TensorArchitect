"""Offline static candidate, exact assembly replay and global sparse solve.
python sparse-coupled-execute.py request.json assembly.json NEW_output_dir
Existing bounded component assembler; no local displacement solutions used.
Dense Cholesky is an algebraic cross-check, not an independent FE formulation.
"""
import csv, hashlib, json, subprocess, sys, tempfile
from pathlib import Path
import numpy as np
from scipy import linalg, sparse
from scipy.sparse.linalg import splu


def require(ok, msg):
    if not ok:
        raise ValueError(msg)


def sha(p):
    return hashlib.sha256(p.read_bytes()).hexdigest()


def solve(a):
    nd = len(a['dofs'])
    require(a['format'] == 'TA-offline-coupled-assembly/1' and 0 < nd <= 12000, 'assembly format or DOF budget')
    fix = np.asarray(a['fixed'], bool)
    F = np.asarray(a['F'], float)
    require(fix.shape == F.shape == (nd,) and np.isfinite(F).all(), 'invalid boundary/load')
    e = np.asarray(a['entries'], float)
    require(e.ndim == 2 and e.shape[1] == 3 and np.isfinite(e).all() and np.all(e[:, :2] == e[:, :2].astype(int)) and np.all((e[:, :2] >= 0) & (e[:, :2] < nd)), 'invalid matrix')
    S = sparse.coo_matrix((e[:, 2], (e[:, 0].astype(int), e[:, 1].astype(int))), shape=(nd, nd)).tocsc()
    S.eliminate_zeros()
    free = np.flatnonzero(~fix)
    require(0 < len(free) <= 1800, 'independent dense reference budget exceeded')
    A = S[free, :][:, free].tocsc()
    asym = A - A.T
    require(np.max(np.abs(asym.data), initial=0) <= 1e-8 * max(1, np.max(np.abs(A.data))), 'asymmetry')
    # A successful LU alone does not establish positive definiteness.
    C = linalg.cholesky(A.toarray(), lower=True)
    u = np.zeros(nd)
    u[free] = splu(A).solve(F[free])
    ref = linalg.cho_solve((C, True), F[free])
    residual = S @ u - F
    scale = np.abs(S) @ np.abs(u) + np.abs(F)
    back = float(np.max(np.abs(residual[free]) / np.maximum(scale[free], 1e-30)))
    dense_error = float(np.max(abs(u[free] - ref)) / max(1e-30, np.max(abs(ref))))
    soil = np.zeros(nd)
    foot = []
    for v in a['feet']:
        ix = v['d']; H = np.array(v['H']); q = H @ u[ix]; L, B, k = v['L'], v['B'], v['k']
        p = np.array([-k * (q[0] + q[1]*y*B/2 - q[2]*x*L/2) for x in [-1,1] for y in [-1,1]])
        require(np.min(p) >= 0, 'full footing contact failed')
        center = -np.array(v['D']) * q
        coords = np.array([(x*L/2,y*B/2) for x in [-1/np.sqrt(3),1/np.sqrt(3)] for y in [-1/np.sqrt(3),1/np.sqrt(3)]])
        pp = -k * (q[0] + q[1]*coords[:,1] - q[2]*coords[:,0])
        independent = np.array([pp.sum(), pp@coords[:,1], -pp@coords[:,0]]) * L*B/4
        require(np.allclose(center, independent, atol=1e-7, rtol=1e-8), 'independent pressure integral failed')
        soil[ix] += H.T @ center
        foot.append([a['caseId'], v['id'], v['objectId'], *q, *center, *p])
    R = np.where(fix, residual, 0) + soil
    f, m, fs, ms = (np.zeros(3) for _ in range(4))
    for V in (F,R):
        for value, dof in zip(V,a['dofs']):
            d = dof['d']; value *= dof['sign']
            if d < 3:
                q = np.eye(3)[d]*value; z = np.cross(dof['pos'],q)
                f += q; fs += abs(q); m += z; ms += abs(z)
            else:
                m[d-3] += value; ms[d-3] += abs(value)
    fr = float(np.max(abs(f))/max(1e-30,np.max(fs)))
    mr = float(np.max(abs(m))/max(1e-30,np.max(ms)))
    strain, work = float(u @ (S @ u)), float(F @ u)
    er = abs(strain-work)/max(1e-30,abs(strain)+abs(work))
    require(np.isfinite(u).all() and max(fr,mr,er,back,dense_error) <= 1e-8, 'global equilibrium or reference failed')
    nodes = {n['id']:n for n in a['nodes']}
    require(len(nodes) == len(a['nodes']), 'duplicate nodes')
    field = [[a['caseId'],n['id'],*n['position'],*u[n['dofs']],*R[n['dofs']]] for n in a['nodes']]
    actions = []
    for e in a['members']:
        q = np.array(e['k']) @ np.array(e['T']) @ u[e['dofs']]
        xyz, axis = np.array(nodes[e['from']]['position']), np.array(e['axes'][0])
        for i in range(13):
            x = e['length']*i/12
            actions.append([a['caseId'],e['id'],e['objectId'],e['from'],e['to'],e['materialId'],e['sectionId'],x,*(xyz+x*axis),-q[0],q[1],q[2],-q[3],-q[4]-q[2]*x,-q[5]+q[1]*x])
    surfaces = []
    for p in a['surfaces']:
        q = u[p['map']]*p['signs']; residual = np.array(p['K'])@q-p['F']; d = p['dim']
        records = [dict(nodeId=n['id'], position=n['position'], globalDofs=p['map'][d*i:d*(i+1)], displacement=q[d*i:d*(i+1)].tolist(), residual=residual[d*i:d*(i+1)].tolist()) for i,n in enumerate(p['nodes'])]
        elements = []
        for e in p['elements']:
            ue = q[e['dof']]; v = np.array(e['D' if p['type']=='wall' else 'Db'])@np.array(e['B'])@ue
            o = dict(elementId=e['id'], nodeIds=e['nodeIds'], stressOrMoment=v.tolist())
            if p['type']=='plate':
                o.update(shear=(np.array(e['g'])@ue*e['S']).tolist(),deflection=float(np.array(e['w'])@ue))
            elements.append(o)
        surfaces.append(dict(surfaceId=p['id'],objectId=p['objectId'],type=p['type'],nodes=records,elements=elements))
    report = dict(caseId=a['caseId'], frameNodes=len(nodes), members=len(a['members']), surfaces=len(surfaces), footings=len(foot), nd=nd, freeDofs=len(free), nnz=int(S.nnz), density=S.nnz/nd**2, stations=len(actions), backward=back, denseRelative=dense_error, forceRelative=fr, momentRelative=mr, energyRelative=er, forceErrorN=f.tolist(), momentErrorNm=m.tolist(), minPressurePa=min((min(row[-4:]) for row in foot), default=None), maxPressurePa=max((max(row[-4:]) for row in foot), default=None), maxBridgeAction=max((abs(x) for row in actions if row[1].startswith('bridge/') for x in row[-6:]),default=0), workJ=work)
    return report, field, actions, foot, surfaces


def main():
    request, assembly, out = map(Path,sys.argv[1:])
    require(not out.exists(),'output already exists')
    with tempfile.TemporaryDirectory() as td:
        replay = Path(td)/'replayed.json'
        subprocess.run(['node',str(Path(__file__).with_name('sparse-coupled-assembly.mjs')),str(request),str(replay)],check=True)
        require(replay.read_bytes()==assembly.read_bytes(),'assembly replay mismatch')
    a = json.loads(assembly.read_text())
    require(a['requestByteSHA256']==sha(request),'request digest mismatch')
    report,field,actions,foot,surfaces = solve(a)
    # Stage outputs; no accepted artifact on failed execution or partial file write.
    with tempfile.TemporaryDirectory(dir=out.parent) as td:
        stage = Path(td)/'result'; stage.mkdir()
        def emit(name,header,rows):
            p = stage/name
            with p.open('w',newline='') as f: csv.writer(f).writerows([header,*rows])
            with p.open(newline='') as f: require(list(csv.reader(f))==[header,*[[str(x) for x in r] for r in rows]],'CSV readback mismatch')
        emit('nodes.csv',['caseId','nodeId','X_m','Y_m','Z_m','ux_m','uy_m','uz_m','rx_rad','ry_rad','rz_rad','Fx_N','Fy_N','Fz_N','Mx_Nm','My_Nm','Mz_Nm'],field)
        emit('concurrent-actions.csv',['caseId','memberId','objectId','from','to','materialId','sectionId','station_m','X_m','Y_m','Z_m','N_N','Vy_N','Vz_N','T_Nm','My_Nm','Mz_Nm'],actions)
        emit('footings.csv',['caseId','footingId','objectId','uz_m','rx_rad','ry_rad','Fz_N','Mx_Nm','My_Nm','p00_Pa','p01_Pa','p10_Pa','p11_Pa'],foot)
        (stage/'surfaces.json').write_text(json.dumps(surfaces,allow_nan=False))
        report.update(sourceRevision=a['sourceRevision'],sourceModelSHA256=a['sourceModelSHA256'],inputSHA256=a['inputSHA256'],requestByteSHA256=sha(request),assemblyByteSHA256=sha(assembly),executorSHA256=sha(Path(__file__)),assemblerSHA256=sha(Path(__file__).with_name('sparse-coupled-assembly.mjs')),engineeringApproved=False,readyForConstruction=False,files={p.name:sha(p) for p in stage.iterdir()})
        (stage/'receipt.json').write_text(json.dumps(report,indent=2,allow_nan=False)+'\n')
        require(not out.exists(),'output appeared during execution'); stage.rename(out)
    print(json.dumps(report,indent=2))


if __name__ == '__main__':
    main()
