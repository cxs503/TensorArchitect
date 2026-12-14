// Reuse the published synthetic benchmark and shared stiffness/mass assembly.
// Python independently computes modal vectors and signed corrections.
import fs from 'node:fs';
import {modalFixture} from '../../../../tests/structural/wall-plate-frame-modal.test.mjs';
import {assembleWallPlateFrameDynamics} from '../../../../dist/core/structural/wall-plate-frame-modal.js';
import {solveCoupledResidualMass} from '../../../../dist/core/structural/coupled-residual-mass.js';

const records = [];
for (const axis of ['+X', '+Y']) {
  for (const refined of [false, true]) {
    const {model, mass} = modalFixture(axis, refined);
    const assembly = assembleWallPlateFrameDynamics({model, mass});
    const matrix = values => values.map(row => [...row]);
    const cases = ['X', 'Y', 'Z'].map(direction => {
      const result = solveCoupledResidualMass({
        format: 'tensorarchitect-coupled-residual-mass', schemaVersion: 1,
        model, mass, direction, retainedModeCount: 3, zeroPeriodAccelerationMPerS2: 2.5,
        accelerationSource: 'Synthetic constant acceleration reference at 2.5 m/s²',
      });
      return {direction, residual: result.residualExcitationMassVector,
        signedCorrection: result.signedCorrectionOnSharedDofs,
        remainingKg: result.mass.residualProjectedKg};
    });
    records.push({axis, refined, free: assembly.free, K: matrix(assembly.K),
      M: matrix(assembly.M), influence: matrix(assembly.influence), cases});
  }
}
fs.writeFileSync(process.argv[2], JSON.stringify(records));
