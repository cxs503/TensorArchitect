"""Public synthetic DXF readback and independent finite wall intersection reference."""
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

SCRIPT = Path(__file__).resolve().parents[2] / 'scripts/project-acceptance/dxf-wall-junction-review.py'
spec = importlib.util.spec_from_file_location('junction_units', SCRIPT)
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


class TestJunctionUnitEvidence(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.source, self.selection, self.evidence = [Path(tmp.name) / name for name in ('wall.dxf', 'selection.json', 'units.json')]

    def fixture(self, factor, angle, header=0):
        doc = ezdxf.new('R2013', units=header)
        m = doc.modelspace()
        t = math.radians(angle)
        def xy(x, y):
            return ((10+x*math.cos(t)-y*math.sin(t))/factor, (20+x*math.sin(t)+y*math.cos(t))/factor)
        def strip(x0, y0, x1, y1):
            return [m.add_line(xy(x0, y0), xy(x1, y0)).dxf.handle,
                    m.add_line(xy(x1, y1), xy(x0, y1)).dxf.handle]
        return doc, [strip(0, 0, 4, .4), strip(3, -.5, 3.25, .2)]

    def save(self, doc, pairs, fmt='asc'):
        doc.saveas(self.source, fmt=fmt)
        source = sha(self.source)
        self.selection.write_text(json.dumps({'sourceSHA256': source, 'selectionSource': 'public synthetic wall pairs', 'pairs': pairs}))
        return source, sha(self.selection)

    def bind(self, source, unit, state='provisional'):
        self.evidence.write_text(json.dumps({'sourceSHA256': source, 'insunits': unit,
            'unitSource': 'public synthetic dimension reference', 'reviewState': state,
            'reviewReference': 'synthetic review only', 'coordinateFrame': {'frameId': 'not applied',
                'source': 'synthetic local frame', 'offsetMetres': [100, -50], 'rotationDegrees': 37}}))
        return sha(self.evidence)

    def inspect(self, source, selected, evidence):
        return mod.inspect(self.source, source, self.selection, selected, self.evidence, evidence)

    def test_independent_area_and_vertices(self):
        maximum = 0.0
        for unit, factor in [(4, .001), (2, .3048)]:
            for fmt in ['asc', 'bin']:
                for angle in [0, 37, 137, 271]:
                    with self.subTest(unit=unit, fmt=fmt, angle=angle):
                        doc, pairs = self.fixture(factor, angle)
                        source, selected = self.save(doc, pairs, fmt)
                        state = 'confirmed' if fmt == 'bin' else 'provisional'
                        evidence = self.bind(source, unit, state)
                        result = self.inspect(source, selected, evidence)
                        pair = result['junctionPairs'][0]
                        self.assertEqual(pair['relation'], 'positive-area-overlap')
                        error = abs(pair['nominalIntersectionAreaM2']-.25*.2)
                        maximum = max(maximum, error)
                        self.assertLessEqual(error, 1e-8)
                        t = math.radians(angle)
                        expected = [(10+x*math.cos(t)-y*math.sin(t), 20+x*math.sin(t)+y*math.cos(t), 0)
                                    for x, y in [(3, 0), (3.25, 0), (3.25, .2), (3, .2)]]
                        vertices = pair['intersectionVerticesMetres']
                        for point in expected:
                            self.assertLessEqual(min(math.dist(point, v) for v in vertices), 1e-8)
                        for vertex in vertices:
                            self.assertLessEqual(min(math.dist(vertex, p) for p in expected), 1e-8)
                        self.assertEqual(result['insunits'], 0)
                        self.assertEqual(result['effectiveInsunits'], unit)
                        self.assertEqual(result['unitEvidenceSHA256'], evidence)
                        self.assertEqual(result['unitEvidenceState'], state)
                        self.assertEqual(pair['firstLineHandles'], pairs[0])
                        self.assertTrue(result['candidateOnly'])
                        self.assertFalse(result['intakeReady'])
                        self.assertFalse(result['engineeringApproved'])
        print(f'16 independent area cases max abs error {maximum:.17g} m2')

    def test_edit_save_reopen_rebind(self):
        doc, pairs = self.fixture(.001, 0)
        source, selected = self.save(doc, pairs)
        evidence = self.bind(source, 4)
        self.assertAlmostEqual(self.inspect(source, selected, evidence)['junctionPairs'][0]['nominalIntersectionAreaM2'], .05, delta=1e-8)
        reopened = ezdxf.readfile(self.source)
        for handle in pairs[1]:
            e = reopened.entitydb[handle]
            e.dxf.start += (0, 1000, 0)
            e.dxf.end += (0, 1000, 0)
        fresh, chosen = self.save(reopened, pairs, 'bin')
        self.assertNotEqual(source, fresh)
        with self.assertRaises(ValueError):
            self.inspect(fresh, chosen, evidence)
        new_evidence = self.bind(fresh, 4)
        with self.assertRaises(ValueError):
            self.inspect(fresh, chosen, evidence)
        pair = self.inspect(fresh, chosen, new_evidence)['junctionPairs'][0]
        self.assertEqual(pair['relation'], 'separated')
        self.assertEqual(pair['nominalIntersectionAreaM2'], 0)

    def test_missing_conflicting_override_and_cli(self):
        doc, pairs = self.fixture(.001, 0)
        source, selected = self.save(doc, pairs)
        args = (self.source, source, self.selection, selected)
        for tail in [(), (self.evidence,), (None, '0'*64)]:
            with self.assertRaises(ValueError):
                mod.inspect(*args, *tail)
        for unit, state in [(4, 'conflict'), (0, 'provisional'), (True, 'confirmed')]:
            with self.assertRaises(ValueError):
                self.inspect(source, selected, self.bind(source, unit, state))
        evidence = self.bind(source, 4)
        cmd = [sys.executable, str(SCRIPT), str(self.source), '--source-sha256', source,
               '--selection', str(self.selection), '--selection-sha256', selected,
               '--unit-evidence', str(self.evidence), '--evidence-sha256', evidence]
        proc = subprocess.run(cmd, capture_output=True, text=True, check=False)
        self.assertEqual(proc.returncode, 2, proc.stderr)
        self.assertEqual(json.loads(proc.stdout)['junctionPairs'][0]['relation'], 'positive-area-overlap')
        doc, pairs = self.fixture(.001, 0, header=4)
        source, selected = self.save(doc, pairs)
        with self.assertRaises(ValueError):
            self.inspect(source, selected, self.bind(source, 4))
        self.assertEqual(mod.inspect(self.source, source, self.selection, selected)['unitEvidenceState'], 'explicit-header')


if __name__ == '__main__':
    unittest.main()
