"""Actual unitless DXF + separate reviewed evidence; all samples synthetic."""
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

import ezdxf
from test_dxf_instance_intake import fixture, INTAKE, SCRIPT


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


class UnitEvidenceTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.source = Path(self.tmp.name) / 'source.dxf'
        self.sidecar = Path(self.tmp.name) / 'evidence.json'
        doc = fixture()
        doc.header['$INSUNITS'] = 0
        doc.saveas(self.source)
        self.raw = self.source.read_bytes()
        self.evidence = {'sourceSHA256': sha(self.raw), 'insunits': 4,
                         'unitSource': 'synthetic dimension record', 'reviewState': 'confirmed',
                         'reviewReference': 'synthetic review record',
                         'coordinateFrame': {'frameId': 'synthetic local XY', 'source': 'synthetic control points',
                                             'offsetMetres': [10, 20], 'rotationDegrees': 90}}

    def write_evidence(self):
        raw = json.dumps(self.evidence, allow_nan=False).encode('utf-8')
        self.sidecar.write_bytes(raw)
        return sha(raw)

    def inspect(self):
        return INTAKE.inspect(self.source, self.sidecar, self.write_evidence())

    def test_reviewed_unitless_nested_geometry_and_frame(self):
        report = self.inspect()
        self.assertTrue(report['intakeReady'])
        self.assertEqual(report['insunits'], 0)
        self.assertEqual(report['effectiveInsunits'], 4)
        self.assertEqual(report['unitEvidence'], self.evidence)
        self.assertIn('not authenticated', report['unitEvidenceTrust'])
        self.assertEqual(report['unitEvidenceSHA256'], sha(self.sidecar.read_bytes()))
        self.assertFalse(report['engineeringApproved'])
        line = next(r for r in report['records'] if r['type'] == 'LINE')
        # Existing independently hand-composed local endpoints; second 90-degree rotation + translation.
        for actual, expected in zip(line['pointsMetres'], [[.7, 2.4, 0], [.5, 2.4, 0]]):
            for a, b in zip(actual, expected): self.assertLessEqual(abs(a-b), 1e-10)
        for actual, expected in zip(line['framePointsMetres'], [[7.6, 20.7, 0], [7.6, 20.5, 0]]):
            for a, b in zip(actual, expected): self.assertLessEqual(abs(a-b), 1e-10)
        attr = next(r for r in report['records'] if r['type'] == 'ATTRIB')
        for a, b in zip(attr['frameAnchorMetres'], [7.6, 20.7, 0]): self.assertLessEqual(abs(a-b), 1e-10)
        self.assertEqual(self.source.read_bytes(), self.raw)
        self.assertEqual(ezdxf.readfile(self.source).header['$INSUNITS'], 0)

    def test_provisional_and_conflicting_review(self):
        self.evidence['reviewState'] = 'provisional'
        digest = self.write_evidence()
        report = INTAKE.inspect(self.source, self.sidecar, digest)
        self.assertTrue(report['geometryEntitiesSupported'])
        self.assertFalse(report['allVisitedEntitiesSupported'])
        self.assertFalse(report['intakeReady'])
        run = subprocess.run([sys.executable, str(SCRIPT), str(self.source), '--unit-evidence', str(self.sidecar),
                              '--evidence-sha256', digest], capture_output=True, text=True)
        self.assertEqual(run.returncode, 2, run.stderr)
        self.assertFalse(json.loads(run.stdout)['intakeReady'])
        self.evidence['reviewState'] = 'conflict'
        with self.assertRaisesRegex(ValueError, 'conflict'): self.inspect()

    def test_evidence_and_source_digest_binding(self):
        digest = self.write_evidence()
        with self.assertRaisesRegex(ValueError, 'expected evidence SHA256'): INTAKE.inspect(self.source, self.sidecar)
        self.sidecar.write_bytes(self.sidecar.read_bytes()+b' ')
        with self.assertRaisesRegex(ValueError, 'Evidence SHA256 mismatch'): INTAKE.inspect(self.source, self.sidecar, digest)
        doc = ezdxf.readfile(self.source)
        doc.blocks['INNER'].query('LINE').first.dxf.end = (160, 20, 0)
        doc.saveas(self.source)
        with self.assertRaisesRegex(ValueError, 'source SHA256 mismatch'): self.inspect()
        self.assertNotEqual(self.source.read_bytes(), self.raw)

    def test_explicit_nonzero_and_missing_header_not_overridden(self):
        doc = fixture(); doc.saveas(self.source)
        self.evidence['sourceSHA256'] = sha(self.source.read_bytes())
        with self.assertRaisesRegex(ValueError, 'cannot override'): self.inspect()
        # Delete the actual header group, rather than setting it to zero.
        raw = self.raw.replace(b'  9\n$INSUNITS\n 70\n0\n', b'')
        self.assertNotEqual(raw, self.raw)
        self.source.write_bytes(raw)
        self.evidence['sourceSHA256'] = sha(raw)
        with self.assertRaisesRegex(ValueError, 'Missing or duplicate'): self.inspect()

    def test_binary_dxf_and_duplicate_header(self):
        doc = fixture(); doc.header['$INSUNITS'] = 0; doc.saveas(self.source, fmt='bin')
        self.evidence['sourceSHA256'] = sha(self.source.read_bytes())
        report = self.inspect()
        self.assertTrue(report['intakeReady'])
        self.assertEqual(report['loadedDxfVersion'], 'AC1027')
        line = next(r for r in report['records'] if r['type'] == 'LINE')
        for a, b in zip(line['framePointsMetres'][0], [7.6, 20.7, 0]): self.assertLessEqual(abs(a-b), 1e-10)
        group = b'  9\n$INSUNITS\n 70\n0\n'
        self.assertIn(group, self.raw)
        raw = self.raw.replace(group, group + group, 1)
        self.source.write_bytes(raw)
        self.evidence['sourceSHA256'] = sha(raw)
        with self.assertRaisesRegex(ValueError, 'Missing or duplicate'): self.inspect()

    def test_mixed_block_units_and_nonplanar_still_blocked(self):
        doc = ezdxf.readfile(self.source)
        doc.blocks['INNER'].block_record.dxf.units = 6
        doc.saveas(self.source)
        self.evidence['sourceSHA256'] = sha(self.source.read_bytes())
        report = self.inspect()
        self.assertFalse(report['intakeReady'])
        self.assertTrue(any('mixed-unit' in r['reason'] for r in report['omissions']))
        doc.modelspace().add_line((0, 0, 1), (1, 0, 1)); doc.saveas(self.source)
        self.evidence['sourceSHA256'] = sha(self.source.read_bytes())
        with self.assertRaisesRegex(ValueError, 'planar'): self.inspect()

    def test_invalid_evidence_schema_and_duplicate_keys(self):
        for change in ({'insunits': True}, {'insunits': 99}, {'reviewReference': ''}, {'unitSource': ''}, {'reviewState': 'approved'}):
            old = self.evidence.copy()
            self.evidence.update(change)
            with self.assertRaises(ValueError): self.inspect()
            self.evidence = old
        self.evidence['coordinateFrame']['offsetMetres'] = [0, 0, 1]
        with self.assertRaisesRegex(ValueError, 'planar XY offset'): self.inspect()
        raw = json.dumps(self.evidence).encode().replace(b'"insunits": 4', b'"insunits": 4, "insunits": 6')
        self.sidecar.write_bytes(raw)
        with self.assertRaisesRegex(ValueError, 'Duplicate evidence'): INTAKE.inspect(self.source, self.sidecar, sha(raw))


if __name__ == '__main__':
    unittest.main()
