"""Real synthetic DXF geometry, explicit semantic review and source-binding negatives."""
import hashlib
import importlib.util
import json
import math
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

import ezdxf

SCRIPT = Path(__file__).resolve().parents[2] / 'scripts/project-acceptance/dxf-room-label-review.py'
spec = importlib.util.spec_from_file_location('labels', SCRIPT)
labels = importlib.util.module_from_spec(spec)
spec.loader.exec_module(labels)


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


class RoomLabels(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)

    def sidecar(self, name, value):
        path = self.root / name
        path.write_text(json.dumps(value), encoding='utf-8')
        return path, sha(path)

    def fixture(self, units=4, angle=0, fmt='asc', scale=1, hidden_boundary=False):
        doc = ezdxf.new('R2013'); doc.header['$INSUNITS'] = units
        doc.layers.new('HIDDEN').off()
        factor = {4: .001, 6: 1}[units]
        room = doc.blocks.new('ROOM'); group = doc.blocks.new('GROUP')
        def xy(x,y): return x/factor, y/factor
        outer = room.add_lwpolyline([xy(0,0),xy(8,0),xy(8,6),xy(0,6)],close=True,
                                    dxfattribs={'layer':'HIDDEN'} if hidden_boundary else {})
        hole = room.add_lwpolyline([xy(2,2),xy(3,2),xy(3,3),xy(2,3)],close=True)
        texts = []
        for text, x,y,z, layer in [('Office',4,3,0,'0'),('101',6,4,0,'0'),('Hole',2.5,2.5,0,'0'),
            ('Edge',0,3,0,'0'),('Outside',9,3,0,'0'),('Above',4,3,.01,'0'),('Hidden',4,4,0,'HIDDEN'),
            (' ',4,5,0,'0'),('Other',5,3,0,'0')]:
            texts.append(room.add_text(text,dxfattribs={'insert':(*xy(x,y),z/factor),'layer':layer}))
        ref = group.add_blockref('ROOM',(0,0,0),dxfattribs={'rotation':angle,'xscale':scale,'yscale':scale,'zscale':scale})
        a = ref.add_attrib('USE','Work',(0,0,0)); a.dxf.insert=(*xy(4,4),0)
        top = doc.modelspace().add_blockref('GROUP',(*xy(10,20),3/factor))
        doc.modelspace().add_circle((0,0,0),1)
        source = self.root / 'source.dxf';doc.saveas(source,fmt=fmt)
        prefix = [top.dxf.handle,ref.dxf.handle]
        return source, prefix+[outer.dxf.handle], prefix+[hole.dxf.handle], [prefix+[t.dxf.handle] for t in texts], prefix+[a.dxf.handle]

    def args(self, source, outer, hole, rows):
        base = {'sourceSHA256':sha(source),'unitEvidenceSHA256':None}
        projection,p_sha=self.sidecar('projection.json',{**base,'frameId':'floor','source':'synthetic','reviewState':'confirmed',
            'reviewReference':'synthetic review','originMetres':[10,20,3],'uAxis':[1,0,0],'vAxis':[0,1,0]})
        bind = {**base,'projectionEvidenceSHA256':p_sha}
        boundary,b_sha=self.sidecar('boundary.json',{**bind,'selectionSource':'synthetic perimeter','outer':[outer],'holes':[[hole]]})
        selected,l_sha=self.sidecar('labels.json',{**bind,'boundarySelectionSHA256':b_sha,'selectionSource':'explicit synthetic selection',
            'labels':[{'handlePath':path,'role':role,'reference':'synthetic role'} for path,role in rows]})
        return source,boundary,b_sha,projection,p_sha,selected,l_sha

    def test_actual_nested_rotated_scaled_units_ascii_binary(self):
        max_error=0
        for fmt in ('asc','bin'):
            for units in (4,6):
                for angle in (0,37,90,183):
                    for scale in (.5,2):
                        with self.subTest(fmt=fmt,units=units,angle=angle,scale=scale):
                            source,outer,hole,t,_=self.fixture(units,angle,fmt,scale)
                            original=source.read_bytes()
                            report=labels.inspect(*self.args(source,outer,hole,[(t[0],'room-name'),(t[1],'room-number')]))
                            self.assertTrue(report['selectedAnchorsAndRolesConsistent'])
                            self.assertFalse(report['intakeReady']);self.assertFalse(report['engineeringApproved'])
                            self.assertEqual(report['reviewStatus'],'pending');self.assertEqual(len(report['unselectedLabelRecords']),8)
                            self.assertEqual(len(report['sourceOmissions']),1)
                            self.assertAlmostEqual(report['boundary']['netAreaM2'],47*scale**2,places=8)
                            theta=math.radians(angle)
                            for row,(x,y),name in zip(report['labels'],[(4,3),(6,4)],['Office','101']):
                                self.assertEqual(row['sourceRecord']['text'],name)
                                expected=[10+scale*(x*math.cos(theta)-y*math.sin(theta)),20+scale*(x*math.sin(theta)+y*math.cos(theta)),3]
                                for actual,want in zip(row['sourceRecord']['anchorMetres'],expected):
                                    max_error=max(max_error,abs(actual-want));self.assertLessEqual(abs(actual-want),1e-8)
                            self.assertEqual(source.read_bytes(),original)
        print('32 nested real DXF cases / 192 world coordinate comparisons / max error M:',max_error)

    def test_hole_boundary_outside_offplane_hidden_empty_and_missing(self):
        source,outer,hole,t,_=self.fixture()
        for i,issue in [(2,'inside-hole'),(3,'boundary-contact'),(4,'outside'),(5,'off-plane'),(6,'hidden-or-unresolved-display'),(7,'empty-label')]:
            with self.subTest(issue=issue):
                report=labels.inspect(*self.args(source,outer,hole,[(t[i],'room-name')]))
                self.assertIn(issue,report['labels'][0]['issues']);self.assertFalse(report['selectedAnchorsAndRolesConsistent'])
        for path in (['ABCDEF'],outer):
            report=labels.inspect(*self.args(source,outer,hole,[(path,'room-name')]))
            self.assertIn('missing-or-unsupported-label',report['labels'][0]['issues'])

    def test_duplicate_role_and_hidden_boundary(self):
        source,outer,hole,t,_=self.fixture(hidden_boundary=True)
        report=labels.inspect(*self.args(source,outer,hole,[(t[0],'room-name'),(t[1],'room-name')]))
        self.assertEqual(report['hiddenBoundaryPaths'],[outer])
        for row in report['labels']:
            self.assertIn('multiple-selected-labels-for-role',row['issues'])
            self.assertIn('hidden-or-unresolved-boundary',row['issues'])
        with self.assertRaisesRegex(ValueError,'Duplicate selected label'):
            labels.inspect(*self.args(source,outer,hole,[(t[0],'room-name'),(t[0],'room-number')]))

    def test_attribute_preserves_explicit_tag_and_value(self):
        source,outer,hole,t,a=self.fixture()
        report=labels.inspect(*self.args(source,outer,hole,[(a,'room-use')]))
        self.assertTrue(report['selectedAnchorsAndRolesConsistent']);r=report['labels'][0]['sourceRecord']
        self.assertEqual((r['tag'],r['text']),('USE','Work'));self.assertEqual(r['anchorMetres'],[14,24,3])
        self.assertFalse(report['engineeringApproved'])

    def test_edit_save_reopen_and_stale_label_binding(self):
        source,outer,hole,t,_=self.fixture();original=source.read_bytes()
        args=self.args(source,outer,hole,[(t[0],'room-name')]);report=labels.inspect(*args)
        doc=ezdxf.readfile(source);doc.entitydb[t[0][-1]].dxf.text='Meeting';doc.entitydb[t[0][-1]].dxf.insert=(9000,3000,0)
        edited=self.root/'edited.dxf';doc.saveas(edited,fmt='bin')
        self.assertEqual(ezdxf.readfile(edited).entitydb[t[0][-1]].dxf.text,'Meeting')
        self.assertEqual(source.read_bytes(),original)
        with self.assertRaises(ValueError): labels.inspect(edited,*args[1:])
        new=labels.inspect(*self.args(edited,outer,hole,[(t[0],'room-name')]))
        self.assertNotEqual(new['sourceSHA256'],report['sourceSHA256']);self.assertEqual(new['labels'][0]['anchorStatus'],'outside')
        self.assertEqual(new['labels'][0]['sourceRecord']['text'],'Meeting')

    def test_sidecar_binding_and_cli_diagnostic(self):
        source,outer,hole,t,_=self.fixture();args=self.args(source,outer,hole,[(t[0],'room-name')])
        with self.assertRaisesRegex(ValueError,'SHA256 mismatch'):
            labels.inspect(*args[:-1],'0'*64)
        for k in ('sourceSHA256','unitEvidenceSHA256','projectionEvidenceSHA256','boundarySelectionSHA256'):
            args=self.args(source,outer,hole,[(t[0],'room-name')]);s=json.loads(args[-2].read_text());s[k]='0'*64
            path,digest=self.sidecar('bad.json',s)
            with self.assertRaisesRegex(ValueError,'binding mismatch'):
                labels.inspect(*args[:-2],path,digest)
        a=self.args(source,outer,hole,[(t[0],'room-name')])
        p=subprocess.run([sys.executable,str(SCRIPT),str(a[0]),'--boundary-selection',str(a[1]),'--boundary-sha256',a[2],
                          '--projection',str(a[3]),'--projection-sha256',a[4],'--labels',str(a[5]),'--labels-sha256',a[6]],capture_output=True,text=True)
        self.assertEqual(p.returncode,2,p.stderr);self.assertFalse(json.loads(p.stdout)['intakeReady'])


if __name__=='__main__':unittest.main()
