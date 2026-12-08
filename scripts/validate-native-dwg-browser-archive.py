#!/usr/bin/env python3
"""Independently decode every actual browser DWG from all indexed CAD batches."""
import hashlib, importlib.util, json, pathlib, subprocess, sys, zipfile

root = pathlib.Path(__file__).resolve().parents[1]
out = root / 'artifacts/native-dwg-wasm'
binary = pathlib.Path(sys.argv[1]).resolve() / 'dwg2dxf'
report_path = out / 'browser-independent-validation.json'
report_path.unlink(missing_ok=True)
spec = importlib.util.spec_from_file_location('cad_libredwg', root / 'scripts/cad-libredwg.py')
cad = importlib.util.module_from_spec(spec)
spec.loader.exec_module(cad)
import ezdxf

checks, records, failures, batches, observed_all = [], [], [], [], []
manifest_hashes = 0

def digest(data):
    return hashlib.sha256(data).hexdigest()

def require(name, condition):
    checks.append({'name': name, 'passed': bool(condition)})
    if not condition:
        raise AssertionError(name)

def safe_name(name):
    return isinstance(name, str) and not name.startswith('/') and '\\' not in name and all(p not in ('', '.', '..') for p in name.split('/'))

def verified_archive(name, expected_format):
    global manifest_hashes
    require(name + ':safe-path', safe_name(name))
    z = zipfile.ZipFile(out / name)
    names = z.namelist()
    require(name + ':crc', z.testzip() is None)
    require(name + ':safe-unique-members', all(safe_name(n) for n in names) and len(names) == len({n.lower() for n in names}))
    m = json.loads(z.read('manifest.json'))
    require(name + ':format', m['format'] == expected_format and m['schemaVersion'] == 1)
    listed = [r['name'] for r in m['files']]
    require(name + ':complete-manifest', len(listed) == len(set(listed)) and set(listed) == set(names) - {'manifest.json'})
    for row in m['files']:
        data = z.read(row['name'])
        require(name + ':hash:' + row['name'], len(data) == row['bytes'] and digest(data) == row['sha256'])
        manifest_hashes += 1
    return z, m

production = (out / 'production-input.zip').read_bytes()
production_hash = digest(production)
sourcezip, source_manifest = verified_archive('production-input.zip', 'tensorarchitect-production-delivery')
index = json.loads(sourcezip.read('drawing-index.json'))
require('production:unique-complete-drawing-index', len(index) == source_manifest['drawingCount'] and len({row['dxf'] for row in index}) == len(index))
originals = {row['dxf']: sourcezip.read(row['dxf']) for row in index}
source_rows = {row['dxf']: row for row in index}
batch_index = json.loads(sourcezip.read('cad-batches/index.json'))
expected_count = len(index)
require('production:complete-multiple-cad-batches', batch_index['format'] == 'tensorarchitect-cad-conversion-batch-index' and batch_index['sourceDrawingCount'] == expected_count and batch_index['packagedDrawingCount'] == expected_count and batch_index['unconvertibleDrawingCount'] == 0 and batch_index['batchCount'] == len(batch_index['batches']) >= 2)
require('production:saved-batch-index', json.loads((out / 'cad-batches/index.json').read_text()) == batch_index)
require('production:saved-drawing-index', json.loads((out / 'production-drawing-index.json').read_text()) == index)
batch_paths = []
for number, batch in enumerate(batch_index['batches'], 1):
    require('batch-index:sequence:' + str(number), batch['batchNumber'] == number and batch['batchTotal'] == batch_index['batchCount'] and batch['name'] == f'cad-batches/cad-batch-{number:03d}.zip')
    content = (out / batch['name']).read_bytes()
    require('batch-index:input-bytes:' + str(number), content == sourcezip.read(batch['name']) and len(content) == batch['bytes'] and digest(content) == batch['sha256'])
    z, m = verified_archive(batch['name'], 'tensorarchitect-cad-conversion-batch')
    subset = json.loads(z.read('drawing-index.json'))
    paths = [s['dxf'] for s in subset]
    require('batch-input:selected-members:' + str(number), set(z.namelist()) == {'manifest.json', 'drawing-index.json'} | {p for s in subset for p in (s['dxf'], s['svg'])})
    require('batch-input:complete-selection:' + str(number), paths == batch['dxfPaths'] and [s['id'] for s in subset] == batch['drawingIds'] and len(paths) == batch['drawingCount'] == m['drawingCount'] and 1 <= len(paths) <= 100)
    require('batch-input:original-index-and-drawing-bytes:' + str(number), all(source_rows.get(s['dxf']) == s and z.read(s['dxf']) == originals[s['dxf']] and z.read(s['svg']) == sourcezip.read(s['svg']) for s in subset))
    require('batch-input:metadata-and-size:' + str(number), m['batchNumber'] == number and m['batchTotal'] == batch_index['batchCount'] and m['sourceDrawingCount'] == expected_count and m['sourceWorkspaceSHA256'] == source_manifest['workspaceSHA256'] == batch_index['sourceWorkspaceSHA256'] and m['sourceDrawingIndexSHA256'] == batch_index['sourceDrawingIndexSHA256'] and m['dxfBytes'] == batch['dxfBytes'] == sum(len(originals[p]) for p in paths) <= 16 * 1024 * 1024 and all(0 < len(originals[p]) <= 2 * 1024 * 1024 for p in paths) and len(content) <= 64 * 1024 * 1024)
    require('batch-input:false-approval-and-execution:' + str(number), all(m[k] is False for k in ('completeProductionDelivery', 'nativeInspectionPerformed', 'conversionPerformed', 'engineeringApproved', 'readyForConstruction')))
    require('batch-input:metadata-digests:' + str(number), digest(z.read('manifest.json')) == batch['manifestSHA256'] and digest(z.read('drawing-index.json')) == batch['drawingIndexSHA256'])
    batch_paths.extend(paths)
    z.close()
require('production:all-drawings-in-batches-once', batch_paths == [s['dxf'] for s in index] and len(batch_paths) == len(set(batch_paths)) == expected_count)
sourcezip.close()

browser = json.loads((out / 'browser-validation.json').read_text())
require('browser:successful-complete-execution', browser.get('fatal') is None and not browser['errors'] and all(c['passed'] for c in browser['checks']) and any(c['name'] == 'actualBrowserAllIndexedCadBatchesConvertedAndReadBack' and c['passed'] for c in browser['checks']) and browser['expectedProductionDrawings'] == browser['convertedProductionDrawings'] == expected_count and browser['batchCount'] == batch_index['batchCount'] == len(browser['batches']))
require('browser:unique-batch-results', len({b['batchNumber'] for b in browser['batches']}) == batch_index['batchCount'])
for download in browser['downloads']:
    require('browser:download-safe-name', safe_name(download['name']))
    content = (out / download['name']).read_bytes()
    require('browser:download-digest:' + download['name'], len(content) == download['bytes'] and digest(content) == download['sha256'])

def verify_source_archive(source, batch, label):
    require(label + ':source-batch-identity', source['sha256'] == batch['sha256'] and source['bytes'] == batch['bytes'] and source['format'] == 'tensorarchitect-cad-conversion-batch' and source['manifestSHA256'] == batch['manifestSHA256'] and source['selectedDrawingIndexSHA256'] == batch['drawingIndexSHA256'] and source['selectedProductionDrawings'] == batch['drawingCount'] and source['selectedDxfBytes'] == batch['dxfBytes'] and source['batchNumber'] == batch['batchNumber'] and source['batchTotal'] == batch_index['batchCount'] and source['sourceDrawingCount'] == expected_count)
    require(label + ':no-unsupported-source-verification', source['completeProductionDelivery'] is False and source['sourceDrawingIndexSHA256Verified'] is False and source['sourceWorkspaceSHA256Verified'] is False and source['verifiedScope'] == 'selected-cad-batch-members')

targets = [('example', 'browser-native-dwg.zip', 1, None)]
targets.extend((f'batch-{b["batchNumber"]:03d}', f'browser-native-dwg-batch-{b["batchNumber"]:03d}.zip', b['drawingCount'], b) for b in batch_index['batches'])
for label, archive_name, count, batch in targets:
    z, m = verified_archive(archive_name, 'tensorarchitect-browser-native-dwg-delivery')
    require(label + ':complete-converted-count', m['converted'] == count and not m['failed'] and not m['cancelled'])
    reports = sorted(n for n in z.namelist() if n.startswith('reports/') and n.endswith('.json'))
    require(label + ':one-report-per-drawing', len(reports) == count)
    observed = []
    for number, name in enumerate(reports, 1):
        report = json.loads(z.read(name))
        stem = name[len('reports/'):-len('.json')]
        source = z.read('source/' + stem + '.dxf')
        prepared = z.read('prepared/' + stem + '.dxf')
        dwg = z.read('dwg/' + stem + '.dwg')
        readback = z.read('readback/' + stem + '.dxf')
        require(label + ':native-signature:' + stem, dwg[:6] == b'AC1032')
        require(label + ':execution-report:' + stem, report['conversionExecuted'] and report['readbackExecuted'] and report['comparison']['passed'] and report['normalization']['passed'] and all(c['passed'] for c in report['comparison']['checks'] + report['normalization']['checks'] + report['viewChecks'] + report['preparedViewChecks']))
        require(label + ':source-and-output-hashes:' + stem, all(digest(data) == report[key]['sha256'] and len(data) == report[key]['bytes'] for key, data in [('source', source), ('prepared', prepared), ('output', dwg), ('readback', readback)]))
        if batch:
            original_path = report['source']['originalArchivePath']
            observed.append(original_path)
            require(label + ':original-bytes:' + stem, originals.get(original_path) == source)
        else:
            original_path = None
            require(label + ':original-example-bytes', source == (out / 'browser-example.source.dxf').read_bytes())
        identity = {'name': name, 'label': label, 'originalArchivePath': original_path, 'batchNumber': batch['batchNumber'] if batch else None, 'sourceSHA256': digest(source), 'outputSHA256': digest(dwg)}
        prefix = out / (label + '-' + str(number).zfill(3))
        native = pathlib.Path(str(prefix) + '.native.dxf')
        dwgfile = pathlib.Path(str(prefix) + '.dwg')
        sourcefile = pathlib.Path(str(prefix) + '.source.dxf')
        preparedfile = pathlib.Path(str(prefix) + '.prepared.dxf')
        dwgfile.write_bytes(dwg)
        sourcefile.write_bytes(source)
        preparedfile.write_bytes(prepared)
        native.unlink(missing_ok=True)
        local_checks = []
        try:
            subprocess.run([str(binary), '-v0', '--as', 'r2007', '-o', str(native), str(dwgfile)], check=True, capture_output=True, timeout=30)
            document = ezdxf.readfile(native)
            original = cad.inspect_document(ezdxf.readfile(sourcefile))
            back = cad.inspect_document(document)
            normalized = cad.inspect_document(ezdxf.readfile(preparedfile))
            local_checks = [{'name': 'normalized:' + c['name'], 'passed': c['passed']} for c in cad.compare(original, normalized)]
            local_checks.extend(cad.compare(original, back))
            _, view_checks = cad.check_view(document)
            local_checks.extend(view_checks)
            local_checks.append({'name': 'opensModelSpace', 'passed': document.header.get('$TILEMODE') == 1})
            bad = [c['name'] for c in local_checks if not c['passed']]
            if bad:
                failures.append({**identity, 'checks': bad})
            records.append({**identity, 'checks': local_checks, 'source': cad.compact_inspection(original), 'nativeReadback': cad.compact_inspection(back)})
        except Exception as error:
            failures.append({**identity, 'error': str(error)[:1000]})
            records.append({**identity, 'checks': local_checks, 'error': str(error)[:1000]})
    if batch:
        require(label + ':all-original-paths-once', len(observed) == len(set(observed)) == count and set(observed) == set(batch['dxfPaths']))
        verify_source_archive(m['sourceArchive'], batch, label)
        executed = next(b for b in browser['batches'] if b['batchNumber'] == batch['batchNumber'])
        data = (out / archive_name).read_bytes()
        require(label + ':browser-report-binds-artifact', executed['inputName'] == batch['name'] and executed['inputSHA256'] == batch['sha256'] and executed['drawingCount'] == count and executed['outputArchive'] == archive_name and executed['outputBytes'] == len(data) and executed['outputSHA256'] == digest(data))
        batches.append(executed)
        observed_all.extend(observed)
    z.close()
require('browser:all-source-production-paths-once', len(observed_all) == len(set(observed_all)) == expected_count and set(observed_all) == set(originals))

first = batch_index['batches'][0]
require('cancelled:first100drawingbatch', first['drawingCount'] == 100 and browser['cancelledBatchNumber'] == first['batchNumber'])
z, m = verified_archive('browser-native-dwg-cancelled.zip', 'tensorarchitect-browser-native-dwg-delivery')
require('cancelled:complete-accounting', m['cancelled'] and m['converted'] + len(m['failed']) == first['drawingCount'])
verify_source_archive(m['sourceArchive'], first, 'cancelled')
paths = [f['originalPath'] for f in m['failed']]
cancel_reports = [name for name in z.namelist() if name.startswith('reports/') and name.endswith('.json')]
require('cancelled:successful-report-count', len(cancel_reports) == m['converted'])
for name in cancel_reports:
    report = json.loads(z.read(name))
    original_path = report['source']['originalArchivePath']
    paths.append(original_path)
    require('cancelled:successful-source-hash:' + name, report['source']['bytes'] == len(originals[original_path]) and report['source']['sha256'] == digest(originals[original_path]))
require('cancelled:all-first-batch-paths-once', len(paths) == len(set(paths)) == first['drawingCount'] and set(paths) == set(first['dxfPaths']))
require('cancelled:failed-source-hashes', all(f['sourceBytes'] == len(originals[f['originalPath']]) and f['sourceSHA256'] == digest(originals[f['originalPath']]) for f in m['failed']))
z.close()
expected_readbacks = expected_count + 1
checks.append({'name': 'all-indexed-browser-native-readbacks-and-geometry', 'passed': len(records) == expected_readbacks and not failures})
report = {'format': 'tensorarchitect-browser-dwg-independent-validation', 'expectedProductionDrawings': expected_count, 'expectedNativeReadbacks': expected_readbacks, 'batchCount': len(batches), 'batches': batches, 'checked': len(records), 'failedDrawings': len(failures), 'failures': failures, 'manifestHashes': manifest_hashes, 'nativeSignature': 'AC1032', 'productionInputSHA256': production_hash, 'nativeDwg2DxfSHA256': digest(binary.read_bytes()), 'checks': checks, 'records': records, 'engineeringApproved': False}
report_path.write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
print(json.dumps({k: v for k, v in report.items() if k not in ('checks', 'records', 'failures', 'batches')} | {'checkCount': len(checks), 'firstFailures': failures[:10]}, ensure_ascii=False))
assert all(row['passed'] for row in checks) and len(records) == expected_readbacks and not failures
