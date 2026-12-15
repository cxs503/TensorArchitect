import hashlib
import importlib.util
import io
import json
from pathlib import Path
import tempfile
import unittest

import ezdxf
from shapely.geometry import Polygon

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location(
    'atlas',ROOT/'scripts/project-acceptance/dxf-area-conflict-atlas.py')
atlas = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(atlas)


def sha(p):
    return hashlib.sha256(p.read_bytes()).hexdigest()


class ConflictAtlas(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.base = Path(temp.name)
        self.cad, self.bim, self.spec = [self.base/k for k in ('case.dxf','model.json','plan.json')]
        self.doc = ezdxf.new('R2013',units=4)
        self.ms = self.doc.modelspace()
        self.selection = dict(revision=3,projectId='CHECK',levelId='F1',elevationM=0,
                              offsetM=[10,15],boundsM=[9,14,41,25],frameReference='test datum',
                              unitEvidenceSHA256=None,edges=[],labels=[])
        self.model = dict(id='CHECK',revision=3,units='m',levels=[dict(id='F1',elevation=0,buildingId='A')],
                          buildings=[dict(id='A',x=10,y=15)],bim=dict(authoring=dict(rooms=[])))
        self.ring=[(0,0),(5000,0),(5000,4000),(0,4000)]
        self.add(self.ms.add_lwpolyline(self.ring,close=True))

    def add(self,e):
        self.selection['edges'].append(e.dxf.handle)

    def label(self,x,y,value,scope='plan'):
        a=self.ms.add_text(value+'m',height=100).set_placement((x,y))
        b=self.ms.add_text('2',height=65).set_placement((x+360,y+60))
        self.selection['labels'].append(dict(area=a.dxf.handle,exponent=b.dxf.handle,scope=scope))
        return b

    def save(self):
        self.doc.saveas(self.cad)
        self.bim.write_text(json.dumps(self.model))
        self.selection.update(projectSHA256=sha(self.bim),sourceSHA256=sha(self.cad))
        self.spec.write_text(json.dumps(self.selection))
        self.digest=sha(self.spec)

    def run_reader(self):
        return atlas.review(self.cad,self.bim,self.spec,self.digest)

    def read(self):
        self.save()
        return self.run_reader()[0]['rows']

    def test_hole_area_and_editable_mm_receiving(self):
        self.add(self.ms.add_lwpolyline([(1000,1000),(2000,1000),(2000,3000),(1000,3000)],close=True))
        self.label(3200,2000,'18.00')
        self.save()
        report,edges=self.run_reader()
        row=report['rows'][0]
        self.assertEqual(row['status'],'outline-review')
        self.assertEqual(set(row['sourceEdges']),set(self.selection['edges']))
        self.assertFalse(any(report[k] for k in
                             ['quantityEligible','engineeringApproved','solverEligible','readyForConstruction']))
        path=self.base/'review.dxf'
        atlas.write_dxf(report,edges,path)
        doc=ezdxf.readfile(path)
        audit=doc.audit()
        self.assertFalse(audit.errors or audit.fixes)
        self.assertEqual(doc.units,4)
        rings={}
        for e in doc.modelspace():
            meta=[t.value for t in e.get_xdata('TA_AREA')]
            self.assertEqual(meta[:3],[self.digest,sha(self.cad),sha(self.bim)])
            if meta[4] in ('outer','hole'):
                self.assertTrue(e.closed)
                rings[meta[4]]=list(e.get_points('xy'))
            if meta[4]=='row':
                e.dxf.text='Edited'
        poly=Polygon(rings['outer'],[rings['hole']])
        self.assertAlmostEqual(poly.area,18000000)
        self.assertEqual(poly.bounds,(10000,15000,15000,19000))
        stream=io.StringIO()
        doc.write(stream)
        rerun=ezdxf.read(io.StringIO(stream.getvalue()))
        edited=next(e for e in rerun.modelspace().query('TEXT') if e.dxf.text=='Edited')
        self.assertEqual(edited.get_xdata('TA_AREA')[-2].value,row['areaHandle'])

    def test_competing_labels_and_independent_inset(self):
        self.label(1200,900,'20.00')
        self.label(3200,900,'20.00')
        self.label(3200,1900,'20.00','inset')
        a,b,c=self.read()
        self.assertEqual([a['status'],b['status'],c['status']],['shared-cell','shared-cell','inset'])
        self.assertEqual(a['competingLabels'],[b['areaHandle']])
        self.assertIsNone(c['anchorM'])

    def test_open_ends_are_diagnosed_never_repaired(self):
        self.selection['edges']=[]
        for a,b in zip(self.ring,self.ring[1:]+[(0,1.25)]):
            self.add(self.ms.add_line(a,b))
        self.label(2000,1000,'20.00')
        self.save()
        result,_=self.run_reader()
        self.assertEqual(result['rows'][0]['status'],'no-cell')
        self.assertIsNone(result['rows'][0]['areaM2'])
        gaps=result['endpointReview']
        self.assertEqual(gaps['automaticRepairs'],0)
        self.assertEqual(len(gaps['pairs']),1)
        self.assertAlmostEqual(gaps['pairs'][0]['gapMm'],1.25)

    def test_intersection_shared_wall_conflict_and_boundary_point(self):
        self.add(self.ms.add_line((2500,-200),(2500,4300)))
        self.label(500,500,'10.01')
        self.label(3300,600,'10.00')
        a,b=self.read()
        self.assertEqual(a['status'],'area-conflict')
        self.assertAlmostEqual(a['deltaM2'],-.01)
        self.assertEqual(b['status'],'outline-review')
        self.label(2500,900,'10.00')
        self.assertEqual(self.read()[2]['status'],'on-boundary')

    def test_real_room_offset_phase_hole_and_stale_revision(self):
        room=dict(id='R1',levelId='F1',profile=[[0,0],[5,0],[5,4],[0,4]],
                  holes=[[[1,1],[2,1],[2,3],[1,3]]])
        self.model['bim']['authoring']['rooms'].append(room)
        self.label(3000,1000,'18.00')
        self.assertEqual(self.read()[0]['status'],'model-review')
        self.label(1500,1500,'20.00')
        self.assertEqual(self.read()[1]['modelIds'],[])
        self.model['bim']['assignments']=[dict(objectId='R1',phase='demolished')]
        self.assertEqual(self.read()[0]['modelIds'],[])
        self.model['revision']+=1
        with self.assertRaisesRegex(ValueError,'Stale'):
            self.read()

    def test_same_version_html_and_escaped_data(self):
        self.label(3000,2000,'20.00')
        self.selection['frameReference']='</script><script>wrong()</script>'
        self.save()
        report,edges=self.run_reader()
        cases=[(report,edges)]
        page=atlas.render_atlas(cases)
        self.assertNotIn('</script><script>wrong()',page)
        self.assertNotIn('__BOUND_DATA__',page)
        self.assertIn(self.digest,page)
        with self.assertRaisesRegex(ValueError,'duplicate'):
            atlas.render_atlas(cases+cases)
        other={**report,'levelId':'F2','revision':report['revision']+1}
        with self.assertRaisesRegex(ValueError,'Mixed'):
            atlas.render_atlas(cases+[(other,edges)])

    def test_source_project_and_selection_bytes_locked(self):
        self.label(3100,2000,'20.00')
        self.save()
        for path in (self.cad,self.spec,self.bim):
            data=path.read_bytes()
            path.write_bytes(data+b' ')
            with self.assertRaisesRegex(ValueError,'SHA256'):
                self.run_reader()
            path.write_bytes(data)

    def test_arc_width_hidden_and_invalid_exponent(self):
        e=self.ms.add_lwpolyline([(0,0,0.2),(100,100,0)],format='xyb')
        self.add(e)
        raised=self.label(600,700,'20.00')
        with self.assertRaisesRegex(ValueError,'polyline'):
            self.read()
        e.set_points([(0,0),(100,100)])
        e.dxf.const_width=10
        with self.assertRaisesRegex(ValueError,'polyline'):
            self.read()
        e.dxf.const_width=0
        e.dxf.invisible=1
        with self.assertRaisesRegex(ValueError,'Hidden'):
            self.read()
        e.dxf.invisible=0
        raised.dxf.text='3'
        with self.assertRaisesRegex(ValueError,'exponent'):
            self.read()

    def test_unitless_requires_bound_frame_and_inset_has_no_cad_pin(self):
        self.doc.units=0
        self.label(3000,1500,'20.00','inset')
        self.save()
        with self.assertRaisesRegex(ValueError,'requires evidence'):
            self.run_reader()
        ev=dict(insunits=4,reviewState='provisional',sourceSHA256=sha(self.cad),
                unitSource='Synthetic datum',reviewReference='Synthetic unit test',
                coordinateFrame=dict(frameId='F1',offsetMetres=[10,15],rotationDegrees=0,source='synthetic'))
        path=self.base/'evidence.json'
        path.write_text(json.dumps(ev))
        self.selection['unitEvidenceSHA256']=sha(path)
        self.spec.write_text(json.dumps(self.selection))
        def read():
            return atlas.review(self.cad,self.bim,self.spec,sha(self.spec),path)
        report,edges=read()
        target=self.base/'inset.dxf'
        atlas.write_dxf(report,edges,target)
        self.assertEqual(report['unitState'],'provisional')
        roles=[e.get_xdata('TA_AREA')[4].value for e in ezdxf.readfile(target).modelspace()]
        self.assertIn('row',roles)
        self.assertNotIn('anchor',roles)
        self.selection['offsetM'][0]+=1
        self.spec.write_text(json.dumps(self.selection))
        with self.assertRaisesRegex(ValueError,'frame'):
            read()



    def dashed(self,ys=(2000,2050),xs=(-500,5500),layer='WINDOW',linetype='DASH'):
        for name in ('WALL','WINDOW','OTHER'):
            if name not in self.doc.layers:
                self.doc.layers.add(name)
        if 'DASH' not in self.doc.linetypes:
            self.doc.linetypes.add('DASH',pattern=[200,100,-100])
        self.selection['edges'].clear()
        for a,b in zip(self.ring,self.ring[1:]+self.ring[:1]):
            self.add(self.ms.add_line(a,b,dxfattribs={'layer':'WALL'}))
        lines = []
        for i,y in enumerate(ys):
            a,b=xs if i%2==0 else xs[::-1]
            e=self.ms.add_line((a,y),(b,y),dxfattribs={'layer':layer,'linetype':linetype})
            self.add(e)
            lines.append(e)
        self.label(1000,1000,'20.00')
        return lines

    def comparison(self):
        self.save()
        return self.run_reader()[0]['pairReview']

    def test_pair_against_independent_rectangle_and_xdata(self):
        lines=self.dashed()
        self.save()
        before=(sha(self.cad),sha(self.bim),sha(self.spec))
        report,edges=self.run_reader()
        main=report['rows'][0]
        self.assertEqual((main['areaM2'],main['status']),(10,'area-conflict'))
        self.assertEqual(report['counts'],{'area-conflict':1})
        self.assertEqual(report['pairReview']['appliedEdits'],0)
        self.assertFalse(report['pairReview']['eligibleForTakeoff'])
        trial,=report['pairReview']['trials']
        self.assertEqual(trial['handles'],sorted(e.dxf.handle for e in lines))
        self.assertEqual(len(trial['wallHandles']),2)
        self.assertAlmostEqual(trial['spacingMm'],50)
        self.assertEqual(trial['code'],main['code'])
        comp=trial['comparison']
        self.assertEqual((comp['areaM2'],comp['deltaM2'],trial['changeM2']),(20,0,10))
        self.assertEqual(comp['status'],'outline-review')
        self.assertFalse(set(trial['handles']) & set(comp['sourceEdges']))
        dest=self.base/'test.dxf'
        atlas.write_dxf(report,edges,dest)
        self.assertEqual(before,(sha(self.cad),sha(self.bim),sha(self.spec)))
        doc=ezdxf.readfile(dest)
        audit=doc.audit()
        self.assertFalse(audit.errors or audit.fixes)
        roles={}
        for e in doc.modelspace():
            msg=[i.value for i in e.get_xdata('TA_AREA')]
            roles.setdefault(msg[4],[]).append(e)
            if msg[4].startswith('test-'):
                self.assertEqual(msg[:3],[self.digest,sha(self.cad),sha(self.bim)])
                self.assertEqual(msg[-1],trial['id'])
        self.assertEqual(len(roles['source']),6)
        self.assertEqual(len(roles['test-line']),2)
        for role,area in (('outer',10000000),('test-outer',20000000)):
            self.assertAlmostEqual(Polygon(roles[role][0].get_points('xy')).area,area)
        self.assertIn('TEST ONLY',roles['test-row'][0].dxf.text)

    def test_endpoint_returns_are_not_crossings(self):
        self.dashed(xs=(0,5000))
        self.assertFalse(self.comparison()['trials'])

    def test_one_wall_and_duplicate_do_not_count_twice(self):
        self.dashed(xs=(500,5500))
        self.add(self.ms.add_line((5000,4000),(5000,0),dxfattribs={'layer':'WALL'}))
        self.assertFalse(self.comparison()['trials'])

    def test_explicit_line_style_required(self):
        lines=self.dashed(linetype='BYLAYER')
        self.assertFalse(self.comparison()['trials'])
        for e in lines:
            e.dxf.linetype='DASH'
            e.dxf.layer='OTHER'
        self.assertFalse(self.comparison()['trials'])

    def test_reject_skew_end_drift_and_wide_pairs(self):
        a,b=self.dashed()
        for x,y in [(5500,2051),(5495,2050),(5500,2000)]:
            b.dxf.start=(x,y)
            self.assertFalse(self.comparison()['trials'])
        b.dxf.start=(5500,2200)
        b.dxf.end=(-500,2200)
        self.assertFalse(self.comparison()['trials'])

    def test_ambiguous_triple_is_never_selected_by_area(self):
        lines=self.dashed(ys=(2000,2050,2090))
        pair=self.comparison()
        self.assertEqual(pair['ambiguousHandles'],sorted(e.dxf.handle for e in lines))
        self.assertFalse(pair['trials'])

    def test_merge_of_labels_is_disclosed_even_with_exact_area(self):
        self.dashed()
        self.label(1000,3000,'9.75')
        pair=self.comparison()
        self.assertEqual(len(pair['trials']),2)
        for trial in pair['trials']:
            self.assertEqual(trial['comparison']['status'],'shared-cell')
            self.assertEqual(len(trial['comparison']['competingLabels']),1)

    def test_lost_enclosure_remains_unresolved(self):
        self.dashed()
        self.selection['edges'].pop(2)
        trial,=self.comparison()['trials']
        self.assertEqual(trial['comparison']['status'],'no-cell')
        self.assertIsNone(trial['changeM2'])
        self.assertIsNone(trial['comparison']['outlineM'])

    def test_each_pair_is_independent_with_hole_and_no_best_fit(self):
        self.dashed(ys=(2000,2050,3000,3050))
        self.add(self.ms.add_lwpolyline([(2000,1200),(3000,1200),(3000,1700),(2000,1700)],close=True))
        # The further pair is not part of the original cell. Keep that barrier.
        trial,=self.comparison()['trials']
        self.assertEqual(trial['originalAreaM2'],9.5)
        self.assertEqual(trial['comparison']['areaM2'],14.5)
        self.assertEqual(len(trial['comparison']['outlineM']),2)

    def test_worse_fit_is_still_reported(self):
        self.dashed()
        self.doc.entitydb[self.selection['labels'][0]['area']].dxf.text='10.00m'
        trial,=self.comparison()['trials']
        self.assertEqual(trial['originalStatus'],'outline-review')
        self.assertAlmostEqual(trial['comparison']['deltaM2'],10)
        self.assertEqual(trial['comparison']['status'],'area-conflict')


if __name__ == '__main__':
    unittest.main()
