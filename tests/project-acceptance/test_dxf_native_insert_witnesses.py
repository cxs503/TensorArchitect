import hashlib
import importlib.util
import math
from pathlib import Path
import tempfile
import unittest

import ezdxf

spec = importlib.util.spec_from_file_location('witness', Path(__file__).resolve().parents[2]/'scripts/project-acceptance/review-native-insert-witnesses.py')
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)


def pin(p):
    return hashlib.sha256(p.read_bytes()).hexdigest()


class InsertWitnessTest(unittest.TestCase):
    def test_affine_edit_and_source_identity(self):
        with tempfile.TemporaryDirectory() as tmp:
            p,q = Path(tmp)/'original.dxf',Path(tmp)/'revised.dxf'
            d = ezdxf.new('R2018'); d.units = 4
            b = d.blocks.new('SYNTH', base_point=(100,200)); b.units = 4
            l = b.add_line((100,200),(600,200))
            poly = b.add_lwpolyline([(100,200),(100,400),(600,400)])
            arc = b.add_arc((100,200),100,0,90)
            ins = d.modelspace().add_blockref('SYNTH',(3000,4000),dxfattribs={'xscale':-2,'yscale':.5,'rotation':90})
            other = d.modelspace().add_blockref('SYNTH',(7000,8000))
            d.saveas(p); old = pin(p)
            def run(file,digest):
                return mod.review(file,digest,[ins.dxf.handle,other.dxf.handle],'L','F',[10,-2])
            before = run(p,old)
            r = before['records'][0]
            self.assertEqual(r['state'],'unresolved'); self.assertEqual(len(r['segments']),3)
            self.assertEqual(r['excluded'][0]['handlePath'],[ins.dxf.handle,arc.dxf.handle])
            self.assertEqual(r['segments'][0]['handlePath'],[ins.dxf.handle,l.dxf.handle])
            # Independent affine formula: rotate (-2*x,.5*y) by 90 degrees after base subtraction.
            for actual,expected in zip(r['segments'][0]['endpointsM'],[[13,2],[13,1]]):
                self.assertLess(math.dist(actual,expected),1e-10)
            self.assertEqual(r['segments'][1]['handlePath'],[ins.dxf.handle,poly.dxf.handle])
            edited = ezdxf.readfile(p); edited.entitydb[ins.dxf.handle].dxf.xscale = -3; edited.saveas(q)
            after = run(q,pin(q)); self.assertEqual(pin(p),old)
            self.assertEqual(after['records'][1],before['records'][1])
            self.assertEqual(after['records'][0]['segments'][0]['derivedId'],r['segments'][0]['derivedId'])
            self.assertAlmostEqual(math.dist(*after['records'][0]['segments'][0]['endpointsM']),1.5)
            self.assertFalse(after['quantityEligible'])
            with self.assertRaisesRegex(ValueError,'source pin'):
                run(q,old)

    def test_unsupported_units_and_array_and_hidden(self):
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp)/'fixture.dxf'
            d = ezdxf.new('R2018'); d.units = 6
            d.layers.new('HIDDEN').off()
            b = d.blocks.new('B'); b.units = 6
            b.add_line((0,0),(1,0),dxfattribs={'layer':'HIDDEN'})
            b.add_line((0,0),(0,1))
            ins = d.modelspace().add_blockref('B',(0,0))
            arr = d.modelspace().add_blockref('B',(3,3),dxfattribs={'row_count':2,'row_spacing':1})
            d.saveas(p)
            r = mod.review(p,pin(p),[ins.dxf.handle,arr.dxf.handle],'L','F',[0,0])['records']
            self.assertEqual(len(r[0]['segments']),1); self.assertEqual(r[0]['state'],'unresolved')
            self.assertEqual(r[1]['segments'],[]); self.assertIn('array',r[1]['excluded'][0]['reason'])
            d.units = 0; d.saveas(p)
            with self.assertRaisesRegex(ValueError,'explicit mm/cm/m'):
                mod.review(p,pin(p),[ins.dxf.handle],'L','F',[0,0])


if __name__ == '__main__':
    unittest.main()
