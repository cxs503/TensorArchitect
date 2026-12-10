#!/usr/bin/env python3
"""Independent DOF congruence and SciPy generalized eigen check on public fixtures.

Component discretizations are the existing JS kernels; the Python mapping,
assembly, generalized eigensolve and mass projection are independent.
"""
import json
import math
from pathlib import Path
import subprocess
import numpy as np
import scipy
from scipy.linalg import eigh, solve

ROOT = Path(__file__).resolve().parents[2]
SRC = 'Public synthetic independent coupled modal benchmark'


def fixture(axis, refined):
    xy = [(0, 0), (2, 0), (2, 2), (0, 2)]
    nodes, members, pn, pe, links, wn, wc = [], [], [], [], [], [], []
    n = 2 if refined else 1
    for i, (x, y) in enumerate(xy):
        nodes.extend([dict(id=f'B{i}', position=[x,y,0], restraints=[True]*6),
                      dict(id=f'T{i}', position=[x,y,3], restraints=[False]*6)])
        members.append(dict(id=f'C{i}', **{'from':f'B{i}'}, to=f'T{i}', materialId='M', sectionId='S', localY=[1,0,0]))
    for j in range(n+1):
        for i in range(n+1):
            x, y = 2*i/n, 2*j/n
            pid = f'P{i}:{j}'
            pn.append(dict(id=pid,xM=x,yM=y,fixed=[False]*3,supportSource=SRC))
            if (x,y) in xy:
                links.append(dict(plateNodeId=pid,frameNodeId=f'T{xy.index((x,y))}',source=SRC))
    for j in range(n):
        for i in range(n):
            pe.append(dict(id=f'Q{i}:{j}',nodeIds=[f'P{i}:{j}',f'P{i+1}:{j}',f'P{i+1}:{j+1}',f'P{i}:{j+1}'],pressurePa=0,source=SRC))
    other = 1 if axis=='+X' else 3
    for j in range(n+1):
        for i in range(2):
            wid = f'W{i}:{j}'
            wn.append(dict(id=wid,fixed=[j==0]*2,force=[0,0],supportSource=SRC,loadSource=SRC))
            if j in (0,n):
                wc.append(dict(wallNodeId=wid,frameNodeId=('B' if j==0 else 'T')+str(0 if i==0 else other),source=SRC))
    frame = dict(id='F',units=dict(length='m',force='N',stress='Pa',mass='kg',rotation='rad'),basis=dict(source=SRC),nodes=nodes,members=members,
                 materials=[dict(id='M',E=30e9,G=12.5e9,density=2500,source=SRC)],sections=[dict(id='S',A=.1,Iy=.002,Iz=.002,J=.004,source=SRC)],loadCases=[dict(id='L',source=SRC,nodalLoads=[])])
    plate = dict(format='tensorarchitect-mesh-mindlin-plate',schemaVersion=1,thicknessM=.1,EPa=30e9,nu=.2,shearCorrection=5/6,foundationModulusNPerM3=0,nodes=pn,elements=pe,sources={k:SRC for k in ('geometry','material','foundation','shearCorrection')})
    wall = dict(format='tensorarchitect-rectangular-wall-membrane',schemaVersion=1,axis=axis,originM=[0,0,0],lengthM=2,heightM=3,subdivisionsU=1,subdivisionsV=n,EPa=30e9,nu=.2,thicknessM=.1,nodes=wn,sources={k:SRC for k in ('geometry','material','mesh')})
    model = dict(format='tensorarchitect-wall-plate-frame-coupling',schemaVersion=1,elevationM=3,elevationSource=SRC,frame=frame,plate=plate,wall=wall,connections=links,wallConnections=wc)
    return dict(format='tensorarchitect-wall-plate-frame-modal',schemaVersion=1,model=model,modeCount=6,mass=dict(plate=dict(densityKgPerM3=2500,source=SRC),wall=dict(densityKgPerM3=2500,source=SRC),componentMassBasisSource=SRC))


def verify(p):
    js = '''
import fs from 'node:fs';
import {assembleWallPlateFrameDynamics,solveWallPlateFrameModal} from './dist/core/structural/wall-plate-frame-modal.js';
const p=JSON.parse(fs.readFileSync(0,'utf8')),a=assembleWallPlateFrameDynamics({model:p.model,mass:p.mass}),r=solveWallPlateFrameModal(p);
const matrix=A=>A.map(row=>Array.from(row));
console.log(JSON.stringify({K:matrix(a.K),M:matrix(a.M),free:a.free,frame:{K:matrix(a.frameInertia.K),M:matrix(a.frameInertia.M),ids:a.f.model.nodes.map(n=>n.id)},plate:{K:matrix(a.plateInertia.K),M:matrix(a.plateInertia.M),ids:a.b.nodes.map(n=>n.id)},wall:{K:matrix(a.wallInertia.K),M:matrix(a.wallInertia.M),ids:a.wall.nodes.map(n=>n.id)},frequencies:r.modes.map(m=>m.frequencyHz),projected:r.mass.projectedFreeMassKgXYZ,directional:r.mass.directionalMassKgXYZ,execution:r.execution}));
'''
    r = json.loads(subprocess.check_output(['node','--input-type=module','-e',js], input=json.dumps(p), text=True, cwd=ROOT))
    model = p['model']; axis = 0 if model['wall']['axis']=='+X' else 1
    frame_nodes = {v['id']: v for v in model['frame']['nodes']}
    plate_nodes = {v['id']: v for v in model['plate']['nodes']}
    wall_nodes = {v['id']: v for v in model['wall']['nodes']}
    # Independent semantic DOF keys; no use of JS global indices or maps.
    fkeys = [(i,d) for i in r['frame']['ids'] for d in ('ux','uy','uz','rx','ry','rz')]
    keys = fkeys.copy(); fixed = [b for i in r['frame']['ids'] for b in frame_nodes[i]['restraints']]
    global_directions = ['ux','uy','uz']; influence = [global_directions.index(d) if d in global_directions else -1 for _,d in keys]
    plate_links = {x['plateNodeId']:x['frameNodeId'] for x in model['connections']}
    wall_links = {x['wallNodeId']:x['frameNodeId'] for x in model['wallConnections']}
    local = {'frame':[(k,1) for k in fkeys],'plate':[],'wall':[]}
    for i in r['plate']['ids']:
        for d, sign, fixed_d, direction in [('uz',-1,0,2),('ry',1,1,-1),('rx',-1,2,-1)]:
            if i in plate_links:
                key = (plate_links[i],d)
            else:
                key = ('plate:'+i,d)
                keys.append(key); fixed.append(plate_nodes[i]['fixed'][fixed_d]); influence.append(direction)
            # Store independent plate DOFs in global orientation, too. Transform
            # the final reference to JS's declared local basis for untied nodes.
            local['plate'].append((key,sign))
    for i in r['wall']['ids']:
        for fixed_d,d,direction in [(0,global_directions[axis],axis),(1,'uz',2)]:
            if i in wall_links:
                key=(wall_links[i],d)
            else:
                key=('wall:'+i,d); keys.append(key); fixed.append(wall_nodes[i]['fixed'][fixed_d]); influence.append(direction)
            local['wall'].append((key,1))
    order={k:i for i,k in enumerate(keys)}; nd=len(keys); K=np.zeros((nd,nd)); M=np.zeros((nd,nd))
    for part in local:
        T=np.zeros((len(local[part]),nd))
        for i,(key,sign) in enumerate(local[part]): T[i,order[key]]=sign
        K+=T.T@np.array(r[part]['K'])@T; M+=T.T@np.array(r[part]['M'])@T
    # JS stores untied plate w/beta in local rather than global orientation.
    S=np.ones(nd)
    for i,key in enumerate(keys):
        if key[0].startswith('plate:') and key[1] in ('uz','rx'): S[i]=-1
    Kjs=K*S[:,None]*S[None,:]; Mjs=M*S[:,None]*S[None,:]
    kerr=float(np.linalg.norm(Kjs-np.array(r['K']))/np.linalg.norm(K)); merr=float(np.linalg.norm(Mjs-np.array(r['M']))/np.linalg.norm(M))
    free=np.flatnonzero(np.logical_not(fixed)); assert free.tolist()==r['free']
    kf=K[np.ix_(free,free)]; mf=M[np.ix_(free,free)]
    hz=np.sqrt(eigh(kf,mf,subset_by_index=(0,5),eigvals_only=True,driver='gvx'))/(2*math.pi)
    ferr=float(np.max(np.abs(np.array(r['frequencies'])/hz-1)))
    projected=[]; directional=[]
    for d in range(3):
        v=np.array([float(x==d) for x in influence]); b=(M@v)[free]
        projected.append(float(b@solve(mf,b,assume_a='pos'))); directional.append(float(v@M@v))
    perr=float(np.max(np.abs(np.array(r['projected'])-projected)/np.array(directional)))
    derr=float(np.max(np.abs(np.array(r['directional'])/directional-1)))
    assert max(kerr,merr,derr)<=1e-10,(kerr,merr,derr)
    assert ferr<=1e-7 and perr<=1e-8,(ferr,perr)
    return dict(axis=model['wall']['axis'],freeDofs=len(free),stiffnessRelativeError=kerr,massRelativeError=merr,frequencyRelativeError=ferr,projectedMassRelativeError=perr,directionalMassRelativeError=derr,scipyHz=hz.tolist(),jsHz=r['frequencies'],directionalMassKg=directional,execution=r['execution'])


if __name__=='__main__':
    print(json.dumps(dict(scipy=scipy.__version__,cases=[verify(fixture(axis,refined)) for axis in ('+X','+Y') for refined in (False,True)]),indent=2))
