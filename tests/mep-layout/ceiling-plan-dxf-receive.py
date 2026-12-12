"""Independent ezdxf receipt of generated public synthetic ceiling plan DXFs."""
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
import {checkCeilingOpeningEquipment as check} from './dist/core/mep-layout/ceiling-opening-equipment.js';
import {createCeilingPlanDXF as draw} from './dist/core/mep-layout/ceiling-plan-dxf.js';
const f=JSON.parse(readFileSync(0,'utf8'));
f.finishOptions.expectedProjectSHA256=await hashJSON(f.project);
console.log(JSON.stringify(await draw({coordinationInput:f,expectedCoordinationSHA256:await hashJSON(await check(f))})));
"""


def fixture(angle, width=1, opening_width=2):
    source = 'public synthetic'
    def face(z, exclusions):
        return dict(offsetM=z, elevationSource=source, measurementSource=source,
                    finishSource=source, exclusions=exclusions, rate=None)
    hole = dict(id='H', x=1, y=1, width=opening_width, depth=2, source=source)
    return dict(project=dict(format='tensorarchitect-building', schemaVersion=2, units='m', id='P', revision=1,
        buildings=[dict(id='B', x=100, y=200, width=10, depth=10)],
        levels=[dict(id='L', buildingId='B', elevation=4, height=4)],
        spaces=[dict(id='R', levelId='L', x=1, y=2, width=6, depth=5)],
        bim=dict(systems=[dict(id='AIR', discipline='mechanical')], elements=[dict(id='E', levelId='L', phase='new',
            category='equipment', systemId='AIR', geometry=dict(kind='box', x=2.5, y=3.5, z=2.9, width=width, depth=1, height=.3, rotation=angle))])),
        finishOptions=dict(expectedRevision=1, currency='CNY', selections=[dict(spaceId='R', floor=face(.1, []),
            ceiling=face(3, [hole]), requiredClearHeightM=2.5, clearHeightSource=source)]),
        pairs=[dict(spaceId='R', openingId='H', equipmentId='E', geometrySource=source, requiredEdgeGapM=.05, gapSource=source)])


def generate(f):
    p = subprocess.run(['node', '--input-type=module', '-e', NODE], input=json.dumps(f),
                       text=True, capture_output=True, cwd=ROOT, check=True)
    return json.loads(p.stdout)


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


class CeilingPlanReceipt(unittest.TestCase):
    def check_plan(self, directory, f, name):
        r = generate(f)
        path = directory / name
        path.write_bytes(r['files'][0]['content'].encode('utf8'))
        self.assertEqual(sha(path), r['files'][0]['sha256'])
        doc = ezdxf.readfile(path, errors='strict')
        audit = doc.audit()
        self.assertFalse(audit.errors)
        self.assertEqual(doc.header['$INSUNITS'], 4)
        plan = r['manifest']['plans'][0]
        entities = list(doc.modelspace())
        self.assertEqual(len(entities), plan['entityCount'])
        g = f['project']['bim']['elements'][0]['geometry']
        w = f['finishOptions']['selections'][0]['ceiling']['exclusions'][0]['width']
        theta = math.radians(g['rotation'])
        c, s = math.cos(theta), math.sin(theta)
        expected = [[[101,202,0],[107,202,0],[107,207,0],[101,207,0]],
                    [[102,203,0],[102+w,203,0],[102+w,205,0],[102,205,0]],
                    [[102.5+c*x-s*y,203.5+s*x+c*y,0] for x,y in ((0,0),(g['width'],0),(g['width'],1),(0,1))]]
        error = 0.
        for group, vertices, layer in zip(plan['groups'], expected, ('TA_GEOMETRY','TA_TABLE','TA_SYSTEM')):
            self.assertEqual(group['entityCount'], 4)
            start = group['firstEntityOrdinal']-1
            for i, entity in enumerate(entities[start:start+4]):
                self.assertEqual(entity.dxftype(), 'LINE')
                self.assertEqual(entity.dxf.layer, layer)
                for p, q in ((entity.dxf.start, vertices[i]), (entity.dxf.end, vertices[(i+1)%4])):
                    error = max(error, math.dist([v/1000 for v in p], q))
        self.assertLessEqual(error, 1e-8)
        texts = [e.dxf.text for e in entities if e.dxftype() == 'TEXT']
        self.assertTrue(any('REVIEW ONLY' in x for x in texts))
        self.assertTrue(any('CEILING Z=7000 mm' in x for x in texts))
        self.assertTrue(any('OPENING H' in x and f'{round(w*1000)} x 2000 mm' in x for x in texts))
        self.assertTrue(any('EQUIPMENT E SYSTEM AIR' in x for x in texts))
        return r, path, doc, error

    def test_24_rotated_receipts(self):
        with tempfile.TemporaryDirectory() as tmp:
            maximum = 0.
            for i in range(24):
                _, _, _, e = self.check_plan(Path(tmp), fixture(15*i), f'plan-{i}.dxf')
                maximum = max(maximum, e)
            print(f'24 independent DXF receipts; 576 endpoint comparisons; max error {maximum} m')

    def test_edit_resave_and_regenerate(self):
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            before, path, doc, _ = self.check_plan(directory, fixture(0), 'before.dxf')
            opening = [e for e in doc.modelspace() if e.dxf.layer == 'TA_TABLE' and e.dxftype() == 'LINE']
            for e in opening:
                for attr in ('start','end'):
                    p = e.dxf.get(attr)
                    if abs(p.x-104000) <= 1e-6:
                        e.dxf.set(attr, (104300,p.y,p.z))
            edited = directory/'edited.dxf'
            doc.saveas(edited)
            reopened = ezdxf.readfile(edited)
            self.assertEqual(reopened.header['$INSUNITS'],4)
            self.assertNotEqual(sha(edited), before['files'][0]['sha256'])
            actual = [e for e in reopened.modelspace() if e.dxf.layer == 'TA_TABLE' and e.dxftype() == 'LINE']
            self.assertEqual(max(p.x for e in actual for p in (e.dxf.start,e.dxf.end)),104300)
            conflict,_,_,_ = self.check_plan(directory,fixture(0,1.6,2),'conflict.dxf')
            self.assertFalse(conflict['manifest']['scopeClear'])
            revised,_,_,_ = self.check_plan(directory,fixture(0,1.6,2.3),'revised.dxf')
            self.assertTrue(revised['manifest']['scopeClear'])
            self.assertNotEqual(revised['manifest']['coordinationSHA256'],before['manifest']['coordinationSHA256'])
            self.assertNotEqual(revised['files'][0]['sha256'],before['files'][0]['sha256'])
            print('DXF edited, saved and reopened: opening width 2000 -> 2300 mm; new model/plan separately regenerated')


if __name__ == '__main__':
    unittest.main(verbosity=2)
