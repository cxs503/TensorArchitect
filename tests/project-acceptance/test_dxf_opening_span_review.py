import hashlib
import importlib.util
import json
import math
from pathlib import Path
import tempfile
import unittest

import ezdxf

spec = importlib.util.spec_from_file_location('opening_review', Path(__file__).resolve().parents[2]/'scripts/project-acceptance/dxf-opening-span-review.py')
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)


class OpeningReview(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.src, self.wall, self.opening = [Path(tmp.name)/p for p in ('source.dxf', 'wall.json', 'opening.json')]

    def fixture(self, unit=6, angle=0, reverse=False):
        doc = ezdxf.new('R2013', units=unit)
        m = doc.modelspace()
        t = math.radians(angle)
        def point(x, y):
            return (10+x*math.cos(t)-y*math.sin(t), 20+x*math.sin(t)+y*math.cos(t), 0)
        def line(a, b):
            p, q = point(*a), point(*b)
            return m.add_line(q, p) if reverse else m.add_line(p, q)
        a, b = line((0, 0), (6, 0)), line((6, .3), (0, .3))
        c, d = line((1, 0), (1, .3)), line((2.2, .3), (2.2, 0))
        return doc, [a.dxf.handle, b.dxf.handle], [c.dxf.handle, d.dxf.handle], point

    def digest(self, p):
        return hashlib.sha256(p.read_bytes()).hexdigest()

    def write(self, path, data):
        path.write_text(json.dumps(data), encoding='utf8')
        return self.digest(path)

    def selections(self, sh, pair, jambs, extra=None):
        wh = self.write(self.wall, {'sourceSHA256': sh, 'selectionSource': 'synthetic wall pair', 'pairs': [pair]})
        row = {'wallLineHandles': pair, 'jambLineHandles': jambs, 'declaredKind': 'door'}
        oh = self.write(self.opening, {'sourceSHA256': sh, 'wallSelectionSHA256': wh,
                                       'selectionSource': 'synthetic jamb pairs', 'openings': [row]+(extra or [])})
        return sh, wh, oh

    def review(self, hashes):
        sh, wh, oh = hashes
        return mod.inspect(self.src, sh, self.wall, wh, self.opening, oh)

    def test_rotations_units_formats_and_reversal(self):
        for unit, factor in [(4, .001), (6, 1), (2, .3048)]:
            for fmt in ('asc', 'bin'):
                for angle in (0, 37, 137, 271):
                    for reverse in (False, True):
                        doc, pair, jambs, point = self.fixture(unit, angle, reverse)
                        doc.saveas(self.src, fmt=fmt)
                        r = self.review(self.selections(self.digest(self.src), pair, jambs))
                        row = r['records'][0]
                        self.assertAlmostEqual(row['planWidthMetres'], 1.2*factor, delta=1e-8)
                        self.assertAlmostEqual(row['nominalPlanStripAreaM2'], .36*factor**2, delta=1e-8)
                        expected = [[v*factor for v in point(x, .15)] for x in ((2.2, 1) if reverse else (1, 2.2))]
                        for a, b in zip(row['centerlineEndpointsMetres'], expected):
                            self.assertLessEqual(math.dist(a, b), 1e-8)
                        self.assertFalse(row['kindVerified'])
                        self.assertFalse(r['intakeReady'])
                        self.assertFalse(r['engineeringApproved'])

    def test_edit_save_reopen_and_stale(self):
        doc, pair, jambs, _ = self.fixture()
        doc.saveas(self.src)
        old = self.selections(self.digest(self.src), pair, jambs)
        self.assertAlmostEqual(self.review(old)['records'][0]['planWidthMetres'], 1.2)
        read = ezdxf.readfile(self.src)
        read.entitydb[jambs[1]].dxf.start = (13, 20.3, 0)
        read.entitydb[jambs[1]].dxf.end = (13, 20, 0)
        read.saveas(self.src)
        sh = self.digest(self.src)
        for hashes in (old, (sh, old[1], old[2])):
            with self.assertRaises(ValueError):
                self.review(hashes)
        new = self.selections(sh, pair, jambs)
        with self.assertRaises(ValueError):
            self.review((new[0], new[1], old[2]))
        self.assertAlmostEqual(self.review(new)['records'][0]['planWidthMetres'], 2)

    def test_invalid_jambs(self):
        for defect in ('hidden', 'short', 'slant', 'outside', 'wall-end', 'nonplanar', 'coincident', 'wrong-host', 'reused', 'missing'):
            with self.subTest(defect=defect):
                doc, pair, jambs, _ = self.fixture()
                d = doc.entitydb[jambs[1]].dxf
                if defect == 'hidden': d.invisible = 1
                elif defect == 'short': d.start = (12.2, 20.2, 0)
                elif defect == 'slant': d.start = (12.3, 20.3, 0)
                elif defect == 'outside': d.start, d.end = (17, 20.3, 0), (17, 20, 0)
                elif defect == 'wall-end': d.start, d.end = (16, 20.3, 0), (16, 20, 0)
                elif defect == 'nonplanar': d.start = (12.2, 20.3, 1)
                elif defect == 'coincident': d.start, d.end = (11, 20.3, 0), (11, 20, 0)
                elif defect == 'reused': jambs[1] = pair[0]
                elif defect == 'missing': jambs[1] = 'FFFF'
                doc.saveas(self.src)
                hashes = self.selections(self.digest(self.src), pair, jambs)
                if defect == 'wrong-host':
                    data = json.loads(self.opening.read_text())
                    data['openings'][0]['wallLineHandles'] = ['FFFF', 'FFFE']
                    hashes = (*hashes[:2], self.write(self.opening, data))
                with self.assertRaises(ValueError): self.review(hashes)

    def test_degenerate_jamb_on_very_thin_wall(self):
        doc, pair, jambs, _ = self.fixture()
        doc.entitydb[pair[1]].dxf.start = (16, 20+1.5e-8, 0)
        doc.entitydb[pair[1]].dxf.end = (10, 20+1.5e-8, 0)
        for handle, x in zip(jambs, (11, 12.2)):
            d = doc.entitydb[handle].dxf
            d.start, d.end = (x, 20, 0), (x, 20+1.5e-8, 0)
        doc.saveas(self.src)
        self.assertAlmostEqual(self.review(self.selections(self.digest(self.src), pair, jambs))['records'][0]['planWidthMetres'], 1.2)
        for handle, x in zip(jambs, (11, 12.2)):
            d = doc.entitydb[handle].dxf
            d.start = d.end = (x, 20+7.5e-9, 0)
        doc.saveas(self.src)
        with self.assertRaises(ValueError):
            self.review(self.selections(self.digest(self.src), pair, jambs))

    def test_multiple_intervals(self):
        for x, accepted in [(3, True), (2.2, False), (2, False)]:
            doc, pair, jambs, point = self.fixture()
            m = doc.modelspace()
            extra = [m.add_line(point(s, 0), point(s, .3)).dxf.handle for s in (x, 4)]
            doc.saveas(self.src)
            h = self.selections(self.digest(self.src), pair, jambs, [{'wallLineHandles': pair[::-1], 'jambLineHandles': extra, 'declaredKind': 'window'}])
            if accepted:
                r = self.review(h)
                self.assertEqual(len(r['records']), 2)
                self.assertAlmostEqual(r['records'][1]['planWidthMetres'], 1)
            else:
                with self.assertRaises(ValueError): self.review(h)


if __name__ == '__main__':
    unittest.main()
