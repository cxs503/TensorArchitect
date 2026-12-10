"""Actual synthetic DXF file read/edit/save/reopen; independent coordinate oracle."""
import importlib.util
from pathlib import Path
import tempfile
import unittest

import ezdxf

SCRIPT = Path(__file__).resolve().parents[2] / 'scripts/project-acceptance/dxf-instance-intake.py'
SPEC = importlib.util.spec_from_file_location('dxf_instance_intake', SCRIPT)
INTAKE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(INTAKE)


def fixture():
    doc = ezdxf.new('R2013', units=4)
    doc.layers.new('ROOM')
    doc.layers.new('WALL')
    inner = doc.blocks.new('INNER', base_point=(10, 20, 0))
    inner.add_line((10, 20), (110, 20), dxfattribs={'layer': 'WALL'})
    inner.add_lwpolyline([(10, 20), (110, 20), (110, 70)], close=True)
    outer = doc.blocks.new('OUTER', base_point=(5, 10, 0))
    ref = outer.add_blockref('INNER', (205, 310), dxfattribs={'rotation': 90, 'xscale': 2, 'yscale': 3})
    ref.add_attrib('ROOM_ID', '合成 A', (205, 310))
    doc.modelspace().add_blockref('OUTER', (1000, 2000), dxfattribs={'rotation': 90, 'xscale': 2, 'yscale': 1, 'layer': 'ROOM'})
    doc.modelspace().add_blockref('OUTER', (3000, 4000), dxfattribs={'layer': 'ROOM'})
    return doc


class IntakeTests(unittest.TestCase):
    def test_actual_nested_instances_and_edit_roundtrip(self):
        with tempfile.TemporaryDirectory() as tmp:
            source, revised = Path(tmp)/'source.dxf', Path(tmp)/'revised.dxf'
            fixture().saveas(source)
            original = source.read_bytes()
            report = INTAKE.inspect(source)
            self.assertTrue(report['allVisitedEntitiesSupported'], report['omissions'])
            self.assertEqual(report['metresPerUnit'], .001)
            self.assertFalse(report['engineeringApproved'])
            lines = [r for r in report['records'] if r['type'] == 'LINE']
            self.assertEqual(len(lines), 2)
            self.assertNotEqual(lines[0]['handlePath'], lines[1]['handlePath'])
            self.assertEqual(lines[0]['handlePath'][-1], lines[1]['handlePath'][-1])
            self.assertEqual(lines[0]['effectiveLayer'], 'WALL')
            # Manual affine oracle: inner (10,20)->(205,310), (110,20)->(205,510).
            # Outer subtracts (5,10), scales (2,1), rotates +90, translates (1000,2000).
            for actual, expected in zip(lines[0]['pointsMetres'], [[.7,2.4,0],[.5,2.4,0]]):
                for a,b in zip(actual,expected): self.assertAlmostEqual(a,b,places=10)
            for actual, expected in zip(lines[1]['pointsMetres'], [[3.2,4.3,0],[3.2,4.5,0]]):
                for a,b in zip(actual,expected): self.assertAlmostEqual(a,b,places=10)
            attrs = [r for r in report['records'] if r['type'] == 'ATTRIB']
            self.assertEqual(attrs[0]['text'], '合成 A')
            self.assertEqual(attrs[0]['effectiveLayer'], 'ROOM')
            for a,b in zip(attrs[0]['anchorMetres'], [.7,2.4,0]): self.assertAlmostEqual(a,b,places=10)
            poly = next(r for r in report['records'] if r['type'] == 'LWPOLYLINE')
            self.assertTrue(poly['closed'])
            self.assertEqual(poly['effectiveLayer'], 'ROOM')
            for a,b in zip(poly['pointsMetres'][2], [.5,2.1,0]): self.assertAlmostEqual(a,b,places=10)
            # Actual editor operation through ezdxf, separate output, actual reopen.
            edited = ezdxf.readfile(source)
            edited.blocks['INNER'].query('LINE').first.dxf.end = (160,20,0)
            edited.blocks['OUTER'].query('INSERT').first.attribs[0].dxf.text = '合成 B'
            edited.saveas(revised)
            current = INTAKE.inspect(revised)
            self.assertTrue(current['allVisitedEntitiesSupported'])
            self.assertNotEqual(current['sourceSHA256'], report['sourceSHA256'])
            self.assertEqual(source.read_bytes(), original)
            new_line = next(r for r in current['records'] if r['type'] == 'LINE')
            self.assertEqual(new_line['handlePath'], lines[0]['handlePath'])
            self.assertAlmostEqual(new_line['pointsMetres'][1][0], .4, places=10)
            self.assertEqual(next(r for r in current['records'] if r['type'] == 'ATTRIB')['text'], '合成 B')

    def test_missing_units_fail_closed(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)/'source.dxf'
            doc = fixture(); doc.header['$INSUNITS'] = 0; doc.saveas(path)
            with self.assertRaisesRegex(ValueError, 'INSUNITS'): INTAKE.inspect(path)

    def test_unsupported_curve_mixed_units_and_array_not_silently_flattened(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)/'source.dxf'
            doc = fixture()
            doc.modelspace().add_circle((0,0), 500)
            doc.modelspace().add_lwpolyline([(0,0,1),(100,0,0)], format='xyb')
            doc.blocks['INNER'].block_record.dxf.units = 6
            doc.modelspace().add_blockref('OUTER', (0,0), dxfattribs={'row_count': 2, 'row_spacing': 10})
            doc.saveas(path)
            report = INTAKE.inspect(path)
            self.assertFalse(report['allVisitedEntitiesSupported'])
            reasons = {r['reason'] for r in report['omissions']}
            self.assertIn('unsupported entity', reasons)
            self.assertIn('curved, elevated or wide polyline', reasons)
            self.assertIn('external/missing/array/mixed-unit block', reasons)
            self.assertFalse(any(r['type'] == 'LINE' for r in report['records']))

    def test_nonplanar_geometry_rejected(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)/'source.dxf'
            doc = fixture(); doc.modelspace().add_line((0,0,1),(1,0,1)); doc.saveas(path)
            with self.assertRaisesRegex(ValueError, 'planar'): INTAKE.inspect(path)


if __name__ == '__main__':
    unittest.main()
