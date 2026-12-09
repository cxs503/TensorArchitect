"""Verify and restore a complete portable source distribution, offline.

Only Python's standard library is needed. Hashes check the consistency of the
downloaded distribution; they are not a publisher signature or engineering
acceptance. No target files are written until every package has been verified
and actually decompressed into a temporary tree.
"""
import argparse
from contextlib import ExitStack
import hashlib
import io
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import stat
import tempfile
from zipfile import ZipFile, ZIP_DEFLATED, ZIP_STORED


ASSET_LIMIT_BYTES = 25 * 1024 * 1024
MAX_EXPANDED_BYTES = 2 * 1024 * 1024 * 1024
MAX_FILES = 100000
PREFIX = 'TensorArchitect/'
MANIFEST_PATH = PREFIX + 'SOURCE-MANIFEST.json'
VERSION_RE = re.compile(r'\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.-]+)?')
HASH_RE = re.compile(r'[0-9a-f]{64}')
RESERVED = re.compile(r'(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\..*)?', re.I)


def require(condition, message):
    if not condition:
        raise ValueError(message)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        require(key not in result, 'Duplicate JSON key: ' + key)
        result[key] = value
    return result


def read_json(data, label):
    try:
        value = json.loads(data, object_pairs_hook=unique_object)
    except (UnicodeError, json.JSONDecodeError) as error:
        raise ValueError('Invalid JSON: ' + label) from error
    require(isinstance(value, dict), label + ' must be a JSON object')
    return value


def safe_relative(name):
    require(isinstance(name, str) and name, 'Invalid source path')
    parts = name.split('/')
    require(not any(part in ('', '.', '..') for part in parts)
            and not any('\\' in part or ':' in part or part.endswith((' ', '.'))
                        or RESERVED.fullmatch(part)
                        or any(ord(char) < 32 or ord(char) == 127 for char in part)
                        for part in parts), 'Unsafe source path: ' + repr(name))
    require(not PurePosixPath(name).is_absolute(), 'Absolute source path: ' + name)
    return name


def reject_symlink_path(path, label):
    absolute = Path(os.path.abspath(path))
    for entry in [absolute, *absolute.parents]:
        require(not entry.is_symlink(), label + ' must not contain a symbolic link: ' + str(entry))
    return absolute


def read_regular(path, label, limit=ASSET_LIMIT_BYTES):
    path = reject_symlink_path(path, label)
    require(path.is_file(), 'Missing ' + label + ': ' + str(path))
    require(path.stat().st_size <= limit, label + ' exceeds its byte limit: ' + str(path))
    data = path.read_bytes()
    require(len(data) <= limit, label + ' grew beyond its byte limit: ' + str(path))
    return data


def package_name(version, suffix=''):
    return f'TensorArchitect-v{version}-source{suffix}.zip'


def inventory(directory):
    """Read a restored tree without following links or accepting extra files."""
    rows = {}
    for parent, directories, files in os.walk(directory, followlinks=False):
        for name in directories:
            path = Path(parent) / name
            require(not path.is_symlink(), 'Restored output contains a symbolic link: ' + str(path))
        for name in files:
            path = Path(parent) / name
            require(not path.is_symlink() and path.is_file(),
                    'Restored output contains a non-regular file: ' + str(path))
            data = path.read_bytes()
            rows[path.relative_to(directory).as_posix()] = (len(data), digest(data))
    return rows


def restore_distribution(archive_path, *, parts_dir=None, distribution_path=None, output=None):
    archive_path = reject_symlink_path(Path(archive_path), 'Main source archive')
    parts_dir = reject_symlink_path(Path(parts_dir) if parts_dir else archive_path.parent, 'Package directory')
    require(parts_dir.is_dir(), 'Missing package directory: ' + str(parts_dir))
    distribution_path = Path(distribution_path) if distribution_path else parts_dir / (
        archive_path.stem + '-distribution.json')
    distribution_bytes = read_regular(distribution_path, 'source distribution manifest', 4 * 1024 * 1024)
    distribution = read_json(distribution_bytes, 'Source distribution manifest')
    require(distribution.get('format') == 'tensorarchitect-source-distribution'
            and distribution.get('schemaVersion') == 1, 'Unsupported source distribution format')
    version = distribution.get('version')
    require(isinstance(version, str) and VERSION_RE.fullmatch(version), 'Invalid distribution version')
    main_name = package_name(version)
    require(archive_path.name == main_name, 'Main source archive name does not match the distribution')
    limit = distribution.get('assetLimitBytes')
    require(type(limit) is int and 0 < limit <= ASSET_LIMIT_BYTES, 'Invalid distribution asset limit')
    packages = distribution.get('packages')
    require(isinstance(packages, list) and packages and len(packages) <= 10000,
            'Source distribution must declare packages')
    by_package = {}
    for row in packages:
        require(isinstance(row, dict), 'Invalid source package record')
        name, role = row.get('name'), row.get('role')
        require(isinstance(name, str) and (name == main_name or re.fullmatch(
            re.escape(f'TensorArchitect-v{version}-source-vendor-') + r'\d{3,}\.zip', name)),
            'Unsafe or unsupported source package name: ' + repr(name))
        require(name not in by_package, 'Duplicate source package: ' + name)
        require(role == ('source' if name == main_name else 'vendor'), 'Incorrect source package role: ' + name)
        require(type(row.get('bytes')) is int and 0 < row['bytes'] <= limit,
                'Source package exceeds its byte limit: ' + name)
        require(isinstance(row.get('sha256'), str) and HASH_RE.fullmatch(row['sha256']),
                'Invalid source package hash: ' + name)
        by_package[name] = row
    require(main_name in by_package, 'Main source package is not declared')

    with ExitStack() as stack:
        archives = {}
        for name, row in by_package.items():
            path = archive_path if name == main_name else parts_dir / name
            data = read_regular(path, 'source package', limit)
            require(len(data) == row['bytes'] and digest(data) == row['sha256'],
                    'Source package hash/size mismatch: ' + name)
            archives[name] = stack.enter_context(ZipFile(io.BytesIO(data)))
        main = archives[main_name]
        require(main.namelist().count(MANIFEST_PATH) == 1, 'Missing or duplicate SOURCE-MANIFEST.json')
        require(main.getinfo(MANIFEST_PATH).file_size <= 16 * 1024 * 1024, 'Source manifest is too large')
        manifest_bytes = main.read(MANIFEST_PATH)
        require(digest(manifest_bytes) == distribution.get('manifestSHA256'), 'Source manifest hash mismatch')
        manifest = read_json(manifest_bytes, 'SOURCE-MANIFEST.json')
        require(manifest.get('format') == 'tensorarchitect-source-archive'
                and manifest.get('schemaVersion') == 2 and manifest.get('version') == version,
                'Unsupported or mismatched source archive manifest')
        require(manifest.get('distributionManifest') == distribution_path.name,
                'Source distribution manifest name mismatch')
        require(manifest.get('packages') == [{'name': row['name'], 'role': row['role']} for row in packages],
                'Source package indexes disagree')
        rows = manifest.get('files')
        require(isinstance(rows, list) and 0 < len(rows) <= MAX_FILES, 'Invalid source file inventory')
        require(distribution.get('files') == len(rows), 'Source file count mismatch')
        expected = {name: set() for name in by_package}
        expected[main_name].add(MANIFEST_PATH)
        files, folded, expanded = {}, set(), len(manifest_bytes)
        for row in rows:
            require(isinstance(row, dict), 'Invalid source file record')
            name = safe_relative(row.get('path'))
            require(name != 'SOURCE-MANIFEST.json' and name.casefold() not in folded,
                    'Duplicate or reserved source path: ' + name)
            folded.add(name.casefold())
            package = row.get('package')
            require(package in by_package, 'Unknown source package for: ' + name)
            require((by_package[package]['role'] == 'vendor') == name.startswith('dist/vendor/'),
                    'Source file assigned to the wrong package role: ' + name)
            require(type(row.get('bytes')) is int and 0 <= row['bytes'] <= MAX_EXPANDED_BYTES,
                    'Invalid source file size: ' + name)
            require(isinstance(row.get('sha256'), str) and HASH_RE.fullmatch(row['sha256']),
                    'Invalid source file hash: ' + name)
            expanded += row['bytes']
            require(expanded <= MAX_EXPANDED_BYTES, 'Expanded source distribution exceeds its resource limit')
            files[name] = row
            expected[package].add(PREFIX + name)
        for name in files:
            require(not any(parent.as_posix() in files for parent in PurePosixPath(name).parents
                            if parent.as_posix() != '.'), 'Source file/directory path conflict: ' + name)
        for label in ('requiredBimFiles', 'requiredNativeDwgFiles', 'requiredPlanningFiles',
                      'requiredDistributionFiles'):
            required = manifest.get(label)
            require(isinstance(required, list) and required and all(isinstance(name, str) for name in required),
                    'Missing required source list: ' + label)
            require(all(name in files for name in required), 'Missing required source files: ' + label)
        require('SOURCE-README.txt' in files, 'Missing source restoration instructions')

        for name, archive in archives.items():
            members = archive.infolist()
            require(len(members) == len(expected[name]) and {info.filename for info in members} == expected[name],
                    'Source package has duplicate, missing or unexpected members: ' + name)
            for info in members:
                safe_relative(info.filename)
                mode = stat.S_IFMT(info.external_attr >> 16)
                require(not info.is_dir() and mode in (0, stat.S_IFREG)
                        and not info.flag_bits & 1 and info.compress_type in (ZIP_STORED, ZIP_DEFLATED),
                        'Unsafe source ZIP member: ' + info.filename)
                if info.filename != MANIFEST_PATH:
                    require(info.file_size == files[info.filename[len(PREFIX):]]['bytes'],
                            'Source ZIP member size mismatch: ' + info.filename)
            require(archive.testzip() is None, 'Source package CRC verification failed: ' + name)

        # Verify actual decompressed bytes in a private staging tree first. The
        # requested output is untouched on missing packages, bad hashes or CRCs.
        with tempfile.TemporaryDirectory(prefix='tensorarchitect-source-verify-') as temporary:
            staged = Path(temporary) / 'TensorArchitect'
            staged.mkdir()
            (staged / 'SOURCE-MANIFEST.json').write_bytes(manifest_bytes)
            for name, row in files.items():
                archive = archives[row['package']]
                info = archive.getinfo(PREFIX + name)
                data = archive.read(info)
                require(len(data) == row['bytes'] and digest(data) == row['sha256'],
                        'Source file hash/size mismatch: ' + name)
                target = staged / name
                target.parent.mkdir(parents=True, exist_ok=True)
                with target.open('xb') as handle:
                    handle.write(data)
                target.chmod(0o755 if (info.external_attr >> 16) & 0o111 else 0o644)
            require((staged / 'dist/vendor/web-ifc/web-ifc.wasm').read_bytes()[:4] == b'\x00asm',
                    'The distributed IFC runtime is not a WebAssembly module')
            expected_tree = {name: (row['bytes'], row['sha256']) for name, row in files.items()}
            expected_tree['SOURCE-MANIFEST.json'] = (len(manifest_bytes), digest(manifest_bytes))
            require(inventory(staged) == expected_tree, 'Reassembled source tree does not match its inventory')
            status = 'verified'
            if output is not None:
                destination = reject_symlink_path(Path(output), 'Restoration output')
                require(not destination.exists() or destination.is_dir(), 'Restoration output must be a directory')
                target = reject_symlink_path(destination / 'TensorArchitect', 'Restored source tree')
                if target.exists():
                    require(target.is_dir() and inventory(target) == expected_tree,
                            'Existing restoration differs; no files were overwritten: ' + str(target))
                    status = 'already-restored'
                else:
                    destination.mkdir(parents=True, exist_ok=True)
                    # Copy only the fully verified tree, then expose its final
                    # name with one same-filesystem rename. A failed copy never
                    # leaves a directory named as a completed restoration.
                    with tempfile.TemporaryDirectory(prefix='.source-restore-', dir=destination) as ready:
                        prepared = Path(ready) / 'TensorArchitect'
                        shutil.copytree(staged, prepared)
                        reject_symlink_path(target, 'Restored source tree')
                        require(not target.exists(), 'Restoration destination appeared concurrently')
                        prepared.rename(target)
                    status = 'restored'
    return {'status': status, 'version': version, 'files': len(files),
            'planningFilesVerified': len(manifest['requiredPlanningFiles']),
            'packages': packages, 'expandedBytes': expanded,
            'output': str(Path(output).absolute() / 'TensorArchitect') if output is not None else None}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--archive', required=True, type=Path, help='Main versioned source ZIP')
    parser.add_argument('--parts-dir', type=Path, help='Directory containing companion ZIPs and distribution JSON')
    parser.add_argument('--distribution', type=Path, help='Explicit source-distribution.json path')
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument('--verify-only', action='store_true', help='Actually decompress and verify in a temporary tree')
    mode.add_argument('--output', type=Path, help='Create OUTPUT/TensorArchitect after all verification succeeds')
    args = parser.parse_args()
    result = restore_distribution(args.archive, parts_dir=args.parts_dir,
                                  distribution_path=args.distribution, output=args.output)
    print(json.dumps(result, ensure_ascii=False))


if __name__ == '__main__':
    main()
