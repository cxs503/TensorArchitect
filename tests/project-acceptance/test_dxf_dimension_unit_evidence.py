import hashlib
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest

import ezdxf

spec = importlib.util.spec_from_file_location('linear_dimensions', Path(__file__).resolve().parents[2] / 'scripts/project-acceptance/dxf-linear-dimensions.py')
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)


class TestDimensionUnitEvidence(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.path = Path(self.tmp.name) / 'source.dxf'
        self.sidecar = Path(self.tmp.name) / 'units.json'

    def save(self, doc, fmt='asc'):
        doc.saveas(self.path, fmt=fmt)
        return hashlib.sha256(self.path.read_bytes()).hexdigest()

    def source(self, unit=0):
        doc = ezdxf.new('R2013', units=unit)
        d = doc.modelspace().add_aligned_dim(p1=(100, 200), p2=(3100, 4200), distance=50, text='999')
        d.render()
        return doc

    def evidence(self, source, unit=4, state='confirmed', **changes):
        data = {'sourceSHA256': source, 'insunits': unit, 'unitSource': 'synthetic unit record',
                'reviewState': state, 'reviewReference': 'synthetic review',
                'coordinateFrame': {'frameId': 'local', 'source': 'synthetic frame',
                                    'offsetMetres': [100, 200], 'rotationDegrees': 90}}
        data.update(changes)
        self.sidecar.write_text(json.dumps(data), encoding='utf-8')
        return hashlib.sha256(self.sidecar.read_bytes()).hexdigest()

    def test_four_independent_unit_format_cases(self):
        for unit, factor in [(4, .001), (2, .3048)]:
            for fmt in ['asc', 'bin']:
                with self.subTest(unit=unit, fmt=fmt):
                    digest = self.save(self.source(), fmt)
                    original = self.path.read_bytes()
                    ev = self.evidence(digest, unit)
                    result = mod.inspect(self.path, digest, self.sidecar, ev)
                    self.assertEqual(result['insunits'], 0)
                    self.assertEqual(result['effectiveInsunits'], unit)
                    self.assertEqual(result['unitEvidenceSHA256'], ev)
                    self.assertEqual(result['unitEvidenceState'], 'confirmed')
                    row = result['records'][0]
                    self.assertAlmostEqual(row['geometricLengthMetres'], 5000*factor, delta=1e-8)
                    self.assertEqual(row['definitionPointsMetres'][0], [100*factor, 200*factor, 0.])
                    self.assertEqual(row['rawText'], '999')
                    self.assertFalse(row['displayValueVerified'])
                    self.assertTrue(result['candidateOnly'])
                    self.assertFalse(result['intakeReady'])
                    self.assertFalse(result['engineeringApproved'])
                    self.assertEqual(self.path.read_bytes(), original)

    def test_provisional_stays_candidate(self):
        digest = self.save(self.source())
        ev = self.evidence(digest, state='provisional')
        result = mod.inspect(self.path, digest, self.sidecar, ev)
        self.assertEqual(result['unitEvidenceState'], 'provisional')
        self.assertFalse(result['intakeReady'])
        self.assertTrue(result['records'][0]['reviewRequired'])

    def test_save_reopen_requires_fresh_source_and_evidence(self):
        old = self.save(self.source())
        old_ev = self.evidence(old)
        doc = ezdxf.readfile(self.path)
        doc.modelspace().query('DIMENSION')[0].dxf.defpoint3 = (6100, 8200, 0)
        new = self.save(doc)
        with self.assertRaisesRegex(ValueError, 'Source SHA256'):
            mod.inspect(self.path, old, self.sidecar, old_ev)
        with self.assertRaisesRegex(ValueError, 'Evidence source SHA256'):
            mod.inspect(self.path, new, self.sidecar, old_ev)
        new_ev = self.evidence(new)
        with self.assertRaisesRegex(ValueError, 'Evidence SHA256'):
            mod.inspect(self.path, new, self.sidecar, old_ev)
        self.assertAlmostEqual(mod.inspect(self.path, new, self.sidecar, new_ev)['records'][0]['geometricLengthMetres'], 10, delta=1e-8)

    def test_fail_closed(self):
        digest = self.save(self.source())
        ev = self.evidence(digest)
        for args in [(), (self.sidecar,), (None, ev), (self.sidecar, '0'*64)]:
            with self.subTest(args=args), self.assertRaises(ValueError):
                mod.inspect(self.path, digest, *args)
        for changes in [{'state': 'conflict'}, {'unit': 99}, {'coordinateFrame': {'frameId': 'bad'}}]:
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                mod.inspect(self.path, digest, self.sidecar, self.evidence(digest, **changes))
        nonzero = self.save(self.source(4))
        with self.assertRaisesRegex(ValueError, 'cannot override'):
            mod.inspect(self.path, nonzero, self.sidecar, self.evidence(nonzero))
        self.assertEqual(mod.inspect(self.path, nonzero)['insunits'], 4)


if __name__ == '__main__':
    unittest.main()
