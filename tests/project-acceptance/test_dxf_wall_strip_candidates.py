import hashlib
import importlib.util
import json
import math
from pathlib import Path
import tempfile
import unittest

import ezdxf

spec = importlib.util.spec_from_file_location('wall_strip', Path(__file__).resolve().parents[2] / 'scripts/project-acceptance/dxf-wall-strip-candidates.py')
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)


class TestWallStrip(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.source = Path(tmp.name) / 'wall.dxf'
        self.selection = Path(tmp.name) / 'selection.json'

    def save(self, doc, fmt='asc'):
        doc.saveas(self.source, fmt=fmt)
        return hashlib.sha256(self.source.read_bytes()).hexdigest()

    def choose(self, digest, pairs):
        self.selection.write_text(json.dumps({'sourceSHA256': digest, 'selectionSource': 'synthetic selected edge pairs', 'pairs': pairs}), encoding='utf-8')
        return hashlib.sha256(self.selection.read_bytes()).hexdigest()

    def fixture(self, unit=6, angle=0, width=.25):
        doc = ezdxf.new('R2013', units=unit)
        m = doc.modelspace()
        t = math.radians(angle)
        def point(x, y):
            return (10+x*math.cos(t)-y*math.sin(t), 20+x*math.sin(t)+y*math.cos(t))
        a = m.add_line(point(0, 0), point(4, 0))
        b = m.add_line(point(4, width), point(0, width))
        return doc, a, b

    def report(self, doc, a, b, fmt='asc'):
        digest = self.save(doc, fmt)
        pair = [a.dxf.handle, b.dxf.handle]
        return mod.inspect(self.source, digest, self.selection, self.choose(digest, [pair]))

    def test_units_formats_rotations_and_independent_geometry(self):
        for unit, factor in [(4, .001), (6, 1), (2, .3048)]:
            for fmt in ['asc', 'bin']:
                for angle in [0, 37, 137, 271]:
                    doc, a, b = self.fixture(unit, angle)
                    report = self.report(doc, a, b, fmt)
                    row = report['records'][0]
                    self.assertAlmostEqual(row['nominalThicknessMetres'], .25*factor, delta=1e-8)
                    self.assertAlmostEqual(row['edgeLengthMetres'], 4*factor, delta=1e-8)
                    self.assertAlmostEqual(row['nominalRectangleAreaM2'], factor**2, delta=1e-8)
                    t = math.radians(angle)
                    expected = [(10-.125*math.sin(t))*factor, (20+.125*math.cos(t))*factor, 0]
                    self.assertLessEqual(math.dist(row['centerlineMetres'][0], expected), 1e-8)
                    self.assertFalse(report['intakeReady'])

    def test_edit_save_reopen_and_stale(self):
        doc, a, b = self.fixture()
        pair = [a.dxf.handle, b.dxf.handle]
        old = self.save(doc)
        chosen = self.choose(old, [pair])
        self.assertAlmostEqual(mod.inspect(self.source, old, self.selection, chosen)['records'][0]['nominalThicknessMetres'], .25)
        opened = ezdxf.readfile(self.source)
        opened.entitydb[pair[1]].dxf.start = (14, 20.4, 0)
        opened.entitydb[pair[1]].dxf.end = (10, 20.4, 0)
        new = self.save(opened)
        for digest in [old, new]:
            with self.assertRaises(ValueError):
                mod.inspect(self.source, digest, self.selection, chosen)
        result = mod.inspect(self.source, new, self.selection, self.choose(new, [pair]))['records'][0]
        self.assertAlmostEqual(result['nominalThicknessMetres'], .4, delta=1e-8)
        self.assertAlmostEqual(result['nominalRectangleAreaM2'], 1.6, delta=1e-8)

    def test_invalid_edges(self):
        for defect in ['slant', 'shift', 'coincident', 'hidden', 'nonplanar', 'zero', 'unitless']:
            with self.subTest(defect=defect):
                doc, a, b = self.fixture(0 if defect == 'unitless' else 6)
                if defect == 'slant':
                    b.dxf.start = (14, 20.3, 0)
                elif defect == 'shift':
                    b.dxf.start, b.dxf.end = (15, 20.25, 0), (11, 20.25, 0)
                elif defect == 'coincident':
                    b.dxf.start, b.dxf.end = a.dxf.end, a.dxf.start
                elif defect == 'hidden':
                    b.dxf.invisible = 1
                elif defect == 'nonplanar':
                    b.dxf.end = (10, 20.25, 1)
                elif defect == 'zero':
                    a.dxf.end = a.dxf.start
                with self.assertRaises(ValueError):
                    self.report(doc, a, b)

    def test_selection_reuse_missing_and_omissions(self):
        doc, a, b = self.fixture()
        other = doc.modelspace().add_line((0, 0), (1, 1))
        doc.blocks.new('nested')
        block = doc.modelspace().add_blockref('nested', (0, 0))
        report = self.report(doc, a, b)
        self.assertIn(other.dxf.handle, report['unselectedLineHandles'])
        self.assertIn(block.dxf.handle, [e['handle'] for e in report['omissions']])
        digest = self.save(doc)
        pair = [a.dxf.handle, b.dxf.handle]
        for pairs in [[pair, pair], [[pair[0], 'FFFF']]]:
            with self.assertRaises(ValueError):
                mod.inspect(self.source, digest, self.selection, self.choose(digest, pairs))


if __name__ == '__main__':
    unittest.main()
