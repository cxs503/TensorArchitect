#!/usr/bin/env python3
"""Independent energy-integral / SciPy / continuum check of the JS black box.

No matrices or linear-solver outputs are imported from the implementation.
Python assembles elastic stiffness, consistent mass, equivalent loads and
geometric stiffness from displacement/strain interpolation and quadrature.
CQC is independently obtained by integrating cross power spectra of two
damped oscillators driven by the same white-noise base acceleration.
"""
import argparse
import json
import math
from pathlib import Path
import platform
import subprocess

import numpy as np
import scipy
from scipy.integrate import quad
from scipy.linalg import eigh, solve
from scipy.optimize import brentq

ROOT = Path(__file__).resolve().parents[1]
POINTS, WEIGHTS = np.polynomial.legendre.leggauss(8)


def relative(actual, expected):
    actual, expected = np.asarray(actual), np.asarray(expected)
    return float(np.linalg.norm(actual - expected) / max(1e-20, np.linalg.norm(expected)))


def fields(s, length):
    """Fields and derivatives from polynomials, not tabulated element matrices."""
    n = np.zeros((4, 12))
    strain = np.zeros((4, 12))
    slopes = np.zeros((2, 12))
    n[0, [0, 6]] = [1 - s, s]
    n[3, [3, 9]] = [1 - s, s]
    strain[0, [0, 6]] = [-1 / length, 1 / length]
    strain[3, [3, 9]] = [-1 / length, 1 / length]
    # Explicit polynomial coefficients, evaluated and differentiated with
    # numpy.polynomial; independent of JS closed-form matrix coefficients.
    polys = [np.polynomial.Polynomial([1, 0, -3, 2]),
             length * np.polynomial.Polynomial([0, 1, -2, 1]),
             np.polynomial.Polynomial([0, 0, 3, -2]),
             length * np.polynomial.Polynomial([0, 0, -1, 1])]
    for row, indices, signs in [(1, [1, 5, 7, 11], [1, 1, 1, 1]),
                                (2, [2, 4, 8, 10], [1, -1, 1, -1])]:
        for p, index, sign in zip(polys, indices, signs):
            n[row, index] = sign * p(s)
            strain[row, index] = sign * p.deriv(2)(s) / length**2
            slopes[row - 1, index] = sign * p.deriv()(s) / length
    return n, strain, slopes


def assemble(data):
    model, mass = data['model'], data['mass']
    nodes = {n['id']: (i, np.array(n['position'], float)) for i, n in enumerate(model['nodes'])}
    materials = {m['id']: m for m in model['materials']}
    sections = {s['id']: s for s in model['sections']}
    count = len(nodes) * 6
    K, M = np.zeros((count, count)), np.zeros((count, count))
    elements = []
    for member in model['members']:
        ia, a = nodes[member['from']]
        ib, b = nodes[member['to']]
        length = np.linalg.norm(b - a)
        x = (b - a) / length
        z = np.cross(x, np.array(member['localY']))
        z /= np.linalg.norm(z)
        y = np.cross(z, x)
        R = np.array([x, y, z])
        T = np.kron(np.eye(4), R)
        d = np.r_[np.arange(ia * 6, ia * 6 + 6), np.arange(ib * 6, ib * 6 + 6)]
        material, section = materials[member['materialId']], sections[member['sectionId']]
        constitutive = np.diag([material['E'] * section['A'], material['E'] * section['Iz'],
                                material['E'] * section['Iy'], material['G'] * section['J']])
        rho = material['density']
        inertial = np.diag([rho * section['A']] * 3 + [rho * (section['Iy'] + section['Iz'])])
        kl, ml = np.zeros((12, 12)), np.zeros((12, 12))
        for point, weight in zip(POINTS, WEIGHTS):
            n, strain, _ = fields((point + 1) / 2, length)
            kl += strain.T @ constitutive @ strain * weight * length / 2
            ml += n.T @ inertial @ n * weight * length / 2
        K[np.ix_(d, d)] += T.T @ kl @ T
        if mass['formulation'] == 'consistent-member':
            M[np.ix_(d, d)] += T.T @ ml @ T
        elements.append(dict(id=member['id'],d=d,length=length,T=T,R=R,kl=kl,material=material,section=section))
    for row in mass['nodalMasses']:
        i = nodes[row['nodeId']][0] * 6
        M[np.arange(i, i + 6), np.arange(i, i + 6)] += row['translation'] + row['rotation']
    free = np.array([6 * i + j for i, n in enumerate(model['nodes']) for j, fixed in enumerate(n['restraints']) if not fixed])
    return K, M, free, elements, nodes


def reference_force(model, reference, elements, nodes, ndof):
    F, member_q = np.zeros(ndof), {e['id']: np.zeros(4) for e in elements}
    cases = {c['id']: c for c in model['loadCases']}
    factors = ({reference['id']: 1} if reference['kind'] == 'load-case' else
               {f['caseId']: f['factor'] for c in model['combinations'] if c['id'] == reference['id'] for f in c['factors']})
    for case_id, factor in factors.items():
        case = cases[case_id]
        for row in case.get('nodalLoads', []):
            start = nodes[row['nodeId']][0] * 6
            F[start:start + 6] += factor * np.array(row['forces'] + row['moments'])
        specified = {r['memberId']: r for r in case.get('memberLoads', [])}
        for e in elements:
            row = specified.get(e['id'])
            q = np.array(row['forcePerLength'] + [row.get('torsionPerLength', 0)],float) if row else np.zeros(4)
            if case.get('gravity'):
                q[:3] += e['R'] @ np.array(case['gravity']['acceleration']) * e['material']['density'] * e['section']['A']
            member_q[e['id']] += factor * q
            equivalent = np.zeros(12)
            for point, weight in zip(POINTS, WEIGHTS):
                n, _, _ = fields((point + 1) / 2, e['length'])
                equivalent += n.T @ q * weight * e['length'] / 2
            F[e['d']] += factor * e['T'].T @ equivalent
    return F, member_q


def cqc_integral(wi, wj, damping):
    """Correlation from a physical complex transfer-function covariance integral."""
    # Scaling both frequencies does not affect the normalized correlation.
    wa, wb = 1.0, max(wi, wj) / min(wi, wj)
    def h(w, x):
        return w * w / complex(w * w - x * x, 2 * damping * w * x)
    cuts = sorted(set([0, .5 * wa, wa, 1.5 * wa, .5 * wb, wb, 1.5 * wb, 2 * wb]))
    def integral(fun):
        finite = sum(quad(fun, a, b, epsabs=1e-10, epsrel=1e-10, limit=150)[0] for a, b in zip(cuts[:-1], cuts[1:]))
        # All transfer products decay as x^-4. Inverting the tail avoids an
        # infinite-interval QUADPACK warning for very separated frequencies.
        tail = quad(lambda t: fun(1/t)/t**2 if t else 0, 0, 1/cuts[-1], epsabs=1e-10, epsrel=1e-10, limit=150)[0]
        return finite+tail
    cross = integral(lambda x: (h(wa, x) * h(wb, x).conjugate()).real)
    va = integral(lambda x: abs(h(wa, x))**2)
    vb = integral(lambda x: abs(h(wb, x))**2)
    return cross / math.sqrt(va * vb)


def audit_case(row):
    K, M, free, elements, nodes = assemble(row['input'])
    Kf, Mf = K[np.ix_(free, free)], M[np.ix_(free, free)]
    lam, phi = eigh(Kf, Mf, driver='gvd')
    modes = row['modal']['modes']
    n = len(modes)
    frequency_error = relative([m['frequency'] for m in modes], np.sqrt(lam[:n]) / (2 * np.pi))
    maximum_frequency_error = max(abs(m['eigenvalue'] - lam[i]) / lam[i] for i, m in enumerate(modes))
    checks = {'case':row['name'],'freeDofs':len(free),'maximumEigenvalueRelativeError':float(maximum_frequency_error),'frequencyVectorRelativeError':frequency_error}
    assert maximum_frequency_error < 2e-7, checks
    shape_residuals=[]
    for mode in modes:
        v=np.array([x for node in mode['shape'] for x in node['translation']+node['rotation']])[free]
        kp,mp=Kf@v,Mf@v
        shape_residuals.append(float(np.linalg.norm(kp-mode['eigenvalue']*mp)/(np.linalg.norm(kp)+abs(mode['eigenvalue'])*np.linalg.norm(mp))))
    checks['independentModeShapeResidual']=max(shape_residuals)
    assert max(shape_residuals)<1e-7,checks
    mass_errors = []
    for axis, label in enumerate(['X', 'Y', 'Z']):
        R = np.zeros(len(K));R[axis::6] = 1
        b = (M @ R)[free]
        summary = row['modal']['massSummary'][label]
        expected = [R @ M @ R,b @ solve(Mf,b,assume_a='pos'),np.sum((phi[:,:n].T @ b)**2)]
        actual = [summary['physicalMass'],summary['projectedMass'],summary['cumulativeEffectiveMass']]
        mass_errors.append(relative(actual,expected))
    checks['massSummaryRelativeError'] = max(mass_errors)
    assert max(mass_errors)<2e-7,checks
    if row.get('buckling'):
        target = row['buckling']['result']
        F, member_q = reference_force(row['input']['model'],row['buckling']['input']['reference'],elements,nodes,len(K))
        u = np.zeros(len(K));u[free] = solve(Kf,F[free],assume_a='pos')
        G = np.zeros_like(K);axial_actual,axial_expected=[],[]
        for e, actual in zip(elements,target['referenceAxialForces']):
            ul = e['T'] @ u[e['d']]
            axial_strain = (ul[6] - ul[0])/e['length']
            EA = e['material']['E'] * e['section']['A']
            qx = member_q[e['id']][0]
            local = np.zeros((12,12))
            for point,weight in zip(POINTS,WEIGHTS):
                s = (point+1)/2
                compression = -EA * axial_strain - qx * e['length'] * (.5-s)
                _,_,slopes = fields(s,e['length'])
                local += compression * slopes.T @ slopes * weight * e['length']/2
            G[np.ix_(e['d'],e['d'])] += e['T'].T @ local @ e['T']
            axial_expected += [-EA*axial_strain-qx*e['length']/2,-EA*axial_strain+qx*e['length']/2]
            axial_actual += [actual['compressionAtI'],actual['compressionAtJ']]
        mu = eigh(G[np.ix_(free,free)],Kf,eigvals_only=True)
        candidates = sorted((1/v for v in mu if v>1e-12*max(abs(mu))))[:len(target['modes'])]
        checks['bucklingLoadFactorRelativeError'] = relative([m['loadFactor'] for m in target['modes']],candidates)
        checks['referenceAxialForceRelativeError'] = relative(axial_actual,axial_expected)
        assert checks['bucklingLoadFactorRelativeError']<2e-7,checks
        assert checks['referenceAxialForceRelativeError']<2e-7,checks
    if row.get('spectrum'):
        spec, target = row['spectrum']['input'],row['spectrum']['result']
        d = spec['direction'];R = np.array([d[i%6] if i%6<3 else 0 for i in range(len(K))])
        b = (M @ R)[free];gamma = phi[:,:n].T @ b
        periods = 2*np.pi/np.sqrt(lam[:n]);points = spec['spectrum']['points']
        Sa = np.interp(periods,[p['period'] for p in points],[p['acceleration'] for p in points])
        U = np.zeros((len(K),n));U[free,:] = phi[:,:n] * (gamma*Sa/lam[:n])
        # Every off-diagonal correlation is obtained from a frequency-domain
        # integral, not copied from the JS CQC algebraic expression.
        C = np.eye(n)
        for i in range(n):
            for j in range(i):
                C[i,j] = C[j,i] = cqc_integral(math.sqrt(lam[i]),math.sqrt(lam[j]),spec['spectrum']['dampingRatio'])
        peak = np.sqrt(np.maximum(0,np.einsum('ij,jk,ik->i',U,C,U)))
        actual = np.array([component for node in target['nodes'] for component in node['displacement']+node['rotation']])
        checks['spectrumPeakDisplacementRelativeError'] = relative(actual,peak)
        checks['spectrumCorrelationMaxAbsoluteError'] = float(np.max(np.abs(C-np.array(target['correlationMatrix']))))
        expected_forces,actual_forces=[],[]
        for e, actual in zip(elements,target['members']):
            forces = e['kl'] @ e['T'] @ U[e['d'],:]
            expected_forces.extend(np.sqrt(np.maximum(0,np.einsum('ij,jk,ik->i',forces,C,forces))))
            actual_forces.extend(actual['localEndForcePeak'])
        checks['spectrumEndForcePeakRelativeError'] = relative(actual_forces,expected_forces)
        assert checks['spectrumPeakDisplacementRelativeError']<2e-7,checks
        assert checks['spectrumCorrelationMaxAbsoluteError']<2e-8,checks
        assert checks['spectrumEndForcePeakRelativeError']<2e-7,checks
    return checks


def main():
    parser=argparse.ArgumentParser();parser.add_argument('--output');args=parser.parse_args()
    raw=subprocess.run(['node',str(ROOT/'scripts/structural-advanced-audit-cases.mjs')],cwd=ROOT,capture_output=True,text=True,check=True)
    fixtures=json.loads(raw.stdout)
    checks=[audit_case(row) for row in fixtures['cases']]
    corr=[abs(c['value']-cqc_integral(c['omegaI'],c['omegaJ'],c['dampingRatio'])) for c in fixtures['correlations']]
    assert max(corr)<1e-9
    beta=brentq(lambda b:math.cos(b)*math.cosh(b)+1,1.5,2)
    exact_frequency=beta**2/(2*np.pi*4**2)*math.sqrt(200e9*2e-5/(7850*.02))
    continuum=[]
    for row in fixtures['cases']:
        if row['name'].startswith('cantilever-'):
            continuum.append({'case':row['name'],'segments':len(row['input']['model']['members']),
                              'frequency':row['modal']['modes'][0]['frequency'],'continuumFrequency':exact_frequency,
                              'frequencyRelativeError':relative(row['modal']['modes'][0]['frequency'],exact_frequency),
                              'bucklingForce':1000*row['buckling']['result']['criticalLoadFactor'],
                              'continuumBucklingForce':math.pi**2*200e9*2e-5/(4*4**2),
                              'bucklingRelativeError':relative(1000*row['buckling']['result']['criticalLoadFactor'],math.pi**2*200e9*2e-5/(4*4**2))})
    assert continuum[-1]['frequencyRelativeError']<1.4e-7
    assert continuum[-1]['bucklingRelativeError']<1.4e-7
    report={'format':'tensorarchitect-structural-advanced-independent-audit','passed':True,
            'runtime':{'python':platform.python_version(),'numpy':np.__version__,'scipy':scipy.__version__},
            'caseCount':len(checks),'methods':['8-point energy-integral matrix assembly','SciPy generalized symmetric eigensolver','independent static equilibrium and axial-force reconstruction','white-noise oscillator cross-spectrum integration for CQC','Euler–Bernoulli continuum frequency and Euler buckling mesh convergence'],
            'maximumCQCIntegralAbsoluteError':max(corr),'cases':checks,'continuumConvergence':continuum,
            'limitations':['These are synthetic numerical and continuum benchmarks, not project or Chinese regulatory validation.','Eigenvalue buckling uses axial initial-stress stiffness only; nonlinear equilibrium, imperfections, wall/shell and material buckling are not covered.']}
    output=json.dumps(report,ensure_ascii=False,indent=2)+'\n'
    if args.output:Path(args.output).write_text(output)
    print(output,end='')


if __name__=='__main__':main()
