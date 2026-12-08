"""Regression checks for the narrow native DWG delivery validator (no runtime)."""
import importlib.util
from pathlib import Path
from types import SimpleNamespace
import tempfile
import unittest

import ezdxf
from ezdxf import bbox

HERE = Path(__file__).resolve().parent
SCRIPT = HERE / 'cad-libredwg.py'
if not SCRIPT.exists():
    SCRIPT = HERE.parent / 'scripts' / 'cad-libredwg.py'
SPEC = importlib.util.spec_from_file_location('native_dwg_delivery', SCRIPT)
DELIVERY = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(DELIVERY)


def sample():
    document = ezdxf.new('R2007')
    document.header['$INSUNITS'] = 4
    document.header['$MEASUREMENT'] = 1
    model = document.modelspace()
    model.add_lwpolyline([(0, 0), (100, 0), (100, 100), (0, 100)], close=True)
    model.add_line((20, 20), (80, 80))
    model.add_text('楼梯中心高 1100 mm', dxfattribs={'insert': (10, 10), 'height': 5})
    return document


class NativeDWGValidationTests(unittest.TestCase):
    def test_changed_endpoint_is_detected_even_with_same_entity_counts_and_extents(self):
        document = sample()
        original = DELIVERY.inspect_document(document)
        before = bbox.extents(document.modelspace())
        document.modelspace().query('LINE').first.dxf.end = (81, 80, 0)
        after = bbox.extents(document.modelspace())
        self.assertEqual(before.extmin, after.extmin)
        self.assertEqual(before.extmax, after.extmax)
        result = DELIVERY.inspect_document(document)
        checks = {item['name']: item['passed'] for item in DELIVERY.compare(original, result)}
        self.assertTrue(checks['entityCounts'])
        self.assertFalse(checks['records'])

    def test_chinese_unicode_escape_is_equivalent_but_missing_character_is_not(self):
        document = sample()
        entity = document.modelspace().query('TEXT').first
        text = entity.dxf.text
        original = DELIVERY.inspect_document(document)
        entity.dxf.text = ''.join(f'\\U+{ord(c):04x}' if ord(c) > 127 else c for c in text)
        self.assertTrue(all(c['passed'] for c in DELIVERY.compare(original, DELIVERY.inspect_document(document))))
        entity.dxf.text = text.replace('楼', '?')
        checks = {c['name']:c['passed'] for c in DELIVERY.compare(original, DELIVERY.inspect_document(document))}
        self.assertFalse(checks['texts'])
        self.assertFalse(checks['records'])

    def test_closed_flag_is_validated_independently_of_vertices(self):
        document = sample()
        original = DELIVERY.inspect_document(document)
        polyline = document.modelspace().query('LWPOLYLINE').first
        points = list(polyline.get_points())
        polyline.closed = False
        self.assertEqual(points, list(polyline.get_points()))
        result = DELIVERY.inspect_document(document)
        self.assertEqual(original['closedPolylineCount'], 1)
        self.assertEqual(result['closedPolylineCount'], 0)
        self.assertFalse(next(c['passed'] for c in DELIVERY.compare(original, result) if c['name'] == 'records'))

    def test_text_position_size_rotation_are_not_lost_in_text_only_comparison(self):
        document = sample()
        original = DELIVERY.inspect_document(document)
        document.modelspace().query('TEXT').first.dxf.rotation = 90
        checks = {c['name']:c['passed'] for c in DELIVERY.compare(original, DELIVERY.inspect_document(document))}
        self.assertTrue(checks['texts'])
        self.assertFalse(checks['records'])

    def test_unsupported_entity_is_rejected_instead_of_omitted(self):
        document = sample()
        document.modelspace().add_arc((0, 0), 20, 0, 90)
        with self.assertRaisesRegex(ValueError, 'Unsupported entity ARC'):
            DELIVERY.inspect_document(document)

    def test_existing_output_is_not_overwritten(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            source, output = root / 'source.dxf', root / 'existing.dwg'
            sample().saveas(source)
            output.write_bytes(b'user-existing-file')
            args = SimpleNamespace(input=source, output=output, bin_dir=root/'absent', version='R2018')
            with self.assertRaisesRegex(ValueError, 'new .dwg'):
                DELIVERY.convert(args)
            self.assertEqual(output.read_bytes(), b'user-existing-file')

    def test_prepared_saved_view_covers_entities_without_changing_them(self):
        document = sample()
        original = DELIVERY.inspect_document(document)
        DELIVERY.prepare_view(document)
        self.assertTrue(all(c['passed'] for c in DELIVERY.compare(original, DELIVERY.inspect_document(document))))
        view, checks = DELIVERY.check_view(document)
        self.assertTrue(all(c['passed'] for c in checks))
        self.assertEqual(view['headerExtmin'], view['layoutExtmin'])
        self.assertTrue(all(abs(n) < 1e19 for n in view['headerExtmin'] + view['headerExtmax']))

    def test_sentinel_extents_and_wrong_saved_view_are_rejected(self):
        document = sample()
        DELIVERY.prepare_view(document)
        document.header['$EXTMIN'] = (1e20, 1e20, 1e20)
        document.header['$EXTMAX'] = (-1e20, -1e20, -1e20)
        document.viewports.get_config('*Active')[0].dxf.center = (1000000, 1000000)
        _, checks = DELIVERY.check_view(document)
        checks = {c['name']:c['passed'] for c in checks}
        self.assertFalse(checks['headerExtentsCoverGeometry'])
        self.assertFalse(checks['savedActiveViewportCoversGeometry'])


if __name__ == '__main__':
    unittest.main()
