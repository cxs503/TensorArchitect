#!/usr/bin/env python3
"""Independently audit an exact CI deployment and optionally its online source downloads.

This script never packages or edits repository files. All restoration work is
performed with the integrity-checked, Git-matched script in the delivered ZIP.
Online eligibility additionally requires supplied observations of actual HTTP
downloads; this auditor records, but does not itself make, those HTTP requests.
"""
import argparse
import base64
from contextlib import ExitStack
from datetime import datetime, timezone
import hashlib
import io
import json
import os
from pathlib import Path, PurePosixPath
import re
import stat
import struct
import subprocess
import sys
import tempfile
import traceback
from urllib.parse import urlsplit
from zipfile import ZipFile, ZIP_DEFLATED, ZIP_STORED


LIMIT = 26_214_400
EXPANDED_LIMIT = 2 * 1024 * 1024 * 1024
PREFIX = 'TensorArchitect/'
PLANNING = [
    'AGENTS.md', 'docs/PLATFORM_MASTER_PLAN.md', 'docs/DEVELOPMENT_STATE.md',
    'docs/planning/platform-plan.json', 'docs/planning/IMPLEMENTATION_MAP.md',
    'scripts/render-platform-plan.mjs', 'scripts/verify-platform-plan.mjs',
    'tests/platform-plan.test.mjs', 'tests/test_source_archive.py',
    '.github/PULL_REQUEST_TEMPLATE.md',
]
NATIVE = [
    'native/native-dwg-runtime.json', 'native/native-dwg-bridge.c',
    'native/generate-native-dwg-template.py', 'scripts/build-native-dwg-wasm.sh',
    'scripts/restore-native-dwg-assets.mjs', 'dist/native-dwg.html',
    'dist/native-dwg-worker.js', 'dist/vendor/native-dwg/GPL-3.0.txt',
    'dist/vendor/native-dwg/PROVENANCE.json',
    'dist/vendor/native-dwg/corresponding-source.zip',
    'dist/vendor/native-dwg/native-dwg-engine.js',
    'dist/vendor/native-dwg/native-dwg-engine.wasm',
]
BIM = [
    'dist/vendor/web-ifc/web-ifc.wasm', 'dist/vendor/web-ifc/web-ifc-api.js',
    'dist/vendor/web-ifc/LICENSE.md', 'dist/vendor/web-ifc/PROVENANCE.json',
    'scripts/blender-bim-bridge.py', 'scripts/validate-bim-integrated.mjs',
    'scripts/validate-bim-integrated.py', 'scripts/validate-bim-integrated-spatial.py',
    'examples/bim-integrated-acceptance.tensorarchitect-building.json',
    '.github/workflows/verify.yml',
]
RECOVERY = ['scripts/source-archive.py', 'scripts/source-restore.py', 'SOURCE-README.txt']
HASH = re.compile(r'[0-9a-f]{64}')
REVISION = re.compile(r'[0-9a-f]{40}')
VERSION = re.compile(r'\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.-]+)?')
RESERVED = re.compile(r'(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\..*)?', re.I)


def require(condition, message):
    if not condition:
        raise ValueError(message)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def utc_now():
    return datetime.now(timezone.utc).isoformat().replace('+00:00', 'Z')


def safe_name(value):
    require(isinstance(value, str) and value and not PurePosixPath(value).is_absolute(),
            'Invalid relative path: ' + repr(value))
    require(all(part not in ('', '.', '..') and '\\' not in part and ':' not in part
                and not part.endswith((' ', '.')) and not RESERVED.fullmatch(part)
                and all(ord(c) >= 32 and ord(c) != 127 for c in part)
                for part in value.split('/')), 'Unsafe relative path: ' + repr(value))
    return value


def regular(path, limit=None):
    path = Path(os.path.abspath(path))
    for ancestor in [path, *path.parents]:
        require(not ancestor.is_symlink(), 'Symlink in input path: ' + str(ancestor))
    require(path.is_file(), 'Missing regular input: ' + str(path))
    if limit is not None:
        require(path.stat().st_size <= limit, 'Input exceeds byte limit: ' + str(path))
    return path


def read(path, limit=None):
    data = regular(path, limit).read_bytes()
    require(limit is None or len(data) <= limit, 'Input grew beyond byte limit: ' + str(path))
    return data


def file_digest(path):
    digest, size = hashlib.sha256(), 0
    with regular(path).open('rb') as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b''):
            size += len(chunk)
            digest.update(chunk)
    return {'bytes': size, 'sha256': digest.hexdigest()}


def unique(pairs):
    result = {}
    for key, value in pairs:
        require(key not in result, 'Duplicate JSON key: ' + key)
        result[key] = value
    return result


def json_object(data, label):
    value = json.loads(data, object_pairs_hook=unique)
    require(isinstance(value, dict), label + ' must be a JSON object')
    return value


def git(repo, *args):
    return subprocess.check_output(['git', '-C', str(repo), *args], stderr=subprocess.PIPE)


def git_commit(repo, value):
    require(REVISION.fullmatch(value or ''), 'Use an exact 40-character Git commit')
    actual = git(repo, 'rev-parse', '--verify', value + '^{commit}').decode().strip()
    require(actual == value, 'Git commit resolved differently')
    return {'commit': actual, 'tree': git(repo, 'rev-parse', value + '^{tree}').decode().strip(),
            'parents': git(repo, 'show', '-s', '--format=%P', value).decode().strip().split()}


def zip_member(info):
    safe_name(info.filename)
    require(not info.is_dir() and stat.S_IFMT(info.external_attr >> 16) in (0, stat.S_IFREG)
            and not info.flag_bits & 1 and info.compress_type in (ZIP_DEFLATED, ZIP_STORED),
            'Unsafe or unsupported ZIP member: ' + info.filename)


def audit_deployment(args, report):
    root = Path(args.artifact_root).absolute()
    manifest_bytes = read(root / 'deployment-manifest.json', 32 * 1024 * 1024)
    deployment = json_object(manifest_bytes, 'Deployment manifest')
    require(deployment.get('format') == 'tensorarchitect-cloudflare-deployment'
            and deployment.get('version') == 1, 'Unsupported deployment manifest')
    require(deployment.get('deploymentProfile') == 'public', 'Expected final public deployment artifact')
    release = deployment['release']
    version = release['applicationVersion']
    require(VERSION.fullmatch(version or ''), 'Invalid application version')
    require(release['sourceRevision'] == args.expected_ci_source_sha,
            'Deployment source does not match the specified CI source')
    require(release['tests']['failed'] == 0 and release['tests']['passed'] > 0,
            'Deployment did not declare passing release tests')
    main = git_commit(args.repo, args.expected_main_sha)
    source = git_commit(args.repo, release['sourceRevision'])
    require(main['tree'] == source['tree'], 'Final main tree differs from the CI source tree')
    report['provenance'] = {'ciRun': args.ci_run, 'artifactDirectory': str(root),
                            'finalMain': main, 'ciSource': source,
                            'ciSourceAndMainTreesEqual': True, 'release': release,
                            'deploymentManifestSHA256': sha(manifest_bytes)}
    registered_bytes = read(root / 'asset-manifest.json', 32 * 1024 * 1024)
    registered = json_object(registered_bytes, 'Asset manifest')['manifest']
    rows = deployment['assets']
    require(isinstance(rows, list) and rows, 'No deployment assets')
    assets = {}
    for row in rows:
        route = row['route']
        require(isinstance(route, str) and route.startswith('/'), 'Invalid asset route')
        safe_name(route[1:])
        require(row['path'] == 'assets' + route and route not in assets,
                'Duplicate or mismatched asset route: ' + route)
        require(type(row['bytes']) is int and 0 <= row['bytes'] <= LIMIT
                and HASH.fullmatch(row['sha256']), 'Invalid static asset size/hash: ' + route)
        require(registered.get(route) == {'hash': row['hash'], 'size': row['bytes']},
                'Asset upload manifest mismatch: ' + route)
        assets[route] = row
    require(set(registered) == set(assets), 'Asset upload manifest has a different route set')
    require(deployment['assetBytes'] == sum(row['bytes'] for row in rows), 'Asset total differs')
    source_prefix = '/downloads/TensorArchitect-v' + version + '-source'
    matched = re.compile(re.escape(source_prefix) + r'(?:\.zip|-vendor-\d{3,}\.zip|-distribution\.json|-README\.txt)')
    source_data = {}

    def inspect_asset(row, data):
        route = row['route']
        require(len(data) == row['bytes'] and sha(data) == row['sha256'],
                'Deployed asset bytes/hash mismatch: ' + route)
        extension = PurePosixPath(route).suffix[1:].lower()
        cloud_hash = sha(base64.b64encode(data) + extension.encode())[:32]
        require(cloud_hash == row['hash'], 'Cloudflare upload hash differs: ' + route)
        if matched.fullmatch(route):
            source_data[PurePosixPath(route).name] = data

    archive_path = root / 'cloudflare-assets.zip'
    if archive_path.exists():
        index_bytes = read(root / 'publish-index.json', 64 * 1024 * 1024)
        index = json_object(index_bytes, 'Publish index')
        require(index.get('format') == 'tensorarchitect-cloudflare-publish-index'
                and index.get('schemaVersion') == 1, 'Unsupported publish index')
        require(index['sourceRevision'] == release['sourceRevision']
                and index['applicationVersion'] == version and index['releaseId'] == release['releaseId'],
                'Publish index and deployment source differ')
        require(index['archive']['file'] == archive_path.name, 'Unexpected deployment ZIP name')
        require(file_digest(archive_path) == {key: index['archive'][key] for key in ('bytes', 'sha256')},
                'Deployment ZIP hash/size mismatch')
        indexed = {row['route']: row for row in index['files']}
        require(len(indexed) == len(index['files']) and set(indexed) == set(assets),
                'Publish index does not contain each deployed asset exactly once')
        with archive_path.open('rb') as stream, ZipFile(archive_path) as archive:
            members = archive.infolist()
            require(len(members) == len(assets) and {info.filename for info in members} == {r[1:] for r in assets},
                    'Deployment ZIP inventory differs from asset allowlist')
            for info in members:
                zip_member(info)
                row = assets['/' + info.filename]
                indexed_row = indexed[row['route']]
                require(all(indexed_row[key] == value for key, value in row.items()),
                        'Ranged publish index differs: ' + row['route'])
                require(info.file_size == row['bytes'], 'Deployment ZIP member inflated size mismatch')
                stream.seek(info.header_offset)
                header = stream.read(30)
                require(header[:4] == b'PK\x03\x04', 'Invalid ZIP local header')
                name_bytes, extra_bytes = struct.unpack_from('<HH', header, 26)
                require(indexed_row['zipEntry'] == info.filename
                        and indexed_row['dataOffset'] == info.header_offset + 30 + name_bytes + extra_bytes
                        and indexed_row['compressedBytes'] == info.compress_size
                        and indexed_row['compression'] == info.compress_type
                        and indexed_row['crc32'] == f'{info.CRC:08x}', 'Ranged ZIP record mismatch')
                inspect_asset(row, archive.read(info))
        checksums = json_object(read(root / 'publish-checksums.json'), 'Publish checksums')
        for name, record in checksums.items():
            require('/' not in safe_name(name), 'Nested publish checksum path')
            require(file_digest(root / name) == record, 'Publish file checksum mismatch: ' + name)
        require({'deployment-manifest.json', 'asset-manifest.json', 'release-receipt.json',
                 'cloudflare-assets.zip', 'publish-index.json'} <= set(checksums),
                'Missing core publish checksum records')
        receipt_bytes = read(root / 'release-receipt.json', 64 * 1024 * 1024)
        receipt = json_object(receipt_bytes, 'Release receipt')
        require(sha(receipt_bytes) == release['receiptSHA256'] and receipt['status'] == 'completed',
                'Release receipt checksum/status mismatch')
        require(all(receipt[key] == release[key] for key in
                    ('releaseId', 'sourceRevision', 'sourceContentSHA256', 'applicationVersion')),
                'Release receipt source/version mismatch')
        for name, data in source_data.items():
            require(receipt['outputs'].get('dist/downloads/' + name) == {'bytes': len(data), 'sha256': sha(data)},
                    'Source download is not bound by the release receipt: ' + name)
        report['deploymentArchive'] = {**index['archive'], 'publishIndexSHA256': sha(index_bytes),
                                       'publishChecksumsVerified': len(checksums)}
    else:
        for row in rows:
            inspect_asset(row, read(root / row['path'], LIMIT))
        report['deploymentArchive'] = {'format': 'expanded-assets-directory'}
    report['deploymentAssets'] = {'count': len(rows), 'bytes': sum(row['bytes'] for row in rows),
                                 'limitBytesPerAsset': LIMIT, 'allAssetHashesVerified': True,
                                 'assetManifestSHA256': sha(registered_bytes)}
    report['checks'].append({'name': 'Exact CI deployment allowlist, byte limits and asset hashes', 'passed': True})
    return version, source_data


def audit_downloads(args, version, source_data, report):
    base = 'TensorArchitect-v' + version + '-source'
    distribution_name = base + '-distribution.json'
    require(distribution_name in source_data, 'Current source distribution JSON is not deployed')
    distribution = json_object(source_data[distribution_name], 'Source distribution')
    require(distribution.get('format') == 'tensorarchitect-source-distribution'
            and distribution.get('schemaVersion') == 1 and distribution.get('version') == version,
            'Source distribution schema/version mismatch')
    require(distribution.get('assetLimitBytes') == LIMIT, 'Original 25 MiB limit was changed')
    packages = distribution['packages']
    require(isinstance(packages, list) and 2 <= len(packages) <= 10000,
            'Expected complete source plus vendor package distribution')
    names = set()
    for row in packages:
        name = row['name']
        require(name == base + '.zip' or re.fullmatch(re.escape(base) + r'-vendor-\d{3,}\.zip', name),
                'Invalid source package name')
        require(name not in names and row['role'] == ('source' if name == base + '.zip' else 'vendor'),
                'Duplicate source package or incorrect role')
        names.add(name)
        require(name in source_data and type(row['bytes']) is int and 0 < row['bytes'] <= LIMIT
                and HASH.fullmatch(row['sha256']), 'Missing or oversized source package: ' + name)
        require(len(source_data[name]) == row['bytes'] and sha(source_data[name]) == row['sha256'],
                'Source distribution/package checksum mismatch: ' + name)
    require(base + '.zip' in names and distribution['readme'] == base + '-README.txt', 'Source/README name mismatch')
    names.update((distribution_name, distribution['readme']))
    require(set(source_data) == names, 'Source set is missing a deployed part or includes an undeclared companion')
    report['distribution'] = {'name': distribution_name, 'sha256': sha(source_data[distribution_name]),
                               'version': version, 'packages': [{**row, 'headroomBytes': LIMIT - row['bytes']} for row in packages],
                               'metadata': [{'name': name, 'bytes': len(source_data[name]), 'sha256': sha(source_data[name])}
                                            for name in (distribution_name, distribution['readme'])],
                               'allPartsDeclaredByDeployment': True}
    if args.online_dir:
        require(args.download_log and args.online_base_url, 'Online audit needs download log and observed base URL')
        log_bytes = read(args.download_log, 8 * 1024 * 1024)
        log = json_object(log_bytes, 'Actual download observations')
        require(log.get('format') == 'tensorarchitect-source-download-observation' and log.get('schemaVersion') == 1,
                'Unsupported download-observation format')
        records = log['downloads']
        observations = {row['name']: row for row in records}
        require(len(records) == len(observations) and names <= set(observations), 'Missing/duplicate HTTP download observations')
        origin = urlsplit(args.online_base_url)
        require(origin.scheme == 'https' and origin.netloc and not origin.username and not origin.password,
                'Online base must be an observed HTTPS origin')
        verified = []
        for name in sorted(names):
            data = read(Path(args.online_dir) / name, LIMIT)
            row = observations[name]
            url = urlsplit(row['url'])
            require(url.scheme == origin.scheme and url.netloc == origin.netloc
                    and url.path == '/downloads/' + name and not url.username and not url.password,
                    'Observed source URL does not match the supplied origin: ' + name)
            require(row['status'] == 200 and row['bytes'] == len(data) and row['sha256'] == sha(data),
                    'Download observation/status differs from saved bytes: ' + name)
            require(data == source_data[name], 'Online bytes differ from exact CI deployment: ' + name)
            source_data[name] = data
            verified.append({**row, 'matchedExactCIDeployment': True})
        report['onlineDownloads'] = {'observationSHA256': sha(log_bytes), 'baseURL': args.online_base_url,
                                     'downloadedAt': log.get('downloadedAt'), 'downloads': verified,
                                     'HTTPRequestsExecutedByThisAuditor': False,
                                     'provenance': 'Actual download observations supplied by the coordinating agent; byte comparisons independently executed here.'}
        report['checks'].append({'name': 'Every observed online source file matches the exact CI-deployed bytes', 'passed': True})
    return distribution, source_data


def audit_and_restore(args, distribution, source_data, report):
    packages = distribution['packages']
    main_name = next(row['name'] for row in packages if row['role'] == 'source')
    all_rows, retained = {}, {}
    retained_names = set(PLANNING + RECOVERY + ['dist/vendor/web-ifc/web-ifc.wasm'])
    expanded = 0
    with ExitStack() as stack:
        archives = {row['name']: stack.enter_context(ZipFile(io.BytesIO(source_data[row['name']]))) for row in packages}
        main = archives[main_name]
        require(main.namelist().count(PREFIX + 'SOURCE-MANIFEST.json') == 1, 'Missing/duplicate source manifest')
        manifest_bytes = main.read(PREFIX + 'SOURCE-MANIFEST.json')
        require(sha(manifest_bytes) == distribution['manifestSHA256'], 'Source manifest digest mismatch')
        manifest = json_object(manifest_bytes, 'SOURCE-MANIFEST.json')
        require(manifest.get('format') == 'tensorarchitect-source-archive' and manifest.get('schemaVersion') == 2
                and manifest.get('version') == distribution['version'], 'Unsupported source manifest')
        require(manifest['distributionManifest'] == main_name[:-4] + '-distribution.json'
                and manifest['packages'] == [{key: row[key] for key in ('name', 'role')} for row in packages],
                'Source and distribution package indexes differ')
        rows = manifest['files']
        require(isinstance(rows, list) and 0 < len(rows) <= 100000 and len(rows) == distribution['files'], 'Source file count mismatch')
        for label, expected in [('requiredPlanningFiles', PLANNING), ('requiredNativeDwgFiles', NATIVE),
                                ('requiredBimFiles', BIM), ('requiredDistributionFiles', RECOVERY)]:
            require(manifest.get(label) == expected, 'Required-file contract differs: ' + label)
        by_package = {row['name']: row for row in packages}
        folded = set()
        for row in rows:
            name = safe_name(row['path'])
            require(name != 'SOURCE-MANIFEST.json' and name.casefold() not in folded, 'Duplicate/reserved source path')
            folded.add(name.casefold())
            require(row['package'] in by_package and (by_package[row['package']]['role'] == 'vendor') == name.startswith('dist/vendor/'),
                    'Incorrect package ownership: ' + name)
            require(type(row['bytes']) is int and row['bytes'] >= 0 and HASH.fullmatch(row['sha256']), 'Invalid per-file size/hash')
            expanded += row['bytes']
            require(expanded <= EXPANDED_LIMIT, 'Expanded source set exceeds audit resource limit')
            all_rows[name] = row
        for name in all_rows:
            require(not any(parent.as_posix() in all_rows for parent in PurePosixPath(name).parents if parent.as_posix() != '.'),
                    'Source file/directory path collision')
        require(set(PLANNING + NATIVE + BIM + RECOVERY) <= set(all_rows), 'Required originals/licenses/recovery inputs missing')
        for package, archive in archives.items():
            expected = {PREFIX + name for name, row in all_rows.items() if row['package'] == package}
            if package == main_name:
                expected.add(PREFIX + 'SOURCE-MANIFEST.json')
            members = archive.infolist()
            require(len(members) == len(expected) and {info.filename for info in members} == expected,
                    'Missing, duplicate or undeclared source ZIP member: ' + package)
            for info in members:
                zip_member(info)
                if info.filename == PREFIX + 'SOURCE-MANIFEST.json':
                    continue
                name = info.filename[len(PREFIX):]
                row = all_rows[name]
                require(info.file_size == row['bytes'], 'Inflated source file size mismatch: ' + name)
                data = archive.read(info)  # Standard-library ZIP decompression also checks CRC.
                require(len(data) == row['bytes'] and sha(data) == row['sha256'], 'Actual source file hash mismatch: ' + name)
                if name in retained_names:
                    retained[name] = data
        require(retained['SOURCE-README.txt'] == source_data[distribution['readme']], 'Standalone and packaged README differ')
        require(retained['dist/vendor/web-ifc/web-ifc.wasm'][:4] == b'\x00asm', 'IFC WASM magic mismatch')
    comparisons = []
    for name in PLANNING + RECOVERY[:-1]:
        expected = git(args.repo, 'show', args.expected_main_sha + ':' + name)
        require(retained[name] == expected, 'Delivered source differs from final main: ' + name)
        comparisons.append({'path': name, 'bytes': len(expected), 'sha256': sha(expected), 'matchedFinalMain': True})
    report['sourceInventory'] = {'manifestSHA256': sha(manifest_bytes), 'files': len(all_rows),
                                 'actualRestoredFilesIncludingManifest': len(all_rows) + 1,
                                 'expandedBytesIncludingManifest': expanded + len(manifest_bytes),
                                 'allPackageMembersAndFileDigestsVerified': True,
                                 'planningFilesMatchedFinalMain': len(PLANNING),
                                 'gitComparisons': comparisons,
                                 'nativeCorrespondingSource': all_rows['dist/vendor/native-dwg/corresponding-source.zip'],
                                 'licensesAndProvenance': [all_rows[name] for name in sorted(all_rows)
                                                           if name.startswith('dist/vendor/') and re.search(r'(?:LICENSE|LICENCE|COPYING|GPL-|PROVENANCE)', name, re.I)]}
    report['checks'].append({'name': 'Complete source package inventory, CRCs, every file hash and 10 governance files against final main', 'passed': True})
    with tempfile.TemporaryDirectory(prefix='tensorarchitect-final-source-audit-') as temp:
        temporary = Path(temp)
        parts = temporary / 'downloads'
        parts.mkdir()
        for name, data in source_data.items():
            (parts / name).write_bytes(data)
        bootstrap = temporary / 'bootstrap-source-restore.py'
        bootstrap.write_bytes(retained['scripts/source-restore.py'])
        output = Path(args.restore_output).absolute() if args.restore_output else temporary / 'restored'
        require(not output.exists(), 'Audit restoration output must be a fresh path: ' + str(output))
        command = [sys.executable, '-I', '-B', str(bootstrap), '--archive', str(parts / main_name),
                   '--parts-dir', str(parts), '--output', str(output)]
        completed = subprocess.run(command, cwd=temporary, text=True, capture_output=True, timeout=180)
        require(completed.returncode == 0, 'Bundled restoration failed: ' + completed.stderr[-5000:])
        result = json_object(completed.stdout, 'Bundled restore output')
        require(result['status'] == 'restored' and result['files'] == len(all_rows)
                and result['planningFilesVerified'] == len(PLANNING), 'Bundled restore result incomplete')
        restored = output / 'TensorArchitect'
        actual = {}
        for parent, directories, files in os.walk(restored, followlinks=False):
            require(all(not (Path(parent) / name).is_symlink() for name in directories), 'Restored symbolic directory')
            for name in files:
                file = Path(parent) / name
                actual[file.relative_to(restored).as_posix()] = file_digest(file)
        expected = {name: {key: row[key] for key in ('bytes', 'sha256')} for name, row in all_rows.items()}
        expected['SOURCE-MANIFEST.json'] = {'bytes': len(manifest_bytes), 'sha256': sha(manifest_bytes)}
        require(actual == expected, 'Independent restored-directory inventory differs')
        report['restoration'] = {'status': 'passed', 'command': command, 'result': result,
                                 'outputRetained': bool(args.restore_output),
                                 'independentlyVerifiedFiles': len(actual),
                                 'inventorySHA256': sha(json.dumps(actual, sort_keys=True, separators=(',', ':')).encode()),
                                 'executedScriptSHA256': sha(retained['scripts/source-restore.py']),
                                 'executedScriptMatchesFinalMain': True}
    report['checks'].append({'name': 'Actual bundled-script offline restoration and independent complete directory verification', 'passed': True})


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--artifact-root', required=True)
    parser.add_argument('--repo', required=True)
    parser.add_argument('--expected-main-sha', required=True)
    parser.add_argument('--expected-ci-source-sha', required=True)
    parser.add_argument('--ci-run', required=True, help='Exact observed GitHub Actions run URL or ID')
    parser.add_argument('--online-dir', help='Directory populated only by observed actual HTTP downloads')
    parser.add_argument('--download-log', help='Observation JSON with downloads[{name,url,status,bytes,sha256}]')
    parser.add_argument('--online-base-url', help='Observed public HTTPS deployment origin')
    parser.add_argument('--restore-output', help='Optional fresh directory retaining the complete restored tree')
    parser.add_argument('--output', required=True, help='New evidence JSON path outside the repository')
    args = parser.parse_args()
    output = Path(args.output).absolute()
    require(not output.exists(), 'Evidence output must be new; retain earlier reports')
    require(not output.is_relative_to(Path(args.repo).resolve()), 'Write draft evidence outside the repository')
    report = {'format': 'tensorarchitect-source-distribution-audit', 'schemaVersion': 1,
              'workPackage': 'WP-009', 'scenario': 'SCN-015', 'startedAt': utc_now(), 'status': 'running',
              'stage': 'online-download' if args.online_dir else 'ci-artifact',
              'auditorSHA256': sha(Path(__file__).read_bytes()), 'checks': [],
              'scenarioAcceptanceEligible': False,
              'boundary': 'Independent distribution integrity and actual offline reassembly only. CI artifacts alone do not prove online delivery. This does not certify engineering suitability, all project workflows, publisher identity, or cloud collaboration.'}
    try:
        version, source_data = audit_deployment(args, report)
        distribution, source_data = audit_downloads(args, version, source_data, report)
        audit_and_restore(args, distribution, source_data, report)
        report['status'] = 'passed'
        report['onlineSourceRestorationPassed'] = bool(args.online_dir)
        # Complete SCN-015 also needs independently observed webpage download
        # links and an actual repeat-restore result. This artifact audit alone
        # does not set the platform scenario to verified.
        report['scenarioAcceptanceEligible'] = False
        report['scenarioAcceptancePending'] = [
            'Independent repeated offline restoration idempotence evidence',
            'Actual deployed webpage main-source, companion, manifest and README link verification',
        ] if args.online_dir else ['Actual online source downloads and restoration']
    except Exception as error:
        report['status'] = 'failed'
        report['error'] = str(error)
        report['traceback'] = traceback.format_exc()
    report['finishedAt'] = utc_now()
    output.parent.mkdir(parents=True, exist_ok=True)
    with output.open('x', encoding='utf-8') as handle:
        json.dump(report, handle, ensure_ascii=False, indent=2)
        handle.write('\n')
    print(json.dumps({'status': report['status'], 'stage': report['stage'],
                      'checksPassed': len(report['checks']), 'scenarioAcceptanceEligible': report['scenarioAcceptanceEligible'],
                      'report': str(output), 'error': report.get('error')}, ensure_ascii=False))
    return 0 if report['status'] == 'passed' else 1


if __name__ == '__main__':
    sys.exit(main())
