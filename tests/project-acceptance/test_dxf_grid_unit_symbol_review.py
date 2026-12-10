"""Actual public synthetic DXF read/write/reopen tests for explicit axis review."""
import hashlib
import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

import ezdxf

SCRIPT = Path(__file__).resolve().parents[2]/'scripts/project-acceptance/dxf-grid-interval-review.py'
spec = importlib.util.spec_from_file_location('grid_unit_symbol', SCRIPT)
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def write(path, value):
    path.write_text(json.dumps(value), encoding='utf-8')
    return sha(path)


class GridUnitSymbolReview(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.src = self.root/'synthetic.dxf'
        self.sel = self.root/'selection.json'
        self.ev = self.root/'unit.json'
        self.review = self.root/'role.json'

    def fixture(self, header=0, unit=4, fmt='asc', stub=False):
        factor = {4: .001, 2: .3048, 6: 1.}[unit]
        doc = ezdxf.new('R2013', units=header)
        m = doc.modelspace()
        def p(x, y):
            return (x/factor, y/factor)
        a = m.add_line(p(0, 0), p(1 if stub else 10, 0))
        b = m.add_line(p(1 if stub else 10, 3), p(0, 3))
        d = m.add_linear_dim(base=p(5, 4), p1=p(5, 0), p2=p(5, 3), angle=90, text='999')
        d.render()
        doc.saveas(self.src, fmt=fmt)
        self.handles = [a.dxf.handle, b.dxf.handle]
        self.dim = d.dimension.dxf.handle
        self.unit = unit
        self.stub = stub
        self.header = header
        self.bind()

    def bind(self):
        self.source_sha = sha(self.src)
        self.selection = {'sourceSHA256': self.source_sha, 'selectionSource': 'synthetic explicit selection',
                          'intervals': [{'axisHandles': self.handles, 'dimensionHandles': [self.dim]}]}
        self.selection_sha = write(self.sel, self.selection)
        self.evidence = {'sourceSHA256': self.source_sha, 'insunits': self.unit, 'unitSource': 'synthetic scale',
                         'reviewState': 'provisional', 'reviewReference': 'synthetic reference',
                         'coordinateFrame': {'frameId': 'synthetic', 'source': 'test',
                                             'offsetMetres': [300, 400], 'rotationDegrees': 20}}
        self.unit_sha = write(self.ev, self.evidence) if self.header == 0 else None
        self.roles = {'sourceSHA256': self.source_sha, 'selectionSHA256': self.selection_sha,
                      'unitEvidenceSHA256': self.unit_sha, 'reviewSource': 'synthetic role review',
                      'axes': [{'handle': h, 'role': 'symbol-stub' if self.stub else 'finite-axis',
                                'reference': 'explicit synthetic reference'} for h in self.handles]}
        self.role_sha = write(self.review, self.roles)

    def inspect(self, review=True):
        return mod.inspect(self.src, self.source_sha, self.sel, self.selection_sha,
                           self.ev if self.unit_sha else None, self.unit_sha,
                           self.review if review else None, self.role_sha if review else None)

    def test_unitless_formats_and_units(self):
        for u in (4, 2):
            for fmt in ('asc', 'bin'):
                with self.subTest(unit=u, fmt=fmt):
                    self.fixture(unit=u, fmt=fmt)
                    r = self.inspect()
                    self.assertEqual(r['insunits'], 0)
                    self.assertEqual(r['effectiveInsunits'], u)
                    self.assertEqual(r['unitEvidenceState'], 'provisional')
                    self.assertEqual(r['unitEvidenceSHA256'], self.unit_sha)
                    self.assertEqual(r['coordinateBasis'], 'source-local metric XY; evidence frame not applied')
                    row = r['records'][0]
                    self.assertAlmostEqual(row['spanMetres'], 3, delta=1e-8)
                    self.assertAlmostEqual(row['axisEndpointsMetres'][0][0][0], 0, delta=1e-8)
                    self.assertTrue(row['geometryConsistent'])
                    self.assertFalse(row['modelAxisEligible'])
                    self.assertFalse(r['intakeReady'])
                    self.assertFalse(r['engineeringApproved'])

    def test_symbol_stubs_never_extend(self):
        self.fixture(stub=True)
        baseline = self.inspect(review=False)
        self.assertFalse(baseline['allSelectedGeometryConsistent'])
        self.assertEqual(baseline['records'][0]['axisRoles'], [None, None])
        r = self.inspect()
        row = r['records'][0]
        self.assertEqual(row['axisEndpointsMetres'], baseline['records'][0]['axisEndpointsMetres'])
        self.assertEqual(row['symbolStubHandles'], self.handles)
        self.assertFalse(row['geometryConsistent'])
        self.assertAlmostEqual(row['spanMetres'], 3, delta=1e-8)
        for err in row['checks'][0]['finiteAxisStationExcessMetres']:
            self.assertAlmostEqual(err, 4, delta=1e-8)
        for err in row['checks'][0]['axisDistanceErrorsMetres']:
            self.assertAlmostEqual(err, 4, delta=1e-8)
        self.assertFalse(row['modelAxisEligible'])

    def test_real_edit_save_reopen_and_rebind(self):
        self.fixture(stub=True)
        old = (self.source_sha, self.selection_sha, self.unit_sha, self.role_sha)
        doc = ezdxf.readfile(self.src)
        doc.entitydb[self.handles[0]].dxf.end = (10000, 0, 0)
        doc.entitydb[self.handles[1]].dxf.start = (10000, 3000, 0)
        doc.saveas(self.src)
        with self.assertRaises(ValueError):
            mod.inspect(self.src, old[0], self.sel, old[1], self.ev, old[2], self.review, old[3])
        self.stub = False
        self.bind()
        with self.assertRaises(ValueError):
            mod.inspect(self.src, self.source_sha, self.sel, self.selection_sha,
                        self.ev, old[2], self.review, self.role_sha)
        with self.assertRaises(ValueError):
            mod.inspect(self.src, self.source_sha, self.sel, self.selection_sha,
                        self.ev, self.unit_sha, self.review, old[3])
        row = self.inspect()['records'][0]
        self.assertTrue(row['geometryConsistent'])
        self.assertEqual(row['symbolStubHandles'], [])
        self.assertFalse(row['modelAxisEligible'])

    def test_missing_and_conflicting_unit_evidence(self):
        self.fixture()
        with self.assertRaises(ValueError):
            mod.inspect(self.src, self.source_sha, self.sel, self.selection_sha)
        with self.assertRaises(ValueError):
            mod.inspect(self.src, self.source_sha, self.sel, self.selection_sha, self.ev)
        self.evidence['reviewState'] = 'conflict'
        self.unit_sha = write(self.ev, self.evidence)
        with self.assertRaises(ValueError):
            self.inspect(review=False)
        self.fixture(header=6, unit=6)
        self.evidence['insunits'] = 4
        with self.assertRaises(ValueError):
            mod.inspect(self.src, self.source_sha, self.sel, self.selection_sha,
                        self.ev, write(self.ev, self.evidence))

    def test_semantic_reference_validation(self):
        for defect in ('source', 'selection', 'units', 'duplicate', 'missing', 'unknown', 'role', 'reference', 'digest', 'duplicate-json'):
            with self.subTest(defect=defect):
                self.fixture()
                if defect == 'source': self.roles['sourceSHA256'] = 'a'*64
                elif defect == 'selection': self.roles['selectionSHA256'] = 'a'*64
                elif defect == 'units': self.roles['unitEvidenceSHA256'] = None
                elif defect == 'duplicate': self.roles['axes'][1] = self.roles['axes'][0]
                elif defect == 'missing': self.roles['axes'].pop()
                elif defect == 'unknown': self.roles['axes'][1]['handle'] = 'FFFF'
                elif defect == 'role': self.roles['axes'][0]['role'] = 'extend-axis'
                elif defect == 'reference': self.roles['axes'][0]['reference'] = ''
                if defect == 'duplicate-json':
                    self.review.write_text(json.dumps(self.roles)[:-1]+', "reviewSource": "duplicate"}')
                    self.role_sha = sha(self.review)
                elif defect == 'digest':
                    self.role_sha = 'b'*64
                else:
                    self.role_sha = write(self.review, self.roles)
                with self.assertRaises(ValueError):
                    self.inspect()

    def test_hidden_and_nonparallel_stubs_rejected(self):
        for defect in ('hidden', 'nonparallel'):
            self.fixture(stub=True)
            doc = ezdxf.readfile(self.src)
            line = doc.entitydb[self.handles[1]]
            if defect == 'hidden': line.dxf.invisible = 1
            else: line.dxf.start = (1000, 4000, 0)
            doc.saveas(self.src)
            self.bind()
            with self.assertRaises(ValueError):
                self.inspect()

    def test_cli_still_candidate_only(self):
        self.fixture(stub=True)
        result = subprocess.run([sys.executable, str(SCRIPT), str(self.src),
                                 '--source-sha256', self.source_sha,
                                 '--selection', str(self.sel), '--selection-sha256', self.selection_sha,
                                 '--unit-evidence', str(self.ev), '--evidence-sha256', self.unit_sha,
                                 '--axis-review', str(self.review), '--axis-review-sha256', self.role_sha],
                                capture_output=True, text=True)
        self.assertEqual(result.returncode, 2, result.stderr)
        r = json.loads(result.stdout)
        self.assertTrue(r['candidateOnly'])
        self.assertFalse(r['allSelectedGeometryConsistent'])


if __name__ == '__main__':
    unittest.main()
