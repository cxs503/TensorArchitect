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
import unittest

import ezdxf
from ezdxf.addons import odafc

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


if __name__ == '__main__':
    unittest.main()
