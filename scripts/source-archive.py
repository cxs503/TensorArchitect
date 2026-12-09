"""Package complete, restorable source into bounded standard ZIP downloads."""
import hashlib
import importlib.util
import json
from pathlib import Path
import re
import tempfile
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED


ASSET_LIMIT_BYTES = 25 * 1024 * 1024
PREFIX = 'TensorArchitect/'
EXCLUDED_PARTS = {'downloads', '__pycache__', '.openai', '.sites-local', 'artifacts',
                  'node_modules', '.wrangler', '.pytest_cache', '.venv', 'venv'}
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
DISTRIBUTION_FILES = ['scripts/source-archive.py', 'scripts/source-restore.py', 'SOURCE-README.txt']


def excluded(relative):
    return (any(part in EXCLUDED_PARTS or part.startswith(('.env', '.dev.vars')) for part in relative.parts)
            or relative.parts[:2] == ('dist', 'server')
            # Preserve the existing selection contract: these are generated
            # copies/deliveries, with their source and builders included.
            or relative.parts[:2] == ('dist', 'docs')
            or relative.parts[:2] == ('examples', 'world-buildings')
            or relative.suffix == '.blend'
            or relative.name == 'project-worker-validation.json'
            or relative.name.startswith('qa-'))


def source_files(root, directory):
    if directory.is_symlink() or not directory.is_dir():
        return
    for entry in directory.iterdir():
        if entry.is_symlink() or excluded(entry.relative_to(root)):
            continue
        if entry.is_dir():
            yield from source_files(root, entry)
        elif entry.is_file():
            yield entry


def json_bytes(value):
    return (json.dumps(value, ensure_ascii=False, indent=2) + '\n').encode('utf-8')


def generated_entry(name, data):
    info = ZipInfo(PREFIX + name, (1980, 1, 1, 0, 0, 0))
    info.create_system = 3
    info.external_attr = 0o100644 << 16
    return {'path': name, 'data': data, 'info': info}


def write_zip(path, entries):
    with ZipFile(path, 'w', ZIP_DEFLATED, compresslevel=9) as archive:
        for entry in entries:
            info = entry['info']
            info.compress_type = ZIP_DEFLATED
            # Explicit ZipInfo does not inherit ZipFile's compression level.
            archive.writestr(info, entry['data'], compresslevel=9)
    data = path.read_bytes()
    return {'name': path.name, 'bytes': len(data), 'sha256': hashlib.sha256(data).hexdigest()}


def source_readme(version, main_name, vendor_names, distribution_name):
    companions = '\n'.join('  ' + name for name in vendor_names)
    return f'''TensorArchitect v{version} - complete portable source distribution

The main source ZIP and ALL companion vendor ZIPs together form the complete
source distribution. The main ZIP alone is incomplete: fixed vendor runtimes,
their licenses/provenance and the native DWG corresponding-source ZIP are in
the companion packages. No previously selected source or evidence is omitted.

Download these files from the SAME release's /downloads/ directory:
  {main_name}
{companions}
  {distribution_name}

An optional standalone copy of this note is provided as:
  TensorArchitect-v{version}-source-README.txt

Keep the downloaded ZIPs and distribution JSON in one directory. Extract the
main ZIP to obtain TensorArchitect/scripts/source-restore.py. From the directory
containing the downloads, run with Python 3 (standard library only):

  python TensorArchitect/scripts/source-restore.py --archive {main_name} --output restored

For verification without keeping the reconstructed tree:

  python TensorArchitect/scripts/source-restore.py --archive {main_name} --verify-only

Use --parts-dir <directory> if the companion ZIPs and distribution JSON are
elsewhere. The tool performs no network requests and needs no paid service.

The result is restored/TensorArchitect/ with every original relative path.
SOURCE-MANIFEST.json lists every selected file's package, size and SHA-256.
{distribution_name} records every ZIP's final size and SHA-256.
All packages, CRCs, file sizes and file hashes are checked and actually
decompressed before any restored target is published. Missing/tampered files,
unsafe paths and conflicting existing output stop restoration. Repeating an
unchanged complete restoration succeeds without overwriting files. Modified
output must be kept separately; the tool never forces an overwrite.

Each ZIP must remain at or below 25 MiB (26,214,400 bytes). Vendor packages split
automatically using actual completed ZIP sizes. An individually oversized
entry or oversized main package fails the build; no file is silently truncated.
The existing exclusions for credentials, generated copies and separately
supplied binary deliveries remain recorded in SOURCE-MANIFEST.json.

Hashes verify distribution consistency, not a publisher signature, new
engineering execution, professional acceptance or production deployment.
'''.encode('utf-8')


def package_source(root, *, asset_limit_bytes=ASSET_LIMIT_BYTES):
    root = Path(root).resolve()
    if type(asset_limit_bytes) is not int or not 1024 <= asset_limit_bytes <= ASSET_LIMIT_BYTES:
        raise ValueError('Source package limit may not exceed 25 MiB')
    version = json.loads((root / 'package.json').read_text(encoding='utf-8'))['version']
    if not isinstance(version, str) or not re.fullmatch(r'\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.-]+)?', version):
        raise ValueError('Invalid package version')
    main_name = f'TensorArchitect-v{version}-source.zip'
    distribution_name = f'TensorArchitect-v{version}-source-distribution.json'
    readme_name = f'TensorArchitect-v{version}-source-README.txt'
    output_dir = root / 'dist/downloads'
    for destination in (root / 'dist', output_dir, output_dir / main_name,
                        output_dir / distribution_name, output_dir / readme_name):
        if destination.is_symlink():
            raise ValueError('Source archive destination must not be a symbolic link')
    output_dir.mkdir(parents=True, exist_ok=True)
    old_vendor = list(output_dir.glob(f'TensorArchitect-v{version}-source-vendor-*.zip'))
    if any(path.is_symlink() or not path.is_file() for path in old_vendor):
        raise ValueError('Source archive destination must not be a symbolic link or non-file')

    restore_path = root / 'scripts/source-restore.py'
    if restore_path.is_symlink() or not restore_path.is_file():
        raise ValueError('Portable distribution source archive is missing required files: scripts/source-restore.py')
    spec = importlib.util.spec_from_file_location('tensorarchitect_source_restore', restore_path)
    restore = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(restore)
    included = [root / name for name in ['README.md', 'CHANGELOG.md', 'AGENTS.md', 'package.json',
                'package-lock.json', 'drizzle.config.ts', '.gitignore', 'LICENSE']]
    for folder in ['dist', 'tests', 'docs', 'scripts', 'examples', '.github', 'server', 'db', 'drizzle', 'native']:
        included.extend(source_files(root, root / folder))
    entries = []
    for path in sorted(set(included)):
        relative = path.relative_to(root)
        if path.is_symlink() or not path.is_file() or excluded(relative):
            continue
        name = restore.safe_relative(relative.as_posix())
        # One snapshot supplies both archived bytes and manifest hash.
        entries.append({'path': name, 'data': path.read_bytes(),
                        'info': ZipInfo.from_file(path, PREFIX + name)})
    by_path = {entry['path']: entry for entry in entries}
    for label, required in [('BIM', BIM_FILES), ('DWG', NATIVE_FILES), ('planning', PLANNING_FILES),
                            ('distribution', DISTRIBUTION_FILES[:-1])]:
        missing = [name for name in required if name not in by_path]
        if missing:
            raise ValueError('Portable ' + label + ' source archive is missing required files: ' + ', '.join(missing))
    if by_path['dist/vendor/web-ifc/web-ifc.wasm']['data'][:4] != b'\x00asm':
        raise ValueError('The distributed IFC runtime is not a WebAssembly module')
    if 'SOURCE-README.txt' in by_path or 'SOURCE-MANIFEST.json' in by_path:
        raise ValueError('Source metadata paths are reserved')
    vendor = [entry for entry in entries if entry['path'].startswith('dist/vendor/')]
    core = [entry for entry in entries if not entry['path'].startswith('dist/vendor/')]

    with tempfile.TemporaryDirectory(prefix='.source-package-', dir=output_dir) as temporary:
        staged = Path(temporary)
        packages, assignments = [], {}

        def vendor_package(rows):
            # Measure the completed standard ZIP, including its central
            # directory. Repartition and rewrite if it really exceeds the cap.
            name = f'TensorArchitect-v{version}-source-vendor-{len(packages) + 1:03d}.zip'
            record = write_zip(staged / name, rows)
            if record['bytes'] > asset_limit_bytes:
                (staged / name).unlink()
                if len(rows) == 1:
                    raise ValueError('Single source file exceeds package byte limit: ' + rows[0]['path'])
                middle = len(rows) // 2
                vendor_package(rows[:middle])
                vendor_package(rows[middle:])
                return
            record['role'] = 'vendor'
            packages.append(record)
            assignments.update({entry['path']: name for entry in rows})

        if vendor:
            vendor_package(vendor)
        readme = source_readme(version, main_name, [row['name'] for row in packages], distribution_name)
        core.append(generated_entry('SOURCE-README.txt', readme))
        assignments.update({entry['path']: main_name for entry in core})
        file_records = [{'path': entry['path'], 'bytes': len(entry['data']),
                         'sha256': hashlib.sha256(entry['data']).hexdigest(),
                         'package': assignments[entry['path']]}
                        for entry in sorted([*core, *vendor], key=lambda entry: entry['path'])]
        package_index = [{'name': main_name, 'role': 'source'}] + [
            {'name': row['name'], 'role': row['role']} for row in packages]
        manifest = {
            'format': 'tensorarchitect-source-archive', 'schemaVersion': 2,
            'version': version, 'distributionManifest': distribution_name,
            'packages': package_index, 'files': file_records,
            'requiredBimFiles': BIM_FILES, 'requiredNativeDwgFiles': NATIVE_FILES,
            'requiredPlanningFiles': PLANNING_FILES, 'requiredDistributionFiles': DISTRIBUTION_FILES,
            'excludedGeneratedDeliveries': 'Downloads, local artifacts, compiled worker output and separately supplied binary Blender/PDF deliveries are not nested in this source distribution.',
            'verification': 'The main ZIP and every companion ZIP form one complete distribution. Hashes describe actual archived bytes; they do not imply new browser, rendering, cloud or engineering execution.',
        }
        manifest_bytes = json_bytes(manifest)
        main_record = write_zip(staged / main_name, core + [generated_entry('SOURCE-MANIFEST.json', manifest_bytes)])
        if main_record['bytes'] > asset_limit_bytes:
            raise ValueError('Main source archive exceeds package byte limit; no distribution was published')
        main_record['role'] = 'source'
        packages.insert(0, main_record)
        distribution = {'format': 'tensorarchitect-source-distribution', 'schemaVersion': 1,
                        'version': version, 'assetLimitBytes': asset_limit_bytes,
                        'packages': packages, 'manifestSHA256': hashlib.sha256(manifest_bytes).hexdigest(),
                        'files': len(file_records), 'readme': readme_name}
        (staged / distribution_name).write_bytes(json_bytes(distribution))
        (staged / readme_name).write_bytes(readme)
        for path in staged.iterdir():
            if path.stat().st_size > asset_limit_bytes:
                raise ValueError('Source distribution asset exceeds package byte limit: ' + path.name)
        # Real standard-library decompression and reconstruction is part of
        # packaging, before any previous distribution is replaced.
        verified = restore.restore_distribution(staged / main_name)
        names = [row['name'] for row in packages] + [readme_name, distribution_name]
        for name in names:
            destination = output_dir / name
            if destination.is_symlink() or (destination.exists() and not destination.is_file()):
                raise ValueError('Source archive destination must not be a symbolic link or non-file')
        # The distribution JSON is the final commit marker. Interrupted writes
        # produce a hash mismatch rather than an apparently complete new set.
        for name in names:
            (staged / name).replace(output_dir / name)
        for path in old_vendor:
            if path.name not in names:
                path.unlink()
    return {**verified, 'status': 'source-distribution-packaged',
            'archive': str(output_dir / main_name), 'distribution': str(output_dir / distribution_name)}


if __name__ == '__main__':
    print(json.dumps(package_source(Path(__file__).resolve().parents[1]), ensure_ascii=False))
