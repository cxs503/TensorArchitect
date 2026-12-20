import hashlib
import importlib.util
from pathlib import Path
import tempfile
import unittest

import ezdxf

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location('metering', ROOT/'scripts/project-acceptance/review-native-metering.py')
gate = importlib.util.module_from_spec(spec)
spec.loader.exec_module(gate)


class NativeMetering(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.path = Path(self.tmp.name)/'base.dxf'
        d = ezdxf.new('R2018', units=4)
        m = d.modelspace()
        d.appids.new('REVIEW')
        def ring(points):
            return m.add_lwpolyline(points, close=True).dxf.handle
        t = m.add_text('999? m2', dxfattribs={'insert':(1500,1500)})
        t.set_xdata('REVIEW', [(1000,'candidate')])
        t.set_app_data('REVIEW', [(1,'candidate')])
        t.new_extension_dict().add_xrecord('WITNESS')
        self.label = t.dxf.handle
        self.other = m.add_text('adjacent', dxfattribs={'insert':(5500,1500)}).dxf.handle
        self.inner = ring([(0,0),(4000,0),(4000,3000),(0,3000)])
        self.ret = ring([(0,0),(4000,0),(4000,3100),(0,3100)])
        self.frame = ring([(-500,-500),(7000,-500),(7000,4000),(-500,4000)])
        self.bad = ring([(0,0),(4000,3000),(0,3000),(4000,0)])
        self.arc = m.add_lwpolyline([(0,0,1),(4000,0,0),(4000,3000,0)],format='xyb',close=True).dxf.handle
        def line(a,b): return m.add_line(a,b).dxf.handle
        self.ref = line((1000,3000),(2000,3000))
        self.return_line = line((2000,3100),(1000,3100))
        self.column = line((2200,3000),(2400,3000))
        self.center = line((1000,3050),(2000,3050))
        self.skew = line((1000,3000),(2000,3050))
        d.saveas(self.path)
        self.pin = self.digest(self.path)

    @staticmethod
    def digest(p): return hashlib.sha256(p.read_bytes()).hexdigest()

    def run_review(self, path=None, pin=None):
        return gate.review(path or self.path,pin or self.pin,[self.label],[self.inner,self.ret],self.ref,
                           [self.return_line,self.column,self.center,self.skew])

    def test_native_metadata_and_no_area_fit(self):
        r = self.run_review()
        t = r['texts'][self.label]
        self.assertTrue(t['questionMark'])
        self.assertEqual(t['metadata']['xdataAppIds'], ['REVIEW'])
        self.assertEqual(t['metadata']['extensionDictionaryKeys'], ['WITNESS'])
        self.assertEqual(t['metadata']['appDataKeys'], ['{REVIEW'])
        self.assertAlmostEqual(r['rings'][self.inner]['areaM2'],12)
        self.assertAlmostEqual(r['profileDifference']['areaDeltaM2'],.4)
        self.assertEqual(r['rings'][self.frame]['classification'],'multiple-texts-review')
        self.assertIn(self.other,r['rings'][self.frame]['interiorTextHandles'])
        self.assertFalse(r['quantityEligible'])
        self.assertTrue({self.bad,self.arc} <= {x['handle'] for x in r['excluded']})

    def test_offsets(self):
        o = self.run_review()['offsets']
        self.assertAlmostEqual(o[self.return_line]['signedOffsetM'],.1)
        self.assertAlmostEqual(o[self.return_line]['projectedOverlapM'],1)
        self.assertAlmostEqual(o[self.center]['signedOffsetM'],.05)
        self.assertAlmostEqual(o[self.column]['projectedGapM'],.2)
        self.assertEqual(o[self.column]['state'],'unresolved')
        self.assertIsNone(o[self.skew]['signedOffsetM'])

    def test_revision(self):
        d = ezdxf.readfile(self.path)
        d.entitydb[self.ret].set_points([(0,0),(4000,0),(4000,3200),(0,3200)])
        d.entitydb[self.return_line].dxf.start=(2000,3200,0)
        d.entitydb[self.return_line].dxf.end=(1000,3200,0)
        revised = self.path.with_name('revision.dxf')
        d.saveas(revised)
        with self.assertRaises(ValueError): self.run_review(revised,self.pin)
        old,new = self.run_review(),self.run_review(revised,self.digest(revised))
        self.assertAlmostEqual(new['profileDifference']['areaDeltaM2'],.8)
        self.assertAlmostEqual(new['offsets'][self.return_line]['signedOffsetM'],.2)
        self.assertEqual(old['rings'][self.inner],new['rings'][self.inner])
        self.assertEqual(old['texts'],new['texts'])
        self.assertEqual(self.digest(self.path),self.pin)

    def test_reject_wrong_selected_handle(self):
        with self.assertRaises(ValueError): gate.review(self.path,self.pin,[self.other],[self.inner,self.ret])
        with self.assertRaises(ValueError): gate.review(self.path,self.pin,[self.label],[self.inner,self.bad])

    def test_frame_and_hidden_witness(self):
        r = gate.review(self.path,self.pin,[self.label],[self.inner,self.frame])
        self.assertEqual(r["profileDifference"]["state"],"multiple-texts-review")
        self.assertIn(self.other,r["profileDifference"]["competingTextHandles"])
        self.assertFalse(r["quantityEligible"])
        d = ezdxf.readfile(self.path)
        d.entitydb[self.return_line].dxf.invisible = 1
        p = self.path.with_name("hidden.dxf"); d.saveas(p)
        with self.assertRaises(ValueError): self.run_review(p,self.digest(p))

    def test_reject_unknown_units(self):
        d = ezdxf.readfile(self.path); d.units=0
        p = self.path.with_name('unknown.dxf'); d.saveas(p)
        with self.assertRaises(ValueError): self.run_review(p,self.digest(p))


    def test_explicit_edge_coverage_revision(self):
        d = ezdxf.readfile(self.path)
        m = d.modelspace()
        def line(a,b): return m.add_line(a,b).dxf.handle
        w = line((-1000,0),(1500,0))
        col = line((2000,0),(1000,0))
        op = line((2500,0),(3500,0))
        frame = line((3000,0),(4500,0))
        off = line((2000,.001),(2500,.001))
        skew = line((2000,0),(2500,.001))
        touch = line((4000,0),(4000,-500))
        p = self.path.with_name('coverage.dxf')
        d.saveas(p)
        pin = self.digest(p)
        sources = {'wall':[w,off,skew,touch],'column':[col],'opening':[op],'frame':[frame]}
        def run(path, digest):
            return gate.review(path,digest,[self.label],[self.inner,self.ret],coverage_sources=sources)
        old = run(p,pin)
        a = old['edgeCoverage']['profiles'][self.inner]
        e = a['edges'][0]
        self.assertEqual(e['coveredIntervalsM'],[[0.,2.],[2.5,4.]])
        self.assertEqual(e['uncoveredIntervalsM'],[[2.,2.5]])
        self.assertEqual(e['byEvidence']['wallColumn']['coveredM'],2.)
        self.assertEqual(e['byEvidence']['openingFrame']['coveredM'],1.5)
        self.assertEqual({h['handle'] for h in e['witnesses']},{w,col,op,frame})
        # Independent endpoint-partition reference, not the production merge routine.
        bounds = [0,1,1.5,2,2.5,3,3.5,4]
        raw = [(0,1.5),(1,2),(2.5,3.5),(3,4)]
        ref = sum(b-a for a,b in zip(bounds,bounds[1:]) if any(x <= (a+b)/2 <= y for x,y in raw))
        self.assertEqual(a['coveredM'],ref)
        self.assertEqual(a['coveredM']+a['uncoveredM'],a['perimeterM'])
        self.assertFalse(old['quantityEligible'])
        d = ezdxf.readfile(p)
        d.entitydb[op].dxf.start=(2250,0,0)
        rev = self.path.with_name('coverage-revised.dxf')
        d.saveas(rev)
        with self.assertRaises(ValueError): run(rev,pin)
        new = run(rev,self.digest(rev))
        b = new['edgeCoverage']['profiles'][self.inner]
        self.assertEqual(b['coveredM'],3.75)
        self.assertEqual(b['uncoveredM'],10.25)
        self.assertEqual(a['edges'][1:],b['edges'][1:])
        self.assertEqual(old['texts'],new['texts'])
        self.assertEqual(old['profileDifference'],new['profileDifference'])
        self.assertEqual(self.digest(p),pin)

    def test_coverage_rejects_ineligible_selection(self):
        for sources in ({'wall':[self.arc]}, {'frame':[self.label]}, {'wall':['BAD']},
                        {'wall':[self.ref],'column':[self.ref]}, {'unknown':[self.ref]}, {}):
            with self.subTest(sources=sources), self.assertRaises(ValueError):
                gate.review(self.path,self.pin,[self.label],[self.inner,self.ret],coverage_sources=sources)
        with self.assertRaises(ValueError):
            gate.review(self.path,self.pin,[self.label],coverage_sources={'wall':[self.ref]})
        d = ezdxf.readfile(self.path)
        d.entitydb[self.ref].dxf.invisible = 1
        p = self.path.with_name('coverage-hidden.dxf')
        d.saveas(p)
        with self.assertRaises(ValueError):
            gate.review(p,self.digest(p),[self.label],[self.inner,self.ret],coverage_sources={'wall':[self.ref]})

if __name__=='__main__': unittest.main()
