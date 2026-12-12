"""Independent ezdxf read/edit/resave of public synthetic suspension geometry."""
import hashlib
import json
import math
from pathlib import Path
import subprocess
import tempfile
import unittest

import ezdxf

ROOT = Path(__file__).resolve().parents[2]
NODE = """
import {readFileSync} from 'node:fs';
import {hashJSON} from './dist/core/production-data.js';
import {createEquipmentSuspensionGeometry as build} from './dist/core/mep-layout/equipment-suspension-geometry.js';
const f=JSON.parse(readFileSync(0,'utf8'));
f.expectedProjectSHA256=await hashJSON(f.project);
console.log(JSON.stringify(await build(f)));
"""


def fixture(angle, top=8):
    source = 'public synthetic geometry'
    ring = lambda x, y, X, Y: [[x,y],[X,y],[X,Y],[x,Y]]
    return dict(project=dict(format='tensorarchitect-building', schemaVersion=2, units='m', id='P', revision=1,
        buildings=[dict(id='B', x=100, y=200)],
        levels=[dict(id='L', buildingId='B', elevation=4),dict(id='U', buildingId='B', elevation=top)],
        bim=dict(systems=[dict(id='AIR', discipline='mechanical')],elements=[
            dict(id='E',levelId='L',category='equipment',phase='new',systemId='AIR',geometry=dict(kind='box',x=5,y=5,z=2,width=2,depth=1,height=.5,rotation=angle)),
            dict(id='S',levelId='U',category='slab',phase='existing',geometry=dict(kind='extrusion',profile=ring(0,0,10,10),holes=[ring(1,1,2,2)],z=0,height=.3))])),
        equipmentId='E',slabId='S',geometrySource=source,requiredClearanceM=.02,clearanceSource=source,
        rods=[dict(id='A',topFaceLocalXYM=[.25,.25],diameterM=.02,source=source),
              dict(id='B',topFaceLocalXYM=[1.75,.75],diameterM=.03,source=source)])


def generate(f):
    p = subprocess.run(['node','--input-type=module','-e',NODE],input=json.dumps(f),text=True,capture_output=True,cwd=ROOT,check=True)
    return json.loads(p.stdout)


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


class SuspensionReceipt(unittest.TestCase):
    def test_independent_projection_receipts(self):
        maximum = 0.
        count = 0
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            for i in range(16):
                angle = (i%4)*90
                top = 7.5+i*.1
                f = fixture(angle,top)
                r = generate(f)
                theta = math.radians(angle)
                expected = [(105+u*math.cos(theta)-v*math.sin(theta),205+u*math.sin(theta)+v*math.cos(theta),s['diameterM']/2) for s in f['rods'] for u,v in [s['topFaceLocalXYM']]]
                for file,view in zip(r['files'],r['views']):
                    path = directory / file['name']
                    path.write_bytes(file['content'].encode('utf8'))
                    self.assertEqual(sha(path),file['sha256'])
                    doc = ezdxf.readfile(path,errors='strict')
                    self.assertFalse(doc.audit().errors)
                    self.assertEqual(doc.header['$INSUNITS'],4)
                    entities = list(doc.modelspace())
                    self.assertEqual(len(entities),view['entityCount'])
                    for group,(x,y,radius) in zip(view['rodEntities'],expected):
                        start = group['firstEntityOrdinal']-1
                        if view['view']=='XY':
                            e=entities[start]
                            self.assertEqual(e.dxftype(),'CIRCLE')
                            self.assertEqual(e.dxf.layer,'TA_SYSTEM')
                            comparisons=[(e.dxf.center.x/1000,x),(e.dxf.center.y/1000,y),(e.dxf.radius/1000,radius)]
                        else:
                            u=x if view['view']=='XZ' else y
                            v=[(u-radius,6.5),(u+radius,6.5),(u+radius,top),(u-radius,top)]
                            comparisons=[]
                            for j,e in enumerate(entities[start:start+4]):
                                self.assertEqual(e.dxftype(),'LINE')
                                self.assertEqual(e.dxf.layer,'TA_SYSTEM')
                                comparisons.extend(zip([e.dxf.start.x/1000,e.dxf.start.y/1000],v[j]))
                                comparisons.extend(zip([e.dxf.end.x/1000,e.dxf.end.y/1000],v[(j+1)%4]))
                        for actual,ref in comparisons:
                            maximum=max(maximum,abs(actual-ref));count+=1
                            self.assertLessEqual(abs(actual-ref),1e-8)
                    self.assertTrue(any('REVIEW ONLY' in e.dxf.text for e in entities if e.dxftype()=='TEXT'))
        self.assertEqual(count,1120)
        print(f'16 synthetic cases / 48 DXF files / {count} scalar comparisons, maximum error {maximum} m')

    def test_edit_save_reopen(self):
        with tempfile.TemporaryDirectory() as tmp:
            directory=Path(tmp)
            r=generate(fixture(0))
            file=r['files'][1]
            path=directory/'original.dxf'
            path.write_bytes(file['content'].encode('utf8'))
            doc=ezdxf.readfile(path)
            entities=list(doc.modelspace())
            first=r['views'][1]['rodEntities'][0]['firstEntityOrdinal']-1
            for e in entities[first:first+4]:
                for attr in ('start','end'):
                    p=e.dxf.get(attr)
                    if abs(p.y-8000)<=1e-6:e.dxf.set(attr,(p.x,8250,p.z))
            edited=directory/'edited.dxf'
            doc.saveas(edited)
            reopened=ezdxf.readfile(edited)
            self.assertEqual(reopened.header['$INSUNITS'],4)
            self.assertEqual(max(p.y for e in list(reopened.modelspace())[first:first+4] for p in (e.dxf.start,e.dxf.end)),8250)
            self.assertEqual(sha(path),file['sha256'])
            self.assertNotEqual(sha(edited),file['sha256'])
            revised=generate(fixture(0,8.25))
            self.assertAlmostEqual(revised['totalNominalLengthM'],3.5)
            self.assertNotEqual(revised['files'][1]['sha256'],file['sha256'])
            print('Actual XZ CAD edit 8000 -> 8250 mm, saved/reopened; original SHA retained and separate model regeneration verified')


if __name__=='__main__':
    unittest.main(verbosity=2)
