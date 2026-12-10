import hashlib
import importlib.util
import json
import math
from pathlib import Path
import tempfile
import unittest

import ezdxf

spec = importlib.util.spec_from_file_location('dimension_edge_review', Path(__file__).resolve().parents[2] / 'scripts/project-acceptance/dxf-dimension-edge-review.py')
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)


class TestDimensionEdgeReview(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / 'sample.dxf'
        self.selection = Path(tmp.name) / 'selection.json'

    def save(self, doc, fmt='asc'):
        doc.saveas(self.path, fmt=fmt)
        return hashlib.sha256(self.path.read_bytes()).hexdigest()

    def select(self, source, pairs):
        self.selection.write_text(json.dumps({'sourceSHA256': source, 'selectionSource': 'synthetic explicit test pair', 'pairs': pairs}), encoding='utf-8')
        return hashlib.sha256(self.selection.read_bytes()).hexdigest()

    def pair(self, line, dim):
        return {'lineHandle': line.dxf.handle, 'dimensionHandle': dim.dimension.dxf.handle}

    def fixture(self, unit=6, angle=0):
        doc = ezdxf.new('R2013', units=unit)
        m = doc.modelspace()
        line = m.add_line((13, 24), (10, 20))
        dim = m.add_linear_dim(base=(0, 30), p1=(10, 20), p2=(13, 24), angle=angle, text='999', override={'dimlfac': 7})
        dim.render()
        return doc, line, dim

    def test_real_units_formats_and_independent_projection(self):
        for unit, scale in [(4, .001), (6, 1), (2, .3048)]:
            for fmt in ['asc', 'bin']:
                doc, line, dim = self.fixture(unit, 30)
                source = self.save(doc, fmt)
                selected = self.select(source, [self.pair(line, dim)])
                report = mod.inspect(self.path, source, self.selection, selected)
                row = report['records'][0]
                self.assertAlmostEqual(row['lineLengthMetres'], 5*scale, delta=1e-8)
                self.assertAlmostEqual(row['lineMeasurementMetres'], (3*math.sqrt(3)/2+2)*scale, delta=1e-8)
                self.assertTrue(row['reversedEndpoints'])
                self.assertTrue(row['geometryConsistent'])
                self.assertEqual(row['dimension']['rawText'], '999')
                self.assertEqual(row['dimension']['displayScale'], 7)
                self.assertFalse(report['intakeReady'])

    def test_edit_save_reopen_and_stale(self):
        doc, line, dim = self.fixture()
        pair = self.pair(line, dim)
        old = self.save(doc)
        selected = self.select(old, [pair])
        row = mod.inspect(self.path, old, self.selection, selected)['records'][0]
        self.assertAlmostEqual(row['lineMeasurementMetres'], 3, delta=1e-8)
        read = ezdxf.readfile(self.path)
        read.entitydb[pair['lineHandle']].dxf.start = (16, 28, 0)
        new = self.save(read)
        with self.assertRaises(ValueError):
            mod.inspect(self.path, old, self.selection, selected)
        with self.assertRaises(ValueError):
            mod.inspect(self.path, new, self.selection, selected)
        report = mod.inspect(self.path, new, self.selection, self.select(new, [pair]))
        self.assertFalse(report['allSelectedGeometryConsistent'])
        self.assertAlmostEqual(report['records'][0]['measurementDifferenceMetres'], 3, delta=1e-8)
        read = ezdxf.readfile(self.path)
        read.entitydb[pair['dimensionHandle']].dxf.defpoint3 = (16, 28, 0)
        latest = self.save(read)
        row = mod.inspect(self.path, latest, self.selection, self.select(latest, [pair]))['records'][0]
        self.assertTrue(row['geometryConsistent'])
        self.assertAlmostEqual(row['lineLengthMetres'], 10, delta=1e-8)
        self.assertAlmostEqual(row['lineMeasurementMetres'], 6, delta=1e-8)

    def test_equal_length_but_wrong_location_and_unselected(self):
        doc, line, dim = self.fixture()
        line.dxf.start = (13, 25, 0)
        line.dxf.end = (10, 21, 0)
        other = doc.modelspace().add_line((0, 0), (1, 1))
        source = self.save(doc)
        report = mod.inspect(self.path, source, self.selection, self.select(source, [self.pair(line, dim)]))
        row = report['records'][0]
        self.assertEqual(row['measurementDifferenceMetres'], 0)
        self.assertEqual(row['endpointErrorsMetres'], [1, 1])
        self.assertFalse(row['geometryConsistent'])
        self.assertIn(other.dxf.handle, report['unselectedLineHandles'])

    def test_invalid_geometry_and_selection(self):
        for defect in ['hidden', 'nonplanar', 'degenerate', 'hidden-dimension', 'duplicate', 'absent', 'wrong-digest', 'unitless']:
            with self.subTest(defect=defect):
                doc, line, dim = self.fixture(0 if defect == 'unitless' else 6)
                pair = self.pair(line, dim)
                if defect == 'hidden':
                    line.dxf.invisible = 1
                elif defect == 'nonplanar':
                    line.dxf.start = (13, 24, 1)
                elif defect == 'degenerate':
                    line.dxf.start = line.dxf.end
                elif defect == 'hidden-dimension':
                    dim.dimension.dxf.invisible = 1
                elif defect == 'absent':
                    pair['lineHandle'] = 'FFFF'
                source = self.save(doc)
                selected = self.select(source, [pair, pair] if defect == 'duplicate' else [pair])
                with self.assertRaises(ValueError):
                    mod.inspect(self.path, source, self.selection, '0'*64 if defect == 'wrong-digest' else selected)

    def test_aligned_dimension_and_nested_omission(self):
        doc, line, dim = self.fixture()
        dim.dimension.dxf.dimtype = 33
        doc.blocks.new('nested')
        block = doc.modelspace().add_blockref('nested', (0, 0))
        source = self.save(doc)
        report = mod.inspect(self.path, source, self.selection, self.select(source, [self.pair(line, dim)]))
        self.assertAlmostEqual(report['records'][0]['lineMeasurementMetres'], 5, delta=1e-8)
        self.assertTrue(report['allSelectedGeometryConsistent'])
        self.assertIn(block.dxf.handle, [r['handle'] for r in report['dimensionOmissions']])


if __name__ == '__main__':
    unittest.main()
