"""Batch orchestration guards. The fake runtime tests do not claim CAD conversion.

The actual native integration is separately executed with explicit LibreDWG
0.15 and retained per-sheet reports; these tests run without that executable.
"""
import importlib.util
import json
from pathlib import Path
from types import SimpleNamespace
import tempfile
import unittest
from unittest import mock
import zipfile

SCRIPT = Path(__file__).resolve().parent.parent / 'scripts' / 'export-production-dwg.py'
SPEC = importlib.util.spec_from_file_location('production_dwg', SCRIPT)
BATCH = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(BATCH)


def fixture(root):
    source = root / 'delivery'
    source.mkdir()
    index, files = [], []
    for number, discipline in enumerate(['site', 'structure'], 1):
        name = f'drawings/{discipline}/sheet-{number}.dxf'
        data = f'SYNTHETIC ORCHESTRATION INPUT {number}'.encode()
        path = source / name
        path.parent.mkdir(parents=True)
        path.write_bytes(data)
        files.append({'name': name, 'mime': 'application/dxf', 'bytes': len(data), 'sha256': BATCH.sha(data)})
        index.append({'format': 'tensorarchitect-production-sheet', 'schemaVersion': 1,
                      'id': f'sheet-{number}', 'title': '合成编排测试', 'discipline': discipline,
                      'modelSpaceUnit': 'mm', 'sourceInputSHA256': str(number)*64, 'dxf': name})
    reference = source / 'bim-and-coordination' / 'reference.dxf'
    reference.parent.mkdir()
    reference.write_bytes(b'UNSELECTED BIM REFERENCE')
    files.append({'name': reference.relative_to(source).as_posix(), 'mime': 'application/dxf',
                  'bytes': reference.stat().st_size, 'sha256': BATCH.sha(reference.read_bytes())})
    manifest = {'format': 'tensorarchitect-production-delivery', 'schemaVersion': 1,
                'workspaceSHA256': 'a'*64, 'drawingCount': len(index), 'files': files}
    save_index(source, manifest, index)
    return source, manifest, index


def save_index(source, manifest, index):
    data = BATCH.json_bytes(index)
    (source/'drawing-index.json').write_bytes(data)
    manifest['files'] = [r for r in manifest['files'] if r['name'] != 'drawing-index.json']
    manifest['files'].append({'name': 'drawing-index.json', 'mime': 'application/json',
                              'bytes': len(data), 'sha256': BATCH.sha(data)})
    (source/'manifest.json').write_bytes(BATCH.json_bytes(manifest))


class FakeRuntime:
    """Produces explicit fake bytes solely to exercise orchestration branches."""
    def __init__(self, fail_number=None, mutate_source=None, contradictory=False):
        self.calls = []
        self.fail_number = fail_number
        self.mutate_source = mutate_source
        self.contradictory = contradictory

    def checked_runtime(self, directory):
        return {'syntheticTestOnly': True, 'version': 'not-a-CAD-runtime'}

    def convert(self, args):
        self.calls.append(args)
        if self.mutate_source:
            self.mutate_source.write_bytes(b'CHANGED DURING TEST')
            self.mutate_source = None
        if len(self.calls) == self.fail_number:
            return {'status': 'readback-failed', 'conversionExecuted': True,
                    'checks': [{'name': 'synthetic', 'passed': False}]}
        data = b'AC1032' + b'SYNTHETIC TEST BYTES; NOT A VALID DWG'
        Path(args.output).write_bytes(data)
        checks = [{'name': 'synthetic-test-only', 'passed': not self.contradictory}]
        return {'status': 'converted-and-readback-checked', 'conversionExecuted': True,
                'actualSignature': 'AC1032', 'checks': checks, 'normalizationChecks': checks,
                'preparedViewChecks': checks, 'outputInspection': {'auditErrors': [], 'auditFixes': []},
                'output': {'bytes': len(data), 'sha256': BATCH.sha(data)}, 'syntheticTestOnly': True}


class ProductionDWGBatchTests(unittest.TestCase):
    def test_selection_only_uses_authenticated_top_level_production_index(self):
        with tempfile.TemporaryDirectory() as d:
            source, _, _ = fixture(Path(d))
            selected = BATCH.load_selection(source)['selected']
            self.assertEqual(len(selected), 2)
            self.assertTrue(all(s['name'].startswith('drawings/') for s in selected))
            self.assertFalse(any('bim-and-coordination' in s['name'] for s in selected))

    def test_manifest_and_index_tamper_are_rejected_before_output_creation(self):
        for selected in (True, False):
            with self.subTest(selected=selected), tempfile.TemporaryDirectory() as d:
                root = Path(d)
                source, _, index = fixture(root)
                path = source / (index[0]['dxf'] if selected else 'drawing-index.json')
                path.write_bytes(path.read_bytes()+b' ')
                with self.assertRaisesRegex(ValueError, 'Manifest content mismatch'):
                    BATCH.run_batch(source, root/'output', root, converter=FakeRuntime())
                self.assertFalse((root/'output').exists())

    def test_paths_case_collisions_and_bim_reference_index_are_rejected(self):
        for path in ('../escape.dxf', '/absolute.dxf', 'drawings/site/CON.dxf',
                     'drawings\\site\\x.dxf', 'drawings/site/x.dxf ', 'drawings//site/x.dxf'):
            with self.subTest(path=path), self.assertRaises(ValueError):
                BATCH.portable_path(path)
        with tempfile.TemporaryDirectory() as d:
            source, manifest, index = fixture(Path(d))
            index[0]['dxf'] = 'bim-and-coordination/reference.dxf'
            save_index(source, manifest, index)
            with self.assertRaisesRegex(ValueError, 'Only top-level'):
                BATCH.load_selection(source)
            duplicate = dict(manifest['files'][0])
            duplicate['name'] = duplicate['name'].upper()
            manifest['files'].append(duplicate)
            (source/'manifest.json').write_bytes(BATCH.json_bytes(manifest))
            with self.assertRaisesRegex(ValueError, 'case-colliding'):
                BATCH.load_selection(source)

    def test_selected_file_or_parent_symlink_and_existing_output_are_never_followed(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            source, _, index = fixture(root)
            original = source / index[0]['dxf']
            moved = root/'outside.dxf'
            moved.write_bytes(original.read_bytes())
            original.unlink()
            original.symlink_to(moved)
            with self.assertRaisesRegex(ValueError, 'Symbolic links'):
                BATCH.load_selection(source)
            original.unlink(); original.write_bytes(moved.read_bytes())
            link = root/'delivery-link'; link.symlink_to(source, target_is_directory=True)
            with self.assertRaisesRegex(ValueError, 'Symbolic links'):
                BATCH.load_selection(link)
            existing = root/'existing'; existing.mkdir(); marker=existing/'user-file'; marker.write_text('retain')
            with self.assertRaisesRegex(ValueError, 'completely new'):
                BATCH.run_batch(source, existing, root, converter=FakeRuntime())
            self.assertEqual(marker.read_text(), 'retain')

    def test_successful_orchestration_writes_each_report_hash_snapshot_and_real_zip_bytes(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            source, _, _ = fixture(root)
            before = {p.relative_to(source).as_posix(): p.read_bytes() for p in source.rglob('*') if p.is_file()}
            runtime, events = FakeRuntime(), []
            result = BATCH.run_batch(source, root/'output', root, converter=runtime, progress=events.append)
            summary, manifest = result['summary'], result['manifest']
            self.assertEqual(summary['status'], 'completed-and-readback-checked')
            self.assertEqual(summary['convertedSheets'], 2)
            self.assertEqual(summary['failedSheets'], 0)
            self.assertTrue(summary['sourceUnchanged'])
            self.assertFalse(summary['engineeringApproved'])
            self.assertFalse(summary['readyForConstruction'])
            self.assertEqual([e['processed'] for e in events], [1, 2])
            self.assertTrue(all(Path(c.input).is_relative_to(root/'output'/'inputs') for c in runtime.calls))
            self.assertEqual(before, {p.relative_to(source).as_posix(): p.read_bytes() for p in source.rglob('*') if p.is_file()})
            archive = root/'output'/result['archive']['name']
            self.assertEqual(BATCH.sha(archive.read_bytes()), result['archive']['sha256'])
            with zipfile.ZipFile(archive) as package:
                self.assertIsNone(package.testzip())
                self.assertEqual(len(package.namelist()), len(manifest['files'])+1)
                for record in manifest['files']:
                    data = package.read(record['name'])
                    self.assertEqual(len(data), record['bytes'])
                    self.assertEqual(BATCH.sha(data), record['sha256'])
            self.assertFalse((root/'output'/'production-native-dwg.zip.pending').exists())

    def test_failed_or_contradictory_conversion_preserves_evidence_and_never_summarizes_pass(self):
        for runtime in (FakeRuntime(fail_number=1), FakeRuntime(contradictory=True)):
            with self.subTest(runtime=runtime), tempfile.TemporaryDirectory() as d:
                root = Path(d); source, _, _ = fixture(root)
                result = BATCH.run_batch(source, root/'output', root, converter=runtime)
                self.assertEqual(result['summary']['status'], 'requires-correction')
                self.assertGreater(result['summary']['failedSheets'], 0)
                self.assertEqual(result['manifest']['status'], 'requires-correction')
                self.assertEqual(len(list((root/'output'/'reports').rglob('*.json'))), 2)
                self.assertEqual(len(list((root/'output'/'inputs').rglob('*.dxf'))), 2)
                self.assertTrue((root/'output'/result['archive']['name']).is_file())

    def test_source_mutation_is_detected_even_if_all_snapshot_conversions_pass(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d); source, _, index = fixture(root)
            result = BATCH.run_batch(source, root/'output', root,
                                     converter=FakeRuntime(mutate_source=source/index[0]['dxf']))
            self.assertEqual(result['summary']['convertedSheets'], 2)
            self.assertFalse(result['summary']['sourceUnchanged'])
            self.assertEqual(result['summary']['status'], 'requires-correction')

    def test_packaging_failure_downgrades_persistent_summary_and_does_not_publish_zip(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d); source, _, _ = fixture(root)
            with mock.patch.object(BATCH.os, 'link', side_effect=OSError('synthetic publish failure')):
                with self.assertRaisesRegex(OSError, 'synthetic publish failure'):
                    BATCH.run_batch(source, root/'output', root, converter=FakeRuntime())
            summary=json.loads((root/'output'/'execution-summary.json').read_text())
            manifest=json.loads((root/'output'/'manifest.json').read_text())
            self.assertEqual(summary['phase'], 'package-failed')
            self.assertEqual(summary['status'], 'requires-correction')
            self.assertEqual(manifest['status'], 'requires-correction')
            self.assertFalse((root/'output'/'production-native-dwg.zip').exists())
            self.assertTrue((root/'output'/'production-native-dwg.zip.pending').exists())

    def test_duplicate_json_keys_and_nonfinite_values_do_not_bypass_preflight(self):
        for value in (b'{"files":[],"files":[]}', b'{"value":NaN}', b'{"__proto__":{}}'):
            with self.subTest(value=value), self.assertRaises(ValueError):
                BATCH.strict_json(value, 'test')


if __name__ == '__main__':
    unittest.main()
