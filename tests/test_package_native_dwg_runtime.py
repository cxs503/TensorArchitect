"""Release evidence contract tests; fixture bytes are NOT executable CAD/WASM.

These deliberately synthetic archives exercise counts, identity coverage, hashes,
failure gates and publication side effects. Real conversion remains a separate,
mandatory workflow using LibreDWG, Chromium and the independent native reader.
"""
import copy
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
import zipfile

SCRIPT = Path(__file__).resolve().parents[1] / 'scripts/package-native-dwg-runtime.py'
SPEC = importlib.util.spec_from_file_location('package_native_dwg_runtime', SCRIPT)
PACKAGE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(PACKAGE)
COMMIT, RUN = 'a' * 40, '12345'


def digest(data):
    return hashlib.sha256(data).hexdigest()


def encoded(value):
    return (json.dumps(value, indent=2) + '\n').encode()


def metadata(data):
    return {'bytes': len(data), 'sha256': digest(data)}


def save(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data if isinstance(data, bytes) else encoded(data))


def checks(count=1):
    return [{'name': f'synthetic-contract-check-{n}', 'passed': True} for n in range(count)]


def archive_bytes(members, manifest):
    manifest = copy.deepcopy(manifest)
    manifest['files'] = [{'name': name, **metadata(data)} for name, data in members.items()]
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, 'w', compression=zipfile.ZIP_STORED) as archive:
        for name, data in {**members, 'manifest.json': encoded(manifest)}.items():
            archive.writestr(zipfile.ZipInfo(name, date_time=(2026, 12, 8, 0, 0, 0)), data)
    return buffer.getvalue()


def manifest(format_name, **rest):
    return {'format': format_name, 'schemaVersion': 1, 'engineeringApproved': False, **rest}


def source_identity(batch, count, index_hash):
    return {'format': 'tensorarchitect-cad-conversion-batch', 'bytes': batch['bytes'], 'sha256': batch['sha256'],
            'manifestSHA256': batch['manifestSHA256'], 'selectedDrawingIndexSHA256': batch['drawingIndexSHA256'],
            'selectedProductionDrawings': batch['drawingCount'], 'selectedDxfBytes': batch['dxfBytes'],
            'batchNumber': batch['batchNumber'], 'batchTotal': batch['batchTotal'], 'sourceDrawingCount': count,
            'sourceWorkspaceSHA256': 'b' * 64, 'workspaceSHA256': 'b' * 64, 'sourceDrawingIndexSHA256': index_hash,
            'completeProductionDelivery': False, 'sourceDrawingIndexSHA256Verified': False,
            'sourceWorkspaceSHA256Verified': False, 'verifiedScope': 'selected-cad-batch-members'}


def fixture(root, count=103, cancelled_converted=0):
    out = root / 'artifacts/native-dwg-wasm'
    assets = root / 'dist/vendor/native-dwg'
    runtime_files = {'native-dwg-engine.js': b'SYNTHETIC CONTRACT FIXTURE; NOT JAVASCRIPT',
                     'native-dwg-engine.wasm': b'\0asm\x01\0\0\0SYNTHETIC CONTRACT FIXTURE; NOT EXECUTABLE',
                     'GPL-3.0.txt': b'SYNTHETIC CONTRACT FIXTURE; NOT A LICENSE COPY',
                     'corresponding-source.zip': b'SYNTHETIC CONTRACT FIXTURE; NOT A SOURCE DISTRIBUTION'}
    for name, data in runtime_files.items():
        save(assets / name, data)
    save(assets / 'PROVENANCE.json', manifest('tensorarchitect-native-dwg-wasm-assets', engine='LibreDWG',
         engineVersion='0.15', license='GPL-3.0-or-later', correspondingSource='corresponding-source.zip',
         files=[{'name': n, **metadata(b)} for n, b in runtime_files.items()]))
    save(root / 'native/native-dwg-runtime.json', b'EXISTING FIXED PIN MUST NOT CHANGE\n')
    index, original = [], {}
    for n in range(1, count + 1):
        stem = f'sheet-{n:03d}'
        row = {'id': stem, 'dxf': f'drawings/test/{stem}.dxf', 'svg': f'drawings/test/{stem}.svg', 'modelSpaceUnit': 'mm'}
        index.append(row)
        original[row['dxf']] = f'SYNTHETIC CONTRACT SOURCE {n}; NOT DXF'.encode()
        original[row['svg']] = f'SYNTHETIC CONTRACT PREVIEW {n}; NOT SVG'.encode()
    index_data, batches, batch_files = encoded(index), [], {}
    total = (count + 99) // 100
    for number in range(1, total + 1):
        selected = index[(number - 1) * 100:number * 100]
        name = f'cad-batches/cad-batch-{number:03d}.zip'
        selected_data = encoded(selected)
        members = {p: original[p] for s in selected for p in (s['dxf'], s['svg'])}
        members['drawing-index.json'] = selected_data
        dxf_bytes = sum(len(original[s['dxf']]) for s in selected)
        m = manifest('tensorarchitect-cad-conversion-batch', sourceWorkspaceSHA256='b' * 64,
                     sourceDrawingIndexSHA256=digest(index_data), batchNumber=number, batchTotal=total,
                     sourceDrawingCount=count, drawingCount=len(selected), dxfBytes=dxf_bytes,
                     completeProductionDelivery=False, nativeInspectionPerformed=False, conversionPerformed=False,
                     readyForConstruction=False)
        data = archive_bytes(members, m)
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            manifest_hash = digest(z.read('manifest.json'))
        batch = {'name': name, 'batchNumber': number, 'batchTotal': total, 'drawingCount': len(selected),
                 'drawingIds': [s['id'] for s in selected], 'dxfPaths': [s['dxf'] for s in selected],
                 'dxfBytes': dxf_bytes, **metadata(data), 'manifestSHA256': manifest_hash,
                 'drawingIndexSHA256': digest(selected_data), 'completeProductionDelivery': False, 'conversionPerformed': False}
        batches.append(batch)
        batch_files[name] = data
        save(out / name, data)
    batch_index = manifest('tensorarchitect-cad-conversion-batch-index', sourceWorkspaceSHA256='b' * 64,
                           sourceDrawingIndexSHA256=digest(index_data), sourceDrawingCount=count,
                           packagedDrawingCount=count, unconvertibleDrawingCount=0, unconvertible=[],
                           batchCount=total, allSourceDrawingsAccountedFor=True, allSourceDrawingsPackaged=True,
                           batches=batches, completeProductionDelivery=False, nativeInspectionPerformed=False,
                           conversionPerformed=False, readyForConstruction=False)
    save(out / 'cad-batches/index.json', batch_index)
    save(out / 'production-drawing-index.json', index)
    production = archive_bytes({**original, **batch_files, 'drawing-index.json': index_data,
                               'cad-batches/index.json': encoded(batch_index)},
                              manifest('tensorarchitect-production-delivery', workspaceSHA256='b' * 64, drawingCount=count))
    save(out / 'production-input.zip', production)
    wasm_hash = digest(runtime_files['native-dwg-engine.wasm'])
    wasm_records, native_records, browser_records, output_batches, downloads = [], [], [], {}, []
    example_source = b'SYNTHETIC EXAMPLE SOURCE; NOT DXF'
    save(out / 'browser-example.source.dxf', example_source)

    def native_output(prefix, batch=None, converted=None, cancelled=False):
        selected = batch['dxfPaths'] if batch else [None]
        converted = len(selected) if converted is None else converted
        members, identities, failed = {}, [], []
        for i, original_path in enumerate(selected, 1):
            source = original[original_path] if batch else example_source
            if i > converted:
                failed.append({'name': f'{i:03d}.dxf', 'originalPath': original_path,
                               'status': 'cancelled' if i == converted + 1 else 'not-executed',
                               'sourceBytes': len(source), 'sourceSHA256': digest(source)})
                continue
            stem = f'{i:03d}-fixture'
            prepared, dwg, readback = (b'PREPARED:' + source, b'AC1032SYNTHETIC:' + prefix.encode() + source, b'READBACK:' + source)
            blobs = {'source': source, 'prepared': prepared, 'output': dwg, 'readback': readback}
            source_meta = {'name': stem + '.dxf', **metadata(source)}
            if batch:
                source_meta['originalArchivePath'] = original_path
            report = manifest('tensorarchitect-browser-native-dwg', runtime='node-webassembly' if prefix == 'wasm' else 'browser-webassembly-worker',
                engine='LibreDWG', engineVersion='0.15', targetVersion='R2018', wasmSHA256=wasm_hash, units='mm',
                conversionExecuted=True, readbackExecuted=True, comparison={'passed': True, 'checks': checks()},
                normalization={'passed': True, 'checks': checks()}, preparedViewChecks=checks(), viewChecks=checks(),
                conversionError=0, readbackError=0, source=source_meta, prepared=metadata(prepared),
                output={**metadata(dwg), 'signature': 'AC1032'}, readback=metadata(readback))
            report_name = f'reports/{stem}.json'
            members.update({f'source/{stem}.dxf': source, f'prepared/{stem}.dxf': prepared,
                            f'dwg/{stem}.dwg': dwg, f'readback/{stem}.dxf': readback, report_name: encoded(report)})
            identity = {'name': report_name, 'label': f'batch-{batch["batchNumber"]:03d}' if batch else 'example',
                        'originalArchivePath': original_path, 'batchNumber': batch['batchNumber'] if batch else None,
                        'sourceSHA256': digest(source), 'outputSHA256': digest(dwg)}
            identities.append(identity)
            if prefix == 'wasm':
                global_stem = f'{len(wasm_records) + 1:03d}'
                row = {'name': original_path, 'stem': global_stem, 'batchNumber': batch['batchNumber'],
                       'batchSourceSHA256': batch['sha256'], 'comparison': report['comparison'],
                       'normalization': report['normalization'], 'viewChecks': checks(), 'conversionError': 0, 'readbackError': 0}
                for key, suffix, blob_key in (('source', 'source.dxf', 'source'), ('prepared', 'prepared.dxf', 'prepared'),
                                              ('dwg', 'dwg', 'output'), ('readback', 'readback.dxf', 'readback')):
                    blob = blobs[blob_key]
                    row[key + 'Bytes'], row[key + 'SHA256'] = len(blob), digest(blob)
                    save(out / (global_stem + '.' + suffix), blob)
                wasm_records.append(row)
                native_readback = b'SYNTHETIC NATIVE READBACK; NOT DXF:' + source
                save(out / (global_stem + '.native.dxf'), native_readback)
                native_records.append({'name': original_path, 'checks': checks(3), 'batchNumber': batch['batchNumber'],
                                       'batchSourceSHA256': batch['sha256'], 'sourceSHA256': digest(source),
                                       'preparedSHA256': digest(prepared), 'outputSHA256': digest(dwg),
                                       'wasmReadbackSHA256': digest(readback), 'nativeReadbackSHA256': digest(native_readback)})
        m = manifest('tensorarchitect-browser-native-dwg-delivery', sourceArchive=source_identity(batch, count, digest(index_data)) if batch else None,
                     converted=converted, failed=failed, cancelled=cancelled)
        return archive_bytes(members, m), identities

    for prefix in ('wasm', 'browser'):
        executed = []
        for batch in batches:
            name = f'{prefix}-native-dwg-batch-{batch["batchNumber"]:03d}.zip'
            data, identities = native_output(prefix, batch)
            save(out / name, data)
            executed.append({'batchNumber': batch['batchNumber'], 'inputName': batch['name'], 'inputSHA256': batch['sha256'],
                             'drawingCount': batch['drawingCount'], 'outputArchive': name, 'outputBytes': len(data), 'outputSHA256': digest(data)})
            if prefix == 'browser':
                downloads.append({'name': name, **metadata(data)})
                browser_records.extend({**identity, 'checks': checks(3)} for identity in identities)
        output_batches[prefix] = executed
    for name, batch, converted, cancelled in [('browser-native-dwg.zip', None, None, False),
                                             ('browser-native-dwg-cancelled.zip', batches[0], cancelled_converted, True)]:
        data, identities = native_output('browser', batch, converted, cancelled)
        save(out / name, data)
        downloads.append({'name': name, **metadata(data)})
        if not cancelled:
            browser_records.extend({**identity, 'checks': checks(3)} for identity in identities)
    save(out / 'wasm-execution.json', manifest('tensorarchitect-native-dwg-wasm-execution', actualWasmExecution=True,
         engineVersion='0.15', target='R2018', productionInputSHA256=digest(production), expectedDrawingCount=count,
         drawingCount=count, batchCount=total, allIndexedDrawingsConvertedExactlyOnce=True,
         batches=output_batches['wasm'], records=wasm_records))
    save(out / 'independent-validation.json', manifest('tensorarchitect-native-dwg-wasm-independent-validation',
         actualWasmExecution=True, independentNativeLibreDWG=True, ezdxfVersion='synthetic-contract-fixture',
         nativeDwg2DxfSHA256='c' * 64, drawingCount=count, checked=count, checks=3 * count,
         failedDrawings=0, failures=[], records=native_records,
         wasmExecutionSHA256=digest((out / 'wasm-execution.json').read_bytes())))
    gates = ['actualBrowserAllIndexedCadBatchesConvertedAndReadBack', 'actualFourEntityWasmConversionAndReadback',
             'oversizeFullProductionZipRejectedWithoutRelaxingLimits', 'cancellationUsesFirst100DrawingBatch',
             'cancellationAccountsForEveryInput', 'cancelledBatchHasDownloadableReport',
             'wrongUnitsRejectedAndOldDownloadInvalidated', 'mobileNoHorizontalOverflow',
             'noBrowserPageErrors', 'onlySameOriginStaticGET']
    gates.extend(f'batch{b["batchNumber"]}ActualBrowserConversionAndReadback' for b in batches)
    save(out / 'browser-validation.json', manifest('tensorarchitect-native-dwg-browser-validation', fatal=None, errors=[],
         uploadedProjectRequests=0, checks=[{'name': name, 'passed': True} for name in gates],
         expectedProductionDrawings=count, convertedProductionDrawings=count, convertedBrowserDrawings=count + 1,
         batchCount=total, batches=output_batches['browser'], downloads=downloads, cancelledBatchNumber=1))
    save(out / 'browser-independent-validation.json', manifest('tensorarchitect-browser-dwg-independent-validation',
         expectedProductionDrawings=count, expectedNativeReadbacks=count + 1, checked=count + 1,
         batchCount=total, batches=output_batches['browser'], productionInputSHA256=digest(production),
         nativeDwg2DxfSHA256='c' * 64, nativeSignature='AC1032', failedDrawings=0, failures=[], checks=checks(250), records=browser_records))
    return out


def change_json(path, edit):
    data = json.loads(path.read_bytes())
    edit(data)
    save(path, data)


def change_archive(path, edit):
    with zipfile.ZipFile(path) as z:
        members = {n: z.read(n) for n in z.namelist() if n != 'manifest.json'}
        m = json.loads(z.read('manifest.json'))
    edit(members, m)
    path.write_bytes(archive_bytes(members, m))


def rebind_browser_download(out, name):
    data = (out / name).read_bytes()
    def update(report):
        for row in report.get('downloads', []):
            if row['name'] == name:
                row.update(metadata(data))
        for row in report['batches']:
            if row['outputArchive'] == name:
                row.update(outputBytes=len(data), outputSHA256=digest(data))
    for name_json in ('browser-validation.json', 'browser-independent-validation.json'):
        change_json(out / name_json, update)


class PackageNativeRuntimeTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.out = fixture(self.root)

    def reject_json(self, name, edit, reason):
        change_json(self.out / name, edit)
        with self.assertRaisesRegex(PACKAGE.EvidenceError, reason):
            PACKAGE.validate_evidence(self.root)

    def test_current_103_drawings_two_batches_and_104_readbacks_are_bound(self):
        result = PACKAGE.validate_evidence(self.root)
        self.assertEqual((result['productionSheets'], result['productionBatches'], result['browserNativeReadbacks']), (103, 2, 104))
        self.assertEqual(result['cancellationDrawings'], 100)
        self.assertEqual(result['evidenceSHA256']['wasm-execution.json'], digest((self.out / 'wasm-execution.json').read_bytes()))

    def test_future_205_drawings_three_batches_package_exactly_five_runtime_files(self):
        fixture(self.root, count=205, cancelled_converted=3)
        fixed_pin = (self.root / 'native/native-dwg-runtime.json').read_bytes()
        result = PACKAGE.package_runtime(self.root, COMMIT, RUN)
        self.assertEqual(result['validation']['productionSheets'], 205)
        self.assertEqual(result['validation']['productionBatches'], 3)
        self.assertEqual(result['validation']['browserNativeReadbacks'], 206)
        data = (self.out / 'TensorArchitect-native-dwg-runtime.zip').read_bytes()
        self.assertEqual(metadata(data), {k: result[k] for k in ('bytes', 'sha256')})
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            self.assertIsNone(z.testzip())
            self.assertEqual(set(z.namelist()), {'native-dwg-engine.js', 'native-dwg-engine.wasm', 'GPL-3.0.txt', 'PROVENANCE.json', 'corresponding-source.zip'})
            for row in result['files']:
                self.assertEqual(metadata(z.read(row['name'])), {k: row[k] for k in ('bytes', 'sha256')})
            provenance = json.loads(z.read('PROVENANCE.json'))
            self.assertEqual(provenance['validation']['browserDrawings'], 206)
            self.assertEqual(provenance['validation']['sourceCommit'], COMMIT)
        self.assertEqual((self.root / 'native/native-dwg-runtime.json').read_bytes(), fixed_pin)
        self.assertIn('all 205 indexed', (self.out / 'RELEASE.md').read_text())
        self.assertIn('in 3 CAD batches', (self.out / 'RELEASE.md').read_text())

    def test_stale_58_native_count_is_rejected(self):
        self.reject_json('independent-validation.json', lambda d: d.update(checked=58), 'count mismatch')

    def test_missing_or_duplicate_wasm_drawing_is_rejected_even_at_same_count(self):
        self.reject_json('wasm-execution.json', lambda d: d['records'].__setitem__(-1, copy.deepcopy(d['records'][0])), 'duplicate')

    def test_stale_independent_drawings_cannot_borrow_current_counts(self):
        self.reject_json('independent-validation.json', lambda d: d['records'][-1].update(name='drawings/old/sheet.dxf'), 'drawing identity mismatch')

    def test_native_independent_report_is_bound_to_current_execution_snapshot(self):
        self.reject_json('wasm-execution.json', lambda d: d.update(executedAt='another-execution-with-identical-counts-and-paths'),
                         'WASM execution report SHA mismatch')

    def test_native_independent_record_binds_all_four_source_files_and_batch(self):
        for field, value in [('sourceSHA256', 'd' * 64), ('preparedSHA256', 'd' * 64),
                             ('outputSHA256', 'd' * 64), ('wasmReadbackSHA256', 'd' * 64),
                             ('batchNumber', 2), ('batchSourceSHA256', 'd' * 64)]:
            with self.subTest(field=field):
                original = (self.out / 'independent-validation.json').read_bytes()
                self.reject_json('independent-validation.json', lambda d: d['records'][0].update({field: value}), 'hash identity mismatch')
                (self.out / 'independent-validation.json').write_bytes(original)

    def test_native_independent_readback_digest_matches_actual_native_file(self):
        (self.out / '001.native.dxf').write_bytes(b'WRONG SYNTHETIC NATIVE READBACK')
        with self.assertRaisesRegex(PACKAGE.EvidenceError, 'native readback file hash mismatch'):
            PACKAGE.validate_evidence(self.root)

    def test_browser_count_must_include_example_plus_every_production_drawing(self):
        self.reject_json('browser-validation.json', lambda d: d.update(convertedBrowserDrawings=103), 'count mismatch')

    def test_browser_cannot_report_same_batch_twice(self):
        self.reject_json('browser-validation.json', lambda d: d['batches'].__setitem__(1, copy.deepcopy(d['batches'][0])), 'duplicate')

    def test_output_filename_cannot_point_to_different_batch(self):
        self.reject_json('wasm-execution.json', lambda d: d['batches'][1].update(outputArchive=d['batches'][0]['outputArchive']), 'wrong input / output batch')

    def test_browser_independent_identity_includes_batch_and_source_and_dwg_hashes(self):
        for field, value in [('batchNumber', 2), ('sourceSHA256', 'd' * 64), ('outputSHA256', 'd' * 64), ('label', 'batch-002')]:
            with self.subTest(field=field):
                original = (self.out / 'browser-independent-validation.json').read_bytes()
                self.reject_json('browser-independent-validation.json', lambda d: d['records'][0].update({field: value}), 'hash identity')
                (self.out / 'browser-independent-validation.json').write_bytes(original)

    def test_false_local_check_cannot_hide_under_zero_failures(self):
        self.reject_json('browser-independent-validation.json', lambda d: d['records'][0]['checks'][0].update(passed=False), 'missing or failed checks')

    def test_native_local_check_cannot_hide_under_successful_totals(self):
        self.reject_json('independent-validation.json', lambda d: d['records'][0]['checks'][0].update(passed=False), 'missing or failed checks')

    def test_original_more_than_200_browser_independent_checks_gate_is_retained(self):
        self.reject_json('browser-independent-validation.json', lambda d: d.update(checks=d['checks'][:200]), 'missing or failed checks')

    def test_historical_browser_gate_does_not_substitute_for_actual_multibatch_gate(self):
        self.reject_json('browser-validation.json', lambda d: d['checks'][0].update(name='actualBrowser58SheetBatchConversionAndReadback'), 'missing required acceptance gate')

    def test_fatal_after_converting_all_drawings_still_rejects_publication(self):
        self.reject_json('browser-validation.json', lambda d: d.update(fatal='later browser acceptance timed out'), 'fatal error')

    def test_failed_status_is_not_ignored(self):
        self.reject_json('wasm-execution.json', lambda d: d.update(status='failed'), 'failed status')

    def test_saved_cad_batch_bytes_must_match_complete_delivery(self):
        target = self.out / 'cad-batches/cad-batch-002.zip'
        target.write_bytes((self.out / 'cad-batches/cad-batch-001.zip').read_bytes())
        with self.assertRaisesRegex(PACKAGE.EvidenceError, 'different bytes from complete delivery'):
            PACKAGE.validate_evidence(self.root)

    def test_saved_drawing_index_cannot_select_another_source_set(self):
        self.reject_json('production-drawing-index.json', lambda d: d[0].update(dxf='drawings/elsewhere.dxf'), 'saved indexes differ')

    def test_input_delivery_hash_cannot_be_from_another_run(self):
        self.reject_json('wasm-execution.json', lambda d: d.update(productionInputSHA256='d' * 64), 'input provenance mismatch')

    def test_loose_wasm_output_must_equal_reported_and_archived_bytes(self):
        (self.out / '001.dwg').write_bytes(b'AC1032WRONG SYNTHETIC OUTPUT')
        with self.assertRaisesRegex(PACKAGE.EvidenceError, 'SHA256 mismatch'):
            PACKAGE.validate_evidence(self.root)

    def test_download_digest_is_verified_against_actual_zip(self):
        self.reject_json('browser-validation.json', lambda d: d['downloads'][0].update(sha256='d' * 64), 'browser download:.*SHA256 mismatch')

    def test_rehashed_wrong_original_source_cannot_pass_manifest_checks_alone(self):
        name = 'browser-native-dwg-batch-002.zip'
        def swap(members, m):
            report_name = sorted(n for n in members if n.startswith('reports/'))[0]
            report = json.loads(members[report_name])
            stem = report_name[len('reports/'):-len('.json')]
            wrong = b'REHASHED WRONG ORIGINAL; CONTRACT FIXTURE'
            members[f'source/{stem}.dxf'] = wrong
            report['source'].update(metadata(wrong))
            members[report_name] = encoded(report)
        change_archive(self.out / name, swap)
        rebind_browser_download(self.out, name)
        with self.assertRaisesRegex(PACKAGE.EvidenceError, 'wrong original drawing bytes'):
            PACKAGE.validate_evidence(self.root)

    def test_rehashed_archive_cannot_lie_about_source_batch(self):
        name = 'browser-native-dwg-batch-002.zip'
        change_archive(self.out / name, lambda members, m: m['sourceArchive'].update(batchNumber=1))
        rebind_browser_download(self.out, name)
        with self.assertRaisesRegex(PACKAGE.EvidenceError, 'source batch provenance mismatch'):
            PACKAGE.validate_evidence(self.root)

    def test_rehashed_source_declarations_must_match_without_claiming_full_hash_verification(self):
        name = 'browser-native-dwg-batch-001.zip'
        original = (self.out / name).read_bytes()
        for field in ('sourceWorkspaceSHA256', 'sourceDrawingIndexSHA256', 'workspaceSHA256'):
            with self.subTest(field=field):
                (self.out / name).write_bytes(original)
                change_archive(self.out / name, lambda members, m: m['sourceArchive'].update({field: 'd' * 64}))
                rebind_browser_download(self.out, name)
                with self.assertRaisesRegex(PACKAGE.EvidenceError, 'source batch provenance mismatch'):
                    PACKAGE.validate_evidence(self.root)

    def test_rehashed_batch_index_cannot_claim_complete_delivery_or_execution_or_approval(self):
        index_path = self.out / 'cad-batches/index.json'
        original_index = index_path.read_bytes()
        original_production = (self.out / 'production-input.zip').read_bytes()
        for field in ('completeProductionDelivery', 'nativeInspectionPerformed', 'conversionPerformed', 'readyForConstruction'):
            with self.subTest(field=field):
                index_path.write_bytes(original_index)
                (self.out / 'production-input.zip').write_bytes(original_production)
                change_json(index_path, lambda d: d.update({field: True}))
                change_archive(self.out / 'production-input.zip', lambda members, m: members.update({'cad-batches/index.json': index_path.read_bytes()}))
                production_hash = digest((self.out / 'production-input.zip').read_bytes())
                for report in ('wasm-execution.json', 'browser-independent-validation.json'):
                    change_json(self.out / report, lambda d: d.update(productionInputSHA256=production_hash))
                with self.assertRaisesRegex(PACKAGE.EvidenceError, 'unsupported execution / approval'):
                    PACKAGE.validate_evidence(self.root)

    def test_cancelled_archive_must_account_every_first_batch_drawing_once(self):
        name = 'browser-native-dwg-cancelled.zip'
        change_archive(self.out / name, lambda members, m: m['failed'].__setitem__(-1, copy.deepcopy(m['failed'][0])))
        rebind_browser_download(self.out, name)
        with self.assertRaisesRegex(PACKAGE.EvidenceError, 'invalid cancellation outcome'):
            PACKAGE.validate_evidence(self.root)

    def test_zip_crc_and_safe_member_checks_reject_corrupt_or_traversing_archive(self):
        original = (self.out / 'production-input.zip').read_bytes()
        altered = bytearray(original)
        with zipfile.ZipFile(io.BytesIO(original)) as z:
            first = z.infolist()[0]
            offset = first.header_offset + 30 + len(first.filename.encode()) + len(first.extra)
        altered[offset] ^= 1
        (self.out / 'production-input.zip').write_bytes(altered)
        with self.assertRaises(zipfile.BadZipFile):
            PACKAGE.validate_evidence(self.root)
        (self.out / 'production-input.zip').write_bytes(original)
        change_archive(self.out / 'production-input.zip', lambda members, m: members.update({'../unsafe.dxf': b'contract fixture'}))
        with self.assertRaisesRegex(PACKAGE.EvidenceError, 'unsafe or duplicate ZIP members'):
            PACKAGE.validate_evidence(self.root)

    def test_runtime_provenance_digest_is_enforced(self):
        asset = self.root / 'dist/vendor/native-dwg/native-dwg-engine.js'
        asset.write_bytes(asset.read_bytes() + b'TAMPERED')
        with self.assertRaisesRegex(PACKAGE.EvidenceError, 'runtime:native-dwg-engine.js:.*SHA256 mismatch'):
            PACKAGE.validate_evidence(self.root)

    def test_runtime_asset_nonempty_and_25_mib_limit_are_retained(self):
        asset = self.root / 'dist/vendor/native-dwg/native-dwg-engine.js'
        for data in (b'', b'x' * (25 * 1024 * 1024 + 1)):
            with self.subTest(size=len(data)):
                asset.write_bytes(data)
                with self.assertRaisesRegex(PACKAGE.EvidenceError, 'empty or over-limit asset'):
                    PACKAGE.validate_evidence(self.root)

    def test_output_execution_must_have_used_the_packaged_wasm(self):
        wasm = self.root / 'dist/vendor/native-dwg/native-dwg-engine.wasm'
        wasm.write_bytes(wasm.read_bytes() + b'ANOTHER BUILD')
        def update(d):
            next(r for r in d['files'] if r['name'] == wasm.name).update(metadata(wasm.read_bytes()))
        change_json(self.root / 'dist/vendor/native-dwg/PROVENANCE.json', update)
        with self.assertRaisesRegex(PACKAGE.EvidenceError, 'execution / runtime mismatch'):
            PACKAGE.validate_evidence(self.root)

    def test_failed_packaging_keeps_assets_existing_output_and_fixed_pin_unchanged(self):
        files = [self.root / 'dist/vendor/native-dwg/PROVENANCE.json', self.root / 'native/native-dwg-runtime.json']
        for name in ('TensorArchitect-native-dwg-runtime.zip', 'native-dwg-runtime.json', 'RELEASE.md'):
            path = self.out / name
            path.write_bytes(b'PRIOR RELEASE OUTPUT')
            files.append(path)
        before = {p: p.read_bytes() for p in files}
        change_json(self.out / 'browser-independent-validation.json', lambda d: d.update(failedDrawings=1))
        with self.assertRaises(PACKAGE.EvidenceError):
            PACKAGE.package_runtime(self.root, COMMIT, RUN)
        self.assertEqual({p: p.read_bytes() for p in files}, before)

    def test_validate_only_is_read_only_and_optimized_python_still_rejects(self):
        provenance = self.root / 'dist/vendor/native-dwg/PROVENANCE.json'
        before = provenance.read_bytes()
        command = [sys.executable, '-O', str(SCRIPT), '--project-root', str(self.root), '--validate-only']
        success = subprocess.run(command, capture_output=True, text=True, check=True)
        self.assertEqual(json.loads(success.stdout)['productionSheets'], 103)
        self.assertEqual(provenance.read_bytes(), before)
        self.assertFalse((self.out / 'TensorArchitect-native-dwg-runtime.zip').exists())
        change_json(self.out / 'independent-validation.json', lambda d: d.update(checked=58))
        failure = subprocess.run(command, capture_output=True, text=True)
        self.assertEqual(failure.returncode, 1)
        self.assertEqual(json.loads(failure.stderr)['status'], 'rejected')
        self.assertIn('count mismatch', failure.stderr)

    def test_invalid_github_metadata_cannot_write_a_release(self):
        with self.assertRaisesRegex(PACKAGE.EvidenceError, 'GITHUB_SHA'):
            PACKAGE.package_runtime(self.root, None, RUN)
        with self.assertRaisesRegex(PACKAGE.EvidenceError, 'GITHUB_RUN_ID'):
            PACKAGE.package_runtime(self.root, COMMIT, 'unknown')
        self.assertFalse((self.out / 'TensorArchitect-native-dwg-runtime.zip').exists())


if __name__ == '__main__':
    unittest.main()
