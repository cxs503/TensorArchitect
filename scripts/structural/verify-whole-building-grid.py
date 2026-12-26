"""Independent FE reconstruction of the public regular-grid fixtures only.
Set TA_COUPLED_GRID_CAPTURE to an empty existing directory when running
node --test tests/structural/whole-building-capacity.test.mjs
then python scripts/structural/verify-whole-building-grid.py DIR/100.json DIR/108.json
For skyline opt-in rerun the Node test with TA_SKYLINE_GRID_CAPTURE set
to a separate empty SKY_DIR, then run this script with --skyline SKY_DIR.
This adds four grids and one 652-DOF grid with two unshared membrane nodes.
Requirements: NumPy and SciPy. These fixed synthetic cases carry no project approval.
No JS stiffness, assembled load, displacement or member matrix is used in the solve.
The Eccentric additional case uses [225,-180,-700,63,-72,80] at the last roof joint.
"""
import json, sys
from itertools import product
from pathlib import Path
import numpy as np
from scipy.sparse import csc_matrix
from scipy.sparse.linalg import splu

E, G, A, K, H = 30e9, 12.5e9, .1, 20e6, 3
P, Iy, Iz, J = 5000., .4*.25**3/12, .25*.4**3/12, .0012
GAUSS = np.array([-1,1])/np.sqrt(3)

def beam(direction):
    # Literals denote local (x,y,z) rows for the three explicit directions.
    axes = {'X': np.eye(3), 'Y': [[0,1,0],[-1,0,0],[0,0,1]], 'Z': [[0,0,1],[1,0,0],[0,1,0]]}
    L = H if direction=='Z' else 2
    t = np.kron(np.eye(4), axes[direction])
    k = np.zeros((12,12))
    for i, c in [(0,E*A), (3,G*J)]:
        k[np.ix_([i,i+6],[i,i+6])] = c/L * np.array([[1,-1],[-1,1]])
    # Cubic Hermite curvature energy, integrated instead of using the algebraic
    # coefficient matrix of the production implementation.
    for x in (GAUSS+1)/2:
        d2 = np.array([(12*x-6)/L**2,(6*x-4)/L,(6-12*x)/L**2,(6*x-2)/L])
        for ix, c, sign in [([1,5,7,11],Iz,1),([2,4,8,10],Iy,-1)]:
            b = d2*[1,sign,1,sign]
            k[np.ix_(ix,ix)] += E*c*L/2*np.outer(b,b)
    return t.T @ k @ t, k @ t

def plate():
    # Local grid [-1,1]^2 already has dimensions 2x2 m, so J=I.
    # Global unknowns at each corner are [u_z, r_x, r_y]. MITC edge
    # shear uses two-node averages for the appropriate rotation.
    t, nu = .1,.2
    D = E*t**3/12/(1-nu**2)*np.array([[1,nu,0],[nu,1,0],[0,0,(1-nu)/2]])
    S = 5/6*G*t
    X,Y = np.array([[-1,1,1,-1],[-1,-1,1,1]])
    k=np.zeros((12,12))
    for r,s in product(GAUSS, repeat=2):
        dx,dy = X*(1+Y*s)/4,Y*(1+X*r)/4
        B = np.zeros((3,12))
        B[0,2::3], B[1,1::3] = dx,-dy
        B[2,2::3], B[2,1::3] = dy,-dx
        shear=np.zeros((2,12))
        shear[0,::3],shear[0,2::3] = -dx,-(1+Y*s)/4
        shear[1,::3],shear[1,1::3] = -dy,(1+X*r)/4
        k += B.T@D@B + S*shear.T@shear
    return k

def membrane(length):
    # Two plane stress triangles, nu=0, thickness 0.1 m.
    pos=np.array([[0,0],[length,0],[length,H],[0,H]])
    k=np.zeros((8,8))
    for tri in [[0,1,2],[0,2,3]]:
        dx,dy=np.linalg.inv(np.column_stack((np.ones(3),pos[tri])))[1:]
        b=np.zeros((3,6))
        b[0,::2],b[1,1::2],b[2,::2],b[2,1::2]=dx,dy,dy,dx
        ii=np.ravel([[2*i,2*i+1] for i in tri])
        k[np.ix_(ii,ii)] += H*length/2*.1*E*(b.T@np.diag([1,1,.5])@b)
    return k

def assemble(nx,ny,nz,one_y=False,split=False):
    n=nx*ny
    frame_dim=6*n*(nz+1)
    dim=frame_dim+(4 if split else 0)
    k=np.zeros((dim,dim))
    f=np.zeros(dim)
    beams={d:beam(d) for d in 'XYZ'}
    panel=plate()
    ix=lambda i,x,y: 6*(i*n+nx*y+x)
    ids=[f'N{i}_{x}_{y}' for i,y,x in product(range(nz+1),range(ny),range(nx))]
    members={}
    for i,y,x in product(range(1,nz+1),range(ny),range(nx)):
        j=ix(i,x,y)
        f[j+2]=-P
        if y==0 and x<=1:
            if i==nz: f[j+2]-=P
            if i==nz-1: f[j+2]+=P
        for d,start,ok in [('Z',j-6*n,True),('X',j-6,x>0),('Y',j-6*nx,y>0 and (not one_y or x==0))]:
            if not ok: continue
            ind=np.r_[start:start+6,j:j+6]
            k[np.ix_(ind,ind)] += beams[d][0]
            members[(ids[start//6],ids[j//6])]=(ind,beams[d][1])
        if x and y:
            ind=np.ravel([np.arange(t+2,t+5) for t in [j-6-6*nx,j-6*nx,j,j-6]])
            k[np.ix_(ind,ind)] += panel
    # Two endpoint lines share the frame X and Z translations at the roof
    # and at the level immediately below it. The split case also has a freely
    # translating wall line at x=1 with independent bottom and top membrane
    # coordinates (global X and Z). Never statically discard this line.
    lines=[]
    for x in (0,1):
        lines.append([[ix(i,x,0),ix(i,x,0)+2] for i in (nz-1,nz)])
    if split:
        lines.insert(1,[[frame_dim,frame_dim+1],[frame_dim+2,frame_dim+3]])
    for left,right in zip(lines,lines[1:]):
        ind=np.ravel([left[0],right[0],right[1],left[1]])
        k[np.ix_(ind,ind)] += membrane(2/(len(lines)-1))
    soil=np.zeros(dim)
    soil[:6*n]=np.tile([0,0,K,K/12,K/12,0],n)
    free=np.arange(dim)
    free=free[(free>=n*6)|(soil>0)]
    system=csc_matrix((k+np.diag(soil))[np.ix_(free,free)])
    return k,f,free,splu(system),ids,members

def compare(path,nx,ny,nz,*,skyline=False,one_y=False,split=False):
    k,base,free,lu,ids,members=assemble(nx,ny,nz,one_y,split)
    frame_dim=6*len(ids)
    with open(path,encoding='utf-8') as fh:
        data=json.load(fh)['coupled']['combinations']['results']
    if [c['id'] for c in data] != ['Base','Eccentric']: raise ValueError('case mismatch')
    for c in data:
        f=base.copy()
        if c['id']=='Eccentric': f[frame_dim-6:frame_dim]+=[225,-180,-700,63,-72,80]
        u=np.zeros_like(f)
        u[free]=lu.solve(f[free])
        balance=k@u-f
        refR=balance[:frame_dim].reshape(-1,6)
        refU=u[:frame_dim].reshape(-1,6)
        refM=np.array([local@u[ix] for ix,local in members.values()])
        got=c['result']
        execution=got['execution']
        if execution['freeDofs']!=len(free):
            raise ValueError('free DOF count mismatch')
        if skyline:
            if (c['request']['model']['staticSolver']!='skyline-v1' or
                    execution['staticSolver']['method']!='skyline-v1'):
                raise ValueError('skyline solver evidence missing')
        elif 'staticSolver' in execution:
            raise ValueError('legacy solver evidence mismatch')
        nodes={r['id']:r for r in got['frameNodes']}
        mem={(r['from'],r['to']):r for r in got['frameMembers']}
        if len(nodes)!=len(got['frameNodes']) or set(nodes)!=set(ids) or len(mem)!=len(got['frameMembers']) or mem.keys()!=members.keys(): raise ValueError('coverage mismatch')
        gotU=np.array([nodes[i]['displacement'] for i in ids])
        gotR=np.array([nodes[i]['reaction'] for i in ids])
        gotM=np.array([mem[i]['localEndForces'] for i in members])
        errs={}
        if skyline:
            # Only the first storey's bases can carry support reactions.
            # Check the free residual separately (including both free membrane
            # nodes), then compare all unsupported reactions to exact zero.
            unsupported=refR[nx*ny:]
            free_force=np.r_[unsupported[:,:3].ravel(),balance[frame_dim:]]
            free_moment=unsupported[:,3:]
            for unit,values in [('N',free_force),('Nm',free_moment)]:
                delta=np.max(np.abs(values))
                if not delta<=1e-6: raise ValueError(('reference free residual',unit,delta))
                errs['referenceFreeAbsolute_'+unit]=float(delta)
            refR=np.vstack([refR[:nx*ny],np.zeros_like(unsupported)])
        if split:
            wall,=[s for s in got['surfaces'] if s['type']=='wall']
            wn={r['id']:r for r in wall['nodes']}
            actual=np.array([wn[f'W1:{z}']['localDisplacement'] for z in (0,1)]).ravel()
            ref=u[frame_dim:]
            if actual.shape!=ref.shape: raise ValueError('membrane field size mismatch')
            rel=np.max(np.abs(actual-ref))/np.max(np.abs(ref))
            if not rel<=1e-8: raise ValueError(('membrane','m',rel))
            errs['unsharedWallRelative_m']=float(rel)
        # Keep unlike units separate. Rotations and moments vanish for the
        # manufactured axial patch. Use absolute tolerances on these nulls.
        for name,actual,target in [('node',gotU,refU),('reaction',gotR,refR),('memberEnd',gotM,refM)]:
            if actual.shape!=target.shape: raise ValueError('field size mismatch')
            units=('m','rad') if name=='node' else ('N','Nm')
            for i,unit in enumerate(units):
                a=actual.reshape(-1,6)[:,3*i:3*i+3]
                b=target.reshape(-1,6)[:,3*i:3*i+3]
                delta=np.max(np.abs(a-b))
                if i and c['id']=='Base' and not split:
                    limit=1e-12 if unit=='rad' else 1e-6
                    if not delta<=limit: raise ValueError((name,unit,delta))
                    errs[name+'Absolute_'+unit]=float(delta)
                else:
                    rel=delta/np.max(np.abs(b))
                    if not rel<=1e-8: raise ValueError((name,unit,rel))
                    errs[name+'Relative_'+unit]=float(rel)
        print(json.dumps(dict(nodes=len(ids),members=len(mem),free=len(free),dofs=len(f),
            solver='skyline-v1' if skyline else 'legacy',case=c['id'],errors=errs,
            supportSum=refR[:,2].sum(),roofDisplacement=refU[-1,:3].tolist())))
if __name__=='__main__':
    p,q=sys.argv[1:]
    if p=='--skyline':
        for label,nx,ny,nz in [(108,6,3,5),(120,6,4,4),(176,4,4,10),(256,8,8,3),(652,6,3,5)]:
            compare(Path(q)/f'skyline-{label}.json',nx,ny,nz,
                    skyline=True,one_y=label==256,split=label==652)
    else:
        compare(p,5,4,4)
        compare(q,6,3,5)
