"""Batch-convert the actual professional production sheets to native R2018 DWG.

The top-level production manifest and drawing index determine the input set.
Only indexed drawings/<discipline>/<sheet>.dxf files are selected. Every source
is checked against its recorded SHA-256 before a private output snapshot is
given to the existing, bounded cad-libredwg.py converter. Existing source files
and output directories are never overwritten. This is a local CLI operation;
it does not give a web browser permission to execute CAD binaries.
"""
from __future__ import annotations

import argparse
from collections import Counter
from datetime import datetime, timezone
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import stat
import sys
import time
from types import SimpleNamespace
import uuid
import zipfile

MAX_JSON = 16 * 1024 * 1024
MAX_DXF = 64 * 1024 * 1024
MAX_INPUT = 128 * 1024 * 1024
DISCIPLINES = {'site', 'architecture', 'structure', 'hvac', 'plumbing', 'fire',
               'electrical', 'intelligent', 'interiors', 'energy'}
SCRIPT = Path(__file__).absolute()
CONVERTER = SCRIPT.with_name('cad-libredwg.py')


def sha(data):
    return hashlib.sha256(data).hexdigest()


def json_bytes(value):
    return (json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False) + '\n').encode('utf-8')


def utc_now():
    return datetime.now(timezone.utc).isoformat()


def portable_path(value):
    if not isinstance(value, str) or not value or len(value) > 500:
        raise ValueError('Invalid portable path')
    if value.startswith('/') or re.search(r'[\\\x00-\x1f\x7f:*?"<>|]', value):
        raise ValueError(f'Unsafe portable path: {value!r}')
    for part in value.split('/'):
        if (not part or part in ('.', '..') or part.endswith(('.', ' '))
                or re.match(r'^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)', part, re.I)):
            raise ValueError(f'Unsafe portable path: {value!r}')
    return value


def no_symlink_path(value, *, must_exist=True):
    """Check every ancestor without first resolving away symbolic links."""
    path = Path(os.path.abspath(os.path.expanduser(str(value))))
    current = Path(path.anchor)
    for component in path.parts[1:]:
        current /= component
        try:
            mode = current.lstat().st_mode
        except FileNotFoundError:
            if must_exist or current != path:
                raise ValueError(f'Path component does not exist: {current}')
            continue
        if stat.S_ISLNK(mode):
            raise ValueError(f'Symbolic links are not accepted: {current}')
    return path


def read_regular(path, maximum):
    path = no_symlink_path(path)
    flags = os.O_RDONLY | getattr(os, 'O_NOFOLLOW', 0)
    descriptor = os.open(path, flags)
    with os.fdopen(descriptor, 'rb') as stream:
        info = os.fstat(stream.fileno())
        if not stat.S_ISREG(info.st_mode) or not 0 < info.st_size <= maximum:
            raise ValueError(f'Expected a bounded, nonempty regular file: {path}')
        data = stream.read(maximum + 1)
    if len(data) > maximum or len(data) != info.st_size:
        raise ValueError(f'File changed while reading: {path}')
    return data


def strict_json(data, label):
    def reject_constant(value):
        raise ValueError(f'{label}: non-finite JSON value {value}')

    def pairs(values):
        result = {}
        for key, value in values:
            if key in result or key in ('__proto__', 'prototype', 'constructor'):
                raise ValueError(f'{label}: duplicate or prohibited JSON key {key}')
            result[key] = value
        return result

    return json.loads(data.decode('utf-8'), object_pairs_hook=pairs, parse_constant=reject_constant)


def require_hash(value, label):
    if not isinstance(value, str) or not re.fullmatch(r'[a-f0-9]{64}', value):
        raise ValueError(f'{label}: expected lowercase SHA-256')
    return value


def load_selection(delivery):
    root = no_symlink_path(delivery)
    if not root.is_dir():
        raise ValueError('--delivery must be an existing directory')
    manifest_bytes = read_regular(root / 'manifest.json', MAX_JSON)
    manifest = strict_json(manifest_bytes, 'manifest.json')
    if (not isinstance(manifest, dict) or manifest.get('format') != 'tensorarchitect-production-delivery'
            or manifest.get('schemaVersion') != 1):
        raise ValueError('Not a supported top-level production manifest')
    require_hash(manifest.get('workspaceSHA256'), 'manifest.workspaceSHA256')
    entries = manifest.get('files')
    if not isinstance(entries, list) or not 1 <= len(entries) <= 4096:
        raise ValueError('Invalid production manifest file list')
    by_name, folded, directories = {}, {}, {}
    for record in entries:
        if not isinstance(record, dict):
            raise ValueError('Invalid manifest record')
        name = portable_path(record.get('name'))
        key = name.casefold()
        if key in folded:
            raise ValueError(f'Duplicate or case-colliding manifest path: {name}')
        if type(record.get('bytes')) is not int or record['bytes'] < 0:
            raise ValueError('Invalid manifest byte count')
        require_hash(record.get('sha256'), 'manifest file sha256')
        by_name[name], folded[key] = record, name
    for name in by_name:
        parts = name.split('/')
        for i in range(1, len(parts)):
            directory = '/'.join(parts[:i])
            key = directory.casefold()
            if key in folded or key in directories and directories[key] != directory:
                raise ValueError(f'File/directory or case conflict: {name}')
            directories[key] = directory

    def matched(name, maximum):
        if name not in by_name:
            raise ValueError(f'File is absent from top-level manifest: {name}')
        data = read_regular(root / name, maximum)
        record = by_name[name]
        if len(data) != record['bytes'] or sha(data) != record['sha256']:
            raise ValueError(f'Manifest content mismatch: {name}')
        return data

    index_bytes = matched('drawing-index.json', MAX_JSON)
    index = strict_json(index_bytes, 'drawing-index.json')
    if not isinstance(index, list) or not 1 <= len(index) <= 600:
        raise ValueError('Drawing index must contain 1–600 production sheets')
    if type(manifest.get('drawingCount')) is not int or manifest['drawingCount'] != len(index):
        raise ValueError('Drawing count differs from top-level manifest')
    selected, ids, paths, total = [], set(), set(), 0
    for sheet in index:
        if (not isinstance(sheet, dict) or sheet.get('format') != 'tensorarchitect-production-sheet'
                or sheet.get('schemaVersion') != 1 or sheet.get('modelSpaceUnit') != 'mm'):
            raise ValueError('Invalid or non-millimetre production sheet')
        sheet_id, discipline = sheet.get('id'), sheet.get('discipline')
        if (not isinstance(sheet_id, str) or '/' in portable_path(sheet_id)
                or discipline not in DISCIPLINES):
            raise ValueError('Invalid production sheet ID or discipline')
        name = portable_path(sheet.get('dxf'))
        if name != f'drawings/{discipline}/{sheet_id}.dxf':
            raise ValueError('Only top-level professional production DXF paths are accepted')
        if sheet_id.casefold() in ids or name.casefold() in paths:
            raise ValueError('Duplicate production drawing in index')
        ids.add(sheet_id.casefold()); paths.add(name.casefold())
        require_hash(sheet.get('sourceInputSHA256'), 'sheet.sourceInputSHA256')
        data = matched(name, MAX_DXF)
        total += len(data)
        if total > MAX_INPUT:
            raise ValueError('Selected source DXF files exceed 128 MiB')
        selected.append({'id': sheet_id, 'discipline': discipline, 'title': sheet.get('title', sheet_id),
                         'sourceInputSHA256': sheet['sourceInputSHA256'], 'name': name,
                         'bytes': len(data), 'sha256': sha(data), 'data': data})
    return {'root': root, 'manifest': manifest, 'manifestBytes': manifest_bytes,
            'indexBytes': index_bytes, 'selected': selected}


def load_converter():
    spec = importlib.util.spec_from_file_location('tensorarchitect_production_libredwg', CONVERTER)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def atomic_json(path, value):
    """Only used for this invocation's stage summary inside a fresh output root."""
    no_symlink_path(path.parent)
    if path.is_symlink():
        raise ValueError('Progress report became a symbolic link')
    temporary = path.with_name(path.name + '.pending-' + uuid.uuid4().hex)
    with temporary.open('xb') as stream:
        stream.write(json_bytes(value))
    os.replace(temporary, path)


def output_record(root, path, media_type):
    data = read_regular(path, 256 * 1024 * 1024)
    return {'name': path.relative_to(root).as_posix(), 'mime': media_type,
            'bytes': len(data), 'sha256': sha(data)}


def successful_execution(result, output):
    if (result.get('status') != 'converted-and-readback-checked'
            or result.get('conversionExecuted') is not True
            or result.get('actualSignature') != 'AC1032'):
        return False
    for field in ('checks', 'normalizationChecks', 'preparedViewChecks'):
        checks = result.get(field)
        if not isinstance(checks, list) or not checks or not all(c.get('passed') is True for c in checks):
            return False
    inspection = result.get('outputInspection', {})
    if inspection.get('auditErrors') != [] or inspection.get('auditFixes') != []:
        return False
    data = read_regular(output, MAX_DXF)
    claim = result.get('output', {})
    return (data[:6] == b'AC1032' and claim.get('bytes') == len(data)
            and claim.get('sha256') == sha(data))


def run_batch(delivery, output, bin_dir, *, converter=None, progress=None):
    started = time.monotonic()
    selection = load_selection(delivery)
    root = selection['root']
    target = no_symlink_path(output, must_exist=False)
    if target.exists():
        raise ValueError('--output must be a completely new directory, even if an existing one is empty')
    if target == root or root in target.parents:
        raise ValueError('Output must be outside the input delivery directory')
    if not target.parent.is_dir():
        raise ValueError('Output parent must already exist')
    native = converter if converter is not None else load_converter()
    runtime = native.checked_runtime(no_symlink_path(bin_dir))
    target.mkdir(mode=0o700)
    selected = selection['selected']
    summary = {'format': 'tensorarchitect-production-native-dwg-summary', 'schemaVersion': 1,
               'startedAt': utc_now(), 'status': 'running', 'phase': 'convert-and-readback',
               'scope': 'top-level-professional-production-sheets-only',
               'sourceManifestSHA256': sha(selection['manifestBytes']),
               'sourceDrawingIndexSHA256': sha(selection['indexBytes']),
               'sourceWorkspaceSHA256': selection['manifest']['workspaceSHA256'],
               'totalSheets': len(selected), 'processedSheets': 0, 'convertedSheets': 0,
               'failedSheets': 0, 'targetVersion': 'R2018', 'targetSignature': 'AC1032',
               'sourceUnchanged': None, 'runtime': runtime,
               'orchestratorSHA256': sha(SCRIPT.read_bytes()),
               'converterSHA256': sha(CONVERTER.read_bytes()),
               'executionEnvironment': 'explicit-local-cli', 'engineeringApproved': False,
               'readyForConstruction': False, 'cadApplicationVisualReview': 'not-run',
               'sheets': [], 'failures': []}
    summary_file = target / 'execution-summary.json'
    atomic_json(summary_file, summary)
    (target / 'source-manifest.json').write_bytes(selection['manifestBytes'])
    (target / 'source-drawing-index.json').write_bytes(selection['indexBytes'])
    output_files = []
    for sheet in selected:
        relative = f"{sheet['discipline']}/{sheet['id']}"
        snapshot = target / 'inputs' / sheet['name']
        drawing = target / 'dwg' / (relative + '.dwg')
        report_path = target / 'reports' / (relative + '.json')
        for parent in (snapshot.parent, drawing.parent, report_path.parent):
            parent.mkdir(parents=True, exist_ok=True)
            no_symlink_path(parent)
        with snapshot.open('xb') as stream:
            stream.write(sheet['data'])
        result = None
        try:
            # A fresh, hash-verified snapshot is passed to the converter. The
            # original remains independently checked before and after the batch.
            current = read_regular(root / sheet['name'], MAX_DXF)
            if sha(current) != sheet['sha256']:
                raise ValueError('Original source changed after batch preflight')
            result = native.convert(SimpleNamespace(input=snapshot, output=drawing,
                                                     bin_dir=bin_dir, version='R2018'))
            passed = successful_execution(result, drawing)
            if not passed:
                summary['failures'].append({'sheetId': sheet['id'],
                                            'message': 'Native conversion/readback or output-integrity check failed'})
        except Exception as error:
            passed = False
            result = {'format': 'tensorarchitect-native-dwg-execution', 'schemaVersion': 1,
                      'status': 'failed', 'message': str(error), 'engineeringApproved': False,
                      'cadApplicationVisualReview': 'not-run'}
            summary['failures'].append({'sheetId': sheet['id'], 'message': str(error)})
        record = {'format': 'tensorarchitect-production-native-dwg-sheet', 'schemaVersion': 1,
                  'sheetId': sheet['id'], 'discipline': sheet['discipline'], 'title': sheet['title'],
                  'sourceInputSHA256': sheet['sourceInputSHA256'],
                  'source': {'name': sheet['name'], 'bytes': sheet['bytes'], 'sha256': sheet['sha256']},
                  'snapshot': snapshot.relative_to(target).as_posix(),
                  'drawing': drawing.relative_to(target).as_posix() if drawing.is_file() else None,
                  'passed': passed, 'engineeringApproved': False, 'readyForConstruction': False,
                  'execution': result}
        with report_path.open('xb') as stream:
            stream.write(json_bytes(record))
        output_files += [output_record(target, snapshot, 'application/dxf'),
                         output_record(target, report_path, 'application/json')]
        if drawing.exists():
            output_files.append(output_record(target, drawing, 'application/acad'))
        row = {'id': sheet['id'], 'discipline': sheet['discipline'], 'sourceDXF': sheet['name'],
               'sourceSHA256': sheet['sha256'], 'sourceInputSHA256': sheet['sourceInputSHA256'],
               'drawing': record['drawing'], 'report': report_path.relative_to(target).as_posix(),
               'passed': passed, 'status': result['status'],
               'readbackCheckCount': len(result.get('checks', []))}
        summary['sheets'].append(row)
        summary['processedSheets'] += 1
        summary['convertedSheets'] += int(passed)
        summary['failedSheets'] += int(not passed)
        atomic_json(summary_file, summary)
        if progress:
            progress({'phase': summary['phase'], 'sheetId': sheet['id'], 'passed': passed,
                      'processed': summary['processedSheets'], 'total': len(selected)})
    source_checks = []
    for name, expected in [('manifest.json', summary['sourceManifestSHA256']),
                           ('drawing-index.json', summary['sourceDrawingIndexSHA256']),
                           *[(s['name'], s['sha256']) for s in selected]]:
        try:
            actual = sha(read_regular(root / name, MAX_DXF))
            source_checks.append({'name': name, 'expectedSHA256': expected,
                                  'actualSHA256': actual, 'unchanged': actual == expected})
        except Exception as error:
            source_checks.append({'name': name, 'expectedSHA256': expected,
                                  'actualSHA256': None, 'unchanged': False, 'message': str(error)})
    summary['sourceUnchanged'] = all(c['unchanged'] for c in source_checks)
    if not summary['sourceUnchanged']:
        summary['failures'].append({'sheetId': None, 'message': 'One or more original input files changed during the batch'})
    summary['sourceChecks'] = source_checks
    summary['status'] = ('completed-and-readback-checked'
                         if summary['failedSheets'] == 0 and summary['sourceUnchanged']
                         else 'requires-correction')
    summary['phase'] = 'complete'
    summary['completedAt'] = utc_now()
    summary['durationSeconds'] = round(time.monotonic() - started, 3)
    summary['disciplineCounts'] = dict(sorted(Counter(s['discipline'] for s in selected).items()))
    summary['limitations'] = [
        'Only indexed professional production sheets were selected; BIM reference plans are not converted by this batch.',
        'LibreDWG performs both native encoding and decoding; ezdxf separately parses and audits the readback DXF.',
        'Only the existing converter supported entity types are accepted: LINE, TEXT, LWPOLYLINE, CIRCLE.',
        'No receiving CAD application visual/print review, commercial CAD approval, or construction release is implied.',
        'Source geometry, schedules and system schematics remain their original design-stage scope.',
        'The browser cannot execute this local CLI or its native binaries without an explicitly installed host integration.',
    ]
    atomic_json(summary_file, summary)
    readme = target / 'README.txt'
    readme.write_text('TensorArchitect 原生 DWG 批量交付\n\n'
                      'dwg/ 保存实际转换并回读核对的 R2018 DWG；reports/ 保存逐张完整执行记录；'
                      'inputs/ 保存经输入 manifest 核验的 DXF 快照；execution-summary.json 汇总当前结果和源文件复核。\n'
                      '任何失败会保留文件和记录，整体状态为 requires-correction。成功转换不等于图纸设计完整、CAD应用视觉验收或施工批准。\n'
                      '本工具在明确配置的本地 Python/LibreDWG 环境执行，不表示浏览器能直接运行本地 CAD 程序。\n', encoding='utf-8')
    for path, mime in [(summary_file, 'application/json'), (target/'source-manifest.json', 'application/json'),
                       (target/'source-drawing-index.json', 'application/json'), (readme, 'text/plain')]:
        output_files.append(output_record(target, path, mime))
    manifest = {'format': 'tensorarchitect-production-native-dwg-delivery', 'schemaVersion': 1,
                'status': summary['status'], 'createdAt': summary['completedAt'],
                'sourceManifestSHA256': summary['sourceManifestSHA256'],
                'sourceWorkspaceSHA256': summary['sourceWorkspaceSHA256'],
                'targetVersion': 'R2018', 'totalSheets': len(selected),
                'convertedSheets': summary['convertedSheets'], 'failedSheets': summary['failedSheets'],
                'sourceUnchanged': summary['sourceUnchanged'], 'engineeringApproved': False,
                'readyForConstruction': False, 'files': sorted(output_files, key=lambda x: x['name'])}
    manifest_path = target / 'manifest.json'
    with manifest_path.open('xb') as stream:
        stream.write(json_bytes(manifest))
    archive = target / 'production-native-dwg.zip'
    pending_archive = target / 'production-native-dwg.zip.pending'
    try:
        with zipfile.ZipFile(pending_archive, 'x', compression=zipfile.ZIP_DEFLATED, compresslevel=6) as package:
            for entry in manifest['files']:
                data = read_regular(target / entry['name'], 256*1024*1024)
                if len(data) != entry['bytes'] or sha(data) != entry['sha256']:
                    raise ValueError('Output changed before archive creation: '+entry['name'])
                package.writestr(entry['name'], data)
            package.writestr('manifest.json', manifest_path.read_bytes())
        with zipfile.ZipFile(pending_archive) as package:
            if package.testzip() is not None or len(package.namelist()) != len(manifest['files'])+1:
                raise ValueError('Written output archive failed CRC/membership validation')
        # The exclusive hard link publishes only a fully closed and checked
        # archive and never overwrites a concurrently created destination.
        os.link(pending_archive, archive)
        pending_archive.unlink()
    except Exception as error:
        summary['status'] = 'requires-correction'
        summary['phase'] = 'package-failed'
        summary['failures'].append({'sheetId': None, 'message': 'Package failed: '+str(error)})
        atomic_json(summary_file, summary)
        manifest['status'] = 'requires-correction'
        manifest['files'] = [output_record(target, summary_file, 'application/json')
                             if f['name'] == 'execution-summary.json' else f for f in manifest['files']]
        atomic_json(manifest_path, manifest)
        raise
    archive_record = output_record(target, archive, 'application/zip')
    return {'summary': summary, 'manifest': manifest, 'archive': archive_record}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--delivery', required=True, help='Existing exported production directory')
    parser.add_argument('--output', required=True, help='Completely new output directory')
    parser.add_argument('--bin-dir', required=True, help='Explicit local LibreDWG 0.15 executable directory')
    parser.add_argument('--quiet', action='store_true', help='Only print the final JSON receipt')
    args = parser.parse_args(argv)
    def progress(value):
        print(json.dumps(value, ensure_ascii=False), flush=True)
    try:
        result = run_batch(args.delivery, args.output, args.bin_dir,
                           progress=None if args.quiet else progress)
        summary = result['summary']
        print(json.dumps({'status': summary['status'], 'totalSheets': summary['totalSheets'],
                          'convertedSheets': summary['convertedSheets'], 'failedSheets': summary['failedSheets'],
                          'sourceUnchanged': summary['sourceUnchanged'], 'archive': result['archive'],
                          'engineeringApproved': False, 'readyForConstruction': False},
                         ensure_ascii=False, indent=2))
        return 0 if summary['status'] == 'completed-and-readback-checked' else 2
    except Exception as error:
        print(json.dumps({'status': 'failed', 'message': str(error),
                          'engineeringApproved': False, 'readyForConstruction': False},
                         ensure_ascii=False, indent=2))
        return 1


if __name__ == '__main__':
    raise SystemExit(main())
