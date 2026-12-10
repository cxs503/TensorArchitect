#!/usr/bin/env python3
"""Independent SciPy eigenpair check of JS assembled K/M; independent 4x4 mass quadrature.
This checks the eigensolver, not an independent stiffness discretization. Continuum
and exact foundation references are in the Node regression.
"""
import json
import math
from pathlib import Path
import subprocess

import numpy as np
import scipy
from scipy.linalg import eigh

ROOT = Path(__file__).resolve().parents[2]
SRC = 'Public synthetic independent SciPy validation'


def fixture(n, distorted, holed):
    nodes, elements = [], []
    def nid(i, j):
        return f'N{j*(n+1)+i}'
    for j in range(n+1):
        for i in range(n+1):
            inside = distorted and 0 < i < n and 0 < j < n
            x = 4*i/n + (.16*math.sin(i*2.3+j*.9)*4/n if inside else 0)
            y = 3*j/n + (.16*math.cos(i*.8+j*1.7)*3/n if inside else 0)
            nodes.append(dict(id=nid(i,j), xM=x, yM=y, fixed=[i in (0,n) or j in (0,n), j in (0,n), i in (0,n)], supportSource=SRC))
    for j in range(n):
        for i in range(n):
            if holed and i == n//2 and j == n//2:
                continue
            elements.append(dict(id=f'E{j*n+i}', nodeIds=[nid(i,j),nid(i+1,j),nid(i+1,j+1),nid(i,j+1)], pressurePa=0, source=SRC))
    return dict(format='tensorarchitect-mesh-plate-modal', schemaVersion=1, modeCount=6,
                mass=dict(densityKgPerM3=2500, source=SRC), model=dict(format='tensorarchitect-mesh-mindlin-plate', schemaVersion=1,
                thicknessM=.12, EPa=30e9, nu=.2, shearCorrection=5/6, foundationModulusNPerM3=0,
                nodes=nodes, elements=elements, sources={k:SRC for k in ('geometry','material','foundation','shearCorrection')}))


def verify(p):
    js = """
import fs from 'node:fs';
import {assembleMeshPlateDynamics,solveMeshPlateModal} from './dist/core/structural/mesh-plate-modal.js';
const p=JSON.parse(fs.readFileSync(0,'utf8')),a=assembleMeshPlateDynamics({model:p.model,mass:p.mass});
console.log(JSON.stringify({K:a.K.map(r=>Array.from(r)),M:a.M.map(r=>Array.from(r)),fixed:a.fixed,frequencies:solveMeshPlateModal(p).modes.map(m=>m.frequencyHz)}));
"""
    r = json.loads(subprocess.check_output(['node','--input-type=module','-e',js], input=json.dumps(p), text=True, cwd=ROOT))
    K, M = np.array(r['K']), np.array(r['M'])
    free = np.flatnonzero(np.logical_not(r['fixed']))
    vals = eigh(K[np.ix_(free,free)], M[np.ix_(free,free)], subset_by_index=(0,5), eigvals_only=True, driver='gvx')
    expected = np.sqrt(vals)/(2*np.pi)
    error = float(np.max(np.abs(np.array(r['frequencies'])/expected-1)))
    model = p['model']; nodes = model['nodes']; by = {v['id']:i for i,v in enumerate(nodes)}
    ref = np.zeros_like(M); t = model['thicknessM']; density = p['mass']['densityKgPerM3']
    X = np.array([-1,1,1,-1]); Y = np.array([-1,-1,1,1]); points, weights = np.polynomial.legendre.leggauss(4)
    for e in model['elements']:
        ids = [by[x] for x in e['nodeIds']]; xy = np.array([[nodes[i]['xM'],nodes[i]['yM']] for i in ids]); mass = np.zeros((4,4))
        for r0,wr in zip(points,weights):
            for s0,ws in zip(points,weights):
                N = (1+X*r0)*(1+Y*s0)/4
                jac = np.vstack((X*(1+Y*s0)/4,Y*(1+X*r0)/4)) @ xy
                mass += np.outer(N,N)*np.linalg.det(jac)*wr*ws
        for d,inertia in enumerate((density*t,density*t**3/12,density*t**3/12)):
            dofs = np.array(ids)*3+d; ref[np.ix_(dofs,dofs)] += mass*inertia
    mass_error = float(np.linalg.norm(M-ref)/np.linalg.norm(ref))
    assert error <= 1e-7, error
    assert mass_error <= 1e-10, mass_error
    return dict(nodes=len(nodes), elements=len(model['elements']), freeDofs=len(free), scipyHz=expected.tolist(), jsHz=r['frequencies'], maxFrequencyRelativeError=error, massMatrixRelativeError=mass_error)


if __name__ == '__main__':
    print(json.dumps(dict(scipy=scipy.__version__, cases=[verify(fixture(5,False,False)),verify(fixture(5,True,True))]), indent=2))
