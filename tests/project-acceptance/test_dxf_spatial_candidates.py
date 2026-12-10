import hashlib
import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

import ezdxf

SCRIPT = Path(__file__).resolve().parents[2] / 'scripts/project-acceptance/dxf-spatial-candidates.py'
spec = importlib.util.spec_from_file_location('spatial', SCRIPT)
spatial = importlib.util.module_from_spec(spec)
spec.loader.exec_module(spatial)


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


class SpatialCandidates(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)

    def save(self, doc, name='source.dxf', fmt='asc'):
        path = self.root / name
        doc.saveas(path, fmt=fmt)
        return path

    def sidecar(self, name, value):
        path = self.root / name
        path.write_text(json.dumps(value), encoding='utf-8')
        return path, sha(path)

    def unit(self, path, state='provisional'):
        return {'sourceSHA256': sha(path), 'insunits': 4, 'unitSource': 'synthetic unit evidence',
                'reviewState': state, 'reviewReference': 'synthetic review',
                'coordinateFrame': {'frameId': 'legacy-xy', 'source': 'synthetic local frame',
                                    'offsetMetres': [2, 3], 'rotationDegrees': 90}}

    def plane(self, path, unit_sha=None):
        return {'sourceSHA256': sha(path), 'unitEvidenceSHA256': unit_sha, 'frameId': 'synthetic Y-normal plane',
                'source': 'synthetic coordinate evidence', 'reviewState': 'confirmed',
                'reviewReference': 'synthetic review', 'originMetres': [.1, .2, .25],
                'uAxis': [0, 0, 1], 'vAxis': [1, 0, 0]}

    def doc(self, unit=4):
        doc = ezdxf.new('R2018')
        doc.header['$INSUNITS'] = unit
        return doc

    def nested(self, unit=4):
        doc = self.doc(unit)
        doc.layers.new('GEOMETRY')
        inner = doc.blocks.new('INNER', base_point=(1, 2, 3))
        line = inner.add_line((2, 4, 5), (3, 2, 7))
        inner.add_attdef('DEF', (2, 4, 5), text='示例')
        outer = doc.blocks.new('OUTER', base_point=(2, 3, 4))
        insert = outer.add_blockref('INNER', (10, 20, 30), dxfattribs={
            'xscale': 2, 'yscale': 3, 'zscale': 4, 'rotation': 90})
        attr = insert.add_attrib('ID', '三维', (5, 6, 7))
        ref = doc.modelspace().add_blockref('OUTER', (100, 200, 300), dxfattribs={
            'xscale': 2, 'yscale': .5, 'zscale': -1, 'rotation': -90, 'layer': 'GEOMETRY'})
        return doc, [ref.dxf.handle, insert.dxf.handle, line.dxf.handle], attr.dxf.handle

    def close(self, actual, expected):
        self.assertEqual(len(actual), len(expected))
        for a, b in zip(actual, expected):
            self.assertLessEqual(abs(a - b), 1e-10, (a, b))

    def test_nested_spatial_ascii_binary_and_projection(self):
        for fmt in ('asc', 'bin'):
            with self.subTest(fmt=fmt):
                doc, key, attr = self.nested()
                path = self.save(doc, fmt + '.dxf', fmt)
                before = path.read_bytes()
                evidence, digest = self.sidecar(fmt + '.json', self.plane(path))
                report = spatial.inspect(path, projection=evidence, projection_sha256=digest)
                self.assertEqual(report['omissions'], [])
                line = next(r for r in report['records'] if r['handlePath'] == key)
                self.assertEqual(line['effectiveLayer'], 'GEOMETRY')
                self.close(line['pointsMetres'][0], [.1095, .196, .266])
                self.close(line['pointsMetres'][1], [.1105, .184, .258])
                proj = line['projection']['pointsMetres']
                self.close(proj[0]['uvMetres'], [.016, .0095])
                self.close(proj[1]['uvMetres'], [.008, .0105])
                self.close([p['signedDistanceMetres'] for p in proj], [-.004, -.016])
                attrib = next(r for r in report['records'] if r['handlePath'][-1] == attr)
                self.close(attrib['anchorMetres'], [.1015, .194, .297])
                self.assertEqual(attrib['text'], '三维')
                self.assertEqual(path.read_bytes(), before)
                self.assertFalse(report['intakeReady'])
                self.assertFalse(report['allVisitedEntitiesSupported'])
                self.assertFalse(report['engineeringApproved'])
                self.assertTrue(report['candidateOnly'])
                json.dumps(report, allow_nan=False)

    def test_elevated_lwpolyline_and_straight_3d_polyline(self):
        doc = self.doc(6)
        m = doc.modelspace()
        lw = m.add_lwpolyline([(1, 2), (3, 4), (5, 2)], close=True, dxfattribs={'elevation': 2.5})
        p = m.add_polyline3d([(2, -1, 3), (5, 4, -2), (1, 2, 9)], close=True)
        report = spatial.inspect(self.save(doc))
        rows = {r['handlePath'][-1]: r for r in report['records']}
        self.assertEqual(report['omissions'], [])
        self.assertEqual(rows[lw.dxf.handle]['pointsMetres'], [[1, 2, 2.5], [3, 4, 2.5], [5, 2, 2.5]])
        self.assertEqual(rows[p.dxf.handle]['pointsMetres'], [[2, -1, 3], [5, 4, -2], [1, 2, 9]])
        self.assertTrue(rows[p.dxf.handle]['closed'])
        self.assertEqual(rows[p.dxf.handle]['vertexHandles'], [v.dxf.handle for v in p.vertices])
        self.assertNotIn('projection', rows[p.dxf.handle])

    def test_unitless_binding_and_no_planar_frame_applied_to_spatial(self):
        doc, key, _ = self.nested(0)
        path = self.save(doc)
        with self.assertRaisesRegex(ValueError, 'requires external evidence'):
            spatial.inspect(path)
        unit, unit_sha = self.sidecar('unit.json', self.unit(path))
        plane, plane_sha = self.sidecar('plane.json', self.plane(path, unit_sha))
        report = spatial.inspect(path, unit, unit_sha, plane, plane_sha)
        self.assertEqual(report['unitEvidence']['reviewState'], 'provisional')
        self.assertEqual(report['effectiveInsunits'], 4)
        self.close(next(r for r in report['records'] if r['handlePath'] == key)['pointsMetres'][0], [.1095, .196, .266])
        self.assertFalse(report['intakeReady'])
        with self.assertRaisesRegex(ValueError, 'Evidence SHA256 mismatch'):
            spatial.inspect(path, unit, '0' * 64)
        other_plane, other_sha = self.sidecar('wrong-unit.json', self.plane(path))
        with self.assertRaisesRegex(ValueError, 'unit evidence SHA256 mismatch'):
            spatial.inspect(path, unit, unit_sha, other_plane, other_sha)

    def test_projection_validation_and_binding(self):
        doc = self.doc(6)
        doc.modelspace().add_line((1, 2, 3), (4, 5, 6))
        path = self.save(doc)
        plane, digest = self.sidecar('plane.json', self.plane(path))
        for args in ({'projection': plane}, {'projection_sha256': digest}):
            with self.assertRaisesRegex(ValueError, 'provided together'):
                spatial.inspect(path, **args)
        with self.assertRaisesRegex(ValueError, 'Projection evidence SHA256 mismatch'):
            spatial.inspect(path, projection=plane, projection_sha256='0' * 64)
        for field, value in [('sourceSHA256', '0' * 64), ('uAxis', [0, 0, 0]),
                             ('vAxis', [0, 0, 1]), ('reviewState', 'conflict'),
                             ('originMetres', [0, float('nan'), 0])]:
            with self.subTest(field=field):
                bad = self.plane(path)
                bad[field] = value
                p, d = self.sidecar('bad.json', bad)
                with self.assertRaises(ValueError):
                    spatial.inspect(path, projection=p, projection_sha256=d)
        duplicate = self.root / 'duplicate.json'
        duplicate.write_text(plane.read_text().replace('{', '{"frameId":"duplicate",', 1))
        with self.assertRaisesRegex(ValueError, 'Duplicate projection'):
            spatial.inspect(path, projection=duplicate, projection_sha256=sha(duplicate))

    def test_edit_save_reopen_and_candidate_exit(self):
        doc, key, _ = self.nested()
        path = self.save(doc)
        old_bytes = path.read_bytes()
        plane, digest = self.sidecar('plane.json', self.plane(path))
        r = spatial.inspect(path, projection=plane, projection_sha256=digest)
        changed = ezdxf.readfile(path)
        changed.entitydb[key[-1]].dxf.end = (3, 2, 8)
        new_path = self.save(changed, 'edited.dxf')
        self.assertEqual(path.read_bytes(), old_bytes)
        with self.assertRaisesRegex(ValueError, 'Projection source'):
            spatial.inspect(new_path, projection=plane, projection_sha256=digest)
        new = spatial.inspect(new_path)
        self.assertNotEqual(r['sourceSHA256'], new['sourceSHA256'])
        line = next(x for x in new['records'] if x['handlePath'] == key)
        self.close(line['pointsMetres'][1], [.1105, .184, .254])
        cli = subprocess.run([sys.executable, str(SCRIPT), str(new_path)], capture_output=True, text=True)
        self.assertEqual(cli.returncode, 2, cli.stderr)
        self.assertFalse(json.loads(cli.stdout)['intakeReady'])
        # The preexisting strict planar adapter must still reject nonplanar coordinates.
        with self.assertRaisesRegex(ValueError, 'planar'):
            spatial._planar.inspect(path)

    def test_unsupported_and_nonfinite_entities_quarantined_without_losing_valid_siblings(self):
        doc = self.doc(6)
        m = doc.modelspace()
        good = m.add_line((1, 2, 3), (4, 5, 6))
        circle = m.add_circle((0, 0, 0), 1)
        bad = m.add_line((float('nan'), 1, 0), (2, 3, 4))
        block = doc.blocks.new('BLOCK')
        block.add_line((0, 0, 1), (1, 2, 3))
        ins = m.add_blockref('BLOCK', (0, 0, 2))
        attr = ins.add_attrib('BAD', 'synthetic', (1, 2, float('inf')))
        path = self.save(doc)
        r = spatial.inspect(path)
        omissions = {x['handlePath'][-1]: x for x in r['omissions']}
        self.assertIn(good.dxf.handle, [x['handlePath'][-1] for x in r['records']])
        self.assertIn('unsupported', omissions[circle.dxf.handle]['reason'])
        self.assertIn('non-finite', omissions[bad.dxf.handle]['reason'])
        self.assertIn('non-finite', omissions[attr.dxf.handle]['reason'])
        self.assertEqual(omissions[attr.dxf.handle]['handlePath'], [ins.dxf.handle, attr.dxf.handle])
        self.assertFalse(r['geometryEntitiesSupported'])
        json.dumps(r, allow_nan=False)

    def test_unsupported_insert_quarantines_subtree_and_fatal_limits_propagate(self):
        doc = self.doc(6)
        block = doc.blocks.new('BLOCK')
        child = block.add_line((1, 2, 3), (4, 5, 6))
        m = doc.modelspace()
        bad = m.add_blockref('BLOCK', (1, 2, 3), dxfattribs={'column_count': 2, 'column_spacing': 2})
        good = m.add_line((0, 0, 1), (0, 0, 2))
        path = self.save(doc)
        r = spatial.inspect(path)
        self.assertEqual([x['handlePath'] for x in r['records']], [[good.dxf.handle]])
        self.assertEqual(r['omissions'][0]['handlePath'], [bad.dxf.handle])
        self.assertTrue(r['omissions'][0]['subtreeNotInspected'])
        self.assertNotIn(child.dxf.handle, [x['handlePath'][-1] for x in r['records']])
        for key, limit, pattern in [('MAX_RECORDS', 1, 'entity budget'), ('MAX_POINTS', 1, 'coordinate budget')]:
            with patch.object(spatial, key, limit), self.assertRaisesRegex(ValueError, pattern):
                spatial.inspect(path)
        recursive = self.doc(6)
        b = recursive.blocks.new('RECURSE')
        b.add_blockref('RECURSE', (0, 0, 1))
        recursive.modelspace().add_blockref('RECURSE', (0, 0, 0))
        with self.assertRaisesRegex(ValueError, 'Recursive block|audit reported'):
            spatial.inspect(self.save(recursive, 'recursive.dxf'))


if __name__ == '__main__':
    unittest.main()
