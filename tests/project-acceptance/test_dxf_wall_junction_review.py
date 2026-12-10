import hashlib
import importlib.util
import json
import math
from pathlib import Path
import tempfile
import unittest

import ezdxf

spec = importlib.util.spec_from_file_location('junction', Path(__file__).resolve().parents[2] / 'scripts/project-acceptance/dxf-wall-junction-review.py')
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)


class TestWallJunction(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.source = Path(tmp.name) / 'source.dxf'
        self.selection = Path(tmp.name) / 'selection.json'

    def fixture(self, box, angle=0, unit=6, factor=1, reverse=False):
        doc = ezdxf.new('R2013', units=unit)
        m = doc.modelspace()
        t = math.radians(angle)
        def xy(x, y):
            return ((10+x*math.cos(t)-y*math.sin(t))/factor, (20+x*math.sin(t)+y*math.cos(t))/factor)
        def strip(bounds):
            x0, y0, x1, y1 = bounds
            a, b = m.add_line(xy(x0, y0), xy(x1, y0)), m.add_line(xy(x1, y1), xy(x0, y1))
            return [b.dxf.handle, a.dxf.handle] if reverse else [a.dxf.handle, b.dxf.handle]
        return doc, [strip((0, 0, 4, .4)), strip(box)]

    def save(self, doc, pairs, fmt='asc'):
        doc.saveas(self.source, fmt=fmt)
        sha = hashlib.sha256(self.source.read_bytes()).hexdigest()
        self.selection.write_text(json.dumps({'sourceSHA256': sha, 'selectionSource': 'public synthetic pairs', 'pairs': pairs}))
        return sha, hashlib.sha256(self.selection.read_bytes()).hexdigest()

    def read(self, sha, selected):
        return mod.inspect(self.source, sha, self.selection, selected)

    def test_rotations_units_and_independent_rectangle_area(self):
        for angle in [0, 37, 137, 271]:
            for unit, factor in [(4, .001), (6, 1), (2, .3048)]:
                for fmt in ['asc', 'bin']:
                    doc, pairs = self.fixture((3, -.5, 3.25, .2), angle, unit, factor, reverse=fmt=='bin')
                    report = self.read(*self.save(doc, pairs, fmt))
                    row = report['junctionPairs'][0]
                    self.assertEqual(row['relation'], 'positive-area-overlap')
                    self.assertAlmostEqual(row['nominalIntersectionAreaM2'], .25*.2, delta=1e-8)
                    self.assertFalse(report['engineeringApproved'])
                    self.assertEqual(row['firstLineHandles'], pairs[0])

    def test_contact_separation_and_containment(self):
        for box, label, expected in [((4, 0, 5, .4), 'contact-or-small-overlap-review', 0),
                                    ((4, .4, 5, .8), 'contact-or-small-overlap-review', 0),
                                    ((4.1, 0, 5, .4), 'separated', 0),
                                    ((1, .1, 2, .3), 'positive-area-overlap', .2),
                                    ((2, 0, 6, .4), 'positive-area-overlap', .8)]:
            doc, pairs = self.fixture(box, angle=37)
            result = self.read(*self.save(doc, pairs))['junctionPairs'][0]
            self.assertEqual(result['relation'], label)
            self.assertAlmostEqual(result['nominalIntersectionAreaM2'], expected, delta=1e-8)

    def test_oblique_crossing_closed_form(self):
        for angle in [30, 45, 60, 90]:
            doc, pairs = self.fixture((0, -.125, 4, .125))
            t = math.radians(angle)
            for h in pairs[1]:
                e = doc.entitydb[h]
                for key in ['start', 'end']:
                    x, y, z = e.dxf.get(key)
                    x, y = x-12, y-20
                    e.dxf.set(key, (12+x*math.cos(t)-y*math.sin(t), 20.2+x*math.sin(t)+y*math.cos(t), z))
            result = self.read(*self.save(doc, pairs))['junctionPairs'][0]
            self.assertEqual(result['relation'], 'positive-area-overlap')
            self.assertAlmostEqual(result['nominalIntersectionAreaM2'], .4*.25/math.sin(t), delta=1e-8)

    def test_edit_save_reopen_reject_stale(self):
        doc, pairs = self.fixture((3, -.5, 3.25, .2))
        old = self.save(doc, pairs)
        self.assertAlmostEqual(self.read(*old)['junctionPairs'][0]['nominalIntersectionAreaM2'], .05)
        reopened = ezdxf.readfile(self.source)
        for h in pairs[1]:
            e = reopened.entitydb[h]
            e.dxf.start = e.dxf.start + (0, 1, 0)
            e.dxf.end = e.dxf.end + (0, 1, 0)
        new = self.save(reopened, pairs)
        for args in [old, (new[0], old[1]), (old[0], new[1])]:
            with self.assertRaises(ValueError):
                self.read(*args)
        self.assertEqual(self.read(*new)['junctionPairs'][0]['relation'], 'separated')

    def test_missing_and_duplicate_selection(self):
        doc, pairs = self.fixture((3, -.5, 3.25, .2))
        for invalid in [pairs[:1], [pairs[0], pairs[0]], [pairs[0], ['FFFF', 'FFFE']]]:
            with self.assertRaises(ValueError):
                self.read(*self.save(doc, invalid))


if __name__ == '__main__':
    unittest.main()
