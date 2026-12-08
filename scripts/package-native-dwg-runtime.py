#!/usr/bin/env python3
"""Package a runtime only after binding every acceptance report to actual bytes.

Counts come from the complete production delivery, not a historical fixture size.
This verifies the evidence contract; it does not replace the native/Chromium runs
or independently establish engineering or receiving-CAD visual acceptance.
"""
import argparse
import hashlib
import io
import json
import os
import pathlib
import re
import sys
import zipfile

ASSET_NAMES = ('native-dwg-engine.js', 'native-dwg-engine.wasm', 'GPL-3.0.txt',
               'PROVENANCE.json', 'corresponding-source.zip')
REPORT_NAMES = ('wasm-execution.json', 'independent-validation.json',
                'browser-validation.json', 'browser-independent-validation.json')
ALL_BATCHES_GATE = 'actualBrowserAllIndexedCadBatchesConvertedAndReadBack'
MAX_ASSET_BYTES = 25 * 1024 * 1024
MAX_ARCHIVE_BYTES = 128 * 1024 * 1024


class EvidenceError(ValueError):
    """A missing, contradictory, failed or byte-mismatched acceptance record."""


def require(condition, message):
    # Do not use assert: python -O must never disable publication gates.
    if not condition:
        raise EvidenceError(message)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def json_bytes(value):
    return (json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False) + '\n').encode()


def parse_json(data):
    def pairs(rows):
        result = {}
        for key, value in rows:
            require(key not in result, 'duplicate JSON key: ' + key)
            result[key] = value
        return result
    def invalid_constant(value):
        raise EvidenceError('non-finite JSON constant: ' + value)
    return json.loads(data, object_pairs_hook=pairs, parse_constant=invalid_constant)


def safe_name(name):
    return (isinstance(name, str) and bool(name) and not name.startswith('/')
            and '\\' not in name and ':' not in name
            and all(ord(c) >= 32 for c in name)
            and all(p not in ('', '.', '..') for p in name.split('/')))


def counts(row, keys, expected, label):
    require(all(type(row.get(key)) is int and row[key] == expected for key in keys),
            label + ': count mismatch (' + ', '.join(keys) + ')')


def all_pass(checks, label, minimum=1):
    require(isinstance(checks, list) and len(checks) >= minimum
            and all(isinstance(c, dict) and isinstance(c.get('name'), str)
                    and c['name'] and c.get('passed') is True for c in checks),
            label + ': missing or failed checks')
    return len(checks)


def unique_rows(rows, key, label):
    require(isinstance(rows, list), label + ': records must be an array')
    result = {}
    for row in rows:
        require(isinstance(row, dict) and key in row, label + ': missing record identity')
        value = row[key]
        require(isinstance(value, (str, int)) and not isinstance(value, bool)
                and value not in result, label + ': duplicate or invalid identity')
        result[value] = row
    return result


def check_blob(data, metadata, label):
    require(isinstance(metadata, dict) and type(metadata.get('bytes')) is int
            and metadata['bytes'] == len(data) and metadata.get('sha256') == sha(data),
            label + ': byte count / SHA256 mismatch')


def check_report(report, expected_format, label, schema=True):
    require(isinstance(report, dict) and report.get('format') == expected_format
            and (not schema or (type(report.get('schemaVersion')) is int and report['schemaVersion'] == 1)), label + ': format mismatch')
    require(report.get('engineeringApproved') is False, label + ': unsupported approval')
    require('status' not in report or report['status'] == 'passed', label + ': failed status')


def checked_archive(data, expected_format, label):
    require(0 < len(data) <= MAX_ARCHIVE_BYTES, label + ': archive size limit')
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        entries = archive.infolist()
        names = [entry.filename for entry in entries]
        require(0 < len(names) <= 8192 and all(safe_name(n) for n in names)
                and len(names) == len({n.casefold() for n in names}),
                label + ': unsafe or duplicate ZIP members')
        require(sum(e.file_size for e in entries) <= MAX_ARCHIVE_BYTES
                and all(not e.flag_bits & 1 for e in entries), label + ': ZIP size / encryption limit')
        # read() also verifies each CRC; no members are extracted onto disk.
        members = {name: archive.read(name) for name in names}
    require('manifest.json' in members, label + ': missing manifest')
    manifest = parse_json(members['manifest.json'])
    check_report(manifest, expected_format, label)
    listed = unique_rows(manifest.get('files'), 'name', label + ': manifest')
    require(set(listed) == set(members) - {'manifest.json'}, label + ': incomplete ZIP manifest')
    for name, row in listed.items():
        check_blob(members[name], row, label + ':' + name)
    return members, manifest


def load_assets(root):
    assets = root / 'dist/vendor/native-dwg'
    data = {name: (assets / name).read_bytes() for name in ASSET_NAMES}
    require(all(0 < len(value) <= MAX_ASSET_BYTES for value in data.values()),
            'runtime: empty or over-limit asset')
    provenance = parse_json(data['PROVENANCE.json'])
    check_report(provenance, 'tensorarchitect-native-dwg-wasm-assets', 'runtime provenance')
    require(provenance.get('engine') == 'LibreDWG' and provenance.get('engineVersion') == '0.15'
            and provenance.get('license') == 'GPL-3.0-or-later'
            and provenance.get('correspondingSource') == 'corresponding-source.zip',
            'runtime provenance: engine / license / corresponding source mismatch')
    files = unique_rows(provenance.get('files'), 'name', 'runtime provenance')
    require(set(files) == set(ASSET_NAMES) - {'PROVENANCE.json'}, 'runtime provenance: asset set mismatch')
    for name, row in files.items():
        check_blob(data[name], row, 'runtime:' + name)
    require(data['native-dwg-engine.wasm'].startswith(b'\0asm\x01\0\0\0'), 'runtime: invalid WASM header')
    return data, provenance


def load_production(out):
    raw = (out / 'production-input.zip').read_bytes()
    members, manifest = checked_archive(raw, 'tensorarchitect-production-delivery', 'production')
    index = parse_json(members['drawing-index.json'])
    source_rows = unique_rows(index, 'dxf', 'production drawings')
    require(100 < len(index) <= 600 and len(unique_rows(index, 'id', 'drawing IDs')) == len(index),
            'production: complete multi-batch acceptance fixture required')
    counts(manifest, ('drawingCount',), len(index), 'production')
    for row in index:
        require(safe_name(row['dxf']) and row['dxf'].endswith('.dxf') and safe_name(row.get('svg'))
                and row['svg'].endswith('.svg') and row.get('modelSpaceUnit') == 'mm',
                'production: invalid drawing paths / units')
        require(row['dxf'] in members and row['svg'] in members, 'production: missing drawing bytes')
    batch_index = parse_json(members['cad-batches/index.json'])
    check_report(batch_index, 'tensorarchitect-cad-conversion-batch-index', 'CAD batch index')
    batches = batch_index.get('batches')
    require(isinstance(batches, list) and len(batches) >= 2, 'CAD batch index: multiple batches required')
    counts(batch_index, ('sourceDrawingCount', 'packagedDrawingCount'), len(index), 'CAD batch index')
    counts(batch_index, ('batchCount',), len(batches), 'CAD batch index')
    counts(batch_index, ('unconvertibleDrawingCount',), 0, 'CAD batch index')
    require(all(isinstance(value, str) and re.fullmatch(r'[a-f0-9]{64}', value) for value in
                (manifest.get('workspaceSHA256'), batch_index.get('sourceWorkspaceSHA256'),
                 batch_index.get('sourceDrawingIndexSHA256'))), 'production: missing source identity hashes')
    require(batch_index.get('unconvertible') == [] and batch_index.get('allSourceDrawingsAccountedFor') is True
            and batch_index.get('allSourceDrawingsPackaged') is True, 'CAD batch index: incomplete coverage')
    require(all(batch_index.get(key) is False for key in ('completeProductionDelivery', 'nativeInspectionPerformed',
                'conversionPerformed', 'engineeringApproved', 'readyForConstruction')),
            'CAD batch index: unsupported execution / approval')
    require(parse_json((out / 'production-drawing-index.json').read_bytes()) == index
            and parse_json((out / 'cad-batches/index.json').read_bytes()) == batch_index,
            'production: saved indexes differ from actual complete delivery')
    paths = []
    for number, batch in enumerate(batches, 1):
        name = f'cad-batches/cad-batch-{number:03d}.zip'
        require(batch.get('name') == name and batch.get('batchNumber') == number
                and batch.get('batchTotal') == len(batches), 'CAD batch index: sequence mismatch')
        require(batch.get('completeProductionDelivery') is False and batch.get('conversionPerformed') is False,
                name + ': unsupported batch execution / completeness')
        data = (out / name).read_bytes()
        require(data == members.get(name), name + ': different bytes from complete delivery')
        check_blob(data, batch, name)
        selected, m = checked_archive(data, 'tensorarchitect-cad-conversion-batch', name)
        subset = parse_json(selected['drawing-index.json'])
        subset_paths = [row['dxf'] for row in subset]
        require(subset_paths == batch.get('dxfPaths') and [r['id'] for r in subset] == batch.get('drawingIds')
                and 1 <= len(subset) <= 100, name + ': selected drawing set mismatch')
        counts(batch, ('drawingCount',), len(subset), name)
        counts(m, ('drawingCount',), len(subset), name)
        require(set(selected) == {'manifest.json', 'drawing-index.json'} | {p for r in subset for p in (r['dxf'], r['svg'])},
                name + ': unselected archive members')
        require(all(source_rows.get(r['dxf']) == r and selected[r['dxf']] == members[r['dxf']]
                    and selected[r['svg']] == members[r['svg']] for r in subset), name + ': original drawing mismatch')
        require(m.get('batchNumber') == number and m.get('batchTotal') == len(batches)
                and m.get('sourceDrawingCount') == len(index)
                and m.get('sourceWorkspaceSHA256') == manifest.get('workspaceSHA256') == batch_index.get('sourceWorkspaceSHA256')
                and m.get('sourceDrawingIndexSHA256') == batch_index.get('sourceDrawingIndexSHA256'), name + ': source provenance mismatch')
        require(all(m.get(key) is False for key in ('completeProductionDelivery', 'nativeInspectionPerformed',
                    'conversionPerformed', 'engineeringApproved', 'readyForConstruction')), name + ': unsupported execution / approval')
        dxf_bytes = sum(len(members[p]) for p in subset_paths)
        require(m.get('dxfBytes') == batch.get('dxfBytes') == dxf_bytes <= 16 * 1024 * 1024
                and all(0 < len(members[p]) <= 2 * 1024 * 1024 for p in subset_paths)
                and len(data) <= 64 * 1024 * 1024, name + ': conversion input size limit')
        require(batch.get('manifestSHA256') == sha(selected['manifest.json'])
                and batch.get('drawingIndexSHA256') == sha(selected['drawing-index.json']), name + ': metadata hash mismatch')
        paths.extend(subset_paths)
    require(paths == [r['dxf'] for r in index] and len(set(paths)) == len(index),
            'production: every indexed drawing must occur in exactly one batch')
    require(batches[0]['drawingCount'] == 100, 'production: first cancellation batch must contain 100 drawings')
    return raw, {p: members[p] for p in paths}, batch_index


def check_source_archive(source, batch, batch_index, label):
    required = {'format': 'tensorarchitect-cad-conversion-batch', 'bytes': batch['bytes'],
                'sha256': batch['sha256'], 'manifestSHA256': batch['manifestSHA256'],
                'selectedDrawingIndexSHA256': batch['drawingIndexSHA256'],
                'selectedProductionDrawings': batch['drawingCount'], 'selectedDxfBytes': batch['dxfBytes'],
                'batchNumber': batch['batchNumber'], 'batchTotal': batch_index['batchCount'],
                'sourceDrawingCount': batch_index['sourceDrawingCount'],
                'sourceWorkspaceSHA256': batch_index['sourceWorkspaceSHA256'],
                'workspaceSHA256': batch_index['sourceWorkspaceSHA256'],
                'sourceDrawingIndexSHA256': batch_index['sourceDrawingIndexSHA256'],
                'completeProductionDelivery': False, 'sourceDrawingIndexSHA256Verified': False,
                'sourceWorkspaceSHA256Verified': False, 'verifiedScope': 'selected-cad-batch-members'}
    require(isinstance(source, dict) and all(source.get(k) == v and type(source.get(k)) is type(v)
            for k, v in required.items()), label + ': source batch provenance mismatch')


def check_native_archive(out, name, runtime, wasm_hash, originals, batch_index, batch=None, cancelled=False):
    raw = (out / name).read_bytes()
    members, manifest = checked_archive(raw, 'tensorarchitect-browser-native-dwg-delivery', name)
    require(manifest.get('cancelled') is cancelled and isinstance(manifest.get('failed'), list), name + ': cancellation status')
    if batch:
        check_source_archive(manifest.get('sourceArchive'), batch, batch_index, name)
        expected_paths = batch['dxfPaths']
    else:
        require(manifest.get('sourceArchive') is None, name + ': example must not claim a production source batch')
        expected_paths = [None]
    reports = sorted(n for n in members if n.startswith('reports/') and n.endswith('.json'))
    counts(manifest, ('converted',), len(reports), name)
    require(len(reports) + len(manifest['failed']) == len(expected_paths)
            and (cancelled or not manifest['failed']), name + ': missing conversion outcomes')
    expected_members, paths, identities, by_path = {'manifest.json'}, [], [], {}
    label = f'batch-{batch["batchNumber"]:03d}' if batch else 'example'
    for report_name in reports:
        report = parse_json(members[report_name])
        check_report(report, 'tensorarchitect-browser-native-dwg', report_name)
        require(report.get('runtime') == runtime and report.get('engine') == 'LibreDWG'
                and report.get('engineVersion') == '0.15' and report.get('targetVersion') == 'R2018'
                and report.get('wasmSHA256') == wasm_hash and report.get('units') == 'mm'
                and report.get('conversionExecuted') is True and report.get('readbackExecuted') is True,
                name + ':' + report_name + ': execution / runtime mismatch')
        for key in ('comparison', 'normalization'):
            require(isinstance(report.get(key), dict) and report[key].get('passed') is True, name + ': failed ' + key)
            all_pass(report[key].get('checks'), name + ':' + key)
        for key in ('viewChecks', 'preparedViewChecks'):
            all_pass(report.get(key), name + ':' + key)
        require(all(type(report.get(k)) is int and 0 <= report[k] < 128 for k in ('conversionError', 'readbackError')),
                name + ': native conversion / readback error')
        stem = report_name[len('reports/'):-len('.json')]
        require('/' not in stem, name + ': nested drawing report')
        expected_members.add(report_name)
        blobs = {}
        for key, folder, extension in (('source', 'source', 'dxf'), ('prepared', 'prepared', 'dxf'),
                                        ('output', 'dwg', 'dwg'), ('readback', 'readback', 'dxf')):
            member = f'{folder}/{stem}.{extension}'
            require(member in members, name + ': missing ' + member)
            blobs[key] = members[member]
            check_blob(blobs[key], report.get(key), name + ':' + member)
            expected_members.add(member)
        require(blobs['output'].startswith(b'AC1032') and report['output'].get('signature') == 'AC1032',
                name + ': invalid native DWG signature')
        original_path = report['source'].get('originalArchivePath') if batch else None
        expected = originals.get(original_path) if batch else (out / 'browser-example.source.dxf').read_bytes()
        require(expected == blobs['source'] and original_path in expected_paths, name + ': wrong original drawing bytes')
        require(original_path not in by_path, name + ': duplicate original drawing')
        paths.append(original_path)
        by_path[original_path] = report
        identities.append({'name': report_name, 'label': label, 'originalArchivePath': original_path,
                           'batchNumber': batch['batchNumber'] if batch else None,
                           'sourceSHA256': sha(blobs['source']), 'outputSHA256': sha(blobs['output'])})
    for failure in manifest['failed']:
        original_path = failure.get('originalPath')
        require(original_path in expected_paths and original_path not in paths
                and failure.get('status') in ('cancelled', 'not-executed'), name + ': invalid cancellation outcome')
        check_blob(originals[original_path], {'bytes': failure.get('sourceBytes'), 'sha256': failure.get('sourceSHA256')},
                   name + ': cancelled source ' + original_path)
        paths.append(original_path)
    require(len(paths) == len(set(paths)) == len(expected_paths) and set(paths) == set(expected_paths), name + ': original drawing coverage')
    require(set(members) == expected_members, name + ': unaccounted ZIP members')
    return raw, identities, by_path


def check_batch_results(rows, batches, prefix, out):
    mapped = unique_rows(rows, 'batchNumber', prefix + ' batch results')
    require(set(mapped) == {b['batchNumber'] for b in batches}, prefix + ': incomplete batch results')
    for batch in batches:
        row = mapped[batch['batchNumber']]
        name = f'{prefix}-native-dwg-batch-{batch["batchNumber"]:03d}.zip'
        require(row.get('inputName') == batch['name'] and row.get('inputSHA256') == batch['sha256']
                and row.get('drawingCount') == batch['drawingCount'] and row.get('outputArchive') == name,
                prefix + ': wrong input / output batch')
        check_blob((out / name).read_bytes(), {'bytes': row.get('outputBytes'), 'sha256': row.get('outputSHA256')}, name)


def validate_evidence(project_root):
    """Read only. Return counts and SHA256 bindings after all gates pass."""
    root = pathlib.Path(project_root).resolve()
    out = root / 'artifacts/native-dwg-wasm'
    assets, _ = load_assets(root)
    wasm_hash = sha(assets['native-dwg-engine.wasm'])
    production, originals, batch_index = load_production(out)
    count, batches = len(originals), batch_index['batches']
    report_bytes = {n: (out / n).read_bytes() for n in REPORT_NAMES}
    wasm, independent, browser, browser_independent = [parse_json(report_bytes[n]) for n in REPORT_NAMES]
    for report, fmt, name, schema in (
            (wasm, 'tensorarchitect-native-dwg-wasm-execution', REPORT_NAMES[0], True),
            (independent, 'tensorarchitect-native-dwg-wasm-independent-validation', REPORT_NAMES[1], True),
            (browser, 'tensorarchitect-native-dwg-browser-validation', REPORT_NAMES[2], True),
            (browser_independent, 'tensorarchitect-browser-dwg-independent-validation', REPORT_NAMES[3], False)):
        check_report(report, fmt, name, schema)
    require(wasm.get('actualWasmExecution') is True and wasm.get('allIndexedDrawingsConvertedExactlyOnce') is True
            and wasm.get('engineVersion') == '0.15' and wasm.get('target') == 'R2018'
            and wasm.get('productionInputSHA256') == sha(production), 'WASM: execution / input provenance mismatch')
    counts(wasm, ('expectedDrawingCount', 'drawingCount'), count, 'WASM')
    counts(wasm, ('batchCount',), len(batches), 'WASM')
    records = unique_rows(wasm.get('records'), 'name', 'WASM drawings')
    require(list(records) == list(originals), 'WASM: drawing identities differ from complete production index')
    unique_rows(wasm['records'], 'stem', 'WASM stems')
    check_batch_results(wasm.get('batches'), batches, 'wasm', out)
    for batch in batches:
        _, _, archived = check_native_archive(out, f'wasm-native-dwg-batch-{batch["batchNumber"]:03d}.zip',
                                               'node-webassembly', wasm_hash, originals, batch_index, batch)
        for name in batch['dxfPaths']:
            row = records[name]
            require(row.get('batchNumber') == batch['batchNumber'] and row.get('batchSourceSHA256') == batch['sha256']
                    and isinstance(row.get('stem'), str) and re.fullmatch(r'\d{3,}', row['stem']), 'WASM: record batch / stem mismatch')
            for key, suffix, metadata_key in (('source', 'source.dxf', 'source'), ('prepared', 'prepared.dxf', 'prepared'),
                                             ('dwg', 'dwg', 'output'), ('readback', 'readback.dxf', 'readback')):
                blob = (out / (row['stem'] + '.' + suffix)).read_bytes()
                check_blob(blob, {'bytes': row.get(key + 'Bytes'), 'sha256': row.get(key + 'SHA256')}, 'WASM loose ' + key + ':' + name)
                check_blob(blob, archived[name][metadata_key], 'WASM archive / loose ' + key + ':' + name)
            for key in ('comparison', 'normalization'):
                require(row.get(key, {}).get('passed') is True, 'WASM record: failed ' + key)
                all_pass(row[key].get('checks'), 'WASM record:' + key)
            all_pass(row.get('viewChecks'), 'WASM record:viewChecks')
            require(all(type(row.get(k)) is int and 0 <= row[k] < 128 for k in ('conversionError', 'readbackError')),
                    'WASM record: conversion / readback error')
    require(independent.get('actualWasmExecution') is True and independent.get('independentNativeLibreDWG') is True
            and independent.get('failedDrawings') == 0 and independent.get('failures') == [], 'native independent: unsuccessful execution')
    require(independent.get('wasmExecutionSHA256') == sha(report_bytes['wasm-execution.json']),
            'native independent: WASM execution report SHA mismatch')
    counts(independent, ('drawingCount', 'checked'), count, 'native independent')
    counts(independent, ('failedDrawings',), 0, 'native independent')
    native_records = unique_rows(independent.get('records'), 'name', 'native independent drawings')
    require(set(native_records) == set(originals), 'native independent: drawing identity mismatch')
    native_checks = 0
    for name, row in native_records.items():
        wasm_row = records[name]
        bindings = {'sourceSHA256': 'sourceSHA256', 'preparedSHA256': 'preparedSHA256',
                    'outputSHA256': 'dwgSHA256', 'wasmReadbackSHA256': 'readbackSHA256',
                    'batchNumber': 'batchNumber', 'batchSourceSHA256': 'batchSourceSHA256'}
        require(all(row.get(key) == wasm_row[field] and type(row.get(key)) is type(wasm_row[field])
                    for key, field in bindings.items()), 'native independent: source / output / batch hash identity mismatch')
        native_bytes = (out / (wasm_row['stem'] + '.native.dxf')).read_bytes()
        require(native_bytes and row.get('nativeReadbackSHA256') == sha(native_bytes),
                'native independent: native readback file hash mismatch')
        require(not row.get('exception') and not row.get('error') and not row.get('differences'), 'native independent: recorded failure')
        native_checks += all_pass(row.get('checks'), 'native independent record')
    counts(independent, ('checks',), native_checks, 'native independent')
    require(isinstance(independent.get('ezdxfVersion'), str) and independent['ezdxfVersion']
            and re.fullmatch(r'[a-f0-9]{64}', independent.get('nativeDwg2DxfSHA256', '')),
            'native independent: missing parser / native reader identity')

    require(browser.get('fatal') is None and browser.get('errors') == [] and browser.get('uploadedProjectRequests') == 0,
            'browser: fatal error / page errors / unexpected upload')
    browser_checks = all_pass(browser.get('checks'), 'browser', 12)
    gate_names = {c['name'] for c in browser['checks']}
    required_gates = {ALL_BATCHES_GATE, 'actualFourEntityWasmConversionAndReadback',
                      'oversizeFullProductionZipRejectedWithoutRelaxingLimits', 'cancellationUsesFirst100DrawingBatch',
                      'cancellationAccountsForEveryInput', 'cancelledBatchHasDownloadableReport',
                      'wrongUnitsRejectedAndOldDownloadInvalidated', 'mobileNoHorizontalOverflow',
                      'noBrowserPageErrors', 'onlySameOriginStaticGET'}
    required_gates.update(f'batch{b["batchNumber"]}ActualBrowserConversionAndReadback' for b in batches)
    require(required_gates <= gate_names, 'browser: missing required acceptance gate')
    counts(browser, ('expectedProductionDrawings', 'convertedProductionDrawings'), count, 'browser')
    counts(browser, ('convertedBrowserDrawings',), count + 1, 'browser')
    counts(browser, ('batchCount',), len(batches), 'browser')
    check_batch_results(browser.get('batches'), batches, 'browser', out)
    downloads = unique_rows(browser.get('downloads'), 'name', 'browser downloads')
    expected_downloads = {'browser-native-dwg.zip', 'browser-native-dwg-cancelled.zip'} | {b['outputArchive'] for b in browser['batches']}
    require(set(downloads) == expected_downloads, 'browser: download identity mismatch')
    for name, row in downloads.items():
        check_blob((out / name).read_bytes(), row, 'browser download:' + name)
    _, expected_identities, _ = check_native_archive(out, 'browser-native-dwg.zip', 'browser-webassembly-worker',
                                                     wasm_hash, originals, batch_index)
    for batch in batches:
        _, identities, _ = check_native_archive(out, f'browser-native-dwg-batch-{batch["batchNumber"]:03d}.zip',
                                                 'browser-webassembly-worker', wasm_hash, originals, batch_index, batch)
        expected_identities.extend(identities)
    counts(browser, ('cancelledBatchNumber',), batches[0]['batchNumber'], 'browser cancellation')
    check_native_archive(out, 'browser-native-dwg-cancelled.zip', 'browser-webassembly-worker', wasm_hash,
                         originals, batch_index, batches[0], cancelled=True)
    counts(browser_independent, ('expectedProductionDrawings',), count, 'browser independent')
    counts(browser_independent, ('expectedNativeReadbacks', 'checked'), count + 1, 'browser independent')
    counts(browser_independent, ('batchCount',), len(batches), 'browser independent')
    counts(browser_independent, ('failedDrawings',), 0, 'browser independent')
    require(browser_independent.get('failedDrawings') == 0 and browser_independent.get('failures') == []
            and browser_independent.get('productionInputSHA256') == sha(production)
            and browser_independent.get('nativeDwg2DxfSHA256') == independent['nativeDwg2DxfSHA256']
            and browser_independent.get('nativeSignature') == 'AC1032'
            and browser_independent.get('batches') == browser['batches'], 'browser independent: failure / provenance mismatch')
    # Retain the original >200 global archive checks in addition to all per-DWG checks.
    browser_independent_checks = all_pass(browser_independent.get('checks'), 'browser independent', 201)
    actual_identities = []
    for row in browser_independent.get('records', []):
        require(not row.get('error') and not row.get('exception'), 'browser independent: failed drawing')
        all_pass(row.get('checks'), 'browser independent drawing')
        actual_identities.append({k: row.get(k) for k in ('name', 'label', 'originalArchivePath', 'batchNumber', 'sourceSHA256', 'outputSHA256')})
    require(len(actual_identities) == count + 1 and sorted(actual_identities, key=lambda r: (r['label'], r['name']))
            == sorted(expected_identities, key=lambda r: (r['label'], r['name'])),
            'browser independent: wrong, missing or duplicate drawing / batch / hash identity')
    return {'status': 'passed', 'productionSheets': count, 'productionBatches': len(batches),
            'browserNativeReadbacks': count + 1, 'cancellationDrawings': batches[0]['drawingCount'],
            'independentChecks': native_checks, 'browserChecks': browser_checks,
            'browserIndependentChecks': browser_independent_checks, 'independentParser': 'ezdxf ' + independent['ezdxfVersion'],
            'productionInputSHA256': sha(production), 'runtimeWasmSHA256': wasm_hash,
            'nativeDwg2DxfSHA256': independent['nativeDwg2DxfSHA256'],
            'evidenceSHA256': {name: sha(data) for name, data in report_bytes.items()},
            'runtimeFilesSHA256': {name: sha(data) for name, data in assets.items()},
            'engineeringApproved': False, 'cadApplicationVisualReview': 'not-run'}


def package_runtime(project_root, source_commit, workflow_run):
    require(isinstance(source_commit, str) and re.fullmatch(r'[a-f0-9]{40}', source_commit), 'missing / invalid GITHUB_SHA')
    require(isinstance(workflow_run, str) and re.fullmatch(r'[1-9][0-9]*', workflow_run), 'missing / invalid GITHUB_RUN_ID')
    root = pathlib.Path(project_root).resolve()
    evidence = validate_evidence(root)
    assets, provenance = load_assets(root)
    require({n: sha(b) for n, b in assets.items()} == evidence['runtimeFilesSHA256'], 'runtime changed during validation')
    provenance['validation'] = {'status': 'passed', 'sourceCommit': source_commit, 'workflowRun': workflow_run,
                               'nodeProductionSheets': evidence['productionSheets'],
                               'browserDrawings': evidence['browserNativeReadbacks'],
                               'productionBatches': evidence['productionBatches'],
                               'cancellationDrawings': evidence['cancellationDrawings'],
                               'independentNativeReadback': True, 'independentParser': evidence['independentParser'],
                               'productionInputSHA256': evidence['productionInputSHA256'],
                               'nativeDwg2DxfSHA256': evidence['nativeDwg2DxfSHA256'],
                               'evidenceSHA256': evidence['evidenceSHA256'], 'cadApplicationVisualReview': 'not-run'}
    assets['PROVENANCE.json'] = json_bytes(provenance)
    require(all(0 < len(data) <= MAX_ASSET_BYTES for data in assets.values()), 'runtime package: asset size limit')
    buffer = io.BytesIO()
    files = []
    with zipfile.ZipFile(buffer, 'w', compression=zipfile.ZIP_STORED) as archive:
        for name in ASSET_NAMES:
            data = assets[name]
            info = zipfile.ZipInfo(name, date_time=(2026, 12, 8, 0, 0, 0))
            info.compress_type = zipfile.ZIP_STORED
            archive.writestr(info, data)
            files.append({'name': name, 'bytes': len(data), 'sha256': sha(data)})
    data = buffer.getvalue()
    pin = {'format': 'tensorarchitect-native-dwg-runtime-pin', 'schemaVersion': 1, 'status': 'validated',
           'sourceCommit': source_commit, 'sourceTree': 'GitHub commit ' + source_commit,
           'url': 'https://github.com/cxs503/TensorArchitect/releases/download/native-dwg-wasm-' + source_commit + '/TensorArchitect-native-dwg-runtime.zip',
           'bytes': len(data), 'sha256': sha(data), 'files': files,
           'validation': {k: evidence[k] for k in ('productionSheets', 'productionBatches', 'independentChecks',
                       'browserChecks', 'browserIndependentChecks', 'browserNativeReadbacks', 'cancellationDrawings',
                       'productionInputSHA256', 'evidenceSHA256')}}
    # All validation and serialization finish before changing any existing outputs.
    out = root / 'artifacts/native-dwg-wasm'
    pin_data = json_bytes(pin)
    release = (f'Standalone LibreDWG {provenance["engineVersion"]} WebAssembly runtime.\n\n'
               f'Actual execution: all {evidence["productionSheets"]} indexed public synthetic production DXFs '
               f'in {evidence["productionBatches"]} CAD batches converted to R2018 DWG and independently read by native LibreDWG plus ezdxf. '
               f'Real Chromium converted and downloaded the four-entity sample plus every indexed production drawing. '
               f'Native LibreDWG plus ezdxf independently verified all {evidence["browserNativeReadbacks"]} browser-generated DWGs; '
               f'cancellation preserved all {evidence["cancellationDrawings"]} first-batch input outcomes. '
               'Input identities, batch sets, actual archive members and SHA256 values agree across every report.\n\n'
               'This archive contains only the runtime, license, provenance and corresponding source. '
               'Synthetic DWGs remain in the validation artifact and are not deployed as static project data. '
               'No engineering approval or receiving CAD visual acceptance is implied.\n')
    (root / 'dist/vendor/native-dwg/PROVENANCE.json').write_bytes(assets['PROVENANCE.json'])
    (out / 'TensorArchitect-native-dwg-runtime.zip').write_bytes(data)
    (out / 'native-dwg-runtime.json').write_bytes(pin_data)
    (out / 'RELEASE.md').write_text(release, encoding='utf-8')
    # native/native-dwg-runtime.json is deliberately not changed by this builder.
    return pin


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--project-root', type=pathlib.Path, default=pathlib.Path(__file__).resolve().parents[1])
    parser.add_argument('--validate-only', action='store_true', help='Read actual evidence without writing runtime assets, archives or pins')
    args = parser.parse_args()
    try:
        result = (validate_evidence(args.project_root) if args.validate_only else
                  package_runtime(args.project_root, os.environ.get('GITHUB_SHA'), os.environ.get('GITHUB_RUN_ID')))
    except (EvidenceError, OSError, KeyError, TypeError, ValueError, zipfile.BadZipFile) as error:
        print(json.dumps({'status': 'rejected', 'error': str(error)}, ensure_ascii=False), file=sys.stderr)
        return 1
    print(json.dumps(result, ensure_ascii=False))
    return 0


if __name__ == '__main__':
    sys.exit(main())
