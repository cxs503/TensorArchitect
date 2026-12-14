import hashlib
import importlib.util
import json
import math
from pathlib import Path
import tempfile
import unittest

import ezdxf

spec = importlib.util.spec_from_file_location('linear_dimensions', Path(__file__).resolve().parents[2] / 'scripts/project-acceptance/dxf-linear-dimensions.py')
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)


class TestLinearDimensions(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.path = Path(self.tmp.name) / 'sample.dxf'

    def save(self, doc, fmt='asc'):
        doc.saveas(self.path, fmt=fmt)
        return hashlib.sha256(self.path.read_bytes()).hexdigest()

    def test_unit_rotation_and_override(self):
        for unit, factor in [(4, .001), (6, 1.), (2, .3048)]:
            for fmt in ['asc', 'bin']:
                doc = ezdxf.new('R2013', units=unit)
                dim = doc.modelspace().add_linear_dim(base=(0, 10), p1=(10, 20), p2=(13, 24), angle=30, text='999', override={'dimlfac': 7})
                dim.render()
                result = mod.inspect(self.path, self.save(doc, fmt))
                self.assertEqual(len(result['records']), 1)
                row = result['records'][0]
                self.assertAlmostEqual(row['geometricLengthMetres'], factor*(3*math.sqrt(3)/2+2), delta=1e-8)
                self.assertEqual(row['definitionPointsMetres'][0], [10*factor, 20*factor, 0.])
                self.assertEqual(row['rawText'], '999')
                self.assertEqual(row['displayScale'], 7)
                self.assertFalse(row['displayValueVerified'])
                self.assertFalse(result['intakeReady'])

    def test_actual_save_reopen_and_stale(self):
        doc = ezdxf.new('R2013', units=6)
        d = doc.modelspace().add_aligned_dim(p1=(10, 20), p2=(13, 24), distance=1)
        d.render()
        old = self.save(doc)
        result = mod.inspect(self.path, old)
        self.assertAlmostEqual(result['records'][0]['geometricLengthMetres'], 5, delta=1e-8)
        read = ezdxf.readfile(self.path)
        e = read.modelspace().query('DIMENSION')[0]
        e.dxf.defpoint3 = (16, 28, 0)
        new = self.save(read)
        with self.assertRaises(ValueError):
            mod.inspect(self.path, old)
        self.assertAlmostEqual(mod.inspect(self.path, new)['records'][0]['geometricLengthMetres'], 10, delta=1e-8)

    def test_project_readback_binds_digest_size_and_actual_reader(self):
        digest = self.save(ezdxf.new('R2013', units=4))
        job = {'format': 'tensorarchitect-dxf-dimension-request', 'schemaVersion': 1,
               'dossierId': 'project', 'documentId': 'draw', 'sourceRevision': 3,
               'sourceName': 'original.dxf', 'sourceSHA256': digest, 'sourceBytes': self.path.stat().st_size,
               'toolSHA256': hashlib.sha256(Path(mod.__file__).read_bytes()).hexdigest()}
        path = self.path.with_name('request.json')
        path.write_text(json.dumps(job))
        result = mod.read_project_dimensions(self.path, path)
        self.assertEqual(result['request'], job)
        self.assertEqual(result['measurement']['sourceSHA256'], digest)
        self.assertFalse(result['measurement']['engineeringApproved'])
        returned = path.with_name('dimensions.json')
        with self.assertRaisesRegex(ValueError, 'must not replace'):
            mod.write_project_output(self.path, '{}', (self.path, path))
        self.assertEqual(hashlib.sha256(self.path.read_bytes()).hexdigest(), digest)
        mod.write_project_output(returned, json.dumps(result), (self.path, path))
        self.assertEqual(mod.verify_readback(result, returned)['status'], 'source-readback-matched')
        other = {**result, 'reader': 'different reader'}
        returned.write_text(json.dumps(other))
        with self.assertRaisesRegex(ValueError, 'fresh source'):
            mod.verify_readback(result, returned)
        for field, bad in [('sourceSHA256', '0'*64), ('sourceBytes', 1),
                           ('toolSHA256', '0'*64), ('sourceRevision', 0)]:
            with self.subTest(field=field):
                path.write_text(json.dumps({**job, field: bad}))
                with self.assertRaises(ValueError):
                    mod.read_project_dimensions(self.path, path)

    def test_hidden_nonplanar_and_nested(self):
        doc = ezdxf.new('R2013', units=6)
        m = doc.modelspace()
        for i in range(3):
            d = m.add_linear_dim(base=(0, 10), p1=(0, 0), p2=(3, 4), angle=0)
            d.render()
            if i == 0:
                d.dimension.dxf.invisible = 1
            elif i == 1:
                d.dimension.dxf.defpoint2 = (0, 0, 1)
            else:
                d.dimension.dxf.angle = 90
                d.dimension.dxf.defpoint3 = (3, 0, 0)
        doc.blocks.new('nested')
        m.add_blockref('nested', (0, 0))
        result = mod.inspect(self.path, self.save(doc))
        self.assertEqual(result['records'], [])
        self.assertEqual(len(result['omissions']), 4)
        self.assertTrue(any('block contents' in x['reason'] for x in result['omissions']))

    def test_units_fail_closed(self):
        doc = ezdxf.new('R2013', units=0)
        with self.assertRaisesRegex(ValueError, 'INSUNITS'):
            mod.inspect(self.path, self.save(doc))

    def test_aligned_type_uses_endpoint_distance(self):
        doc = ezdxf.new('R2013', units=6)
        dim = doc.modelspace().add_linear_dim(base=(0, 10), p1=(1, 2), p2=(4, 6), angle=0)
        dim.render()
        dim.dimension.dxf.dimtype = 33
        result = mod.inspect(self.path, self.save(doc))
        self.assertEqual(result['records'][0]['kind'], 'aligned')
        self.assertAlmostEqual(result['records'][0]['geometricLengthMetres'], 5, delta=1e-8)


if __name__ == '__main__':
    unittest.main()
