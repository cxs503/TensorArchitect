"""Independent eigenprojection for the supplied shared structural matrices."""
import json
import sys
from pathlib import Path

import numpy as np
import scipy
from scipy.linalg import eigh, solve

tolerance = 1e-7
checks = []
for model in json.loads(Path(sys.argv[1]).read_text()):
    free = np.array(model['free'])
    full_mass = np.array(model['M'])
    mass = full_mass[np.ix_(free, free)]
    stiffness = np.array(model['K'])[np.ix_(free, free)]
    eigenvalues, modes = eigh(stiffness, mass)
    assert eigenvalues[0] > 0 and 1 - np.sqrt(eigenvalues[2] / eigenvalues[3]) > 1e-6
    retained = modes[:, :3]
    for case in model['cases']:
        influence = np.array(model['influence']['XYZ'.index(case['direction'])])
        excitation = (full_mass @ influence)[free]
        residual = excitation - mass @ retained @ (retained.T @ excitation)
        expected = solve(stiffness, residual * 2.5, assume_a='pos')
        total = solve(stiffness, excitation * 2.5, assume_a='pos')
        remaining_mass = residual @ solve(mass, residual, assume_a='pos')
        represented_mass = influence @ full_mass @ influence
        actual_full = np.array(case['signedCorrection'])
        assert np.all(np.delete(actual_full, free) == 0)
        errors = {
            'excitationErrorRelativeToFull': np.linalg.norm(case['residual'] - residual) / np.linalg.norm(excitation),
            'sharedCorrectionErrorRelativeToFullStatic': np.linalg.norm(actual_full[free] - expected) / np.linalg.norm(total),
            'massErrorRelativeToRepresented': abs(case['remainingKg'] - remaining_mass) / represented_mass,
        }
        assert max(errors.values()) <= tolerance, (model['axis'], case['direction'], errors)
        checks.append({'axis':model['axis'], 'refined':model['refined'], 'direction':case['direction'],
                       'freeDofs':len(free), 'residualProjectedKg':remaining_mass, **errors})

print(json.dumps({'scipy':scipy.__version__, 'numpy':np.__version__, 'tolerance':tolerance,
    'scope':'Independent generalized eigensolve and static solve on shared assembled K/M. Synthetic, three retained modes. Mesh assembly, component actions and project design not independently verified by this check.',
    'checks':checks}, indent=2))
