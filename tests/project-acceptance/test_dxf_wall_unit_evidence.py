import hashlib
import importlib.util
import json
import math
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

import ezdxf

SCRIPT = Path(__file__).resolve().parents[2] / 'scripts/project-acceptance/dxf-wall-strip-candidates.py'
spec = importlib.util.spec_from_file_location('wall_unit', SCRIPT)
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)


class TestWallUnitEvidence(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.source = Path(tmp.name) / 'walls.dxf'
        self.selection = Path(tmp.name) / 'selection.json'
        self.evidence = Path(tmp.name) / 'units.json'

    @staticmethod
    def write(path, data):
        path.write_text(json.dumps(data), encoding='utf-8')
        return hashlib.sha256(path.read_bytes()).hexdigest()

    def save(self, doc, handles, fmt='asc'):
        doc.saveas(self.source, fmt=fmt)
        source = hashlib.sha256(self.source.read_bytes()).hexdigest()
        selection = self.write(self.selection, {'sourceSHA256': source,
            'selectionSource': 'public synthetic edge pairs', 'pairs': [handles]})
        return source, selection

    def evidence_data(self, source, unit, state='provisional'):
        return {'sourceSHA256': source, 'insunits': unit, 'unitSource': 'synthetic measured unit reference',
            'reviewState': state, 'reviewReference': 'synthetic review',
            'coordinateFrame': {'frameId': 'synthetic', 'source': 'unapplied frame',
                'offsetMetres': [100, -50], 'rotationDegrees': 37}}

    def fixture(self, factor, angle=0, header=0):
        doc = ezdxf.new('R2013', units=header)
        m = doc.modelspace()
        theta = math.radians(angle)
        def p(x, y):
            return ((2+x*math.cos(theta)-y*math.sin(theta))/factor,
                    (3+x*math.sin(theta)+y*math.cos(theta))/factor)
        a = m.add_line(p(0, 0), p(4, 0))
        b = m.add_line(p(4, .25), p(0, .25))
        return doc, [a.dxf.handle, b.dxf.handle]

    def inspect(self, source, selection, evidence):
        return mod.inspect(self.source, source, self.selection, selection, self.evidence, evidence)

    def test_independent_geometry_and_local_coordinates(self):
        for unit, factor in [(4, .001), (2, .3048)]:
            for fmt in ['asc', 'bin']:
                for angle in [0, 37, 137, 271]:
                    with self.subTest(unit=unit, fmt=fmt, angle=angle):
                        doc, handles = self.fixture(factor, angle)
                        source, selection = self.save(doc, handles, fmt)
                        state = 'provisional' if fmt == 'asc' else 'confirmed'
                        evidence = self.write(self.evidence, self.evidence_data(source, unit, state))
                        report = self.inspect(source, selection, evidence)
                        row = report['records'][0]
                        self.assertEqual(report['insunits'], 0)
                        self.assertEqual(report['effectiveInsunits'], unit)
                        self.assertEqual(report['unitEvidenceState'], state)
                        self.assertEqual(report['unitEvidenceSHA256'], evidence)
                        self.assertEqual(report['metresPerUnit'], factor)
                        self.assertAlmostEqual(row['edgeLengthMetres'], 4, delta=1e-8)
                        self.assertAlmostEqual(row['nominalThicknessMetres'], .25, delta=1e-8)
                        self.assertAlmostEqual(row['nominalRectangleAreaM2'], 1, delta=1e-8)
                        theta = math.radians(angle)
                        expected = [2-.125*math.sin(theta), 3+.125*math.cos(theta), 0]
                        self.assertLessEqual(math.dist(row['centerlineMetres'][0], expected), 1e-8)
                        self.assertTrue(report['candidateOnly'])
                        self.assertFalse(report['intakeReady'])
                        self.assertFalse(report['engineeringApproved'])

    def test_reopen_and_rebind(self):
        doc, handles = self.fixture(.001)
        source, selection = self.save(doc, handles)
        evidence = self.write(self.evidence, self.evidence_data(source, 4))
        self.assertAlmostEqual(self.inspect(source, selection, evidence)['records'][0]['nominalThicknessMetres'], .25)
        opened = ezdxf.readfile(self.source)
        opened.entitydb[handles[1]].dxf.start = (6000, 3400, 0)
        opened.entitydb[handles[1]].dxf.end = (2000, 3400, 0)
        fresh, chosen = self.save(opened, handles)
        self.assertNotEqual(fresh, source)
        with self.assertRaises(ValueError):
            self.inspect(fresh, chosen, evidence)
        new_evidence = self.write(self.evidence, self.evidence_data(fresh, 4))
        with self.assertRaises(ValueError):
            self.inspect(fresh, chosen, evidence)
        row = self.inspect(fresh, chosen, new_evidence)['records'][0]
        self.assertAlmostEqual(row['nominalThicknessMetres'], .4, delta=1e-8)
        self.assertAlmostEqual(row['nominalRectangleAreaM2'], 1.6, delta=1e-8)

    def test_missing_conflicting_and_override_evidence(self):
        doc, handles = self.fixture(.001)
        source, selection = self.save(doc, handles)
        args = (self.source, source, self.selection, selection)
        with self.assertRaises(ValueError):
            mod.inspect(*args)
        with self.assertRaises(ValueError):
            mod.inspect(*args, self.evidence)
        with self.assertRaises(ValueError):
            mod.inspect(*args, None, '0'*64)
        for unit, state in [(4, 'conflict'), (0, 'provisional'), (True, 'confirmed')]:
            evidence = self.write(self.evidence, self.evidence_data(source, unit, state))
            with self.assertRaises(ValueError):
                self.inspect(source, selection, evidence)
        explicit, handles = self.fixture(.001, header=4)
        source, selection = self.save(explicit, handles)
        evidence = self.write(self.evidence, self.evidence_data(source, 4))
        with self.assertRaises(ValueError):
            self.inspect(source, selection, evidence)
        self.assertEqual(mod.inspect(self.source, source, self.selection, selection)['unitEvidenceState'], 'explicit-header')

    def test_geometry_gates_and_cli(self):
        doc, handles = self.fixture(.001)
        source, selection = self.save(doc, handles, 'bin')
        evidence = self.write(self.evidence, self.evidence_data(source, 4))
        proc = subprocess.run([sys.executable, str(SCRIPT), str(self.source),
            '--source-sha256', source, '--selection', str(self.selection), '--selection-sha256', selection,
            '--unit-evidence', str(self.evidence), '--evidence-sha256', evidence],
            capture_output=True, text=True, check=False)
        self.assertEqual(proc.returncode, 2, proc.stderr)
        self.assertFalse(json.loads(proc.stdout)['intakeReady'])
        for defect in ['hidden', 'slanted', 'nonplanar']:
            doc, handles = self.fixture(.001)
            b = doc.entitydb[handles[1]]
            if defect == 'hidden':
                b.dxf.invisible = 1
            elif defect == 'slanted':
                b.dxf.end = (2000, 3300, 0)
            else:
                b.dxf.end = (2000, 3250, 1000)
            source, selection = self.save(doc, handles)
            evidence = self.write(self.evidence, self.evidence_data(source, 4))
            with self.assertRaises(ValueError):
                self.inspect(source, selection, evidence)


if __name__ == '__main__':
    unittest.main()
