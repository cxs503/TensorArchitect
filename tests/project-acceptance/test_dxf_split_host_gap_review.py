"""Public synthetic split-host DXF fixtures, independent analytic references."""
import hashlib
import importlib.util
import json
import math
from pathlib import Path
import tempfile
import unittest

import ezdxf

spec = importlib.util.spec_from_file_location('gap', Path(__file__).resolve().parents[2]/'scripts/project-acceptance/dxf-split-host-gap-review.py')
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


class SplitHostGap(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.source, self.wall, self.gap, self.units = [Path(tmp.name)/p for p in ('source.dxf', 'wall.json', 'gap.json', 'units.json')]

    def fixture(self, factor=1, header=6, angle=0, mirror=1, reverse=False):
        doc = ezdxf.new('R2013', units=header)
        m = doc.modelspace()
        t = math.radians(angle)
        def point(x, y):
            return ((10+x*math.cos(t)-mirror*y*math.sin(t))/factor,
                    (20+x*math.sin(t)+mirror*y*math.cos(t))/factor, 0)
        def line(a, b):
            return m.add_line(point(*(b if reverse else a)), point(*(a if reverse else b))).dxf.handle
        def wall(a, b):
            return [line((a, 0), (b, 0)), line((b, .3), (a, .3))]
        return doc, [wall(0, 3), wall(4.2, 7)], [line((3, 0), (3, .3)), line((4.2, .3), (4.2, 0))], point, wall

    def write(self, path, data):
        path.write_text(json.dumps(data), encoding='utf8')
        return sha(path)

    def selections(self, pairs, jambs, extra=None):
        s = sha(self.source)
        w = self.write(self.wall, {'sourceSHA256': s, 'selectionSource': 'synthetic wall strips', 'pairs': pairs})
        g = self.write(self.gap, {'sourceSHA256': s, 'wallSelectionSHA256': w, 'selectionSource': 'synthetic end edges',
            'gaps': [{'hostWallLineHandles': pairs[:2], 'endEdgeLineHandles': jambs, 'declaredKind': 'door'}]+(extra or [])})
        return s, w, g

    def bind(self, source, unit):
        return self.write(self.units, {'sourceSHA256': source, 'insunits': unit,
            'unitSource': 'synthetic dimension reference', 'reviewState': 'provisional', 'reviewReference': 'synthetic only',
            'coordinateFrame': {'frameId': 'local', 'source': 'synthetic', 'offsetMetres': [100, -50], 'rotationDegrees': 37}})

    def inspect(self, hashes, evidence=None):
        s, w, g = hashes
        return mod.inspect(self.source, s, self.wall, w, self.gap, g, self.units if evidence else None, evidence)

    def test_analytic_rotations_mirrors_units_formats(self):
        errors = [0., 0., 0.]
        count = 0
        for unit, factor in ((4, .001), (2, .3048), (6, 1)):
            for fmt in ('asc', 'bin'):
                for angle in (0, 37, 137, 271):
                    for mirror in (-1, 1):
                        doc, pairs, jambs, point, _ = self.fixture(factor, 0 if unit != 6 else 6, angle, mirror, fmt == 'bin')
                        doc.saveas(self.source, fmt=fmt)
                        h = self.selections(pairs, jambs)
                        r = self.inspect(h, self.bind(h[0], unit) if unit != 6 else None)
                        row = r['records'][0]
                        ref = [tuple(v*factor for v in point(x, .15)) for x in (3, 4.2)]
                        # Shoelace in a translated local frame, independent of the width formula.
                        poly = [tuple(v*factor for v in point(x, y)) for x,y in ((3,0),(4.2,0),(4.2,.3),(3,.3))]
                        p = poly[0]
                        xy = [(v[0]-p[0], v[1]-p[1]) for v in poly]
                        area = abs(sum(a[0]*b[1]-a[1]*b[0] for a,b in zip(xy, xy[1:]+xy[:1])))/2
                        err = [abs(row['planWidthMetres']-1.2), abs(row['nominalPlanStripAreaM2']-area),
                               max(math.dist(a,b) for a,b in zip(row['actualCenterlineEndpointsMetres'],ref))]
                        errors = [max(a,b) for a,b in zip(errors,err)]
                        self.assertTrue(all(x <= 1e-8 for x in err))
                        self.assertFalse(row['kindVerified'])
                        self.assertFalse(r['intakeReady'])
                        self.assertFalse(r['engineeringApproved'])
                        self.assertEqual(r['effectiveInsunits'], unit)
                        count += 1
        self.assertEqual(count, 48)
        print(f'{count} independent cases, max width/area/position errors {errors}')

    def test_edit_save_reopen_and_stale(self):
        doc, pairs, jambs, point, _ = self.fixture(.001, 0)
        doc.saveas(self.source)
        old = self.selections(pairs, jambs)
        e = self.bind(old[0], 4)
        self.assertAlmostEqual(self.inspect(old,e)['records'][0]['planWidthMetres'], 1.2)
        doc = ezdxf.readfile(self.source)
        for h in pairs[1]+[jambs[1]]:
            doc.entitydb[h].translate(800,0,0)
        doc.saveas(self.source, fmt='bin')
        fresh = self.selections(pairs, jambs)
        with self.assertRaises(ValueError): self.inspect(old,e)
        with self.assertRaises(ValueError): self.inspect(fresh,e)
        new = self.bind(fresh[0],4)
        with self.assertRaises(ValueError): self.inspect((*fresh[:2],old[2]),new)
        row = self.inspect(fresh,new)['records'][0]
        self.assertAlmostEqual(row['planWidthMetres'],2,delta=1e-8)
        self.assertAlmostEqual(row['nominalPlanStripAreaM2'],.6,delta=1e-8)

    def test_reject_wrong_geometry(self):
        for defect in ('shift','thickness','overlap','wrong-end','short','hidden','nonplanar','wrong-host','reused','swapped','zero'):
            with self.subTest(defect=defect):
                doc,pairs,jambs,point,wall = self.fixture()
                m = doc.modelspace()
                if defect in ('shift','overlap'):
                    dx,dy = (0,.1) if defect == 'shift' else (-1.5,0)
                    for h in pairs[1]+[jambs[1]]: doc.entitydb[h].translate(dx,dy,0)
                elif defect == 'thickness':
                    doc.entitydb[pairs[1][1]].translate(0,.1,0)
                    doc.entitydb[jambs[1]].dxf.start = point(4.2,.4)
                elif defect == 'wrong-end':
                    jambs[1] = m.add_line(point(7,0),point(7,.3)).dxf.handle
                elif defect == 'short': doc.entitydb[jambs[0]].dxf.end = point(3,.1)
                elif defect == 'hidden': doc.entitydb[jambs[0]].dxf.invisible = 1
                elif defect == 'nonplanar': doc.entitydb[jambs[0]].translate(0,0,1)
                elif defect == 'wrong-host': pairs[1] = pairs[0]
                elif defect == 'reused': jambs[0] = pairs[0][0]
                elif defect == 'swapped': jambs.reverse()
                elif defect == 'zero': doc.entitydb[jambs[0]].dxf.end = point(3,0)
                doc.saveas(self.source)
                with self.assertRaises(ValueError): self.inspect(self.selections(pairs,jambs))

    def test_reject_selected_wall_in_gap_and_duplicate_end(self):
        doc,pairs,jambs,point,wall = self.fixture()
        pairs.append(wall(3.4,3.8))
        doc.saveas(self.source)
        with self.assertRaises(ValueError): self.inspect(self.selections(pairs,jambs))
        doc,pairs,jambs,point,wall = self.fixture()
        m = doc.modelspace()
        duplicate = [m.add_line(point(x,0),point(x,.3)).dxf.handle for x in (3,4.2)]
        doc.saveas(self.source)
        extra = {'hostWallLineHandles': pairs, 'endEdgeLineHandles': duplicate, 'declaredKind': 'window'}
        with self.assertRaises(ValueError): self.inspect(self.selections(pairs,jambs,[extra]))

    def test_swapped_host_order_is_valid(self):
        doc,pairs,jambs,_,_ = self.fixture()
        doc.saveas(self.source)
        row = self.inspect(self.selections(pairs[::-1],jambs[::-1]))['records'][0]
        self.assertAlmostEqual(row['planWidthMetres'],1.2)
        self.assertEqual(row['hostWallLineHandles'],pairs[::-1])


if __name__ == '__main__':
    unittest.main()
