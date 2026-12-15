"""Synthetic DXF delivered into the actual project, with adversarial selections."""
import hashlib
import importlib.util
import io
import json
import math
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

import ezdxf
import ifcopenshell
import ifcopenshell.geom
from ifcopenshell.util import element, shape

ROOT = Path(__file__).resolve().parents[2]
SCRIPTS = ROOT/'scripts'/'project-acceptance'
spec = importlib.util.spec_from_file_location('jamb', SCRIPTS/'dxf-jamb-room-review.py')
jamb = importlib.util.module_from_spec(spec)
spec.loader.exec_module(jamb)


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


class PairedJamb(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.project = self.root/'project.json'
        self.project.write_bytes(subprocess.check_output(['node', '--input-type=module', '-e', """
import {createBimProject} from './dist/core/bim-model.js';
import {serializeBuildingProject} from './dist/core/building-io.js';
const p=createBimProject({id:'HALL',floorCount:2});p.spaces=[];
process.stdout.write(serializeBuildingProject(p));
"""], cwd=ROOT))
        self.file = self.root/'case.dxf'
        self.plan = self.root/'review.json'
        self.unit = self.root/'unit.json'
        self.doc = ezdxf.new('R2013', units=4)
        m = self.doc.modelspace()
        # Two mirrored swing leaves in block coordinates, not a door-sized rectangle.
        b = self.doc.blocks.new('DOUBLE')
        for x, a, start in [(-.6, 60, 0), (.6, 120, 120)]:
            b.add_arc((x, 0), .6, start, start+60)
            b.add_line((x, 0), (x+.6*math.cos(math.radians(a)), .6*math.sin(math.radians(a))))
        symbol = m.add_blockref('DOUBLE', (2000, -100), dxfattribs={'xscale':-1000, 'yscale':1000})
        def h(a, b):
            return m.add_line(a, b).dxf.handle
        faces = [h((0, 0), (0, 3000)), h((0, 3000), (4000, 3000)), h((4000, 3000), (4000, 0)),
                 h((0, 0), (1400, 0)), h((2600, 0), (4000, 0))]
        column = m.add_lwpolyline([(0, 0), (500, 0), (500, 500), (0, 500)], close=True)
        def text(t, x, y, size):
            return m.add_text(t, height=size, dxfattribs={'insert':(x, y)}).dxf.handle
        self.sel = dict(projectSHA256=sha(self.project), projectId='HALL', revision=1,
                        levelId='L01', elevationM=0, unitEvidenceSHA256=None,
                        frameReference='Synthetic placement on first level', offsetM=[1, 2],
                        roomId='ROOM-REVIEW', nameHandle=text('资料室', 1400, 1800, 250),
                        areaHandle=text('11.75m', 1400, 1200, 200), exponentHandle=text('2', 2150, 1300, 100),
                        faces=faces, columns=[column.dxf.handle], symbol=symbol.dxf.handle,
                        jambs=[h((1400, 0), (1400, -200)), h((2600, -200), (2600, 0))],
                        selectionReference='Hand selected wall, column and door handles')
        self.write_source()

    def write_source(self):
        self.doc.saveas(self.file)
        self.sel['sourceSHA256'] = sha(self.file)

    def run_review(self, evidence=None):
        self.plan.write_text(json.dumps(self.sel))
        return jamb.review(self.file, self.project, self.plan, sha(self.plan), evidence)

    def test_review_and_native_handoff(self):
        result = self.run_review()
        self.assertAlmostEqual(result['areaM2'], 4*3-.5*.5)
        self.assertAlmostEqual(result['doorWidthM'], 1.2)
        self.assertFalse(result['quantityEligible'])
        self.assertIn((1.5, 2.5), result['profileM'])
        out = self.root/'output'
        cmd = ['node', SCRIPTS/'dxf-jamb-room-handoff.mjs', self.file, self.project, self.plan, sha(self.plan), out]
        subprocess.run(cmd, check=True, cwd=ROOT, env={**os.environ, 'PYTHON':sys.executable}, capture_output=True)
        receipt = json.loads((out/'receipt.json').read_bytes())
        self.assertEqual(receipt['revision'], 3)
        self.assertFalse(receipt['engineeringApproved'])
        for f in receipt['files']:
            self.assertEqual(sha(out/f['name']), f['sha256'])
        d = ezdxf.readfile(out/'room-review.dxf')
        audit = d.audit()
        self.assertFalse(audit.errors or audit.fixes)
        self.assertEqual(d.header['$INSUNITS'], 4)
        def meta(e):
            return dict(t.value.split('=', 1) for t in e.get_xdata('TA_BIM'))
        edges = [e for e in d.modelspace() if meta(e)['role']=='space-boundary']
        self.assertTrue(edges and all(meta(e)['objectId']=='ROOM-REVIEW' for e in edges))
        expected = json.loads(self.project.read_bytes())['buildings'][0]['x'] + 1
        self.assertAlmostEqual(min(e.dxf.start.x for e in edges), expected*1000)
        label = next(e for e in d.modelspace().query('TEXT') if meta(e)['role']=='space-label')
        label.dxf.text = 'Edited'
        buf = io.StringIO()
        d.write(buf)
        self.assertTrue(any(e.dxf.text=='Edited' and meta(e)['objectId']=='ROOM-REVIEW'
                            for e in ezdxf.read(io.StringIO(buf.getvalue())).modelspace().query('TEXT')))
        f = ifcopenshell.open(str(out/'model-review.ifc'))
        space, = f.by_type('IfcSpace')
        ps = element.get_psets(space)
        self.assertEqual(ps['TA_InternalIdentity']['NativeId'], 'ROOM-REVIEW')
        self.assertFalse(ps['TA_SourceCandidate']['QuantityEligible'])
        sh = ifcopenshell.geom.create_shape(ifcopenshell.geom.settings(), space)
        v = shape.get_vertices(sh.geometry)
        self.assertAlmostEqual(shape.get_volume(sh.geometry)/(max(v[:,2])-min(v[:,2])), 11.75)

    def test_old_bytes_wrong_floor_and_wrong_revision(self):
        self.run_review()
        for k, v in [('projectId', 'OLD'), ('levelId','NO'), ('elevationM', 7),
                     ('revision', 8), ('sourceSHA256','0'*64), ('projectSHA256','0'*64)]:
            old = self.sel[k]
            self.sel[k] = v
            with self.subTest(k=k), self.assertRaises(ValueError):
                self.run_review()
            self.sel[k] = old
        with self.assertRaises(ValueError):
            jamb.review(self.file, self.project, self.plan, '0'*64)

    def test_no_closure_by_area_or_unrelated_door(self):
        h = self.sel['faces'].pop()
        with self.assertRaises(ValueError):
            self.run_review()
        self.sel['faces'].append(h)
        self.doc.entitydb[self.sel['symbol']].dxf.insert = (2001,-100)
        self.write_source()
        with self.assertRaisesRegex(ValueError, 'hinge'):
            self.run_review()

    def test_incorrect_annotation_or_nonraised_two(self):
        t = self.doc.entitydb[self.sel['areaHandle']]
        t.dxf.text = '11.74m'
        self.write_source()
        with self.assertRaisesRegex(ValueError, 'Area mismatch'):
            self.run_review()
        t.dxf.text = '11.75m'
        self.doc.entitydb[self.sel['exponentHandle']].dxf.insert = (2150,1200)
        self.write_source()
        with self.assertRaisesRegex(ValueError, 'exponent'):
            self.run_review()

    def test_overlap_blocked_but_other_level_independent(self):
        p = json.loads(self.project.read_bytes())
        p['spaces'] = [dict(levelId='L01',x=1,y=2,width=3,depth=4)]
        self.project.write_text(json.dumps(p))
        self.sel['projectSHA256'] = sha(self.project)
        with self.assertRaisesRegex(ValueError,'overlaps'):
            self.run_review()
        p['spaces'][0]['levelId'] = 'L02'
        self.project.write_text(json.dumps(p))
        self.sel['projectSHA256'] = sha(self.project)
        self.assertAlmostEqual(self.run_review()['areaM2'],11.75)

    def test_zero_units_require_matching_floor_frame(self):
        self.doc.header['$INSUNITS'] = 0
        self.write_source()
        with self.assertRaises(ValueError):
            self.run_review()
        ev = dict(sourceSHA256=self.sel['sourceSHA256'],insunits=4,unitSource='synthetic mm',
                  reviewState='provisional',reviewReference='fixture',coordinateFrame=dict(
                      frameId='L01',source='unit test grid',offsetMetres=[1,2],rotationDegrees=0))
        self.unit.write_text(json.dumps(ev))
        self.sel['unitEvidenceSHA256']=sha(self.unit)
        self.assertEqual(self.run_review(self.unit)['unitState'],'provisional')
        self.sel.update(levelId='L02',elevationM=3.6)
        with self.assertRaisesRegex(ValueError,'Frame'):
            self.run_review(self.unit)

    def test_second_area_on_the_same_face_quarantines_both(self):
        self.doc.modelspace().add_text('11.75m',height=200,dxfattribs={'insert':(2300,1900)})
        self.write_source()
        with self.assertRaisesRegex(ValueError,'More than one'):
            self.run_review()

    def test_missing_swing_or_duplicate_returns(self):
        symbol = self.doc.entitydb[self.sel['symbol']]
        block = symbol.block()
        block.delete_entity(next(iter(block.query('ARC'))))
        self.write_source()
        with self.assertRaisesRegex(ValueError,'symbol'):
            self.run_review()
        self.sel['jambs'][1] = self.sel['jambs'][0]
        with self.assertRaisesRegex(ValueError,'reused'):
            self.run_review()


if __name__ == '__main__':
    unittest.main()
