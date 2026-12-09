"""Portable-source packaging tests using only synthetic standard-library fixtures.

The fixture's runtime and license placeholders test byte retention and gates;
they are not real engineering execution, usable runtimes or license copies.
The complete release still has to pass the unchanged Cloudflare asset size gate.
"""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
import warnings
from zipfile import ZipFile, ZIP_DEFLATED
import zlib


SCRIPT = Path(__file__).resolve().parents[1] / 'scripts/source-archive.py'
RESTORE_SCRIPT = SCRIPT.with_name('source-restore.py')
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
    expected['scripts/source-restore.py'] = RESTORE_SCRIPT.read_bytes()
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


def distribution_path(root):
    return root / f'dist/downloads/TensorArchitect-v{VERSION}-source-distribution.json'


def distribution(root):
    return json.loads(distribution_path(root).read_text())


def run_restore(root, output=None, extra=()):
    arguments = ['--output', str(output)] if output is not None else ['--verify-only']
    return subprocess.run([sys.executable, str(root / 'scripts/source-restore.py'),
                           '--archive', str(archive_path(root)), *arguments, *extra],
                          cwd=root, capture_output=True, text=True, timeout=30)


def package_with_limit(root, limit):
    spec = importlib.util.spec_from_file_location('source_archive_under_test', SCRIPT)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.package_source(root, asset_limit_bytes=limit)


def rewrite_package(root, name, transform):
    """Rehash the outer ZIP so negative tests reach inner content/path checks."""
    path = archive_path(root).parent / name
    with ZipFile(path) as archive:
        members = [(info, archive.read(info)) for info in archive.infolist()]
    members = transform(members)
    with ZipFile(path, 'w', ZIP_DEFLATED, compresslevel=9) as archive:
        for info, data in members:
            archive.writestr(info, data, compresslevel=9)
    index = distribution(root)
    row = next(row for row in index['packages'] if row['name'] == name)
    row.update(bytes=path.stat().st_size, sha256=hashlib.sha256(path.read_bytes()).hexdigest())
    if name == archive_path(root).name:
        with ZipFile(path) as archive:
            index['manifestSHA256'] = hashlib.sha256(archive.read(PREFIX + 'SOURCE-MANIFEST.json')).hexdigest()
    distribution_path(root).write_text(json.dumps(index))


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
        index = distribution(self.root)
        self.assertEqual(index['version'], VERSION)
        self.assertEqual([row['role'] for row in index['packages']], ['source', 'vendor'])
        all_names = []
        extracted = self.root / 'independently-extracted'
        # Independent standard-library extraction across all packages checks
        # the original fixture inventory, not just the producer's own claims.
        for row in index['packages']:
            path = archive_path(self.root).parent / row['name']
            self.assertEqual(row['bytes'], path.stat().st_size)
            self.assertLessEqual(row['bytes'], 25 * 1024 * 1024)
            self.assertEqual(row['sha256'], hashlib.sha256(path.read_bytes()).hexdigest())
            with ZipFile(path) as package:
                self.assertIsNone(package.testzip())
                all_names.extend(package.namelist())
                package.extractall(extracted)
        self.assertEqual(len(all_names), len(set(all_names)))
        self.assertEqual(set(all_names), {PREFIX + name for name in self.expected}
                         | {PREFIX + 'SOURCE-MANIFEST.json', PREFIX + 'SOURCE-README.txt'})
        with ZipFile(archive_path(self.root)) as archive:
            names = archive.namelist()
            self.assertFalse(any(name.startswith(PREFIX + 'dist/vendor/') for name in names))
            manifest = json.loads(archive.read(PREFIX + 'SOURCE-MANIFEST.json'))
            self.assertEqual(manifest['schemaVersion'], 2)
            self.assertEqual(manifest['version'], VERSION)
            self.assertEqual(manifest['requiredBimFiles'], BIM_FILES)
            self.assertEqual(manifest['requiredNativeDwgFiles'], NATIVE_FILES)
            self.assertEqual(manifest['requiredPlanningFiles'], PLANNING_FILES)
            entries = {row['path']: row for row in manifest['files']}
            self.assertEqual(len(entries), len(manifest['files']))
            self.assertEqual(set(entries), set(self.expected) | {'SOURCE-README.txt'})
            for name, original in self.expected.items():
                with self.subTest(path=name):
                    actual = (extracted / PREFIX / name).read_bytes()
                    self.assertEqual(actual, original)
                    self.assertEqual(entries[name]['bytes'], len(actual))
                    self.assertEqual(entries[name]['sha256'], hashlib.sha256(actual).hexdigest())
                    owner = next(row for row in index['packages'] if row['name'] == entries[name]['package'])
                    self.assertEqual(owner['role'], 'vendor' if name.startswith('dist/vendor/') else 'source')
            # Fixed prior evidence, copyright and corresponding source must be
            # byte-identical, and packaging must not rewrite any original file.
            for name, original in self.expected.items():
                self.assertEqual((self.root / name).read_bytes(), original)
        restored = self.root / 'restored'
        result = run_restore(self.root, restored)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(json.loads(result.stdout)['status'], 'restored')
        for name, original in self.expected.items():
            self.assertEqual((restored / PREFIX / name).read_bytes(), original)
        readme = (restored / PREFIX / 'SOURCE-README.txt').read_text()
        for row in index['packages']:
            self.assertIn(row['name'], readme)
        self.assertIn('main ZIP alone is incomplete', readme)
        self.assertIn('--verify-only', readme)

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
        relatives = ['dist', 'dist/downloads', f'dist/downloads/TensorArchitect-v{VERSION}-source.zip',
                     f'dist/downloads/TensorArchitect-v{VERSION}-source-vendor-001.zip',
                     f'dist/downloads/TensorArchitect-v{VERSION}-source-distribution.json',
                     f'dist/downloads/TensorArchitect-v{VERSION}-source-README.txt']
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

    def test_missing_companion_package_fails_before_creating_output(self):
        self.assertEqual(run_archive(self.root).returncode, 0)
        vendor = next(row for row in distribution(self.root)['packages'] if row['role'] == 'vendor')
        (archive_path(self.root).parent / vendor['name']).unlink()
        output = self.root / 'must-not-exist'
        result = run_restore(self.root, output)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('Missing source package', result.stderr)
        self.assertFalse(output.exists())

    def test_tampered_main_vendor_and_distribution_fail_before_creating_output(self):
        for target in ('source', 'vendor', 'distribution'):
            with self.subTest(target=target):
                self.assertEqual(run_archive(self.root).returncode, 0)
                index = distribution(self.root)
                if target == 'distribution':
                    index['manifestSHA256'] = '0' * 64
                    distribution_path(self.root).write_text(json.dumps(index))
                else:
                    row = next(row for row in index['packages'] if row['role'] == target)
                    path = archive_path(self.root).parent / row['name']
                    data = bytearray(path.read_bytes())
                    data[len(data) // 2] ^= 1
                    path.write_bytes(data)
                output = self.root / 'must-not-exist'
                result = run_restore(self.root, output)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn('mismatch', result.stderr)
                self.assertFalse(output.exists())

    def test_inner_file_hash_is_checked_after_a_valid_outer_package_hash(self):
        self.assertEqual(run_archive(self.root).returncode, 0)
        name = next(row['name'] for row in distribution(self.root)['packages'] if row['role'] == 'vendor')
        target = PREFIX + 'dist/vendor/native-dwg/corresponding-source.zip'

        def replace_source(members):
            return [(info, bytes([data[0] ^ 1]) + data[1:] if info.filename == target else data)
                    for info, data in members]

        rewrite_package(self.root, name, replace_source)
        output = self.root / 'must-not-exist'
        result = run_restore(self.root, output)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('Source file hash/size mismatch: dist/vendor/native-dwg/corresponding-source.zip', result.stderr)
        self.assertFalse(output.exists())

    def test_unsafe_inventory_paths_are_rejected_before_extracting(self):
        for unsafe in ('../escaped.txt', '/absolute.txt', 'docs/../../escaped.txt',
                       'docs\\escaped.txt', 'C:/escaped.txt', 'docs/CON.txt', 'docs/trailing. '):
            with self.subTest(path=unsafe):
                self.assertEqual(run_archive(self.root).returncode, 0)

                def rename_entry(members):
                    result = []
                    for info, data in members:
                        if info.filename == PREFIX + 'SOURCE-MANIFEST.json':
                            manifest = json.loads(data)
                            next(row for row in manifest['files'] if row['path'] == EVIDENCE)['path'] = unsafe
                            data = json.dumps(manifest).encode()
                        elif info.filename == PREFIX + EVIDENCE:
                            info.filename = PREFIX + unsafe
                        result.append((info, data))
                    return result

                rewrite_package(self.root, archive_path(self.root).name, rename_entry)
                output = self.root / 'must-not-exist'
                result = run_restore(self.root, output)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn('Unsafe source path', result.stderr)
                self.assertFalse(output.exists())
                self.assertFalse((self.root / 'escaped.txt').exists())

    def test_symbolic_link_zip_member_is_rejected(self):
        self.assertEqual(run_archive(self.root).returncode, 0)

        def make_symlink(members):
            for info, _ in members:
                if info.filename == PREFIX + 'README.md':
                    info.create_system = 3
                    info.external_attr = 0o120777 << 16
            return members

        rewrite_package(self.root, archive_path(self.root).name, make_symlink)
        output = self.root / 'must-not-exist'
        result = run_restore(self.root, output)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('Unsafe source ZIP member', result.stderr)
        self.assertFalse(output.exists())

    def test_unlisted_and_duplicate_zip_members_fail_closed(self):
        for extra in ('unlisted', 'duplicate'):
            with self.subTest(extra=extra):
                self.assertEqual(run_archive(self.root).returncode, 0)

                def add_member(members):
                    if extra == 'duplicate':
                        return members + [members[0]]
                    from zipfile import ZipInfo
                    return members + [(ZipInfo(PREFIX + 'unexpected.txt'), b'UNDECLARED DATA')]

                with warnings.catch_warnings():
                    warnings.simplefilter('ignore', UserWarning)
                    rewrite_package(self.root, archive_path(self.root).name, add_member)
                output = self.root / 'must-not-exist'
                result = run_restore(self.root, output)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn('duplicate, missing or unexpected members', result.stderr)
                self.assertFalse(output.exists())

    def test_restore_is_idempotent_and_conflicting_output_is_preserved(self):
        self.assertEqual(run_archive(self.root).returncode, 0)
        output = self.root / 'restored'
        first = run_restore(self.root, output)
        self.assertEqual(first.returncode, 0, first.stderr)
        before = {str(path.relative_to(output)): (path.read_bytes(), path.stat().st_mtime_ns)
                  for path in output.rglob('*') if path.is_file()}
        second = run_restore(self.root, output)
        self.assertEqual(second.returncode, 0, second.stderr)
        self.assertEqual(json.loads(second.stdout)['status'], 'already-restored')
        after = {str(path.relative_to(output)): (path.read_bytes(), path.stat().st_mtime_ns)
                 for path in output.rglob('*') if path.is_file()}
        self.assertEqual(after, before)
        edited = output / PREFIX / 'README.md'
        edited.write_bytes(b'USER MODIFICATION MUST SURVIVE')
        result = run_restore(self.root, output)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('Existing restoration differs; no files were overwritten', result.stderr)
        self.assertEqual(edited.read_bytes(), b'USER MODIFICATION MUST SURVIVE')

    def test_restoration_never_writes_through_output_symlinks(self):
        self.assertEqual(run_archive(self.root).returncode, 0)
        outside = self.root / 'outside'
        outside.mkdir()
        sentinel = outside / 'sentinel.txt'
        sentinel.write_bytes(b'UNTOUCHED EXTERNAL DATA')
        output = self.root / 'linked-output'
        output.symlink_to(outside, target_is_directory=True)
        result = run_restore(self.root, output)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('must not contain a symbolic link', result.stderr)
        self.assertEqual(list(outside.iterdir()), [sentinel])
        output.unlink()
        (output / 'TensorArchitect').mkdir(parents=True)
        (output / 'TensorArchitect/docs').symlink_to(outside, target_is_directory=True)
        result = run_restore(self.root, output)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('contains a symbolic link', result.stderr)
        self.assertEqual(sentinel.read_bytes(), b'UNTOUCHED EXTERNAL DATA')
        self.assertEqual(list(outside.iterdir()), [sentinel])

    def test_companion_input_links_and_package_path_escapes_fail_closed(self):
        self.assertEqual(run_archive(self.root).returncode, 0)
        index = distribution(self.root)
        vendor = next(row for row in index['packages'] if row['role'] == 'vendor')
        path = archive_path(self.root).parent / vendor['name']
        original = path.read_bytes()
        outside = self.root / 'outside-vendor.zip'
        outside.write_bytes(original)
        path.unlink()
        path.symlink_to(outside)
        output = self.root / 'must-not-exist'
        result = run_restore(self.root, output)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('must not contain a symbolic link', result.stderr)
        self.assertFalse(output.exists())
        path.unlink()
        path.write_bytes(original)
        vendor['name'] = '../outside-vendor.zip'
        distribution_path(self.root).write_text(json.dumps(index))
        result = run_restore(self.root, output)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('Unsafe or unsupported source package name', result.stderr)
        self.assertFalse(output.exists())
        self.assertEqual(outside.read_bytes(), original)

    def test_finished_vendor_zip_sizes_drive_splitting_and_full_reassembly(self):
        limit = 96 * 1024
        additions = {f'dist/vendor/synthetic/part-{number}.bin': os.urandom(72 * 1024)
                     for number in range(3)}
        for name, data in additions.items():
            save(self.root, name, data)
        package_with_limit(self.root, limit)
        index = distribution(self.root)
        vendors = [row for row in index['packages'] if row['role'] == 'vendor']
        self.assertGreaterEqual(len(vendors), 3)
        for row in index['packages']:
            path = archive_path(self.root).parent / row['name']
            self.assertEqual(row['bytes'], path.stat().st_size)
            self.assertLessEqual(row['bytes'], limit)
        output = self.root / 'restored'
        result = run_restore(self.root, output)
        self.assertEqual(result.returncode, 0, result.stderr)
        for name, data in {**self.expected, **additions}.items():
            self.assertEqual((output / PREFIX / name).read_bytes(), data)

    def test_oversized_file_or_core_never_replaces_a_valid_distribution(self):
        limit = 96 * 1024
        package_with_limit(self.root, limit)
        downloads = archive_path(self.root).parent
        before = {path.name: path.read_bytes() for path in downloads.iterdir() if path.is_file()}
        for name, error in [('dist/vendor/oversized.bin', 'Single source file exceeds package byte limit'),
                            ('docs/oversized.bin', 'Main source archive exceeds package byte limit')]:
            with self.subTest(path=name):
                save(self.root, name, os.urandom(128 * 1024))
                try:
                    with self.assertRaisesRegex(ValueError, error):
                        package_with_limit(self.root, limit)
                    after = {path.name: path.read_bytes() for path in downloads.iterdir() if path.is_file()}
                    self.assertEqual(after, before)
                    self.assertFalse(any(path.is_dir() for path in downloads.iterdir()))
                finally:
                    (self.root / name).unlink()
        with self.assertRaisesRegex(ValueError, 'may not exceed 25 MiB'):
            package_with_limit(self.root, 25 * 1024 * 1024 + 1)

    def test_repack_cleans_only_obsolete_generated_companions(self):
        for number in range(3):
            save(self.root, f'dist/vendor/synthetic/part-{number}.bin', os.urandom(72 * 1024))
        package_with_limit(self.root, 96 * 1024)
        before = {row['name'] for row in distribution(self.root)['packages']}
        downloads = archive_path(self.root).parent
        unrelated = downloads / 'unrelated-source-vendor-002.zip'
        unrelated.write_bytes(b'KEEP AN UNRELATED DOWNLOAD')
        result = run_archive(self.root)
        self.assertEqual(result.returncode, 0, result.stderr)
        after = {row['name'] for row in distribution(self.root)['packages']}
        self.assertLess(len(after), len(before))
        for name in before - after:
            self.assertFalse((downloads / name).exists())
        self.assertEqual(unrelated.read_bytes(), b'KEEP AN UNRELATED DOWNLOAD')
        self.assertTrue((downloads / 'previous-source.zip').is_file())
        self.assertEqual(run_restore(self.root).returncode, 0)

    def test_missing_restoration_tool_cannot_publish_an_incomplete_distribution(self):
        (self.root / 'scripts/source-restore.py').unlink()
        result = run_archive(self.root)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('missing required files: scripts/source-restore.py', result.stderr)
        self.assertFalse(archive_path(self.root).exists())

    def test_verify_only_reassembles_without_publishing_an_output_tree(self):
        self.assertEqual(run_archive(self.root).returncode, 0)
        before = set(self.root.iterdir())
        result = run_restore(self.root)
        self.assertEqual(result.returncode, 0, result.stderr)
        report = json.loads(result.stdout)
        self.assertEqual(report['status'], 'verified')
        self.assertEqual(report['files'], len(self.expected) + 1)
        self.assertIsNone(report['output'])
        self.assertEqual(set(self.root.iterdir()), before)


if __name__ == '__main__':
    unittest.main()
