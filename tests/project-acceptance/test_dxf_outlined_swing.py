"""Public synthetic leaf geometry, signed transforms and native handoff."""
import importlib.util
import math
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location(
    'paired_fixture', Path(__file__).with_name('test_dxf_jamb_room_review.py'))
fixture = importlib.util.module_from_spec(spec)
spec.loader.exec_module(fixture)


class OutlinedSwing(unittest.TestCase):
    def setUp(self):
        sample = fixture.PairedJamb('test_review_and_native_handoff')
        self.addCleanup(sample.doCleanups)
        sample.setUp()
        self.sample = sample
        self.block = b = sample.doc.blocks.get('DOUBLE')
        b.delete_all_entities()
        # Deliberately nonzero block base point, half-width 0.6, panel width 0.04.
        b.block.dxf.base_point = (2, 3, 0)
        r, d = .58, .02
        theta = math.degrees(math.acos(d/r))
        for side in (-1, 1):
            x = 2 + side*r
            start, end = (0, theta) if side < 0 else (180-theta, 180)
            b.add_arc((x, 3), r, start, end)
            ring = [(x-d, 3), (x+d, 3), (x+d, 3+r), (x-d, 3+r)]
            for i in [2, 0, 1, 3]:
                b.add_line(ring[i], ring[i-1])
        self.symbol = sample.doc.entitydb[sample.sel['symbol']]
        sample.write_source()

    def test_reflected_native_edit_save_and_ifc_volume(self):
        self.sample.test_review_and_native_handoff()

    def test_planar_transforms_with_reversed_jambs(self):
        for angle in (0, 37, 90, 180, 271):
            for xs, ys in ((1, 1), (-1, 1), (1, -1), (-1, -1)):
                with self.subTest(angle=angle, xs=xs, ys=ys):
                    self.symbol.dxf.update(dict(rotation=angle, xscale=xs*1000, yscale=ys*1000))
                    a = math.radians(angle)
                    mid = [(2+s*.6*math.cos(a), -.1+s*.6*math.sin(a)) for s in (1, -1)]
                    ids = fixture.jamb.paired_symbol(self.sample.doc, self.symbol, mid,
                                                     lambda v: (v.x/1000, v.y/1000), .001, 4)
                    self.assertEqual(len(set(ids)), 10)

    def reject(self):
        self.sample.write_source()
        with self.assertRaises(ValueError):
            self.sample.run_review()

    def test_wrong_endpoint(self):
        self.block.query('ARC')[0].dxf.end_angle -= .1
        self.reject()

    def test_duplicate_edge(self):
        a, b = self.block.query('LINE')[:2]
        b.dxf.start, b.dxf.end = a.dxf.end, a.dxf.start
        self.reject()

    def test_changed_root(self):
        self.block.query('LINE')[0].dxf.start += (.00001, 0, 0)
        self.reject()

    def test_off_axis_and_nonuniform(self):
        self.symbol.dxf.insert += (0, 1, 0)
        self.reject()
        self.symbol.dxf.insert -= (0, 1, 0)
        self.symbol.dxf.yscale = 1001
        self.reject()

    def test_stale_selection_and_duplicate_label(self):
        self.sample.sel['revision'] += 1
        with self.assertRaises(ValueError):
            self.sample.run_review()
        self.sample.sel['revision'] -= 1
        self.sample.doc.modelspace().add_text('2.50m', height=100, dxfattribs={'insert': (2000, 1000)})
        self.reject()
