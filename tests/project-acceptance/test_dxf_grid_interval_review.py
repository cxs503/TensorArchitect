import hashlib
import importlib.util
import json
import math
from pathlib import Path
import tempfile
import unittest

import ezdxf

spec = importlib.util.spec_from_file_location('grid_review', Path(__file__).resolve().parents[2]/'scripts/project-acceptance/dxf-grid-interval-review.py')
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)


class GridReview(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.source = Path(tmp.name)/'grid.dxf'
        self.sidecar = Path(tmp.name)/'selection.json'

    def save(self, doc, fmt='asc'):
        doc.saveas(self.source, fmt=fmt)
        return hashlib.sha256(self.source.read_bytes()).hexdigest()

    def select(self, digest, rows):
        self.sidecar.write_text(json.dumps({'sourceSHA256': digest, 'selectionSource': 'public synthetic selection', 'intervals': rows}))
        return hashlib.sha256(self.sidecar.read_bytes()).hexdigest()

    def inspect(self, digest, rows):
        return mod.inspect(self.source, digest, self.sidecar, self.select(digest, rows))

    def fixture(self, unit=6, scale=1., angle=0.):
        doc = ezdxf.new('R2013', units=unit)
        m = doc.modelspace()
        c, s = math.cos(angle), math.sin(angle)
        def p(x, y):
            return ((100+x*c-y*s)/scale, (200+x*s+y*c)/scale)
        a = m.add_line(p(0, 0), p(10, 0))
        b = m.add_line(p(10, 3), p(0, 3))
        ds = []
        for station in [2, 8]:
            d = m.add_linear_dim(base=p(station, 4), p1=p(station, 3), p2=p(station, 0), angle=math.degrees(angle)+90, text='999')
            d.render()
            ds.append(d.dimension.dxf.handle)
        return doc, {'axisHandles': [a.dxf.handle, b.dxf.handle], 'dimensionHandles': ds}

    def test_independent_rotated_intervals(self):
        for unit, scale in [(4, .001), (6, 1.), (2, .3048)]:
            for fmt in ['asc', 'bin']:
                for angle in [0., .3, 1.7, -.8]:
                    doc, row = self.fixture(unit, scale, angle)
                    report = self.inspect(self.save(doc, fmt), [row])
                    r = report['records'][0]
                    self.assertTrue(r['geometryConsistent'])
                    self.assertAlmostEqual(r['spanMetres'], 3., delta=1e-8)
                    self.assertAlmostEqual(r['dimensionStationGapMetres'], 6., delta=1e-8)
                    self.assertTrue(all(max(c['axisDistanceErrorsMetres']) <= 1e-8 for c in r['checks']))
                    self.assertEqual(r['checks'][0]['dimension']['rawText'], '999')
                    self.assertFalse(report['intakeReady'])

    def test_edit_save_reopen(self):
        doc, row = self.fixture()
        old = self.save(doc)
        oldsel = self.select(old, [row])
        doc = ezdxf.readfile(self.source)
        b = doc.entitydb[row['axisHandles'][1]]
        b.dxf.start, b.dxf.end = (110, 204, 0), (100, 204, 0)
        new = self.save(doc)
        with self.assertRaises(ValueError):
            mod.inspect(self.source, old, self.sidecar, oldsel)
        with self.assertRaises(ValueError):
            mod.inspect(self.source, new, self.sidecar, oldsel)
        r = self.inspect(new, [row])['records'][0]
        self.assertAlmostEqual(r['spanMetres'], 4., delta=1e-8)
        self.assertFalse(r['geometryConsistent'])
        doc = ezdxf.readfile(self.source)
        for h in row['dimensionHandles']:
            d = doc.entitydb[h]
            x = d.dxf.defpoint2.x
            d.dxf.defpoint2 = (x, 204, 0)
        r = self.inspect(self.save(doc), [row])['records'][0]
        self.assertTrue(r['geometryConsistent'])
        self.assertAlmostEqual(r['spanMetres'], 4., delta=1e-8)

    def test_wrong_station_and_same_span(self):
        for defect in ['outside', 'shifted', 'skew', 'duplicate-station', 'direction']:
            with self.subTest(defect=defect):
                doc, row = self.fixture()
                d = doc.entitydb[row['dimensionHandles'][1]]
                if defect == 'outside':
                    d.dxf.defpoint2, d.dxf.defpoint3 = (112, 203, 0), (112, 200, 0)
                elif defect == 'shifted':
                    d.dxf.defpoint2, d.dxf.defpoint3 = (108, 204, 0), (108, 201, 0)
                elif defect == 'skew':
                    d.dxf.defpoint2 = (107, 203, 0)
                elif defect == 'duplicate-station':
                    d.dxf.defpoint2, d.dxf.defpoint3 = (102, 203, 0), (102, 200, 0)
                else:
                    d.dxf.angle = 0.01
                r = self.inspect(self.save(doc), [row])['records'][0]
                self.assertFalse(r['geometryConsistent'])

    def test_single_dimension_and_unselected(self):
        doc, row = self.fixture()
        unused = row['dimensionHandles'].pop()
        other = doc.modelspace().add_line((0, 0), (1, 1))
        report = self.inspect(self.save(doc), [row])
        self.assertTrue(report['allSelectedGeometryConsistent'])
        self.assertIsNone(report['records'][0]['twoDimensionDifferenceMetres'])
        self.assertIn(unused, report['unselectedDimensionHandles'])
        self.assertIn(other.dxf.handle, report['unselectedLineHandles'])

    def test_invalid_inputs(self):
        for defect in ['hidden', 'nonplanar', 'nonparallel', 'coincident', 'degenerate', 'missing', 'duplicate', 'unitless', 'hidden-dim']:
            with self.subTest(defect=defect):
                doc, row = self.fixture(0 if defect == 'unitless' else 6)
                b = doc.entitydb[row['axisHandles'][1]]
                if defect == 'hidden': b.dxf.invisible = 1
                elif defect == 'nonplanar': b.dxf.start = (110, 203, 1)
                elif defect == 'nonparallel': b.dxf.start = (110, 204, 0)
                elif defect == 'coincident': b.dxf.start, b.dxf.end = (110, 200, 0), (100, 200, 0)
                elif defect == 'degenerate': b.dxf.start = b.dxf.end
                elif defect == 'missing': row['axisHandles'][1] = 'FFFF'
                elif defect == 'duplicate': row['dimensionHandles'][1] = row['dimensionHandles'][0]
                elif defect == 'hidden-dim': doc.entitydb[row['dimensionHandles'][0]].dxf.invisible = 1
                with self.assertRaises(ValueError):
                    self.inspect(self.save(doc), [row])


if __name__ == '__main__':
    unittest.main()
