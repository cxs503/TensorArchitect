"""Independent ezdxf section receiver using public synthetic geometry."""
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
import {createCeilingAssemblySections as draw} from './dist/core/mep-layout/ceiling-assembly-section.js';
const q=JSON.parse(readFileSync(0,'utf8'));
q.coordinationInput.finishOptions.expectedProjectSHA256=await hashJSON(q.coordinationInput.project);
q.expectedCoordinationSHA256=await hashJSON(await check(q.coordinationInput));
q.expectedAssembliesSHA256=await hashJSON(q.assemblies);
console.log(JSON.stringify(await draw(q)));
"""


def fixture(angle, thickness=.1, height=.3):
    src = 'public synthetic'
    def face(z, exclusions):
        return dict(offsetM=z, elevationSource=src, measurementSource=src, finishSource=src, exclusions=exclusions, rate=None)
    a = math.radians(angle)
    w, d = .6, .8
    c, s = math.cos(a), math.sin(a)
    x, y = 3-(w*c-d*s)/2, 4-(w*s+d*c)/2
    hole = dict(id='H', x=1, y=1, width=2, depth=2, source=src)
    return dict(coordinationInput=dict(project=dict(format='tensorarchitect-building', schemaVersion=2, units='m', id='P', revision=1,
        buildings=[dict(id='B', x=100, y=200, width=10, depth=10)], levels=[dict(id='L', buildingId='B', elevation=4, height=4)],
        spaces=[dict(id='R', levelId='L', x=1, y=2, width=6, depth=5)], bim=dict(systems=[dict(id='AIR', discipline='mechanical')],
        elements=[dict(id='E', levelId='L', phase='new', category='equipment', systemId='AIR', geometry=dict(kind='box', x=x, y=y, z=2.9, width=w, depth=d, height=height, rotation=angle))])),
        finishOptions=dict(expectedRevision=1, currency='CNY', selections=[dict(spaceId='R', floor=face(.1, []), ceiling=face(3, [hole]), requiredClearHeightM=2.5, clearHeightSource=src)]),
        pairs=[dict(spaceId='R', openingId='H', equipmentId='E', geometrySource=src, requiredEdgeGapM=.05, gapSource=src)]),
        assemblies=[dict(spaceId='R', layerModel='solid-uniform', openingTreatment='through-all-layers', layers=[dict(id='A', materialId='panel', materialSource=src, thicknessM=.06, thicknessSource=src),
        dict(id='B', materialId='layer', materialSource=src, thicknessM=thickness-.06, thicknessSource=src)])])


def generate(q):
    p = subprocess.run(['node', '--input-type=module', '-e', NODE], input=json.dumps(q), text=True, capture_output=True, cwd=ROOT, check=True)
    return json.loads(p.stdout)


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


class SectionReceipt(unittest.TestCase):
    def receive(self, folder, q, name):
        result = generate(q)
        thickness = sum(x['thicknessM'] for x in q['assemblies'][0]['layers'])
        g = q['coordinationInput']['project']['bim']['elements'][0]['geometry']
        a = math.radians(g['rotation'])
        c, s = abs(math.cos(a)), abs(math.sin(a))
        maximum = 0.
        docs = []
        for j, f in enumerate(result['files']):
            path = folder / f'{name}-{j}.dxf'
            path.write_bytes(f['content'].encode('utf8'))
            self.assertEqual(sha(path), f['sha256'])
            doc = ezdxf.readfile(path, errors='strict')
            self.assertFalse(doc.audit().errors)
            self.assertEqual(doc.header['$INSUNITS'], 4)
            self.assertEqual(result['manifest']['sections'][j]['horizontalAxis'], 'XY'[j])
            entities = list(doc.modelspace())
            self.assertEqual(len(entities), result['manifest']['sections'][j]['entityCount'])
            intervals = [[101,102],[104,107]] if j == 0 else [[202,203],[205,207]]
            expected = [(lo,hi,z0,z1,'TA_GEOMETRY') for z0,z1 in [(7,7.06),(7.06,7+thickness)] for lo,hi in intervals]
            h = min(g['width']/(2*(s if j else c)) if (s if j else c) else math.inf,
                    g['depth']/(2*(c if j else s)) if (c if j else s) else math.inf)
            centre = 204 if j else 103
            expected.append((centre-h,centre+h,6.9,6.9+g['height'],'TA_SYSTEM'))
            lines = [e for e in entities if e.dxftype()=='LINE']
            self.assertEqual(len(lines), 20)
            for i,(lo,hi,z0,z1,layer) in enumerate(expected):
                corners = [(lo,z0,0),(hi,z0,0),(hi,z1,0),(lo,z1,0)]
                for k,e in enumerate(lines[4*i:4*i+4]):
                    self.assertEqual(e.dxf.layer, layer)
                    for actual,ref in ((e.dxf.start,corners[k]),(e.dxf.end,corners[(k+1)%4])):
                        maximum = max(maximum,math.dist([v/1000 for v in actual],ref))
            texts = [e.dxf.text for e in entities if e.dxftype()=='TEXT']
            self.assertTrue(any('REVIEW ONLY' in x for x in texts))
            self.assertTrue(any('MODELSPACE 1:1 mm' in x for x in texts))
            docs.append((path,doc))
        self.assertLessEqual(maximum,1e-8)
        return result,docs,maximum

    def test_24_rotations_two_sections_each(self):
        with tempfile.TemporaryDirectory() as d:
            maximum = 0.
            for i in range(24):
                r,_,e = self.receive(Path(d),fixture(i*15),str(i))
                self.assertTrue(r['manifest']['scopeClear'])
                maximum=max(maximum,e)
            print(f'48 DXF receipts, 1920 independent endpoint comparisons; max error {maximum} m')

    def test_edit_save_reopen_and_model_regeneration(self):
        with tempfile.TemporaryDirectory() as d:
            folder=Path(d)
            original,docs,_=self.receive(folder,fixture(0),'original')
            path,doc=docs[0]
            for e in doc.modelspace().query('LINE[layer=="TA_GEOMETRY"]'):
                for key in ('start','end'):
                    p=e.dxf.get(key)
                    if abs(p.y-7100)<1e-6:
                        e.dxf.set(key,(p.x,7250,p.z))
            edited=folder/'edited.dxf'
            doc.saveas(edited)
            reopened=ezdxf.readfile(edited)
            self.assertEqual(reopened.header['$INSUNITS'],4)
            self.assertNotEqual(sha(edited),sha(path))
            self.assertEqual(max(p.y for e in reopened.modelspace().query('LINE[layer=="TA_GEOMETRY"]') for p in (e.dxf.start,e.dxf.end)),7250)
            thick,_,_=self.receive(folder,fixture(0,.25),'thick')
            self.assertEqual(thick['manifest']['checks'][0]['throughStatus'],'partial-thickness-crossing')
            revised,_,_=self.receive(folder,fixture(0,.25,.4),'revised')
            self.assertTrue(revised['manifest']['scopeClear'])
            self.assertNotEqual(revised['files'][0]['sha256'],original['files'][0]['sha256'])
            print('assembly top 7100 -> 7250 mm edited/saved/reopened; separately regenerated after model change')


if __name__=='__main__':
    unittest.main(verbosity=2)
