"""Portable-source packaging tests using only synthetic standard-library fixtures.

The fixture's runtime and license placeholders test byte retention and gates;
they are not real engineering execution, usable runtimes or license copies.
The complete release still has to pass the unchanged Cloudflare asset size gate.
"""
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from zipfile import ZipFile, ZIP_DEFLATED
import zlib


SCRIPT = Path(__file__).resolve().parents[1] / 'scripts/source-archive.py'
VERSION = '9.8.7-test'
PREFIX = 'TensorArchitect/'
BIM_FILES = [
    'dist/vendor/web-ifc/web-ifc.wasm', 'dist/vendor/web-ifc/web-ifc-api.js',
    'dist/vendor/web-ifc/LICENSE.md', 'dist/vendor/web-ifc/PROVENANCE.json',
    'scripts/blender-bim-bridge.py', 'scripts/validate-bim-integrated.mjs',
    'scripts/validate-bim-integrated.py', 'scripts/validate-bim-integrated-spatial.py',
    'examples/bim-integrated-acceptance.tensorarchitect-building.json',
    '.github/workflows/verify.yml',
]
NATIVE_FILES = [
    'native/native-dwg-runtime.json', 'native/native-dwg-bridge.c',
    'native/generate-native-dwg-template.py', 'scripts/build-native-dwg-wasm.sh',
    'scripts/restore-native-dwg-assets.mjs', 'dist/native-dwg.html',
    'dist/native-dwg-worker.js', 'dist/vendor/native-dwg/GPL-3.0.txt',
    'dist/vendor/native-dwg/PROVENANCE.json',
    'dist/vendor/native-dwg/corresponding-source.zip',
    'dist/vendor/native-dwg/native-dwg-engine.js',
    'dist/vendor/native-dwg/native-dwg-engine.wasm',
]
PLANNING_FILES = [
    'AGENTS.md', 'docs/PLATFORM_MASTER_PLAN.md', 'docs/DEVELOPMENT_STATE.md',
    'docs/planning/platform-plan.json', 'docs/planning/IMPLEMENTATION_MAP.md',
    'scripts/render-platform-plan.mjs', 'scripts/verify-platform-plan.mjs',
    'tests/platform-plan.test.mjs', 'tests/test_source_archive.py',
    '.github/PULL_REQUEST_TEMPLATE.md',
]
RETAINED_FILES = [
    'README.md', 'CHANGELOG.md', 'package-lock.json', 'drizzle.config.ts',
    '.gitignore', 'LICENSE', 'dist/index.html', 'dist/core/engineering.js',
    'dist/vendor/pdfjs/PDFJS.license', 'tests/synthetic.test.mjs',
    'docs/validation/retained-reference.json', 'docs/validation/delivery/package.zip',
    'docs/validation/render.png', 'scripts/independent-reader.py',
    'examples/project.json', 'server/project-service.mjs', 'db/schema.ts',
    'drizzle/0000-projects.sql', 'native/native-source.c',
]
EXCLUDED_FILES = [
    'dist/downloads/previous-source.zip', 'dist/server/compiled-worker.js',
    'dist/docs/generated-copy.md', 'examples/world-buildings/generated.json',
    'docs/private-model.blend', 'docs/project-worker-validation.json',
    'docs/qa-local.json', 'docs/.env', 'server/.env.production',
    'server/.dev.vars.private', 'scripts/__pycache__/reader.pyc',
    'tests/.pytest_cache/state', 'scripts/.venv/bin/python',
    'scripts/venv/bin/python', 'dist/node_modules/private.js',
    'docs/artifacts/generated.json', 'server/.wrangler/state.json',
    'docs/.openai/config.json', 'docs/.sites-local/settings.json',
    'build/not-source.json',
]
EVIDENCE = 'docs/validation/retained-reference.json'


def save(root, name, data):
    path = root / name
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)


def fixture(root):
    expected = {name: ('SYNTHETIC PACKAGING FIXTURE ONLY: ' + name + '\n').encode()
                for name in BIM_FILES + NATIVE_FILES + PLANNING_FILES + RETAINED_FILES}
    expected['package.json'] = json.dumps({'version': VERSION}).encode()
    expected['scripts/source-archive.py'] = SCRIPT.read_bytes()
    # Enough valid WASM framing for the packaging signature check; no execution.
    expected['dist/vendor/web-ifc/web-ifc.wasm'] = b'\x00asm\x01\x00\x00\x00'
    expected[EVIDENCE] = json.dumps([
        {'name': f'Synthetic frame {i}', 'revision': i % 97,
         'method': 'fixture archive compression check; no engineering execution',
         'values': [i % 31, i % 41, i % 59]} for i in range(2000)
    ], indent=2).encode()
    for name, data in expected.items():
        save(root, name, data)
    for name in EXCLUDED_FILES:
        save(root, name, b'EXCLUDED SYNTHETIC PRIVATE OR GENERATED DATA\n')
    return expected


def run_archive(root):
    return subprocess.run([sys.executable, str(root / 'scripts/source-archive.py')],
                          cwd=root, capture_output=True, text=True, timeout=30)


def archive_path(root):
    return root / f'dist/downloads/TensorArchitect-v{VERSION}-source.zip'


def raw_deflate(data, level):
    compressor = zlib.compressobj(level=level, wbits=-15)
    return compressor.compress(data) + compressor.flush()


class SourceArchiveTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.expected = fixture(self.root)

    def test_every_selected_file_and_evidence_survives_extraction_with_exact_hash(self):
        result = run_archive(self.root)
        self.assertEqual(result.returncode, 0, result.stderr)
        with ZipFile(archive_path(self.root)) as archive:
            names = archive.namelist()
            self.assertEqual(len(names), len(set(names)))
            self.assertEqual(set(names), {PREFIX + name for name in self.expected}
                             | {PREFIX + 'SOURCE-MANIFEST.json'})
            self.assertIsNone(archive.testzip())
            manifest = json.loads(archive.read(PREFIX + 'SOURCE-MANIFEST.json'))
            self.assertEqual(manifest['version'], VERSION)
            self.assertEqual(manifest['requiredBimFiles'], BIM_FILES)
            self.assertEqual(manifest['requiredNativeDwgFiles'], NATIVE_FILES)
            self.assertEqual(manifest['requiredPlanningFiles'], PLANNING_FILES)
            entries = {row['path']: row for row in manifest['files']}
            self.assertEqual(len(entries), len(manifest['files']))
            self.assertEqual(set(entries), set(self.expected))
            extracted = self.root / 'extracted'
            archive.extractall(extracted)
            for name, original in self.expected.items():
                with self.subTest(path=name):
                    actual = (extracted / PREFIX / name).read_bytes()
                    self.assertEqual(actual, original)
                    self.assertEqual(entries[name]['bytes'], len(actual))
                    self.assertEqual(entries[name]['sha256'], hashlib.sha256(actual).hexdigest())
            # Fixed prior evidence, copyright and corresponding source must be
            # byte-identical, and packaging must not rewrite any original file.
            for name, original in self.expected.items():
                self.assertEqual((self.root / name).read_bytes(), original)

    def test_explicit_zipinfo_entries_use_level_nine_standard_deflate(self):
        result = run_archive(self.root)
        self.assertEqual(result.returncode, 0, result.stderr)
        data = self.expected[EVIDENCE]
        best, default = raw_deflate(data, 9), raw_deflate(data, -1)
        self.assertLess(len(best), len(default), 'Fixture must distinguish compression levels')
        with ZipFile(archive_path(self.root)) as archive:
            self.assertTrue(all(info.compress_type == ZIP_DEFLATED for info in archive.infolist()))
            self.assertEqual(archive.getinfo(PREFIX + EVIDENCE).compress_size, len(best))
            self.assertEqual(archive.read(PREFIX + EVIDENCE), data)

    def test_every_required_planning_contract_file_is_mandatory(self):
        for name in PLANNING_FILES:
            with self.subTest(path=name):
                path = self.root / name
                path.unlink()
                try:
                    result = run_archive(self.root)
                    self.assertNotEqual(result.returncode, 0)
                    self.assertIn('Portable planning source archive is missing required files: ' + name,
                                  result.stderr)
                finally:
                    path.write_bytes(self.expected[name])

    def test_missing_native_corresponding_source_and_vendor_licenses_fail_closed(self):
        for name in ['dist/vendor/native-dwg/corresponding-source.zip',
                     'dist/vendor/native-dwg/GPL-3.0.txt', 'dist/vendor/web-ifc/LICENSE.md']:
            with self.subTest(path=name):
                path = self.root / name
                path.unlink()
                try:
                    result = run_archive(self.root)
                    self.assertNotEqual(result.returncode, 0)
                    self.assertIn('source archive is missing required files: ' + name, result.stderr)
                finally:
                    path.write_bytes(self.expected[name])

    def test_symlink_sources_are_not_followed_and_cannot_satisfy_required_files(self):
        outside = self.root / 'outside'
        outside.mkdir()
        (outside / 'secret.txt').write_bytes(b'NEVER_ARCHIVE_EXTERNAL_SENTINEL')
        (self.root / 'docs/linked.txt').symlink_to(outside / 'secret.txt')
        (self.root / 'scripts/linked-directory').symlink_to(outside, target_is_directory=True)
        result = run_archive(self.root)
        self.assertEqual(result.returncode, 0, result.stderr)
        with ZipFile(archive_path(self.root)) as archive:
            self.assertNotIn(PREFIX + 'docs/linked.txt', archive.namelist())
            self.assertFalse(any('/linked-directory/' in name for name in archive.namelist()))
            self.assertTrue(all(b'NEVER_ARCHIVE_EXTERNAL_SENTINEL' not in archive.read(name)
                                for name in archive.namelist()))
        (self.root / 'AGENTS.md').unlink()
        (self.root / 'AGENTS.md').symlink_to(outside / 'secret.txt')
        result = run_archive(self.root)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('missing required files: AGENTS.md', result.stderr)

    def test_symlink_archive_destinations_are_rejected_without_writing_through(self):
        relatives = ['dist', 'dist/downloads', f'dist/downloads/TensorArchitect-v{VERSION}-source.zip']
        for index, name in enumerate(relatives):
            with self.subTest(path=name):
                root = self.root / f'destination-fixture-{index}'
                fixture(root)
                destination = root / name
                outside = self.root / f'outside-destination-{index}'
                if destination.exists():
                    destination.rename(outside)
                else:
                    outside.write_bytes(b'EXISTING OUTPUT MUST NOT BE OVERWRITTEN')
                before = {str(p.relative_to(outside)): p.read_bytes() for p in outside.rglob('*')
                          if p.is_file()} if outside.is_dir() else outside.read_bytes()
                destination.symlink_to(outside, target_is_directory=outside.is_dir())
                result = run_archive(root)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn('destination must not be a symbolic link', result.stderr)
                after = {str(p.relative_to(outside)): p.read_bytes() for p in outside.rglob('*')
                         if p.is_file()} if outside.is_dir() else outside.read_bytes()
                self.assertEqual(after, before)

    def test_invalid_version_cannot_escape_the_download_directory(self):
        for version in ['../outside', '1.0.0/../../outside', 'v1.0.0', '1.0.0\n']:
            with self.subTest(version=version):
                save(self.root, 'package.json', json.dumps({'version': version}).encode())
                result = run_archive(self.root)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn('Invalid package version', result.stderr)
                self.assertFalse(archive_path(self.root).exists())

    def test_invalid_ifc_signature_does_not_report_a_successful_package(self):
        save(self.root, 'dist/vendor/web-ifc/web-ifc.wasm', b'SYNTHETIC INVALID WASM')
        result = run_archive(self.root)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('IFC runtime is not a WebAssembly module', result.stderr)


if __name__ == '__main__':
    unittest.main()
