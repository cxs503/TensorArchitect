"""Synthetic actual DXF read/edit/reopen and independent room area checks."""
import hashlib
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
import ezdxf

SCRIPT = Path(__file__).resolve().parents[2] / 'scripts/project-acceptance/dxf-room-area-evidence.py'
spec = importlib.util.spec_from_file_location('areas', SCRIPT)
areas = importlib.util.module_from_spec(spec)
spec.loader.exec_module(areas)


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


class RoomAreas(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(); self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        doc = ezdxf.new('R2013'); doc.header['$INSUNITS'] = 4
        self.items = []
        for i, (x,z) in enumerate([(0,0),(8000,0),(0,3000),(8000,3000)]):
            block = doc.blocks.new('ROOM'+str(i))
            outer = block.add_lwpolyline([(0,0),(8000,0),(8000,6000),(0,6000)],close=True)
            hole = block.add_lwpolyline([(1000,1000),(2000,1000),(2000,2000),(1000,2000)],close=True)
            labels = [block.add_text(t,dxfattribs={'insert':p}) for t,p in [('47.00 m²',(4000,3000)),('Office'+str(i%2),(4000,4000)),(str(i%2+101),(5000,4000))]]
            top = doc.modelspace().add_blockref(block.name,(x,0,z))
            self.items.append([[top.dxf.handle,e.dxf.handle] for e in [outer,hole,*labels]])
        self.source = self.root/'source.dxf'; doc.saveas(self.source)

    def write(self,name,value):
        p = self.root/name; p.write_text(json.dumps(value),encoding='utf-8')
        return {'file':name,'sha256':sha(p)}

    def manifest(self,source=None):
        source = source or self.source
        bind = {'sourceSHA256':sha(source),'unitEvidenceSHA256':None}
        levels = []
        for i in range(2):
            fid = 'F'+str(i+1)
            projection = self.write(fid+'.json',{**bind,'frameId':fid,'source':'synthetic','reviewState':'confirmed','reviewReference':'synthetic','originMetres':[0,0,3*i],'uAxis':[1,0,0],'vAxis':[0,1,0]})
            rooms = []
            for j in range(2):
                outer,hole,area,name,number = self.items[2*i+j]
                b = self.write(fid+str(j)+'.json',{**bind,'projectionEvidenceSHA256':projection['sha256'],'selectionSource':'synthetic','outer':[outer],'holes':[[hole]]})
                rooms.append({'roomId':'R'+str(j+1),'boundary':b,'areaPath':area,'namePath':name,'numberPath':number})
            levels.append({'levelId':fid,'frameId':fid,'projection':projection,'planRegion':[-1,-1,17,7],'excludedRegions':[],'rooms':rooms})
        return {**bind,'levels':levels}

    def inspect(self,data,source=None):
        m=self.write('manifest.json',data)
        return areas.inspect(source or self.source,self.root/m['file'],m['sha256'])

    def test_four_rooms_holes_adjacent_and_repeated_names_across_floors(self):
        original=self.source.read_bytes(); r=self.inspect(self.manifest())
        self.assertEqual(r['consistentRoomCount'],4)
        for room in r['rooms']:
            self.assertEqual(room['boundary']['netAreaM2'],8*6-1)
            self.assertFalse(room['intakeReady']); self.assertFalse(room['engineeringApproved'])
        self.assertEqual(original,self.source.read_bytes())

    def test_edit_save_reopen_stale_and_recompute(self):
        old=self.manifest(); before=self.inspect(old)
        doc=ezdxf.readfile(self.source); doc.entitydb[self.items[0][0][-1]].set_points([(0,0),(8000,0),(8000,5000),(0,5000)])
        edited=self.root/'edited.dxf'; doc.saveas(edited,fmt='bin')
        self.assertEqual(len(ezdxf.readfile(edited).entitydb[self.items[0][0][-1]]),4)
        with self.assertRaises(ValueError): self.inspect(old,edited)
        after=self.inspect(self.manifest(edited),edited)
        self.assertEqual(before['rooms'][0]['boundary']['netAreaM2'],47)
        self.assertEqual(after['rooms'][0]['boundary']['netAreaM2'],39)
        self.assertIn('area:area-mismatch',after['rooms'][0]['issues'])
        self.assertEqual(after['consistentRoomCount'],3)
        print('Independent rectangle minus hole area: 47 -> 39 m2; other three unaffected')

    def test_offplane_hole_outside_duplicate_inset(self):
        d=self.manifest(); r=d['levels'][0]['rooms'][0]; r['areaPath']=self.items[2][2]
        a=self.inspect(d); self.assertIn('area:off-plane',a['rooms'][0]['issues']); self.assertIn('reused-label-instance',a['rooms'][2]['issues'])
        d=self.manifest(); d['levels'][0]['excludedRegions']=[[1,1,3,3]]
        a=self.inspect(d); self.assertIn('excluded-local-inset-contact',a['rooms'][0]['issues']); self.assertEqual(a['consistentRoomCount'],3)
        doc=ezdxf.readfile(self.source); doc.entitydb[self.items[0][2][-1]].dxf.insert=(1500,1500,0); doc.entitydb[self.items[1][3][-1]].dxf.text='Office0'
        edited=self.root/'negative.dxf'; doc.saveas(edited)
        a=self.inspect(self.manifest(edited),edited); self.assertIn('area:inside-hole',a['rooms'][0]['issues'])
        self.assertIn('duplicate-same-level-name',a['rooms'][1]['issues'])
        d=self.manifest(); d['levels'][0]['rooms'][0]['areaPath']=self.items[1][2]
        self.assertIn('area:outside',self.inspect(d)['rooms'][0]['issues'])

    def test_unclosed_room_isolated(self):
        doc=ezdxf.readfile(self.source); doc.entitydb[self.items[0][0][-1]].closed=False
        edited=self.root/'unclosed.dxf'; doc.saveas(edited)
        a=self.inspect(self.manifest(edited),edited)
        self.assertIn('boundary-rejected',a['rooms'][0]['issues']); self.assertEqual(a['consistentRoomCount'],3)
        room=a['rooms'][0]
        self.assertEqual(set(room['labels']),{'area','name','number'})
        for role, path, text in zip(('area','name','number'),self.items[0][2:],('47.00 m²','Office0','101')):
            label=room['labels'][role]
            self.assertEqual(label['handlePath'],path)
            self.assertEqual(label['sourceRecord']['text'],text)
            self.assertEqual(label['issues'],['boundary-unavailable'])
            self.assertNotIn('annotatedAreaM2',label)
        self.assertNotIn('boundary',room)
        self.assertFalse(room['intakeReady']); self.assertFalse(room['engineeringApproved'])
        old=self.manifest(edited)
        doc=ezdxf.readfile(edited); doc.entitydb[self.items[0][0][-1]].closed=True
        repaired=self.root/'repaired.dxf'; doc.saveas(repaired,fmt='bin')
        self.assertTrue(ezdxf.readfile(repaired).entitydb[self.items[0][0][-1]].closed)
        with self.assertRaises(ValueError): self.inspect(old,repaired)
        result=self.inspect(self.manifest(repaired),repaired)
        self.assertEqual(result['consistentRoomCount'],4)
        self.assertEqual(result['rooms'][0]['boundary']['netAreaM2'],47)
        self.assertFalse(result['rooms'][0]['intakeReady'])

    def test_rejected_room_label_reuse_is_not_hidden(self):
        doc=ezdxf.readfile(self.source); doc.entitydb[self.items[0][0][-1]].closed=False
        edited=self.root/'unclosed-reuse.dxf'; doc.saveas(edited,fmt='bin')
        data=self.manifest(edited)
        data['levels'][0]['rooms'][0]['areaPath']=self.items[1][2]
        result=self.inspect(data,edited)
        self.assertEqual(result['consistentRoomCount'],2)
        for room in result['rooms'][:2]:
            self.assertIn('reused-label-instance',room['issues'])
            self.assertFalse(room['intakeReady'])
        data=self.manifest(edited); data['levels'][0]['rooms'][0]['numberPath']=['FFFFFF']
        room=self.inspect(data,edited)['rooms'][0]
        self.assertIsNone(room['labels']['number']['sourceRecord'])
        self.assertEqual(room['labels']['number']['issues'],['boundary-unavailable','missing-or-unsupported-label'])

    def test_overlapping_candidates_and_frame_conflict(self):
        doc=ezdxf.readfile(self.source); doc.entitydb[self.items[0][0][-1]].set_points([(0,0),(9000,0),(9000,6000),(0,6000)])
        edited=self.root/'overlap.dxf'; doc.saveas(edited)
        a=self.inspect(self.manifest(edited),edited)
        self.assertEqual(a['rooms'][0]['overlaps'][0]['areaM2'],6)
        self.assertIn('overlapping-room-candidate',a['rooms'][1]['issues'])
        self.assertEqual(a['consistentRoomCount'],2)
        d=self.manifest(); d['levels'][1]['frameId']='wrong'
        with self.assertRaisesRegex(ValueError,'frame binding mismatch'): self.inspect(d)

    def test_overlap_geometry_source_edges_and_repair(self):
        from shapely.geometry import shape
        doc=ezdxf.readfile(self.source)
        doc.entitydb[self.items[1][0][0]].dxf.insert=(1000,0,0)
        edited=self.root/'overlap-witness.dxf'; doc.saveas(edited,fmt='bin')
        self.assertFalse(ezdxf.readfile(edited).audit().errors)
        old=self.manifest(edited); result=self.inspect(old,edited)
        self.assertEqual(result['consistentRoomCount'],2)
        conflicts=result['roomOverlapConflicts']; self.assertEqual(len(conflicts),1)
        c=conflicts[0]; self.assertEqual(c['levelId'],'F1')
        self.assertEqual(c['roomIds'],['R1','R2'])
        self.assertEqual(c['projectionEvidenceSHA256'],old['levels'][0]['projection']['sha256'])
        self.assertEqual(c['boundarySelectionSHA256s'],[r['boundary']['sha256'] for r in old['levels'][0]['rooms']])
        self.assertEqual(c['areaM2'],7*6-2)
        polygon=shape(c['overlapGeometryUVMetres'])
        self.assertEqual(polygon.area,40)
        self.assertEqual(polygon.bounds,(1,0,8,6))
        self.assertEqual(c['boundsUVMetres'],[1,0,8,6])
        for side, items in zip(c['sourceEdges'], self.items[:2]):
            self.assertTrue(any(e['ringIndex']==1 and e['handlePath']==items[1] for e in side))
            self.assertTrue(all(e['handlePath'] in items[:2] for e in side))
            for edge in side:
                witness=shape(edge['witnessGeometryUVMetres'])
                self.assertAlmostEqual(witness.length,edge['witnessLengthM'])
                self.assertTrue(polygon.covers(witness))
        for row in result['rooms'][:2]:
            self.assertIn('overlapping-room-candidate',row['issues'])
            self.assertEqual(row['overlaps'][0]['conflictId'],c['conflictId'])
            self.assertFalse(row['intakeReady'])
        self.assertFalse(c['physicalConnectivityConfirmed'])
        self.assertTrue(all(not r['issues'] for r in result['rooms'][2:]))
        doc=ezdxf.readfile(edited)
        doc.entitydb[self.items[1][0][0]].dxf.insert=(8000,0,0)
        repaired=self.root/'overlap-repaired.dxf'; doc.saveas(repaired,fmt='bin')
        self.assertFalse(ezdxf.readfile(repaired).audit().errors)
        with self.assertRaises(ValueError): self.inspect(old,repaired)
        after=self.inspect(self.manifest(repaired),repaired)
        self.assertEqual(after['roomOverlapConflicts'],[])
        self.assertEqual(after['consistentRoomCount'],4)
        self.assertEqual([c['outerContactLengthM'] for c in after['roomContacts']],[6,6])
        print('Source-bound overlap 40 m2 (7*6-2 holes) -> 0 m2; two other-floor rooms unaffected')

    def test_plan_and_inset_conflict_geometry_repair(self):
        from shapely.geometry import shape
        doc=ezdxf.readfile(self.source)
        doc.entitydb[self.items[0][0][0]].dxf.insert=(-2000,0,0)
        edited=self.root/'region-conflict.dxf'; doc.saveas(edited,fmt='bin')
        self.assertFalse(ezdxf.readfile(edited).audit().errors)
        old=self.manifest(edited)
        old['levels'][0]['excludedRegions']=[[-2,1,-1.5,2]]
        result=self.inspect(old,edited); room=result['rooms'][0]
        self.assertEqual(result['consistentRoomCount'],3)
        conflicts=room['regionConflicts']
        self.assertEqual([c['kind'] for c in conflicts],['outside-selected-plan-region','excluded-local-inset-contact'])
        self.assertEqual([c['areaM2'] for c in conflicts],[1*6,.5*1])
        self.assertEqual([shape(c['geometryUVMetres']).bounds for c in conflicts],[(-2,0,-1,6),(-2,1,-1.5,2)])
        self.assertEqual(conflicts[1]['excludedRegionIndex'],0)
        for c in conflicts:
            self.assertEqual(c['boundarySelectionSHA256'],room['boundarySelectionSHA256'])
            self.assertEqual(c['projectionEvidenceSHA256'],room['projectionEvidenceSHA256'])
            self.assertTrue(any(e['handlePath']==self.items[0][0] and e['witnessLengthM']>0 for e in c['sourceEdges']))
            self.assertTrue(all(shape(c['geometryUVMetres']).covers(shape(e['witnessGeometryUVMetres'])) for e in c['sourceEdges']))
        self.assertFalse(room['intakeReady'])
        self.assertTrue(all(not r['regionConflicts'] for r in result['rooms'][1:]))
        doc=ezdxf.readfile(edited)
        doc.entitydb[self.items[0][0][0]].dxf.insert=(0,0,0)
        repaired=self.root/'region-repaired.dxf'; doc.saveas(repaired,fmt='bin')
        self.assertFalse(ezdxf.readfile(repaired).audit().errors)
        with self.assertRaises(ValueError): self.inspect(old,repaired)
        fresh=self.manifest(repaired); fresh['levels'][0]['excludedRegions']=old['levels'][0]['excludedRegions']
        after=self.inspect(fresh,repaired)
        self.assertEqual(after['consistentRoomCount'],4)
        self.assertTrue(all(not r['regionConflicts'] for r in after['rooms']))
        fresh['levels'][0]['excludedRegions']=[[-1,1,0,2]]
        touch=self.inspect(fresh,repaired)['rooms'][0]
        self.assertIn('excluded-local-inset-contact',touch['issues'])
        self.assertEqual(touch['regionConflicts'][0]['areaM2'],0)
        self.assertEqual(shape(touch['regionConflicts'][0]['geometryUVMetres']).length,1)
        print('Outside 6 m2, inset 0.5 m2 -> 0; zero-area 1 m boundary contact remains blocked')

    def test_adjacent_source_witnesses_edit_and_isolation(self):
        before=self.inspect(self.manifest())
        contacts=before['roomContacts']
        self.assertEqual(len(contacts),2)
        for contact in contacts:
            self.assertEqual(contact['roomIds'],['R1','R2'])
            self.assertEqual(contact['kind'],'outer-edge-contact')
            self.assertEqual(contact['outerContactLengthM'],6)
            self.assertEqual(contact['holeContactLengthM'],0)
            self.assertFalse(contact['physicalConnectivityConfirmed'])
            self.assertTrue(all(any(edge['contactLengthM']==6 for edge in side) for side in contact['sourceEdges']))
        self.assertEqual({c['levelId'] for c in contacts},{'F1','F2'})
        doc=ezdxf.readfile(self.source)
        doc.entitydb[self.items[0][0][-1]].set_points([(0,0),(8000,0),(8000,5000),(0,5000)])
        edited=self.root/'adjacent-edited.dxf'; doc.saveas(edited,fmt='bin')
        ezdxf.readfile(edited)
        with self.assertRaises(ValueError): self.inspect(self.manifest(),edited)
        after=self.inspect(self.manifest(edited),edited)
        self.assertEqual([c['outerContactLengthM'] for c in after['roomContacts']],[5,6])
        self.assertEqual(after['consistentRoomCount'],3)
        doc=ezdxf.readfile(self.source)
        doc.entitydb[self.items[1][0][0]].dxf.insert=(8000,6000,0)
        point=self.root/'point.dxf'; doc.saveas(point)
        data=self.manifest(point); data['levels'][0]['planRegion']=[-1,-1,17,13]
        result=self.inspect(data,point)
        self.assertEqual(result['roomContacts'][0]['kind'],'point-or-subtolerance-contact')
        self.assertEqual(result['roomContacts'][0]['outerContactLengthM'],0)
        doc.entitydb[self.items[1][0][0]].dxf.insert=(8001,6000,0)
        gap=self.root/'gap.dxf'; doc.saveas(gap)
        data=self.manifest(gap); data['levels'][0]['planRegion']=[-1,-1,17,13]
        self.assertEqual([c['levelId'] for c in self.inspect(data,gap)['roomContacts']],['F2'])

    def test_hole_contact_not_outer_adjacency(self):
        doc=ezdxf.readfile(self.source)
        outer,hole,area,name,number=self.items[1]
        doc.entitydb[outer[0]].dxf.insert=(1000,1000,0)
        doc.entitydb[outer[-1]].set_points([(0,0),(1000,0),(1000,1000),(0,1000)])
        doc.entitydb[hole[-1]].set_points([(100,100),(300,100),(300,300),(100,300)])
        for path,position in [(area,(500,500,0)),(name,(500,700,0)),(number,(700,700,0))]:
            doc.entitydb[path[-1]].dxf.insert=position
        doc.entitydb[area[-1]].dxf.text='0.96 m²'
        edited=self.root/'hole-contact.dxf'; doc.saveas(edited)
        result=self.inspect(self.manifest(edited),edited)
        contact=result['roomContacts'][0]
        self.assertEqual(contact['kind'],'hole-edge-contact')
        self.assertEqual(contact['outerContactLengthM'],0)
        self.assertEqual(contact['holeContactLengthM'],4)
        self.assertTrue(any(e['ringIndex']==1 and e['contactLengthM']==1 for e in contact['sourceEdges'][0]))
        self.assertFalse(contact['physicalConnectivityConfirmed'])
        self.assertEqual(result['consistentRoomCount'],4)

    def test_plain_mtext_area_edit_and_unsupported_format(self):
        doc=ezdxf.readfile(self.source)
        path=self.items[0][2]
        block=doc.blocks['ROOM0']
        block.delete_entity(doc.entitydb[path[-1]])
        label=block.add_mtext('47.00 m²',dxfattribs={'insert':(4000,3000,0),'attachment_point':5})
        path[-1]=label.dxf.handle
        source=self.root/'plain-mtext.dxf'; doc.saveas(source)
        old=self.manifest(source); first=self.inspect(old,source)
        self.assertEqual(first['consistentRoomCount'],4)
        self.assertEqual(first['rooms'][0]['labels']['area']['sourceRecord']['type'],'MTEXT')
        self.assertEqual(first['rooms'][0]['labels']['area']['sourceRecord']['text'],'47.00 m²')
        self.assertEqual(first['rooms'][0]['labels']['area']['sourceRecord']['projection']['anchorMetres']['uvMetres'],[4,3])
        edited=ezdxf.readfile(source); edited.entitydb[path[-1]].text='48.00 m²'
        revised=self.root/'mtext-edited.dxf'; edited.saveas(revised,fmt='bin')
        self.assertEqual(ezdxf.readfile(revised).entitydb[path[-1]].text,'48.00 m²')
        with self.assertRaises(ValueError): self.inspect(old,revised)
        result=self.inspect(self.manifest(revised),revised)
        self.assertEqual(result['consistentRoomCount'],3)
        self.assertIn('area:area-mismatch',result['rooms'][0]['issues'])
        self.assertEqual(result['rooms'][0]['labels']['area']['signedDifferenceM2'],-1)
        for index, text in enumerate((r'47.00 m\S2^;',r'47.00 m²\Pnote','%<field>%','{47.00 m²}')):
            edited.entitydb[path[-1]].text=text
            bad=self.root/f'unsupported-{index}.dxf'; edited.saveas(bad)
            result=self.inspect(self.manifest(bad),bad)
            self.assertEqual(result['consistentRoomCount'],3)
            record=result['rooms'][0]['labels']['area']['sourceRecord']
            self.assertIn('missing-or-unsupported-label',result['rooms'][0]['labels']['area']['issues'])
            self.assertIn('unsupported MTEXT',record['reason'])
            self.assertFalse(result['rooms'][0]['engineeringApproved'])

    def test_literal_scope(self):
        for text in ('47','47 ft2','~47 m²','47.00 m² extra','0 m²','47,0 m²'):
            with self.subTest(text=text), self.assertRaises(ValueError): areas.literal_area(text)
        self.assertEqual(str(areas.literal_area('47.00 m²')[1]),'0.005')


if __name__ == '__main__': unittest.main()
