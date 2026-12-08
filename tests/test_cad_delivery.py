"""Real DXF parser/CLI checks. No test fabricates a DWG or a successful converter."""
from __future__ import annotations

import copy
import hashlib
import importlib.util
import json
import math
from pathlib import Path
import subprocess
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest import mock

import ezdxf
from ezdxf.addons import odafc
from ezdxf.math import Vec3

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / 'scripts' / 'cad-delivery.py'
SPEC = importlib.util.spec_from_file_location('tensorarchitect_cad_delivery', SCRIPT)
CAD = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(CAD)


class CadDeliveryTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.directory = tempfile.TemporaryDirectory(prefix='ta-real-cad-test-')
        cls.folder = Path(cls.directory.name)
        # Exercise the actual platform generator, not a handmade replacement DXF.
        generator = (
            "import {createAuthoringDemoProject} from './dist/core/bim-authoring-commands.js';"
            "import {exportBimDrawingDXF} from './dist/core/bim-drawings.js';"
            "process.stdout.write(exportBimDrawingDXF(createAuthoringDemoProject()));"
        )
        cls.generated = subprocess.check_output(['node', '--input-type=module', '-e', generator], cwd=ROOT)
        cls.source = cls.folder / 'platform-generated.dxf'
        cls.source.write_bytes(cls.generated)

    @classmethod
    def tearDownClass(cls):
        cls.directory.cleanup()

    def cli(self, *arguments):
        process = subprocess.run([sys.executable, str(SCRIPT), *map(str, arguments)], cwd=ROOT, capture_output=True, text=True)
        self.assertTrue(process.stdout, process.stderr)
        return process.returncode, json.loads(process.stdout)

    def test_actual_platform_output_is_read_by_independent_ezdxf(self):
        document = ezdxf.readfile(self.source)
        report = CAD.inspect_document(document)
        self.assertEqual(report['insunits'], 4)
        self.assertGreater(report['entityCounts'].get('LINE', 0), 0)
        self.assertGreater(report['entityCounts'].get('TEXT', 0), 0)
        self.assertIn('TA_DIM', report['layers'])
        self.assertIn('Model', report['layouts'])
        self.assertEqual(report['auditErrors'], [])
        self.assertEqual(report['auditFixes'], [])
        self.assertTrue(any('mm' in text for text in report['texts']))
        self.assertIsNotNone(report['bounds'])
        self.assertTrue(all(math.isfinite(number) for point in report['bounds'].values() for number in point))
        self.assertEqual(report['boundsStatus'], 'available')
        self.assertEqual(report['numericAttributes']['status'], 'finite')
        self.assertEqual(report['numericAttributes']['nonFiniteEntityCount'], 0)

    def test_cli_inspection_preserves_actual_file_hash_and_disclaims_approval(self):
        code, report = self.cli('inspect', '--input', self.source)
        self.assertEqual(code, 0)
        self.assertEqual(report['status'], 'dxf-inspected')
        self.assertEqual(report['input']['sha256'], hashlib.sha256(self.generated).hexdigest())
        self.assertEqual(report['input']['bytes'], len(self.generated))
        self.assertFalse(report['conversionExecuted'])
        self.assertFalse(report['engineeringApproved'])
        self.assertEqual(report['cadApplicationVisualReview'], 'not-run')

    def test_actual_unconfigured_oda_returns_no_dwg(self):
        if odafc.is_installed():
            self.skipTest('Native ODA is actually installed; absence branch is inapplicable')
        code, status = self.cli('status')
        self.assertEqual(code, 3)
        self.assertEqual(status['status'], 'executor-unconfigured')
        self.assertTrue(status['dxfReader'])
        self.assertFalse(status['dwgConverterInstalled'])
        self.assertFalse(status['conversionExecuted'])
        output = self.folder / 'must-not-exist.dwg'
        code, report = self.cli('convert', '--input', self.source, '--output', output, '--version', 'R2018')
        self.assertEqual(code, 3)
        self.assertEqual(report['status'], 'executor-unconfigured')
        self.assertFalse(report['conversionExecuted'])
        self.assertFalse(output.exists())
        self.assertNotIn('output', report)

    def test_cli_rejects_wrong_input_suffix_and_invalid_contents(self):
        wrong = self.folder / 'actually-dxf.dwg'
        wrong.write_bytes(self.generated)
        code, report = self.cli('inspect', '--input', wrong)
        self.assertEqual(code, 2)
        self.assertEqual(report['status'], 'failed')
        malformed = self.folder / 'malformed.dxf'
        malformed.write_text('This is not a DXF file.', encoding='utf-8')
        code, report = self.cli('inspect', '--input', malformed)
        self.assertEqual(code, 2)
        self.assertEqual(report['status'], 'failed')

    def test_empty_dxf_and_undeclared_units_do_not_become_conversion_inputs(self):
        empty = self.folder / 'empty.dxf'
        document = ezdxf.new('R2018')
        document.saveas(empty)
        code, report = self.cli('inspect', '--input', empty)
        self.assertEqual(code, 2)
        self.assertEqual(report['status'], 'requires-correction')
        no_units = self.folder / 'no-units.dxf'
        document.header['$INSUNITS'] = 0
        document.modelspace().add_line((0, 0), (1, 1))
        document.saveas(no_units)
        output = self.folder / 'no-units.dwg'
        code, report = self.cli('convert', '--input', no_units, '--output', output)
        self.assertEqual(code, 2)
        self.assertEqual(report['status'], 'failed')
        self.assertIn('millimetres', report['message'])
        self.assertFalse(output.exists())

    @unittest.skipIf(sys.platform == 'win32', 'POSIX executable permission check')
    def test_explicit_converter_requires_executable_and_does_not_download_one(self):
        not_executable = self.folder / 'plain-file-not-a-converter'
        not_executable.write_text('This is a plain test input file.', encoding='utf-8')
        not_executable.chmod(0o600)
        code, report = self.cli('status', '--converter', not_executable)
        self.assertEqual(code, 2)
        self.assertEqual(report['status'], 'failed')
        self.assertIn('executable', report['message'])

    def test_bounded_readback_comparison_detects_metadata_and_bounds_changes(self):
        source = CAD.inspect_document(ezdxf.readfile(self.source))
        self.assertTrue(all(row['passed'] for row in CAD.compare(source, copy.deepcopy(source))))
        mutations = {
            'insunits': lambda item: item.update(insunits=6),
            'entityCounts': lambda item: item['entityCounts'].update(LINE=0),
            'texts': lambda item: item['texts'].append('lost or changed drawing label'),
            'geometryBounds': lambda item: item['bounds']['max'].__setitem__(0, item['bounds']['max'][0] + 1),
            'readbackAudit': lambda item: item['auditFixes'].append({'code': 1, 'message': 'a real parser repair would block acceptance'}),
        }
        for key, mutate in mutations.items():
            changed = copy.deepcopy(source)
            mutate(changed)
            checks = {row['name']: row['passed'] for row in CAD.compare(source, changed)}
            self.assertFalse(checks[key], key)

    def nested_attribute_document(self):
        """Real ezdxf blocks; malformed numeric values simulate a decoded DXF.

        Namespace injection intentionally bypasses setters which may correct a
        NaN text height. The file is then written and independently read below.
        No original DWG or project drawing is used by this fixture.
        """
        document = ezdxf.new('R2018')
        document.units = 4
        inner = document.blocks.new('INNER_ATTRIBUTE_BLOCK')
        inner.add_line((0, 0), (10, 10))
        definition = inner.add_attdef('AXIS', insert=(1, 1), text='A', height=1)
        outer = document.blocks.new('OUTER_ATTRIBUTE_BLOCK')
        nested = outer.add_blockref(inner.name, (20, 0))
        attribute = nested.add_attrib('AXIS', 'A', (1, 1), dxfattribs={'height': 1})
        attribute.dxf.__dict__['insert'] = Vec3(math.nan, math.nan, 0)
        attribute.dxf.__dict__['height'] = math.nan
        attribute.dxf.__dict__['rotation'] = math.inf
        definition.dxf.__dict__['insert'] = Vec3(0, -math.inf, 0)
        document.modelspace().add_line((0, 0), (100, 100))
        document.modelspace().add_blockref(outer.name, (100, 200))
        return document, attribute.dxf.handle, definition.dxf.handle

    def test_nested_attribute_nan_is_detected_despite_clean_audit_and_finite_bounds(self):
        document, attribute_handle, definition_handle = self.nested_attribute_document()
        path = self.folder / 'nested-nonfinite-attributes.dxf'
        document.saveas(path)
        before = hashlib.sha256(path.read_bytes()).hexdigest()
        readback = ezdxf.readfile(path)
        report = CAD.inspect_document(readback)
        # These two older acceptance conditions both pass for this actual DXF.
        self.assertEqual(report['auditErrors'], [])
        self.assertEqual(report['auditFixes'], [])
        self.assertEqual(report['boundsStatus'], 'available')
        self.assertTrue(all(math.isfinite(v) for point in report['bounds'].values() for v in point))
        numeric = report['numericAttributes']
        self.assertEqual(numeric['status'], 'non-finite-values')
        self.assertEqual(numeric['nonFiniteEntityCount'], 2)
        self.assertEqual(numeric['nonFiniteAttributeCount'], 4)
        self.assertEqual(numeric['nonFiniteValueCount'], 5)
        self.assertEqual(numeric['scanErrorCount'], 0)
        evidence = {(sample['handle'], sample['type'], sample['field']) for sample in numeric['samples']}
        self.assertIn((attribute_handle, 'ATTRIB', 'insert[0]'), evidence)
        self.assertIn((attribute_handle, 'ATTRIB', 'height'), evidence)
        self.assertIn((attribute_handle, 'ATTRIB', 'rotation'), evidence)
        self.assertIn((definition_handle, 'ATTDEF', 'insert[1]'), evidence)
        self.assertTrue(math.isnan(readback.entitydb[attribute_handle].dxf.insert.x))
        self.assertTrue(math.isnan(readback.entitydb[attribute_handle].dxf.height))
        # Diagnostic JSON uses string labels; invalid JSON NaN/Infinity is absent.
        json.dumps(report, allow_nan=False)
        self.assertEqual(hashlib.sha256(path.read_bytes()).hexdigest(), before)

    def test_nonfinite_dxf_is_rejected_before_conversion_and_source_remains_identical(self):
        document, _, _ = self.nested_attribute_document()
        path = self.folder / 'reject-before-converter.dxf'
        document.saveas(path)
        before = path.read_bytes()
        output = self.folder / 'nonfinite-must-not-be-published.dwg'
        code, report = self.cli('inspect', '--input', path)
        self.assertEqual(code, 2)
        self.assertEqual(report['status'], 'requires-correction')
        self.assertFalse(report['conversionExecuted'])
        self.assertEqual(report['input']['sha256'], hashlib.sha256(before).hexdigest())
        code, report = self.cli('convert', '--input', path, '--output', output)
        self.assertEqual(code, 2)
        self.assertEqual(report['status'], 'requires-correction')
        self.assertFalse(report['conversionExecuted'])
        self.assertIn('upstream DWG corruption is not established', report['message'])
        self.assertNotIn('output', report)
        self.assertFalse(output.exists())
        self.assertEqual(path.read_bytes(), before)
        args = SimpleNamespace(command='convert', input=str(path), output=str(output), version='R2018', converter=None)
        # An invalid numeric input cannot even reach runtime availability probing.
        with mock.patch.object(odafc, 'is_installed', side_effect=AssertionError('converter path must not be reached')):
            self.assertEqual(CAD.run(args)['status'], 'requires-correction')
        self.assertFalse(output.exists())

    def test_readback_comparison_rejects_equal_nonfinite_reports_with_normal_bounds(self):
        document, _, _ = self.nested_attribute_document()
        invalid = CAD.inspect_document(document)
        checks = {row['name']: row['passed'] for row in CAD.compare(invalid, copy.deepcopy(invalid))}
        self.assertTrue(checks['geometryBounds'])
        self.assertTrue(checks['readbackAudit'])
        self.assertFalse(checks['sourceNumericAttributes'])
        self.assertFalse(checks['readbackNumericAttributes'])
        valid = CAD.inspect_document(ezdxf.readfile(self.source))
        only_numeric_changed = copy.deepcopy(valid)
        only_numeric_changed['numericAttributes'] = invalid['numericAttributes']
        checks = {row['name']: row['passed'] for row in CAD.compare(valid, only_numeric_changed)}
        self.assertTrue(checks['sourceNumericAttributes'])
        self.assertFalse(checks['readbackNumericAttributes'])

    def test_scan_samples_are_bounded_and_destroyed_entities_are_excluded(self):
        document = ezdxf.new('R2018')
        document.modelspace().add_line((0, 0), (1, 1))
        block = document.blocks.new('BOUNDED_ATTRIBUTES')
        reference = document.modelspace().add_blockref(block.name, (10, 20))
        for index in range(CAD.NUMERIC_SAMPLE_LIMIT + 1):
            attribute = reference.add_attrib('AXIS' + str(index), str(index), (1, 1), dxfattribs={'height': 1})
            attribute.dxf.__dict__['insert'] = Vec3(math.nan, 0, 0)
        dead = block.add_attdef('DELETED', insert=(0, 0), height=1)
        dead.dxf.__dict__['height'] = math.nan
        dead.destroy()
        numeric = CAD.inspect_numeric_attributes(document)
        self.assertEqual(numeric['nonFiniteEntityCount'], CAD.NUMERIC_SAMPLE_LIMIT + 1)
        self.assertEqual(numeric['nonFiniteAttributeCount'], CAD.NUMERIC_SAMPLE_LIMIT + 1)
        self.assertEqual(len(numeric['samples']), CAD.NUMERIC_SAMPLE_LIMIT)
        self.assertTrue(numeric['samplesTruncated'])
        self.assertTrue(all(sample['type'] == 'ATTRIB' for sample in numeric['samples']))
        with self.assertRaises(ValueError):
            CAD.inspect_numeric_attributes(document, sample_limit=CAD.NUMERIC_SAMPLE_LIMIT + 1)

    def test_bounds_failure_is_diagnostic_and_cannot_be_accepted_as_empty_geometry(self):
        args = SimpleNamespace(command='inspect', input=str(self.source), output=None, version='R2018', converter=None)
        with mock.patch('ezdxf.bbox.extents', side_effect=ArithmeticError('bounded fixture: extents unavailable')):
            report = CAD.run(args)
        self.assertEqual(report['status'], 'requires-correction')
        inspected = report['inputInspection']
        self.assertEqual(inspected['boundsStatus'], 'unavailable')
        self.assertIsNone(inspected['bounds'])
        self.assertTrue(inspected['boundsDiagnostics'])
        self.assertEqual(inspected['numericAttributes']['status'], 'finite')
        checks = {row['name']: row['passed'] for row in CAD.compare(inspected, copy.deepcopy(inspected))}
        self.assertFalse(checks['geometryBounds'])

    def test_readback_infinite_bounds_and_legacy_unscanned_reports_cannot_pass(self):
        report = CAD.inspect_document(ezdxf.readfile(self.source))
        report['bounds']['max'][0] = math.inf
        checks = {row['name']: row['passed'] for row in CAD.compare(report, copy.deepcopy(report))}
        self.assertFalse(checks['geometryBounds'])  # math.isclose(inf, inf) alone would pass.
        del report['numericAttributes']
        checks = {row['name']: row['passed'] for row in CAD.compare(report, copy.deepcopy(report))}
        self.assertFalse(checks['sourceNumericAttributes'])
        self.assertFalse(checks['readbackNumericAttributes'])


if __name__ == '__main__':
    unittest.main()
