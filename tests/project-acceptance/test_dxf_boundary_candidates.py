"""Actual DXF source, independently checked geometry and rejection cases."""
import hashlib
import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

import ezdxf
from ezdxf.xclip import XClip

SCRIPT=Path(__file__).resolve().parents[2]/'scripts/project-acceptance/dxf-boundary-candidates.py'
spec=importlib.util.spec_from_file_location('boundary',SCRIPT)
boundary=importlib.util.module_from_spec(spec)
spec.loader.exec_module(boundary)


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


class BoundaryCandidates(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root=Path(self.tmp.name)

    def save(self,doc,name='source.dxf',fmt='asc'):
        path=self.root/name
        doc.saveas(path,fmt=fmt)
        return path

    def sidecar(self,name,value):
        path=self.root/name
        path.write_text(json.dumps(value),encoding='utf-8')
        return path,sha(path)

    def plane(self,source,unit_sha=None):
        return {'sourceSHA256':sha(source),'unitEvidenceSHA256':unit_sha,'frameId':'synthetic floor plane',
                'source':'synthetic coordinates','reviewState':'confirmed','reviewReference':'synthetic review',
                'originMetres':[10,20,3],'uAxis':[1,0,0],'vAxis':[0,1,0]}

    def args(self,source,outer,holes=None,unit=None,unit_sha=None):
        plane,p_sha=self.sidecar('plane.json',self.plane(source,unit_sha))
        s={'sourceSHA256':sha(source),'unitEvidenceSHA256':unit_sha,'projectionEvidenceSHA256':p_sha,
           'selectionSource':'synthetic explicit boundary selection','outer':outer,'holes':holes or []}
        selection,s_sha=self.sidecar('selection.json',s)
        return (source,selection,s_sha,plane,p_sha,unit,unit_sha)

    def doc(self):
        doc=ezdxf.new('R2013');doc.header['$INSUNITS']=6
        return doc

    def fixture(self):
        doc=self.doc();b=doc.blocks.new('ROOM');m=doc.modelspace()
        pts=[(0,0),(5,0),(5,2),(2,2),(2,4),(0,4)]
        # Split boundary across a reversed LINE and open LWPOLYLINE plus remaining LINEs.
        e=[b.add_line(pts[1],pts[0]),b.add_lwpolyline(pts[1:4]),
           b.add_line(pts[3],pts[4]),b.add_line(pts[4],pts[5]),b.add_line(pts[5],pts[0])]
        hole=b.add_lwpolyline([(.5,.5),(1.5,.5),(1.5,1.5),(.5,1.5)],close=True)
        inner=doc.blocks.new('GROUP');ref=inner.add_blockref('ROOM',(0,0,0));top=m.add_blockref('GROUP',(10,20,3))
        prefix=[top.dxf.handle,ref.dxf.handle]
        m.add_circle((100,100,3),1)  # unrelated omission must be retained, not silently accepted
        return doc,[prefix+[e[i].dxf.handle] for i in [3,0,4,2,1]],prefix+[hole.dxf.handle]

    def test_concave_with_hole_actual_ascii_binary_and_edge_provenance(self):
        for fmt in ('asc','bin'):
            with self.subTest(fmt=fmt):
                doc,outer,hole=self.fixture();path=self.save(doc,fmt+'.dxf',fmt);original=path.read_bytes()
                report=boundary.inspect(*self.args(path,outer,[[hole]]))
                self.assertAlmostEqual(report['netAreaM2'],13,places=8)
                self.assertAlmostEqual(report['perimeterM'],22,places=8)
                self.assertEqual(report['profile'],[(0.,0.),(5.,0.),(5.,2.),(2.,2.),(2.,4.),(0.,4.)])
                self.assertEqual(report['holes'][0],[(.5,.5),(.5,1.5),(1.5,1.5),(1.5,.5)])
                self.assertEqual(len(report['rings'][0]['edges']),6)
                self.assertEqual({tuple(x['handlePath']) for x in report['rings'][0]['edges']},{tuple(x) for x in outer})
                for ring in report['rings']:
                    for edge in ring['edges']:
                        self.assertEqual(edge['endpointDisplacementM'],[0,0])
                        for world,uv in zip(edge['sourceWorldMetres'],edge['candidateEndpoints']):
                            self.assertEqual(world,[uv[0]+10,uv[1]+20,3])
                self.assertTrue(report['sourceOmissions']);self.assertFalse(report['intakeReady']);self.assertEqual(report['reviewStatus'],'pending')
                self.assertEqual(path.read_bytes(),original)
                self.assertEqual(boundary.inspect(*self.args(path,list(reversed(outer)),[[hole]]))['profile'],report['profile'])

    def test_actual_edit_save_reopen_and_stale_evidence(self):
        doc,outer,hole=self.fixture();path=self.save(doc);original=path.read_bytes();args=self.args(path,outer,[[hole]])
        first=boundary.inspect(*args)
        edited=ezdxf.readfile(path);p=edited.blocks['ROOM'].query('LWPOLYLINE').last
        p.set_points([(.5,.5),(1.75,.5),(1.75,1.5),(.5,1.5)])
        new=self.save(edited,'edited.dxf');self.assertEqual(path.read_bytes(),original)
        with self.assertRaisesRegex(ValueError,'SHA256 mismatch'):
            boundary.inspect(new,*args[1:])
        updated=boundary.inspect(*self.args(new,outer,[[hole]]))
        self.assertNotEqual(first['sourceSHA256'],updated['sourceSHA256']);self.assertAlmostEqual(updated['netAreaM2'],12.75,places=8)
        self.assertAlmostEqual(updated['perimeterM'],22.5,places=8)

    def test_explicit_small_weld_is_recorded_and_large_gap_rejected(self):
        for gap in (5e-9,2e-8):
            doc=self.doc();m=doc.modelspace();pts=[(10,20,3),(12,20,3),(12,22,3),(10,22,3)]
            lines=[m.add_line(pts[i],pts[(i+1)%4]) for i in range(4)]
            lines[-1].dxf.end=(10+gap,20,3)
            path=self.save(doc);args=self.args(path,[[e.dxf.handle] for e in lines])
            if gap<boundary.TOL:
                r=boundary.inspect(*args);moves=[d for e in r['rings'][0]['edges'] for d in e['endpointDisplacementM']]
                self.assertGreater(max(moves),0);self.assertLessEqual(max(moves),boundary.TOL);self.assertAlmostEqual(r['netAreaM2'],4,places=8)
            else:
                with self.assertRaisesRegex(ValueError,'Open or branched'):
                    boundary.inspect(*args)

    def test_invalid_topology_or_nonplanar_rejected(self):
        for name,pts in [('cross',[(10,20,3),(12,22,3),(10,22,3),(12,20,3)]),
                         ('backtrack',[(10,20,3),(13,20,3),(12,20,3),(12,22,3),(10,22,3)]),
                         ('nonplanar',[(10,20,3),(12,20,3),(12,22,3.01),(10,22,3)])]:
            with self.subTest(name=name):
                doc=self.doc();e=doc.modelspace().add_polyline3d(pts,close=True);path=self.save(doc)
                with self.assertRaises(ValueError):boundary.inspect(*self.args(path,[[e.dxf.handle]]))
        doc=self.doc();m=doc.modelspace();a=m.add_lwpolyline([(10,20),(12,20),(12,22),(10,22)],close=True,dxfattribs={'elevation':3})
        b=m.add_line((10,20,3),(11,21,3));c=m.add_lwpolyline([(14,20),(16,20),(16,22),(14,22)],close=True,dxfattribs={'elevation':3});d=m.add_line((12,20,3),(10,20,3));path=self.save(doc)
        for other in (b,c,d):
            with self.assertRaises(ValueError):boundary.inspect(*self.args(path,[[a.dxf.handle],[other.dxf.handle]]))

    def test_holes_outside_touching_and_nested_rejected(self):
        doc=self.doc();m=doc.modelspace()
        def rect(x,y,w,h):
            return [m.add_lwpolyline([(x,y),(x+w,y),(x+w,y+h),(x,y+h)],close=True,dxfattribs={'elevation':3}).dxf.handle]
        outer=rect(10,20,6,5);outside=rect(17,21,1,1);touch=rect(10,21,1,1);a=rect(11,21,3,3);b=rect(12,22,1,1);overlap=rect(13,23,2,1);path=self.save(doc)
        for holes in ([outside],[touch],[a,b],[a,overlap]):
            with self.assertRaises(ValueError):boundary.inspect(*self.args(path,[outer],[[x] for x in holes]))

    def test_evidence_tampering_missing_and_duplicate_selection(self):
        doc,outer,hole=self.fixture();path=self.save(doc);args=self.args(path,outer,[[hole]])
        with self.assertRaisesRegex(ValueError,'Selection SHA256 mismatch'):
            boundary.inspect(args[0],args[1],'0'*64,*args[3:])
        with self.assertRaisesRegex(ValueError,'Repeated selected'):
            boundary.inspect(*self.args(path,outer+[outer[0]],[[hole]]))
        with self.assertRaisesRegex(ValueError,'absent or unsupported'):
            boundary.inspect(*self.args(path,[['FFFFFFFF']],[]))
        args=self.args(path,outer,[[hole]]);s=json.loads(args[1].read_text());s['projectionEvidenceSHA256']='0'*64
        selection,digest=self.sidecar('bad.json',s)
        with self.assertRaisesRegex(ValueError,'Selection binding mismatch'):
            boundary.inspect(path,selection,digest,*args[3:])

    def test_unitless_with_explicit_evidence_and_nonzero_cli(self):
        doc,outer,hole=self.fixture();doc.header['$INSUNITS']=0;path=self.save(doc)
        unit,unit_sha=self.sidecar('unit.json',{'sourceSHA256':sha(path),'insunits':6,'unitSource':'synthetic scale','reviewState':'provisional','reviewReference':'synthetic review','coordinateFrame':{'frameId':'local','source':'synthetic reference','offsetMetres':[0,0],'rotationDegrees':0}})
        args=self.args(path,outer,[[hole]],unit,unit_sha);r=boundary.inspect(*args)
        self.assertAlmostEqual(r['netAreaM2'],13,places=8);self.assertFalse(r['intakeReady'])
        cli=subprocess.run([sys.executable,str(SCRIPT),str(path),'--selection',str(args[1]),'--selection-sha256',args[2], '--projection',str(args[3]),'--projection-sha256',args[4],'--unit-evidence',str(unit),'--evidence-sha256',unit_sha],capture_output=True,text=True)
        self.assertEqual(cli.returncode,2,cli.stderr);self.assertFalse(json.loads(cli.stdout)['engineeringApproved'])

    def test_clipped_subtree_is_quarantined_in_both_intakes_and_disabled_clip_remains_available(self):
        doc = self.doc()
        room = doc.blocks.new('ROOM')
        outline = room.add_lwpolyline([(0,0),(5,0),(5,4),(0,4)], close=True)
        group = doc.blocks.new('GROUP')
        inner = group.add_blockref('ROOM', (0,0,0))
        clip = XClip(inner)
        clip.set_block_clipping_path([(1,1),(2,2)])
        top = doc.modelspace().add_blockref('GROUP', (10,20,0))
        plain = doc.modelspace().add_blockref('ROOM', (30,20,0))
        path = self.save(doc)
        reopened = ezdxf.readfile(path)
        read_clip = XClip(reopened.blocks['GROUP'].query('INSERT').first)
        self.assertTrue(read_clip.is_clipping_enabled)
        self.assertEqual({tuple(v) for v in read_clip.get_block_clipping_path().vertices},
                         {(1.,1.),(2.,1.),(2.,2.),(1.,2.)})
        subtree = [top.dxf.handle, inner.dxf.handle]
        hidden_path = subtree + [outline.dxf.handle]
        plain_path = [plain.dxf.handle, outline.dxf.handle]
        planar, spatial = boundary._spatial._planar.inspect, boundary._spatial.inspect
        for inspect in (planar, spatial):
            with self.subTest(inspect=inspect.__module__):
                r = inspect(path)
                self.assertFalse(r['intakeReady'])
                self.assertEqual([(row['handlePath'], row['subtreeNotInspected']) for row in r['omissions']],
                                 [(subtree, True)])
                self.assertIn('enabled', r['omissions'][0]['reason'])
                self.assertEqual([row['handlePath'] for row in r['records'] if row['type']=='LWPOLYLINE'],
                                 [plain_path])

        def args_for(source, outer):
            plane = self.plane(source)
            plane['originMetres'] = [0,0,0]
            p, p_sha = self.sidecar('xy-plane.json',plane)
            s = {'sourceSHA256':sha(source),'unitEvidenceSHA256':None,'projectionEvidenceSHA256':p_sha,
                 'selectionSource':'synthetic outer boundary selection','outer':[outer],'holes':[]}
            sidecar, digest = self.sidecar('rings.json',s)
            return source, sidecar, digest, p, p_sha

        with self.assertRaisesRegex(ValueError, 'absent or unsupported'):
            boundary.inspect(*args_for(path, hidden_path))
        self.assertEqual(boundary.inspect(*args_for(path, plain_path))['netAreaM2'],20)
        read_clip.disable_clipping()
        disabled = self.save(reopened,'disabled.dxf',fmt='bin')
        self.assertFalse(XClip(ezdxf.readfile(disabled).blocks['GROUP'].query('INSERT').first).is_clipping_enabled)
        for inspect in (planar, spatial):
            r = inspect(disabled)
            self.assertEqual(r['omissions'],[])
            self.assertIn(hidden_path,[row['handlePath'] for row in r['records']])
        self.assertEqual(boundary.inspect(*args_for(disabled, hidden_path))['netAreaM2'],20)

    def test_unresolved_filter_is_quarantined_and_unrelated_extension_dictionary_is_preserved(self):
        doc = self.doc()
        block = doc.blocks.new('PART')
        line = block.add_line((0,0),(1,0))
        m = doc.modelspace()
        malformed = m.add_blockref('PART',(0,0))
        malformed.new_extension_dict().add_dictionary('ACAD_FILTER').add_xrecord('SPATIAL')
        good = m.add_blockref('PART',(3,0))
        good.new_extension_dict().add_xrecord('USER_NOTE')
        source = self.save(doc)
        for inspect in (boundary._spatial._planar.inspect, boundary._spatial.inspect):
            report = inspect(source)
            self.assertEqual(len(report['omissions']),1)
            omitted = report['omissions'][0]
            self.assertIn('unresolved',omitted['reason'])
            self.assertTrue(omitted['subtreeNotInspected'])
            self.assertEqual(omitted['handlePath'],[malformed.dxf.handle])
            self.assertEqual([row['handlePath'] for row in report['records'] if row['type']=='LINE'],
                             [[good.dxf.handle,line.dxf.handle]])

    def test_mirrored_insert_negative_z_ocs_native_segments_and_revision(self):
        doc = self.doc()
        b = doc.blocks.new('OCS_ROOM', base_point=(1,2,0))
        # -Z OCS maps (x,y,z) to (-x,y,-z) before INSERT scaling.
        lw = b.add_lwpolyline([(-1,2),(-4,2),(-4,4)], dxfattribs={'extrusion':(0,0,-1)})
        top = b.add_line((4,4),(1,4))
        left = b.add_line((1,4),(1,2))
        m = doc.modelspace()
        first = m.add_blockref('OCS_ROOM',(10,20,3),dxfattribs={'xscale':-2,'yscale':3})
        second = m.add_blockref('OCS_ROOM',(30,20,3),dxfattribs={'xscale':2,'yscale':3})
        # Explicit native segment witnesses calculated independently of ezdxf transforms.
        def args_for(path, ref, x, scale):
            a, b, c, d = [x,0], [x+3*scale,0], [x+3*scale,6], [x,6]
            def seg(entity, index, p, q):
                return {'handlePath':[ref.dxf.handle,entity.dxf.handle], 'segmentIndex':index,
                        'interval':[0,1], 'expectedEndpointsMetres':[p,q]}
            return self.args(path,[seg(lw,0,a,b),seg(lw,1,b,c),seg(top,0,c,d),seg(left,0,d,a)])
        source = self.save(doc)
        args = args_for(source, first, 0, -2)
        r = boundary.inspect(*args)
        self.assertAlmostEqual(r['netAreaM2'],36)
        self.assertAlmostEqual(r['perimeterM'],24)
        self.assertEqual(len(r['rings'][0]['edges']),4)
        lw_edges = [e for e in r['rings'][0]['edges'] if e['handlePath'][-1]==lw.dxf.handle]
        self.assertEqual({e['segmentIndex'] for e in lw_edges},{0,1})
        for e in lw_edges:
            for world, uv in zip(e['nativeSegmentWorldMetres'],e['expectedEndpointsMetres']):
                self.assertEqual(world,[uv[0]+10,uv[1]+20,3])
        self.assertFalse(r['intakeReady']); self.assertFalse(r['engineeringApproved'])
        self.assertAlmostEqual(boundary.inspect(*args_for(source,second,20,2))['netAreaM2'],36)
        original = source.read_bytes()
        edited = ezdxf.readfile(source)
        edited.entitydb[first.dxf.handle].dxf.xscale = -1
        new = self.save(edited,'mirrored-edited.dxf',fmt='bin')
        self.assertEqual(source.read_bytes(),original)
        # Recreate the original sidecars because args_for writes the same filenames.
        args = args_for(source,first,0,-2)
        with self.assertRaisesRegex(ValueError,'SHA256 mismatch'):
            boundary.inspect(new,*args[1:])
        with self.assertRaisesRegex(ValueError,'endpoint mismatch'):
            boundary.inspect(*args_for(new,first,0,-2))
        self.assertAlmostEqual(boundary.inspect(*args_for(new,first,0,-1))['netAreaM2'],18)
        self.assertAlmostEqual(boundary.inspect(*args_for(new,second,20,2))['netAreaM2'],36)

    def test_mirrored_ocs_curves_and_other_extrusions_stay_quarantined(self):
        doc = self.doc(); m = doc.modelspace()
        curved = m.add_lwpolyline([(0,0,1),(2,0,0)],format='xyb',dxfattribs={'extrusion':(0,0,-1)})
        other = m.add_lwpolyline([(0,0),(2,0)],dxfattribs={'extrusion':(0,1,0)})
        good = m.add_line((0,0),(1,0))
        r = boundary._spatial.inspect(self.save(doc))
        omissions = {x['handlePath'][-1]:x['reason'] for x in r['omissions']}
        self.assertIn('curved',omissions[curved.dxf.handle])
        self.assertIn('extrusion',omissions[other.dxf.handle])
        self.assertEqual([x['handlePath'] for x in r['records']],[[good.dxf.handle]])

    def test_unselected_supported_hole_is_visible_separately_from_source_omissions(self):
        doc, outer, hole = self.fixture()
        path = self.save(doc)
        partial = boundary.inspect(*self.args(path,outer))
        complete_selection = boundary.inspect(*self.args(path,outer,[[hole]]))
        self.assertEqual(partial['netAreaM2'],14)
        self.assertEqual(complete_selection['netAreaM2'],13)
        self.assertEqual(partial['selectionScope']['unselectedGeometry'],
                         [{'handlePath':hole,'type':'LWPOLYLINE','effectiveLayer':'0','closedPolyline':True}])
        self.assertEqual(partial['selectionScope']['selectedGeometryCount'],len(outer))
        self.assertEqual(complete_selection['selectionScope']['unselectedGeometry'],[])
        self.assertFalse(complete_selection['selectionScope']['completeRoomBoundaryReviewed'])
        self.assertEqual([e['type'] for e in partial['sourceOmissions']],['CIRCLE'])
        self.assertEqual(partial['sourceOmissions'],complete_selection['sourceOmissions'])
        self.assertEqual((partial['insunits'],partial['effectiveInsunits'],partial['metresPerUnit']),(6,6,1.0))
        self.assertIn('source-local',partial['projectionCoordinateBasis'])


if __name__=='__main__':
    unittest.main()
