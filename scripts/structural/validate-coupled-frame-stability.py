#!/usr/bin/env python3
"""Independent static solve, Gauss G assembly and generalized eigenvalue check.
K is the existing coupled elastic discretization, not independently regenerated.
"""
import json
from pathlib import Path
import subprocess

import numpy as np
import scipy
from scipy.linalg import eigh

ROOT = Path(__file__).resolve().parents[2]
JS = """
import {fixture} from './tests/structural/coupled-frame-stability.test.mjs';
import {assembleCoupledFrameInitialStress,solveCoupledFrameStability} from './dist/core/structural/coupled-frame-stability.js';
const arr=A=>A.map(r=>Array.from(r));
const cases=[];
for(const axis of ['+X','+Y'])for(const mixed of [false,true]){
 const p=fixture(1,axis,mixed),a=assembleCoupledFrameInitialStress(p.model),r=solveCoupledFrameStability(p);
 cases.push({axis,mixed,K:arr(a.K),G:arr(a.G),F:Array.from(a.F),free:a.free,axial:a.axial,bracket:r.bracket,estimate:r.criticalLoadFactorEstimate,members:a.f.prepared.map(e=>({dofs:e.dofs,T:arr(e.T),L:e.L,E:e.material.E,A:e.section.A}))});
}
console.log('INDEPENDENT_INPUT '+JSON.stringify(cases));
"""


def verify(case):
    K, G, F = [np.array(case[k]) for k in ('K', 'G', 'F')]
    free = np.array(case['free'])
    k = K[np.ix_(free, free)]
    u = np.zeros(len(F))
    u[free] = np.linalg.solve(k, F[free])
    ref = np.zeros_like(G)
    axial_error = 0.
    points, weights = np.polynomial.legendre.leggauss(4)
    for member, axial in zip(case['members'], case['axial']):
        ids = member['dofs']; T = np.array(member['T']); L = member['L']
        v = T @ u[ids]
        P = member['E'] * member['A'] / L * (v[0] - v[6])
        axial_error = max(axial_error, abs(P-axial['compressionN'])/max(1.,abs(P)))
        local = np.zeros((12,12))
        for x, w in zip(points, weights):
            s = (1+x)/2
            d = np.array([6*s*(s-1)/L, (1-s)*(1-3*s), 6*s*(1-s)/L, s*(3*s-2)])
            for ix, signs in (([1,5,7,11],[1,1,1,1]),([2,4,8,10],[1,-1,1,-1])):
                q = d * signs
                local[np.ix_(ix,ix)] += (P*w*L/2)*np.outer(q,q)
        ref[np.ix_(ids,ids)] += T.T @ local @ T
    g_error = np.linalg.norm(G-ref)/np.linalg.norm(ref)
    mu = eigh(ref[np.ix_(free,free)], k, eigvals_only=True)[-1]
    expected = 1/mu
    error = abs(case['estimate']/expected-1)
    assert axial_error <= 1e-10 and g_error <= 1e-10, (axial_error,g_error)
    assert error <= 1e-7, error
    assert case['bracket']['relativeWidth'] <= 1e-8
    assert case['bracket']['positiveDefiniteThrough'] <= expected <= case['bracket']['notPositiveDefiniteAt'], (expected,case['bracket'])
    return dict(axis=case['axis'], mixed=case['mixed'], scipyFactor=expected, jsFactor=case['estimate'], relativeFactorError=error, geometricMatrixRelativeError=g_error, axialRelativeError=axial_error, bracket=case['bracket'])


if __name__ == '__main__':
    output = subprocess.check_output(['node','--input-type=module','-e',JS], cwd=ROOT, text=True)
    cases = json.loads(next(line.removeprefix('INDEPENDENT_INPUT ') for line in output.splitlines() if line.startswith('INDEPENDENT_INPUT ')))
    print(json.dumps(dict(scipy=scipy.__version__, cases=[verify(c) for c in cases]), indent=2))
