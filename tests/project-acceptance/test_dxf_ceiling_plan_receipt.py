"""Real Node ceiling exporter and independent ezdxf save/reopen acceptance."""
import hashlib
import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

import ezdxf

ROOT = Path(__file__).resolve().parents[2]


def load(name, relative):
    spec = importlib.util.spec_from_file_location(name, ROOT / relative)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


receipt = load('ceiling_plan_receipt', 'scripts/project-acceptance/dxf-ceiling-plan-receipt.py')
fixture = load('ceiling_plan_reference', 'tests/mep-layout/ceiling-plan-dxf-receive.py')


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


class TestCeilingPlanReceipt(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.sample = fixture.generate(fixture.fixture(30))

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.directory = Path(self.tmp.name)
        self.install(self.sample)

    def install(self, result):
        self.m = result['manifest']
        self.original = self.directory/'original.dxf'
        self.manifest = self.directory/'manifest.json'
        self.received = self.directory/'received.dxf'
        self.original.write_bytes(result['files'][0]['content'].encode('utf-8'))
        self.manifest.write_text(json.dumps(self.m), encoding='utf-8')
        self.original_sha = sha(self.original)
        self.manifest_sha = sha(self.manifest)
        self.assertEqual(self.original_sha, result['files'][0]['sha256'])
        self.doc = ezdxf.readfile(self.original, errors='strict')
        self.name = result['files'][0]['name']

    def save(self, fmt='asc'):
        self.doc.saveas(self.received, fmt=fmt)
        self.assertNotEqual(sha(self.received), self.original_sha)
        return self.read()

    def read(self, **changes):
        args = dict(original=self.original, original_sha=self.original_sha, manifest=self.manifest,
                    manifest_sha=self.manifest_sha, received=self.received, received_sha=sha(self.received),
                    plan_name=self.name, project_sha=self.m['projectSHA256'], coordination_sha=self.m['coordinationSHA256'])
        args.update(changes)
        result = receipt.inspect(**args)
        self.assertEqual(sha(self.original), self.original_sha)
        self.assertFalse(result['engineeringApproved'])
        self.assertFalse(result['readyForConstruction'])
        self.assertTrue(result['reviewRequired'])
        return result

    def test_rotated_real_export_and_unchanged_resave(self):
        maximum = 0.
        count = 0
        for angle in range(0, 360, 15):
            self.install(fixture.generate(fixture.fixture(angle)))
            r = self.save('bin' if angle % 30 else 'asc')
            self.assertTrue(r['supportedContentUnchanged'], r)
            self.assertEqual(r['matchedEntityCount'], self.m['plans'][0]['entityCount'])
            self.assertEqual(r['omissions'], [])
            maximum = max(maximum, r['maximumMatchedErrorM'])
            count += r['matchedEntityCount']
        print(f'24 real exported and independently saved DXFs, {count} matched entities, maximum match error {maximum:.16g} m')
        self.assertLessEqual(maximum, 1e-8)

    def test_reversed_endpoints_changed_order_and_handle(self):
        model = self.doc.modelspace()
        original = list(model.query('LINE'))
        for e in original:
            d = e.dxf
            model.add_line(d.end, d.start, dxfattribs={'layer': d.layer})
            model.delete_entity(e)
        r = self.save()
        self.assertTrue(r['supportedContentUnchanged'], r)
        self.assertEqual(r['matchedEntityCount'], self.m['plans'][0]['entityCount'])

    def test_real_opening_edit_and_deleted_annotation(self):
        model = self.doc.modelspace()
        for e in model.query('LINE[layer=="TA_TABLE"]'):
            for key in ('start', 'end'):
                p = e.dxf.get(key)
                if abs(p.x - 104000) <= 1e-6:
                    e.dxf.set(key, (104300, p.y, p.z))
        note = next(e for e in model.query('TEXT') if 'OPENING H' in e.dxf.text)
        model.delete_entity(note)
        r = self.save()
        self.assertFalse(r['supportedContentUnchanged'])
        self.assertEqual(len(r['missingOriginalEntities']), 4)
        self.assertEqual(len(r['addedReceivedEntities']), 3)
        groups = [g for x in r['missingOriginalEntities'] for g in x.get('sourceGroupCandidates', [])]
        self.assertEqual(len(groups), 3)
        self.assertTrue(all(g['spaceId'] == 'R' and g['openingId'] == 'H' for g in groups))
        self.assertTrue(any(x.get('text', '').startswith('O001 R001 OPENING H') for x in r['missingOriginalEntities']))
        print('Actual opening 2000 -> 2300 mm: 3 changed LINEs, 1 deleted TEXT; original group H identified')

    def test_duplicate_entity_and_modified_text(self):
        model = self.doc.modelspace()
        e = list(model.query('LINE'))[0]
        model.add_line(e.dxf.start, e.dxf.end, dxfattribs={'layer': e.dxf.layer})
        note = next(e for e in model.query('TEXT') if 'REVIEW ONLY' in e.dxf.text)
        note.dxf.text = 'NOT REVIEWED'
        r = self.save()
        self.assertFalse(r['supportedContentUnchanged'])
        self.assertEqual(len(r['missingOriginalEntities']), 1)
        self.assertEqual(len(r['addedReceivedEntities']), 2)
        self.assertTrue(any(x.get('text') == 'NOT REVIEWED' for x in r['addedReceivedEntities']))

    def test_hidden_unsupported_and_paperspace(self):
        self.doc.layers.get('TA_SYSTEM').off()
        self.doc.modelspace().add_circle((102000, 203000), 100)
        self.doc.layouts.get('Layout1').add_line((0, 0), (10, 0))
        r = self.save()
        self.assertFalse(r['supportedContentUnchanged'])
        self.assertEqual(len(r['omissions']), 6)
        self.assertEqual(len(r['missingOriginalEntities']), 4)
        self.assertTrue(any(x['layout'] == 'Layout1' for x in r['omissions']))
        self.assertTrue(any(x['type'] == 'CIRCLE' for x in r['omissions']))

    def test_style_change_is_detected(self):
        self.doc.styles.get('noto-sans-sc').dxf.font = 'other-font.ttf'
        r = self.save()
        self.assertFalse(r['supportedContentUnchanged'])
        self.assertTrue(r['missingOriginalEntities'])
        self.assertTrue(all(x['type'] == 'TEXT' for x in r['missingOriginalEntities']))

    def test_tolerance_both_sides(self):
        e = list(self.doc.modelspace().query('LINE'))[0]
        p = e.dxf.start
        e.dxf.start = (p.x + 0.000005, p.y, p.z)
        r = self.save()
        self.assertTrue(r['supportedContentUnchanged'], r)
        self.assertGreater(r['maximumMatchedErrorM'], 0)
        self.assertLessEqual(r['maximumMatchedErrorM'], 1e-8)
        e.dxf.start = (p.x + 0.00002, p.y, p.z)
        r = self.save()
        self.assertFalse(r['supportedContentUnchanged'])
        self.assertEqual(len(r['missingOriginalEntities']), 1)

    def test_coincident_source_edges_never_claim_unique_identity(self):
        f = fixture.fixture(0)
        space = f['project']['spaces'][0]
        f['project']['spaces'].append(dict(space, id='R2', x=7))
        f['project']['buildings'][0]['width'] = 15
        s = json.loads(json.dumps(f['finishOptions']['selections'][0]))
        s['spaceId'] = 'R2'
        s['ceiling']['exclusions'] = []
        f['finishOptions']['selections'].append(s)
        self.install(fixture.generate(f))
        self.assertTrue(self.save()['supportedContentUnchanged'])
        msp = self.doc.modelspace()
        edges = [e for e in msp.query('LINE[layer=="TA_GEOMETRY"]') if e.dxf.start.x == e.dxf.end.x == 107000]
        self.assertEqual(len(edges), 2)
        msp.delete_entity(edges[0])
        r = self.save()
        self.assertFalse(r['supportedContentUnchanged'])
        self.assertEqual(len(r['missingOriginalEntities']), 1)
        self.assertEqual({g['spaceId'] for g in r['missingOriginalEntities'][0]['sourceGroupCandidates']}, {'R', 'R2'})

    def test_regenerated_model_new_binding(self):
        old = self.m['projectSHA256'], self.m['coordinationSHA256']
        self.install(fixture.generate(fixture.fixture(0, 1.6, 2.3)))
        self.assertTrue(self.save()['supportedContentUnchanged'])
        with self.assertRaises(ValueError):
            self.read(project_sha=old[0], coordination_sha=old[1])

    def test_cli_exit_and_receipt_bytes(self):
        self.save()
        command = [sys.executable, str(ROOT/'scripts/project-acceptance/dxf-ceiling-plan-receipt.py'),
                   '--original', str(self.original), '--original-sha256', self.original_sha,
                   '--manifest', str(self.manifest), '--manifest-sha256', self.manifest_sha,
                   '--received', str(self.received), '--plan-name', self.name,
                   '--project-sha256', self.m['projectSHA256'], '--coordination-sha256', self.m['coordinationSHA256']]
        def invoke():
            return subprocess.run(command+['--received-sha256', sha(self.received)], capture_output=True, text=True)
        p = invoke()
        self.assertEqual(p.returncode, 0, p.stderr)
        self.assertTrue(json.loads(p.stdout)['supportedContentUnchanged'])
        self.doc.modelspace().add_line((0, 0), (1000, 0))
        self.doc.saveas(self.received)
        p = invoke()
        self.assertEqual(p.returncode, 2, p.stderr)
        r = json.loads(p.stdout)
        self.assertFalse(r['supportedContentUnchanged'])
        self.assertEqual(r['receivedSHA256'], sha(self.received))

    def test_units_stale_wrong_plan_and_geometry_forgery(self):
        self.save()
        for changes in (dict(original_sha='0'*64), dict(received_sha='0'*64), dict(manifest_sha='0'*64),
                        dict(project_sha='0'*64), dict(coordination_sha='0'*64), dict(plan_name='other.dxf')):
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                self.read(**changes)
        forged = json.loads(self.manifest.read_text())
        forged['plans'][0]['groups'][0]['verticesM'][0][0] += 1
        self.manifest.write_text(json.dumps(forged))
        with self.assertRaisesRegex(ValueError, 'geometry differs'):
            self.read(manifest_sha=sha(self.manifest))
        self.manifest.write_text(json.dumps(self.m))
        self.doc.header['$INSUNITS'] = 6
        self.doc.saveas(self.received)
        with self.assertRaisesRegex(ValueError, 'millimetre'):
            self.read()


if __name__ == '__main__':
    unittest.main()
