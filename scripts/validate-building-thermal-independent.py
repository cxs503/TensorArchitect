#!/usr/bin/env python3
"""Independent continuous-time reference, not a translated backward-Euler solver.

Three-state physical matrices are specified independently below, then propagated
with SciPy's matrix exponential. Thermostat examples use independent steady
equilibrium and continuous capacity-limited closed forms. All inputs synthetic.
"""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import numpy as np
import scipy
from scipy.linalg import expm


ROOT = Path(__file__).resolve().parents[1]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--output', type=Path)
    args = parser.parse_args()
    process = subprocess.run(['node', str(ROOT / 'scripts/export-building-thermal-validation.mjs')], cwd=ROOT, check=True, capture_output=True, text=True)
    data = json.loads(process.stdout)
    checks = []

    def check(name, passed, **evidence):
        checks.append({'name': name, 'passed': bool(passed), **evidence})

    # Independently entered physical equations:
    # Z1: C1*T1' = 100*(To-T1) + 30*(T2-T1) + 75*(Tm-T1) + Q1
    # Z2: C2*T2' = 60*(To-T2) + 30*(T1-T2) + 125*(Tm-T2) + Q2
    # M:  Cm*Tm' = 40*(To-Tm) + 75*(T1-Tm) + 125*(T2-Tm)
    capacity = np.array([3.6e6, 4.8e6, 7.2e6])
    conductance = np.array([[205., -30., -75.], [-30., 215., -125.], [-75., -125., 240.]])
    operator = -conductance / capacity[:, None]
    reference = np.array([22., 18., 16.])
    exact_states = []
    for outdoor, gains in [(0., [500., 100., 0.]), (5., [200., -50., 0.]), (10., [500., 200., 0.])]:
        forcing = (np.array([100., 60., 40.]) * outdoor + np.array(gains)) / capacity
        augmented = np.zeros((4, 4)); augmented[:3, :3] = operator; augmented[:3, 3] = forcing
        reference = (expm(augmented * 3600.) @ np.r_[reference, 1.])[:3]
        exact_states.append(reference.copy())
    exact_states = np.array(exact_states)
    errors = []
    for run in data['freeResults']:
        actual = np.array([s['nodeTemperaturesC'] for s in run['results']['steps']])
        error = float(np.max(np.abs(actual - exact_states)))
        errors.append(error)
        check('three-state full elapsed time and independently solved final temperatures', run['numerical']['converged'] and run['coverage']['simulatedHours'] == 3 and error < .01,
              actual_step_s=run['numerical']['acceptedMaximumStepSeconds'], maximum_temperature_error_K=error, reference_end_C=exact_states[-1].tolist(), actual_end_C=actual[-1].tolist())
        check('three-state discrete total and substep energy conservation', abs(run['results']['totals']['balanceResidualKWh']) < 1e-8 and run['numerical']['maxSubstepBalanceRelativeResidual'] < 1e-9,
              energy_residual_kWh=run['results']['totals']['balanceResidualKWh'], maximum_substep_relative_residual=run['numerical']['maxSubstepBalanceRelativeResidual'])
    ratios = [errors[i] / errors[i + 1] for i in range(len(errors) - 1)]
    check('independent exact ODE comparison exhibits first-order temporal convergence', all(1.9 < x < 2.1 for x in ratios), error_ratios=ratios, error_sequence_K=errors)

    steady = data['steady']
    # K*[20,26] - [-1000,2000] = [1400,-360] W.
    q = np.array([[150., -100.], [-100., 140.]]) @ np.array([20., 26.]) - np.array([-1000., 2000.])
    check('simultaneous two-zone controlled equilibrium from independent matrix balance',
          abs(steady['results']['totals']['deliveredHeatingKWh'] - q[0] / 1000) < 1e-9 and abs(steady['results']['totals']['deliveredCoolingKWh'] + q[1] / 1000) < 1e-9,
          independent_heat_W=float(q[0]), independent_cooling_W=float(-q[1]), actual_totals=steady['results']['totals'])

    # With Z1 limited to 1000 W and Z2 held at 26 C:
    # C1*T1' = 2600 - 150*T1. Cooling2 = 100*T1 - 1640 W.
    decay = 150. / 3.6e6
    equilibrium = 2600. / 150.
    end_temperature = equilibrium + (20. - equilibrium) * np.exp(-decay * 3600.)
    integral_temperature = equilibrium * 3600. + (20. - equilibrium) * (-np.expm1(-decay * 3600.)) / decay
    cooling_kwh = (100. * integral_temperature - 1640. * 3600.) / 3.6e6
    limited_errors = []
    for run in data['limitedResults']:
        totals = run['results']['totals']
        temperature_error = abs(run['results']['finalNodeTemperaturesC'][0] - end_temperature)
        cooling_error = abs(totals['deliveredCoolingKWh'] - cooling_kwh)
        limited_errors.append(temperature_error)
        check('capacity-limited coupled room response and cooling energy match continuous independent solution',
              run['numerical']['converged'] and abs(totals['deliveredHeatingKWh'] - 1.) < 1e-10 and temperature_error < .001 and cooling_error < .001,
              actual_step_s=run['numerical']['acceptedMaximumStepSeconds'], exact_end_temperature_C=float(end_temperature), temperature_error_K=float(temperature_error), exact_delivered_cooling_kWh=float(cooling_kwh), cooling_energy_error_kWh=float(cooling_error))
        check('finite capacity remains explicit unmet service', abs(run['results']['zones'][0]['heatingUnmetHours'] - 1.) < 1e-10 and run['results']['zones'][0]['heatingUnmetDegreeHours'] > 0,
              heating_unmet_hours=run['results']['zones'][0]['heatingUnmetHours'], heating_unmet_degree_hours=run['results']['zones'][0]['heatingUnmetDegreeHours'])
    limited_ratios = [limited_errors[i] / limited_errors[i + 1] for i in range(len(limited_errors) - 1)]
    check('controlled capacity-limited case also converges toward exact continuous solution', all(1.9 < x < 2.1 for x in limited_ratios), error_ratios=limited_ratios)

    report = {'format': 'tensorarchitect-independent-building-thermal-validation', 'schemaVersion': 1,
              'scope': 'synthetic reduced sensible RC model; exact matrix exponential plus analytical thermostat/capacity cases; not building code or EnergyPlus validation',
              'versions': {'python': sys.version.split()[0], 'numpy': np.__version__, 'scipy': scipy.__version__},
              'moduleSHA256': hashlib.sha256((ROOT / 'dist/core/building-thermal-tools.js').read_bytes()).hexdigest(),
              'referenceMethods': ['independently entered physical K,C; SciPy augmented expm for continuous constant-forcing periods', 'independent controlled equilibrium', 'capacity-limited coupled room continuous closed form'],
              'checks': checks, 'passed': all(c['passed'] for c in checks), 'checkCount': len(checks), 'failures': [c for c in checks if not c['passed']]}
    encoded = json.dumps(report, indent=2, ensure_ascii=False) + '\n'
    if args.output:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(encoded, encoding='utf-8')
    print(encoded)
    return 0 if report['passed'] else 1


if __name__ == '__main__':
    raise SystemExit(main())
