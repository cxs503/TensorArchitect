import hashlib
import importlib.util
from pathlib import Path
import tempfile
import unittest
import unittest.mock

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

    def test_selected_solid_hatch_diagnostics_do_not_meter(self):
        d = ezdxf.readfile(self.path)
        d.layers.new('FILL')
        m = d.modelspace()
        a = m.add_hatch(dxfattribs={'layer': 'FILL'})
        a.paths.add_polyline_path([(0,0),(4000,0),(3000,1000),(0,1000)],
                                  is_closed=True, flags=1)
        b = m.add_hatch(dxfattribs={'layer': 'FILL'})
        ep = b.paths.add_edge_path(flags=1)
        points = [(4000,0),(4000,1000),(3000,1000)]
        for x,y in zip(points,points[1:]+points[:1]):
            ep.add_line(x,y)
        c = m.add_hatch()
        c.paths.add_polyline_path([(0,0,1),(1000,0,0),(1000,1000,0)],is_closed=True)
        handles = [e.dxf.handle for e in (a,b,c)]
        p = self.path.with_name('fills.dxf')
        d.saveas(p)
        pin = self.digest(p)
        def run(path, digest, hs):
            return gate.review(path,digest,[self.label],[self.inner,self.ret],
                               coverage_sources={'wall':[self.ref]}, hatch_handles=hs)
        baseline = run(p,pin,None)
        first = run(p,pin,handles)
        rec = first['hatchWitnesses']
        self.assertEqual(rec['sourceSHA256'],pin)
        self.assertEqual(rec['units'],'m')
        self.assertEqual(rec['state'],'unresolved')
        aa,bb,cc = rec['records']
        self.assertEqual([aa['state'],bb['state'],cc['state']],
                         ['candidate-only','candidate-only','unresolved'])
        self.assertEqual(aa['layer'],'FILL')
        self.assertEqual(aa['loops'][0]['pathTypeFlags'],3)
        self.assertEqual(bb['loops'][0]['pathTypeFlags'],1)
        self.assertEqual(aa['loops'][0]['sourceBoundaryHandles'],[])
        self.assertAlmostEqual(aa['loops'][0]['loopAreaM2'],3.5)
        self.assertAlmostEqual(bb['loops'][0]['loopAreaM2'],.5)
        self.assertNotIn('verticesM',cc['loops'][0])
        for key in ('rings','profileDifference','edgeCoverage','texts','excluded'):
            self.assertEqual(first[key],baseline[key])
        self.assertTrue(set(handles).isdisjoint(first['rings']))
        self.assertTrue(first['texts'][self.label]['questionMark'])
        self.assertFalse(first['quantityEligible'])
        self.assertFalse(rec['quantityEligible'])
        with self.assertRaises(ValueError):
            run(p,pin,[handles[0],handles[0]])
        d = ezdxf.readfile(p)
        d.modelspace().delete_entity(d.entitydb[handles[1]])
        q = self.path.with_name('missing-fill.dxf')
        d.saveas(q)
        with self.assertRaises(ValueError):
            run(q,pin,handles)
        after = run(q,self.digest(q),handles)
        self.assertEqual(after['hatchWitnesses']['records'][0],aa)
        self.assertEqual(after['hatchWitnesses']['records'][1]['state'],'unresolved')
        self.assertIn('missing',after['hatchWitnesses']['records'][1]['reason'])
        for key in ('rings','profileDifference','edgeCoverage','texts'):
            self.assertEqual(after[key],first[key])
        self.assertFalse(after['quantityEligible'])
        self.assertEqual(self.digest(p),pin)
        wrong = run(p,pin,[self.inner])
        self.assertEqual(wrong['hatchWitnesses']['records'][0]['state'],'unresolved')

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


    def test_binary_xdata_crlf_preserves_native_receipt_and_byte_pin(self):
        doc = ezdxf.readfile(self.path)
        payload = b'\x00\xff\x0d\x0a'
        doc.entitydb[self.label].set_xdata('REVIEW', [(1000,'candidate'),(1004,payload)])
        saved = self.path.with_name('binary-xdata.dxf')
        doc.saveas(saved)
        lf_bytes = saved.read_bytes().replace(b'\r\n', b'\n')
        lf = self.path.with_name('binary-lf.dxf')
        crlf = self.path.with_name('binary-crlf.dxf')
        lf.write_bytes(lf_bytes)
        crlf_bytes = lf_bytes.replace(b'\n', b'\r\n')
        crlf.write_bytes(crlf_bytes)
        lf_pin, crlf_pin = self.digest(lf), self.digest(crlf)
        self.assertNotEqual(lf_pin, crlf_pin)
        def run(path, pin):
            return gate.review(path,pin,[self.label],[self.inner,self.ret],self.ref,
                               [self.return_line,self.column,self.center,self.skew],
                               coverage_sources={'wall':[self.ref],'frame':[self.return_line]})
        a, b = run(lf,lf_pin), run(crlf,crlf_pin)
        self.assertEqual(a.pop('sourceSHA256'),lf_pin)
        self.assertEqual(b.pop('sourceSHA256'),crlf_pin)
        self.assertEqual(a,b)
        self.assertTrue(b['texts'][self.label]['questionMark'])
        self.assertIn('REVIEW',b['texts'][self.label]['metadata']['xdataAppIds'])
        self.assertAlmostEqual(b['rings'][self.inner]['areaM2'],12)
        self.assertAlmostEqual(b['profileDifference']['areaDeltaM2'],.4)
        self.assertAlmostEqual(b['offsets'][self.return_line]['signedOffsetM'],.1)
        self.assertFalse(b['quantityEligible'])
        self.assertFalse(b['engineeringApproved'])
        self.assertEqual(ezdxf.readfile(crlf).entitydb[self.label].get_xdata('REVIEW')[1].value,payload)
        with self.assertRaisesRegex(ValueError,'source pin or size mismatch'):
            run(crlf,lf_pin)
        with self.assertRaisesRegex(ValueError,'source pin or size mismatch'):
            run(lf,crlf_pin)
        doc.units = 0
        unknown = self.path.with_name('binary-unknown-units.dxf')
        doc.saveas(unknown)
        unknown.write_bytes(unknown.read_bytes().replace(b'\r\n',b'\n').replace(b'\n',b'\r\n'))
        with self.assertRaisesRegex(ValueError,'explicit mm/cm/m required'):
            run(unknown,self.digest(unknown))
        self.assertEqual(lf.read_bytes(),lf_bytes)
        self.assertEqual(crlf.read_bytes(),crlf_bytes)
        self.assertEqual(self.digest(self.path),self.pin)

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

    def test_geometric_difference_native_equal_area_revision(self):
        d = ezdxf.readfile(self.path)
        d.entitydb[self.ret].set_points([(500,0),(4500,0),(4500,3000),(500,3000)])
        base = self.path.with_name('shifted-base.dxf')
        d.saveas(base)
        pin = self.digest(base)
        old = self.run_review(base,pin)
        a = old['profileDifference']['geometricDifference']
        self.assertAlmostEqual(old['profileDifference']['areaDeltaM2'],0)
        for key, value in [('commonAreaM2',10.5),('innerOnlyAreaM2',1.5),
                           ('returnOnlyAreaM2',1.5),('symmetricDifferenceM2',3)]:
            self.assertAlmostEqual(a[key],value)
        d = ezdxf.readfile(base)
        d.entitydb[self.ret].set_points([(1000,0),(5000,0),(5000,3000),(1000,3000)])
        rev = self.path.with_name('shifted-revision.dxf')
        d.saveas(rev)
        with self.assertRaises(ValueError):
            self.run_review(rev,pin)
        new = self.run_review(rev,self.digest(rev))
        b = new['profileDifference']['geometricDifference']
        self.assertAlmostEqual(new['profileDifference']['areaDeltaM2'],0)
        for key, value in [('commonAreaM2',9),('innerOnlyAreaM2',3),
                           ('returnOnlyAreaM2',3),('symmetricDifferenceM2',6)]:
            self.assertAlmostEqual(b[key],value)
        self.assertEqual(old['rings'][self.inner],new['rings'][self.inner])
        self.assertEqual(old['texts'],new['texts'])
        self.assertEqual(self.digest(base),pin)
        self.assertEqual(self.digest(self.path),self.pin)
        self.assertFalse(b['quantityEligible'])
        self.assertFalse(new['engineeringApproved'])

    def test_geometric_difference_crossings_and_concavity(self):
        square = [(0,0),(4,0),(4,4),(0,4)]
        diamond = [(2,-1),(5,2),(2,5),(-1,2)]
        concave = [(0,0),(5,0),(5,2),(2,2),(2,5),(0,5)]
        other = [(1,1),(4,1),(4,4),(1,4)]
        for a,b,expected in [
            (square,diamond,(14,2,4)),
            (concave,other,(5,11,4)),
            (square,square[::-1],(16,0,0)),
            (square,[(4,0),(5,0),(5,4),(4,4)],(0,16,4)),
            (square,[(6,0),(7,0),(7,1),(6,1)],(0,16,1))
        ]:
            with self.subTest(expected=expected):
                out = gate.geometric_difference(a,b)
                for key,value in zip(('commonAreaM2','innerOnlyAreaM2','returnOnlyAreaM2'),expected):
                    self.assertAlmostEqual(out[key],value)
                for role in ('innerOnly','returnOnly'):
                    total = 0
                    for cell in out['cells'][role]:
                        # Independent shoelace on actual emitted vertices.
                        p = cell['verticesM']
                        area = abs(sum(u[0]*v[1]-u[1]*v[0] for u,v in zip(p,p[1:]+p[:1])))/2
                        self.assertAlmostEqual(area,cell['areaM2'])
                        total += area
                    self.assertAlmostEqual(total,out[role+'AreaM2'])
                self.assertFalse(out['quantityEligible'])

    def test_insert_coverage_replay_and_revision(self):
        d = ezdxf.readfile(self.path)
        block = d.blocks.new('PUBLIC_TEST'); block.units = 4
        child = block.add_line((0,0),(1000,0))
        ins = d.modelspace().add_blockref(block.name,(1000,0))
        direct = d.modelspace().add_line((0,0),(1500,0))
        base = self.path.with_name('insert-coverage.dxf'); d.saveas(base)
        pin = self.digest(base)
        selected = [('frame',ins.dxf.handle,child.dxf.handle,'0')]
        def run(file,digest,selection=selected):
            return gate.review(file,digest,[self.label],[self.inner,self.ret],
                               coverage_sources={'wall':[direct.dxf.handle]},
                               insert_coverage=selection,level='L',frame='F')
        reader = ROOT/'scripts/project-acceptance/review-native-insert-witnesses.py'
        self.assertTrue(reader.is_file(), 'combined validation requires the merged native INSERT reader')
        # Keep the missing-dependency negative without allowing the positive replay to be skipped.
        original_is_file = Path.is_file
        with unittest.mock.patch.object(Path, 'is_file',
                                        lambda path: False if path == reader else original_is_file(path)):
            with self.assertRaisesRegex(ValueError,'dependency unavailable'):
                run(base,pin)
        old = run(base,pin)
        a = old['edgeCoverage']['profiles'][self.inner]
        self.assertAlmostEqual(a['coveredM'],2.)
        self.assertAlmostEqual(a['uncoveredM'],12.)
        self.assertAlmostEqual(a['edges'][0]['byEvidence']['wallColumn']['coveredM'],1.5)
        self.assertAlmostEqual(a['edges'][0]['byEvidence']['openingFrame']['coveredM'],1.)
        self.assertEqual(a['rolePartitionLengthsM'], {'wallColumnOnly':1.,'openingFrameOnly':.5,'both':.5,'neither':12.})
        self.assertEqual(a['edges'][0]['rolePartition']['both']['intervalsM'], [[1.,1.5]])
        self.assertEqual(a['edges'][0]['rolePartition']['openingFrameOnly']['intervalsM'], [[1.5,2.]])
        self.assertTrue(any(w.get('handlePath')==[ins.dxf.handle,child.dxf.handle]
                            for w in a['edges'][0]['witnesses']))
        self.assertEqual(old['edgeCoverage']['insertWitnesses']['offsetM'],[0.,0.])
        edit = ezdxf.readfile(base); edit.entitydb[ins.dxf.handle].dxf.xscale=1.5
        rev = self.path.with_name('insert-coverage-revision.dxf'); edit.saveas(rev)
        new = run(rev,self.digest(rev))
        b = new['edgeCoverage']['profiles'][self.inner]
        self.assertAlmostEqual(b['coveredM'],2.5)
        self.assertAlmostEqual(b['uncoveredM'],11.5)
        self.assertEqual(b['rolePartitionLengthsM'], {'wallColumnOnly':1.,'openingFrameOnly':1.,'both':.5,'neither':11.5})
        self.assertEqual(b['edges'][0]['rolePartition']['openingFrameOnly']['intervalsM'], [[1.5,2.5]])
        self.assertEqual(a['edges'][1:],b['edges'][1:])
        self.assertEqual(old['texts'],new['texts'])
        self.assertEqual(old['profileDifference'],new['profileDifference'])
        self.assertEqual(self.digest(base),pin)
        self.assertFalse(new['quantityEligible'])
        for file,digest,selection in [(rev,pin,selected),(base,pin,selected*2),
                (base,pin,[('unknown',ins.dxf.handle,child.dxf.handle,'0')])]:
            with self.assertRaises(ValueError):
                run(file,digest,selection)
        missing = run(base,pin,[('frame',ins.dxf.handle,'MISSING','0')])['edgeCoverage']
        self.assertEqual(missing['state'],'unresolved')
        self.assertAlmostEqual(missing['profiles'][self.inner]['coveredM'],1.5)
        edit.blocks['PUBLIC_TEST'].add_arc((0,0),100,0,90)
        partial = self.path.with_name('insert-coverage-partial.dxf'); edit.saveas(partial)
        unresolved = run(partial,self.digest(partial))['edgeCoverage']
        self.assertEqual(unresolved['state'],'unresolved')
        self.assertAlmostEqual(unresolved['profiles'][self.inner]['coveredM'],1.5)
        self.assertTrue(unresolved['insertWitnesses']['selections'][0]['parentExcluded'])
        self.assertFalse(unresolved['insertWitnesses']['quantityEligible'])


    def test_rotated_reflected_insert_units_and_isolated_edit(self):
        import math
        from shapely.geometry import Polygon
        # Independent synthetic geometry, no inference from text annotations.
        for code, scale in ((4,.001),(5,.01),(6,1.)):
            for mirror in (1,-1):
                with self.subTest(unit=code, mirror=mirror):
                    angle = 37.
                    c, s = math.cos(math.radians(angle)), math.sin(math.radians(angle))
                    def world(x,y): return (125.+c*x-s*y,-83.+s*x+c*y)
                    def raw(x,y): return (x/scale,y/scale)
                    def coord(x,y): return raw(*world(x,y))
                    doc = ezdxf.new('R2013')
                    doc.units = code
                    m = doc.modelspace()
                    label = m.add_text('Synthetic ? 999 m2', dxfattribs={'insert':coord(1,1)}).dxf.handle
                    adjacent = m.add_text('Adjacent', dxfattribs={'insert':coord(4,1)}).dxf.handle
                    inner = m.add_lwpolyline([coord(*v) for v in ((0,0),(3,0),(3,2),(0,2))],close=True).dxf.handle
                    ret = m.add_lwpolyline([coord(*v) for v in ((0,-.08),(3,-.08),(3,2),(0,2))],close=True).dxf.handle
                    wall = m.add_line(coord(0,0),coord(3,0)).dxf.handle
                    opening = m.add_line(coord(0,.10),coord(3,.10)).dxf.handle
                    column = m.add_line(coord(2.8,0),coord(3.3,0)).dxf.handle
                    reverse = m.add_line(coord(3,0),coord(0,0)).dxf.handle
                    block = doc.blocks.new('SYNTHETIC_FRAME',base_point=raw(.4,-.3))
                    block.units = code
                    child = block.add_line(raw(.4,-.3),raw(.4+.8/1.25,-.3)).dxf.handle
                    x0 = .7 if mirror == 1 else 1.9
                    ih = m.add_blockref(block.name,coord(x0,.18),dxfattribs={'rotation':angle,'xscale':mirror*1.25,'yscale':.8}).dxf.handle
                    sid = f'{ih}/{child}:0'
                    base = self.path.with_name(f'units-{code}-{mirror}-base.dxf')
                    revised = self.path.with_name(f'units-{code}-{mirror}-revision.dxf')
                    doc.saveas(base)
                    pin = self.digest(base)
                    def run(path, digest, ref=wall, witnesses=(sid,opening,column)):
                        return gate.review(path,digest,[label],[inner,ret],ref,witnesses,
                                           coverage_sources={'wall':[wall],'opening':[opening],'column':[column]},
                                           insert_coverage=[('frame',ih,child,'0')],level='L-SYN',frame='F-SYN')
                    before = run(base,pin)
                    edit = ezdxf.readfile(base)
                    edit.entitydb[child].dxf.end = raw(.4+1.2/1.25,-.3)
                    edit.entitydb[ih].dxf.insert = coord(x0,.26)
                    edit.saveas(revised)
                    with self.assertRaisesRegex(ValueError,'source pin or size mismatch'):
                        run(revised,pin)
                    after = run(revised,self.digest(revised))
                    for result, path, length, h in ((before,base,.8,.18),(after,revised,1.2,.26)):
                        row = result['offsets'][sid]
                        self.assertEqual(row['witnessSource']['handlePath'],[ih,child])
                        self.assertEqual(row['sourceSHA256'],self.digest(path))
                        self.assertEqual((row['units'],row['levelId'],row['frameId']),('m','L-SYN','F-SYN'))
                        self.assertFalse(row['quantityEligible'])
                        self.assertFalse(row['engineeringApproved'])
                        for got,want in zip(row['witnessM'],[world(x0,h),world(x0+mirror*length,h)]):
                            for a,b in zip(got,want):
                                self.assertAlmostEqual(a,b,places=8)
                        self.assertAlmostEqual(row['signedOffsetM'],h,places=8)
                        self.assertAlmostEqual(row['projectedOverlapM'],length,places=8)
                        opposite = run(path,self.digest(path),reverse,(sid,))['offsets'][sid]
                        self.assertAlmostEqual(opposite['signedOffsetM'],-h,places=8)
                        frame_ref = run(path,self.digest(path),sid,(opening,column))['offsets']
                        self.assertAlmostEqual(frame_ref[opening]['signedOffsetM'],mirror*(.10-h),places=8)
                        self.assertAlmostEqual(frame_ref[column]['projectedGapM'],2.8-max(x0,x0+mirror*length),places=8)
                        self.assertEqual(frame_ref[column]['state'],'unresolved')
                        # Independent polygon oracle reads native geometry, not result vertices.
                        native = ezdxf.readfile(path)
                        a,b = [Polygon([(v[0]*scale,v[1]*scale) for v in native.entitydb[q].get_points('xy')]) for q in (inner,ret)]
                        self.assertAlmostEqual(a.area,6.,places=8)
                        self.assertAlmostEqual(b.area,6.24,places=8)
                        self.assertAlmostEqual(result['profileDifference']['areaDeltaM2'],b.area-a.area,places=8)
                        self.assertAlmostEqual(result['profileDifference']['geometricDifference']['symmetricDifferenceM2'],a.symmetric_difference(b).area,places=8)
                        self.assertTrue(result['texts'][label]['questionMark'])
                        self.assertIn(adjacent,result['texts'])
                        self.assertFalse(result['quantityEligible'])
                    self.assertEqual(before['profileDifference'],after['profileDifference'])
                    self.assertEqual(before['texts'],after['texts'])
                    self.assertEqual(before['offsets'][opening],after['offsets'][opening])
                    self.assertEqual(self.digest(base),pin)

    def test_explicit_insert_offsets_and_revision(self):
        doc = ezdxf.readfile(self.path)
        block = doc.blocks.new('PUBLIC_OFFSET_TEST'); block.units = 4
        child = block.add_line((0,0),(1000,0))
        ins = doc.modelspace().add_blockref(block.name,(2000,3100),dxfattribs={'rotation':180})
        sid = f'{ins.dxf.handle}/{child.dxf.handle}:0'
        base = self.path.with_name('insert-offset.dxf'); doc.saveas(base)
        pin = self.digest(base)
        selection = [('frame',ins.dxf.handle,child.dxf.handle,'0')]
        def run(path, digest, ref=self.ref, witnesses=(sid,self.center,self.column), chosen=selection):
            return gate.review(path,digest,[self.label],[self.inner,self.ret],ref,witnesses,
                               coverage_sources={'wall':[self.ref],'column':[self.column],'opening':[self.center]},
                               insert_coverage=chosen,level='L',frame='F')
        old = run(base,pin)
        a = old['offsets'][sid]
        self.assertEqual(a['referenceSource']['handlePath'], [self.ref])
        self.assertEqual(a['referenceSource']['role'], 'wall')
        self.assertEqual(a['witnessSource']['handlePath'], [ins.dxf.handle,child.dxf.handle])
        self.assertEqual(a['witnessSource']['role'], 'frame')
        self.assertEqual((a['sourceSHA256'],a['levelId'],a['frameId'],a['units']), (pin,'L','F','m'))
        self.assertFalse(a['quantityEligible'])
        self.assertFalse(a['engineeringApproved'])
        self.assertAlmostEqual(a['signedOffsetM'],.1)
        self.assertAlmostEqual(a['projectedOverlapM'],1.)
        self.assertAlmostEqual(a['projectedGapM'],0.)
        # Independent native virtual-entity WCS replay and directed normal projection.
        saved = ezdxf.readfile(base)
        seg, = saved.entitydb[ins.dxf.handle].virtual_entities()
        expected = [tuple(v)[:2] for v in (seg.dxf.start*.001,seg.dxf.end*.001)]
        for actual, point in zip(a['witnessM'], expected):
            for x,y in zip(actual,point): self.assertAlmostEqual(x,y,places=9)
        self.assertAlmostEqual(a['signedOffsetM'],sum(p[1]-3 for p in expected)/2)
        reverse = run(base,pin,sid,(self.ref,self.center,self.column))['offsets']
        self.assertAlmostEqual(reverse[self.ref]['signedOffsetM'],.1)
        self.assertAlmostEqual(reverse[self.center]['signedOffsetM'],.05)
        self.assertAlmostEqual(reverse[self.column]['projectedGapM'],.2)
        self.assertEqual(reverse[self.column]['state'],'unresolved')
        self.assertEqual(reverse[self.center]['witnessSource']['role'],'opening')
        self.assertTrue(old['texts'][self.label]['questionMark'])
        self.assertIn(self.other,old['texts'])
        saved.entitydb[ins.dxf.handle].dxf.insert=(2000,3200,0)
        revised = self.path.with_name('insert-offset-revision.dxf'); saved.saveas(revised)
        with self.assertRaisesRegex(ValueError,'source pin or size mismatch'):
            run(revised,pin)
        new = run(revised,self.digest(revised))
        self.assertAlmostEqual(new['offsets'][sid]['signedOffsetM'],.2)
        self.assertEqual(old['offsets'][self.center],new['offsets'][self.center])
        self.assertEqual(old['profileDifference'],new['profileDifference'])
        self.assertEqual(old['texts'],new['texts'])
        self.assertEqual(self.digest(base),pin)
        with self.assertRaisesRegex(ValueError,'invalid selected line witnesses'):
            run(base,pin,witnesses=(sid+"1",))
        with self.assertRaisesRegex(ValueError,'invalid selected line witnesses'):
            run(base,pin,witnesses=(sid,),chosen=None)
        # A selected child of an unsupported parent yields no numeric result;
        # unrelated direct offsets, label evidence and area difference survive.
        saved.blocks[block.name].add_arc((0,0),100,0,90)
        partial = self.path.with_name('insert-offset-partial.dxf'); saved.saveas(partial)
        bad = run(partial,self.digest(partial))
        self.assertEqual(bad['offsets'][sid]['state'],'unresolved')
        for key in ('witnessM','signedOffsetM','projectedOverlapM','projectedGapM','parallel'):
            self.assertIsNone(bad['offsets'][sid][key])
        self.assertEqual(bad['offsets'][sid]['witnessSource']['state'],'unresolved')
        self.assertEqual(bad['offsets'][self.center],old['offsets'][self.center])
        self.assertEqual(bad['profileDifference'],old['profileDifference'])
        self.assertFalse(bad['quantityEligible'])
        self.assertEqual(self.digest(base),pin)


    def test_role_partition_symbol_only_touch_and_gap(self):
        d = ezdxf.readfile(self.path)
        m = d.modelspace()
        wall = m.add_line((0,0),(2000,0)).dxf.handle
        frame = m.add_line((4000,0),(2000,0)).dxf.handle
        full = m.add_line((4000,0),(0,0)).dxf.handle
        short = m.add_line((500,0),(1000,0)).dxf.handle
        p = self.path.with_name('role-partition.dxf')
        d.saveas(p)
        pin = self.digest(p)
        for sources, expected in [
            ({'frame':[full]}, (0,4,0,10)),
            ({'wall':[wall], 'opening':[frame]}, (2,2,0,10)),
            ({'wall':[short], 'frame':[frame]}, (.5,2,0,11.5)),
            ({'wall':[wall], 'frame':[full]}, (0,2,2,10))
        ]:
            with self.subTest(sources=sources):
                r = gate.review(p,pin,[self.label],[self.inner,self.ret],coverage_sources=sources)
                a = r['edgeCoverage']['profiles'][self.inner]
                keys = ('wallColumnOnly','openingFrameOnly','both','neither')
                self.assertEqual(tuple(a['rolePartitionLengthsM'][k] for k in keys),expected)
                for e in a['edges']:
                    pieces = sorted(v for k in keys for v in e['rolePartition'][k]['intervalsM'])
                    cursor = 0.
                    for lo,hi in pieces:
                        self.assertEqual(lo,cursor)
                        self.assertGreater(hi,lo)
                        cursor = hi
                    self.assertEqual(cursor,e['lengthM'])
                self.assertFalse(a['quantityEligible'])
                self.assertTrue(r['texts'][self.label]['questionMark'])
        self.assertEqual(self.digest(p),pin)

    def test_nested_instance_contexts_never_admit_symbol_or_free_text(self):
        d = ezdxf.readfile(self.path)
        leaf = d.blocks.new('PUBLIC_LEAF', base_point=(100,200)); leaf.units=4
        line = leaf.add_line((100,200),(1100,200))
        block = d.blocks.new('PUBLIC_PARENT'); block.units=4
        a = block.add_blockref('PUBLIC_LEAF',(500,300),dxfattribs={'xscale':2,'rotation':90})
        b = block.add_blockref('PUBLIC_LEAF',(500,300),dxfattribs={'xscale':2,'rotation':90})
        m = d.modelspace()
        r = m.add_blockref('PUBLIC_PARENT',(2000,1000))
        s = m.add_blockref('PUBLIC_PARENT',(12000,1000))
        text = m.add_text('9000?',dxfattribs={'insert':(2500,1300)})
        p = self.path.with_name('nested.dxf')
        q = self.path.with_name('nested-rev.dxf')
        d.saveas(p); pin=self.digest(p)
        contexts=[(r.dxf.handle,'L1','F',0,0),(s.dxf.handle,'L2','F',-10,0)]
        def run(path,digest,selected):
            return gate.review(path,digest,[self.label],[self.inner,self.ret],
                               coverage_sources={'wall':[self.ref]},nested_contexts=selected)
        baseline=run(p,pin,None)
        first=run(p,pin,contexts)
        receipt=first['nestedInsertWitnesses']
        self.assertEqual({k:v for k,v in first.items() if k!='nestedInsertWitnesses'},baseline)
        self.assertTrue(first['texts'][text.dxf.handle]['questionMark'])
        x,y=receipt['records']
        self.assertEqual([x['state'],y['state']],['candidate-only','candidate-only'])
        self.assertEqual(x['sourceSHA256'],pin)
        self.assertEqual([v['handlePath'] for v in x['segments']],
                         [[r.dxf.handle,a.dxf.handle,line.dxf.handle],[r.dxf.handle,b.dxf.handle,line.dxf.handle]])
        self.assertEqual(len(y['segments']),2)
        self.assertEqual(len(receipt['sameContextCoincidentPaths']),2)
        self.assertEqual({g['levelId'] for g in receipt['sameContextCoincidentPaths']},{'L1','L2'})
        for seg in x['segments']:
            for actual,expected in zip(seg['projectedM'],[[2.5,1.3],[2.5,3.3]]):
                for u,v in zip(actual,expected):
                    self.assertAlmostEqual(u,v)
        self.assertEqual(x['symbolEnvelopeM'],y['symbolEnvelopeM'])
        self.assertAlmostEqual(y['segments'][0]['sourceWcsM'][0][0],12.5)
        self.assertFalse(receipt['quantityEligible'])
        self.assertFalse(receipt['engineeringApproved'])
        edited=ezdxf.readfile(p); edited.entitydb[r.dxf.handle].dxf.xscale=2; edited.saveas(q)
        revised=run(q,self.digest(q),contexts)
        xx,yy=revised['nestedInsertWitnesses']['records']
        self.assertAlmostEqual(xx['symbolEnvelopeM'][0][0],3.0)
        self.assertEqual(yy['segments'],y['segments'])
        self.assertEqual(revised['edgeCoverage'],first['edgeCoverage'])
        self.assertEqual(self.digest(p),pin)
        with self.assertRaisesRegex(ValueError,'source pin'):
            run(q,pin,contexts)
        with self.assertRaisesRegex(ValueError,'duplicate'):
            run(p,pin,contexts+contexts)
        missing=run(p,pin,[('MISSING','L1','F',0,0)])['nestedInsertWitnesses']['records'][0]
        self.assertEqual(missing['state'],'unresolved')
        self.assertFalse(missing['quantityEligible'])
        edited.blocks['PUBLIC_LEAF'].add_arc((100,200),100,0,90); edited.saveas(q)
        partial=run(q,self.digest(q),contexts)['nestedInsertWitnesses']
        self.assertTrue(all(v['state']=='unresolved' and len(v['segments'])==2 and v['excluded']
                            for v in partial['records']))

if __name__=='__main__': unittest.main()
