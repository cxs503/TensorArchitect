"""Synthetic saved DXF and independent source-footprint task replay."""
import hashlib
import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

import ezdxf
from ezdxf.enums import TextEntityAlignment

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT/'scripts/project-acceptance/dxf-footprint-review.py'
spec = importlib.util.spec_from_file_location('packet', SCRIPT)
packet = importlib.util.module_from_spec(spec)
spec.loader.exec_module(packet)


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def sidecar(path, value):
    path.write_text(json.dumps(value, indent=2, ensure_ascii=False) + '\n', encoding='utf-8')
    return digest(path)


def public_fixture(folder, **options):
    doc = ezdxf.new('R2013', units=4)
    label_layer = doc.layers.new('ROOM_LABEL')
    if options.get('hidden_layer'):
        label_layer.off()
    block = doc.blocks.new('SYNTHETIC_ROOM')
    profile = options.get('profile', [(0,0),(6000,0),(6000,3000),(0,3000)])
    boundary = block.add_lwpolyline(profile,close=True)
    hole = block.add_lwpolyline([(4000,500),(5500,500),(5500,2500),(4000,2500)],close=True)
    label = block.add_text('合成研究室', dxfattribs={'layer':'ROOM_LABEL', 'height':150})
    label.set_placement(options.get('label_anchor',(1000,1500)),align=TextEntityAlignment.MIDDLE_CENTER)
    insert = doc.modelspace().add_blockref('SYNTHETIC_ROOM',(10000,20000,3000),
                                          dxfattribs={'rotation':90})
    if options.get('hidden_parent'):
        insert.dxf.invisible = 1
    area = insert.add_attrib('AREA',options.get('area_text','Area=150000 cm²'),
                             (8500,22500,3000), dxfattribs={'height':150})
    doc.modelspace().add_line((1000,1000,3000),(1100,1300,3000))
    doc.modelspace().add_circle((30000,40000,3000),500)
    source = folder/'synthetic-floor.dxf'
    doc.saveas(source)
    sha = digest(source)
    plane = {'sourceSHA256':sha,'unitEvidenceSHA256':None,'frameId':'synthetic-workplane',
             'source':'Synthetic survey frame, +U north and +V west.', 'reviewState':'confirmed',
             'reviewReference':'Synthetic fixture floor datum', 'originMetres':[10,20,3],
             'uAxis':[0,1,0],'vAxis':[-1,0,0]}
    plane.update(options.get('plane',{}))
    plane_path = folder/'projection.json'
    plane_sha = sidecar(plane_path, plane)
    instance = insert.dxf.handle
    selection = {'sourceSHA256':sha,'unitEvidenceSHA256':None,'projectionEvidenceSHA256':plane_sha,
                 'selectionSource':'Explicit synthetic perimeter and floor opening.',
                 'outer':[[instance,boundary.dxf.handle]],'holes':[[[instance,hole.dxf.handle]]]}
    select_path = folder/'selection.json'
    select_sha = sidecar(select_path, selection)
    review = {'sourceSHA256':sha,'selectionSHA256':select_sha,'candidateId':'ROOM-01','sourceId':'DXF-01',
              'levelId':'L02','levelElevationM':3,'levelSource':'Synthetic floor register L02 at source-world z=3.0 m.',
              'labelPath':[instance,label.dxf.handle],'areaPath':[instance,area.dxf.handle],
              'areaUnit':None,'areaUnitSource':None}
    review.update(options.get('review',{}))
    review_path = folder/'review.json'
    review_sha = sidecar(review_path,review)
    return [source, select_path, select_sha, plane_path, plane_sha, review_path, review_sha]


class FootprintReviewTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.folder = Path(self.tmp.name)

    def test_cli_real_file_and_javascript_schedule_keep_measured_area_pending(self):
        args = public_fixture(self.folder)
        cmd = [sys.executable,str(SCRIPT),str(args[0]),'--selection',str(args[1]),'--selection-sha256',args[2],
               '--projection',str(args[3]),'--projection-sha256',args[4],'--review',str(args[5]),
               '--review-sha256',args[6]]
        result = subprocess.run(cmd,capture_output=True,text=True)
        self.assertEqual(result.returncode,2,result.stderr)
        p = json.loads(result.stdout)
        self.assertEqual(p['sourceSHA256'],digest(args[0]))
        self.assertEqual(p['issues'],[])
        self.assertEqual(p['annotations']['roomLabel']['type'],'TEXT')
        self.assertEqual(p['annotations']['roomLabel']['alignment'],'MIDDLE_CENTER')
        self.assertEqual(p['annotations']['areaLabel']['type'],'ATTRIB')
        for role, uv in [('roomLabel',[1,1.5]), ('areaLabel',[2.5,1.5])]:
            for a,b in zip(p['annotations'][role]['projection']['anchorMetres']['uvMetres'], uv):
                self.assertAlmostEqual(a,b,places=9)
        f = p['taskInput']['sourceFootprint']
        self.assertEqual(f['annotationAreaM2'],15)
        self.assertEqual(f['reviewStatus'],'pending')
        self.assertEqual(f['name'],'合成研究室')
        self.assertIn('/',f['labelHandles'][0])
        self.assertEqual([e['type'] for e in p['boundary']['sourceOmissions']],['CIRCLE'])
        self.assertEqual([e['type'] for e in p['boundary']['selectionScope']['unselectedGeometry']],['LINE'])
        code = """import {runArchitecturalDesignTool} from './dist/core/architectural-design.js';
          import {readFileSync} from 'node:fs';
          console.log(JSON.stringify(runArchitecturalDesignTool('architecture.schedules',
              JSON.parse(readFileSync(0,'utf8'))).results));"""
        run = subprocess.run(['node','--input-type=module','-e',code],input=json.dumps(p['taskInput']),
                             cwd=ROOT,text=True,capture_output=True,check=True)
        measured = json.loads(run.stdout)
        self.assertEqual(measured['rooms'][0]['measuredAreaM2'],15)
        self.assertEqual(measured['rooms'][0]['perimeterM'],25)
        self.assertIsNone(measured['rooms'][0]['areaM2'])
        self.assertFalse(measured['areaEligibleForProvisionalBinding'])

    def test_explicit_manual_unit_and_area_discrepancy(self):
        params={'area_text':'150000','review':{'areaUnit':'cm2','areaUnitSource':'Synthetic annotation legend'}}
        p=packet.prepare(*public_fixture(self.folder,**params))
        self.assertEqual(p['taskInput']['sourceFootprint']['annotationAreaM2'],15)
        for text, review, code in [
            ('150000',{},'area-annotation-invalid'),
            ('150000 mm²',params['review'],'area-annotation-invalid'),
            ('15 to 19 m²',{},'area-annotation-invalid'),
            ('150000 m²',{},'area-mismatch')
        ]:
            with self.subTest(text=text):
                p=packet.prepare(*public_fixture(self.folder, area_text=text,review=review))
                self.assertIsNone(p['taskInput'])
                self.assertIn(code,[i['code'] for i in p['issues']])
                self.assertEqual(len(p['boundary']['rings']),2)

    def test_hidden_missing_off_plane_and_hole_annotations_stay_archived(self):
        for options, code in [
            ({'hidden_layer':True},'roomLabel-hidden'), ({'hidden_parent':True},'boundary-display-unresolved'),
            ({'label_anchor':(4500,1500)},'roomLabel-outside'), ({'label_anchor':(1000,1500,20)},'roomLabel-outside'),
            ({'review':{'labelPath':['FFFF']}},'roomLabel-missing'),
            ({'review':{'levelElevationM':5}},'level-elevation-mismatch'),
            ({'plane':{'reviewState':'provisional'}},'provisional-frame'),
            ({'plane':{'uAxis':[0,1,5e-10]}},'non-horizontal-plane')
        ]:
            with self.subTest(options=options):
                p=packet.prepare(*public_fixture(self.folder,**options))
                self.assertIsNone(p['taskInput'])
                self.assertIn(code,[i['code'] for i in p['issues']])

    def test_bindings_distinct_instance_and_review_hash(self):
        args = public_fixture(self.folder)
        review = json.loads(args[5].read_text())
        for field,value in [('sourceSHA256','0'*64),('selectionSHA256','0'*64),
                            ('areaPath',review['labelPath']),('levelSource','')]:
            with self.subTest(field=field):
                args[6]=sidecar(args[5],{**review,field:value})
                with self.assertRaises(ValueError):packet.prepare(*args)
        args[6]='1'*64
        with self.assertRaisesRegex(ValueError,'Review SHA256 mismatch'):packet.prepare(*args)

    def test_over_limit_ring_keeps_full_unmodified_candidate(self):
        xs = list(range(0,6001,120))
        profile = [(x,0) for x in xs] + [(x,3000) for x in reversed(xs)]
        p = packet.prepare(*public_fixture(self.folder,profile=profile))
        self.assertEqual(len(p['boundary']['profile']),102)
        self.assertEqual(p['boundary']['netAreaM2'],15)
        self.assertIsNone(p['taskInput'])
        self.assertIn('ring-limit',[i['code'] for i in p['issues']])

    def test_retained_public_fixture_replays_from_original_bytes_and_all_sidecars(self):
        root = ROOT/'docs/work-packages/WP-007/footprint-review-20261210'
        selection, projection, review = (root/(name+'.json') for name in ('selection','projection','review'))
        p = packet.prepare(root/'synthetic-floor.dxf',selection,digest(selection),projection,
                           digest(projection),review,digest(review))
        retained = json.loads((root/'packet.json').read_text(encoding='utf-8'))
        self.assertEqual(json.loads(json.dumps(p)),retained)


if __name__ == '__main__':
    unittest.main()
