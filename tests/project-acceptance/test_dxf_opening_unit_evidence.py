"""Synthetic DXF opening readback against independent rigid-transform references."""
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

SCRIPT = Path(__file__).resolve().parents[2] / 'scripts/project-acceptance/dxf-opening-span-review.py'
spec = importlib.util.spec_from_file_location('opening_unit_review', SCRIPT)
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


class OpeningUnitEvidence(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.source, self.wall, self.opening, self.evidence = [Path(tmp.name)/name for name in ('source.dxf', 'wall.json', 'opening.json', 'units.json')]

    def fixture(self, factor, angle, reverse=False, header=0):
        doc = ezdxf.new('R2013', units=header)
        m = doc.modelspace()
        t = math.radians(angle)
        def point(x, y):
            return ((10+x*math.cos(t)-y*math.sin(t))/factor, (20+x*math.sin(t)+y*math.cos(t))/factor, 0)
        def line(a, b):
            p, q = point(*a), point(*b)
            return m.add_line(q, p).dxf.handle if reverse else m.add_line(p, q).dxf.handle
        return doc, [line((0, 0), (6, 0)), line((6, .3), (0, .3))], [line((1, 0), (1, .3)), line((2.2, .3), (2.2, 0))]

    def write(self, path, data):
        path.write_text(json.dumps(data), encoding='utf8')
        return sha(path)

    def save(self, doc, pair, jambs, fmt='asc'):
        doc.saveas(self.source, fmt=fmt)
        sh = sha(self.source)
        wh = self.write(self.wall, {'sourceSHA256': sh, 'selectionSource': 'public synthetic wall pair', 'pairs': [pair]})
        oh = self.write(self.opening, {'sourceSHA256': sh, 'wallSelectionSHA256': wh,
            'selectionSource': 'public synthetic jamb pair', 'openings': [{'wallLineHandles': pair, 'jambLineHandles': jambs, 'declaredKind': 'door'}]})
        return sh, wh, oh

    def bind(self, source, unit, state='provisional'):
        return self.write(self.evidence, {'sourceSHA256': source, 'insunits': unit,
            'unitSource': 'public synthetic dimension reference', 'reviewState': state,
            'reviewReference': 'synthetic review only', 'coordinateFrame': {'frameId': 'not applied',
                'source': 'synthetic local frame', 'offsetMetres': [100, -50], 'rotationDegrees': 37}})

    def args(self, hashes):
        sh, wh, oh = hashes
        return self.source, sh, self.wall, wh, self.opening, oh

    def inspect(self, hashes, evidence):
        return mod.inspect(*self.args(hashes), self.evidence, evidence)

    def test_independent_width_area_and_endpoints(self):
        maximum_width = maximum_area = maximum_position = 0.0
        verified = 0
        for unit, factor in [(4, .001), (2, .3048)]:
            for fmt in ('asc', 'bin'):
                for angle in (0, 37, 137, 271):
                    for reverse in (False, True):
                        with self.subTest(unit=unit, fmt=fmt, angle=angle, reverse=reverse):
                            doc, pair, jambs = self.fixture(factor, angle, reverse)
                            h = self.save(doc, pair, jambs, fmt)
                            state = 'confirmed' if fmt == 'bin' else 'provisional'
                            digest = self.bind(h[0], unit, state)
                            r = self.inspect(h, digest)
                            row = r['records'][0]
                            width_error = abs(row['planWidthMetres']-1.2)
                            area_error = abs(row['nominalPlanStripAreaM2']-.36)
                            maximum_width = max(maximum_width, width_error)
                            maximum_area = max(maximum_area, area_error)
                            self.assertLessEqual(width_error, 1e-8)
                            self.assertLessEqual(area_error, 1e-8)
                            t = math.radians(angle)
                            expected = [(10+x*math.cos(t)-.15*math.sin(t), 20+x*math.sin(t)+.15*math.cos(t), 0)
                                        for x in ((2.2, 1) if reverse else (1, 2.2))]
                            for actual, reference in zip(row['centerlineEndpointsMetres'], expected):
                                error = math.dist(actual, reference)
                                maximum_position = max(maximum_position, error)
                                self.assertLessEqual(error, 1e-8)
                            self.assertEqual(r['insunits'], 0)
                            self.assertEqual(r['effectiveInsunits'], unit)
                            self.assertEqual(r['unitEvidenceSHA256'], digest)
                            self.assertEqual(r['unitEvidenceState'], state)
                            self.assertEqual(r['unitEvidence'], json.loads(self.evidence.read_text()))
                            self.assertEqual(r['coordinateBasis'], 'source-local metric XY; evidence frame not applied')
                            self.assertEqual(row['wallLineHandles'], pair)
                            self.assertEqual(row['jambLineHandles'], jambs)
                            self.assertFalse(row['kindVerified'])
                            self.assertTrue(r['candidateOnly'])
                            self.assertFalse(r['intakeReady'])
                            self.assertFalse(r['engineeringApproved'])
                            verified += 1
        self.assertEqual(verified, 32)
        print(f'32 independent cases: maximum width {maximum_width:.17g} m, area {maximum_area:.17g} m2, position {maximum_position:.17g} m')

    def test_edit_save_reopen_and_stale_evidence(self):
        doc, pair, jambs = self.fixture(.001, 0)
        old = self.save(doc, pair, jambs)
        old_evidence = self.bind(old[0], 4)
        self.assertAlmostEqual(self.inspect(old, old_evidence)['records'][0]['planWidthMetres'], 1.2, delta=1e-8)
        reopened = ezdxf.readfile(self.source)
        d = reopened.entitydb[jambs[1]].dxf
        d.start = (13000, 20300, 0)
        d.end = (13000, 20000, 0)
        fresh = self.save(reopened, pair, jambs, 'bin')
        self.assertNotEqual(old[0], fresh[0])
        with self.assertRaises(ValueError):
            self.inspect(fresh, old_evidence)
        new_evidence = self.bind(fresh[0], 4)
        with self.assertRaises(ValueError):
            self.inspect(fresh, old_evidence)
        with self.assertRaises(ValueError):
            self.inspect((*fresh[:2], old[2]), new_evidence)
        r = self.inspect(fresh, new_evidence)['records'][0]
        self.assertAlmostEqual(r['planWidthMetres'], 2, delta=1e-8)
        self.assertAlmostEqual(r['nominalPlanStripAreaM2'], .6, delta=1e-8)
        self.assertLessEqual(math.dist(r['centerlineEndpointsMetres'][1], (13, 20.15, 0)), 1e-8)

    def test_missing_conflicting_override_and_cli(self):
        doc, pair, jambs = self.fixture(.001, 0)
        h = self.save(doc, pair, jambs)
        for tail in [(), (self.evidence,), (None, '0'*64)]:
            with self.assertRaises(ValueError):
                mod.inspect(*self.args(h), *tail)
        for unit, state in [(4, 'conflict'), (0, 'provisional'), (True, 'confirmed')]:
            with self.assertRaises(ValueError):
                self.inspect(h, self.bind(h[0], unit, state))
        digest = self.bind(h[0], 4)
        cmd = [sys.executable, str(SCRIPT), str(self.source), '--source-sha256', h[0],
               '--wall-selection', str(self.wall), '--wall-selection-sha256', h[1],
               '--opening-selection', str(self.opening), '--opening-selection-sha256', h[2],
               '--unit-evidence', str(self.evidence), '--evidence-sha256', digest]
        proc = subprocess.run(cmd, capture_output=True, text=True, check=False)
        self.assertEqual(proc.returncode, 2, proc.stderr)
        result = json.loads(proc.stdout)
        self.assertEqual(result['unitEvidenceSHA256'], digest)
        self.assertAlmostEqual(result['records'][0]['planWidthMetres'], 1.2, delta=1e-8)
        doc, pair, jambs = self.fixture(.001, 0, header=4)
        h = self.save(doc, pair, jambs)
        with self.assertRaises(ValueError):
            self.inspect(h, self.bind(h[0], 4))
        r = mod.inspect(*self.args(h))
        self.assertEqual(r['unitEvidenceState'], 'explicit-header')
        self.assertEqual(r['effectiveInsunits'], 4)
        self.assertIsNone(r['unitEvidenceSHA256'])


if __name__ == '__main__':
    unittest.main()
