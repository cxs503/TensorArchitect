# Production CAD batch native DWG execution and independent receiving, 2027-01-01

WP-016 / REQ-027, REQ-028, REQ-029 / SCN-006. Claim #54 comment 8261751428. Exact latest main at claim b884f54eddc8ac6e654e3a54d03b39eb282f1c7f; draft #908 head before continuation 84fec130da47f6994786bd67c62331a7d0d8bf14. Run 53006287779: Blender, plan, staging policy, independent engineering and verify success; publication skipped. Predecessor 53006211843 canceled, not a failed code assertion. No specialist merge or deploy.

## Actual source and execution

Native git ls-remote failed DNS (128). Downloaded successful CI artifact 18346619154, outer SHA256 c32dfad91a94ec5cde1e38192f5b8e86c865077be0034196f65b86f3f43078a8, all 10 publish checksums and inner archive CRC verified. Build sourceRevision e4e51abe50ba9b22bf3b7af300cc23718c751a79 (prior PR merge candidate, not latest main checkout). Restored actual bundled source ZIP and its paired vendor directory; six direct source blobs identical to current main: native-dwg.js c6a4b2a0eca0622312b92235432c6ae04113014d, native-dwg-import.js 7b5877f870be31e3973d10bf3045905917d178dc, native-dwg-archive.js c1bc9d6875afd55482142cb11848af824af661f5, native-dwg-normalize.js 3070fd8dd3b4db6aa51c5eb1ea0e0cdd258696f3, native-dwg-worker.js 2799a96c3948583ba829c9e5876370db8be16c08, replay-linked-stage-finish-cost.mjs 773431e947a7172b38c8ce44c4a0c62be64feaf0. This is a reconstructed release source, not a Git worktree or full exact-main validation.

New runnable script convert-production-native-dwg-batch.mjs, blob 0a7579ed3721f6f0790e07d5ad56d0e402f2d339 (4647 bytes), source commit fa833727043bb225228f009d198dd7fb2aae87e8. Calls existing production ZIP importer, actual LibreDWG WASM worker, and native DWG archive writer. Node worker host supplies local verified engine resources, not a substitute converter. Explicit immutable expected source SHA, bounded worker timeout unchanged, each conversion result or failure retained in completed selected output archive, exclusive output, source recheck. Optional 1-based bounded contiguous slice retains original source count, selected paths/hashes and partial status. No combining partial archives or claiming they constitute full output. No font substitution or font approval.

Existing paired stage replay actually ran on two independent synthetic residential/office fixtures with window-width changes, 2/4 rooms, 28/68 finish quantity rows, +40/+70 synthetic CNY window difference and -17.6/-32 finish difference; unchanged geometry rows 4/4 and 7/7; missing price and duplicate-room conflict retained, stale baseline rejected. Four stage ZIPs produced (129/207 members per revision); existing 33-category register still has 28 missing, 3 reference-only, 2 other categories with partial task outputs. Actual task drawing CAD batches 24/50 drawings per revision. These are not the separate BIM coordination reference drawings.

## Actual selected native outputs

Each of the four full CAD batch inputs was imported and verified; selected first actual architecture schedule sheet only. 4 of 148 task drawings across versions have durable ZIP outputs within this run's local working directory. Other drawings remain unconverted or not durably recorded. Native R2018 signature AC1032, worker comparison passed all four. No target client GUI, editing, printing or IFC receipt.

| Fixture/revision | Batch drawings | Native ZIP converted | LINE/TEXT | Output bytes | Source batch SHA256 | Output ZIP SHA256 |
|---|---:|---:|---|---:|---|---|
| residential before | 24 | 1 | 43/39 | 87333 | 3d4e83c23c28a22fbe29c2f7b95668d362d1cb3f3d2f4d0ab990df14cbb7dd56 | 5d1cd1929ae41d068261fc0e175a06f129e024e03406d2a3d796857c3ef969be |
| residential after | 24 | 1 | 43/39 | 87300 | d8a28a291eebb40fe5f392470902a01b97ed4a718709818fd0e7760b15137a1b | c0a545be7725d4ed246f494ce5262a4d721848ca6703a8e7ed9ebaa0927347d0 |
| office before | 50 | 1 | 65/61 | 103981 | fd2259cb1adc928a0d9029583d1d3fb647a3c5d70b4f5b428445764d97fdd183 | 16ec7c1ffb909ca0ce1e8b71f7ce7446fe6c92b2971c1abfc1090f4c1daba3e5 |
| office after | 50 | 1 | 65/61 | 103980 | 1e59f8e5820acb39cd88fd6c8b9564a82597e45e41c91ea576153d99ca8b0fec | a8c551fdfda64dfc2faace6685113b42c1b1666fefc50a78273c6fb5bf185cb6 |

Independent Python ZIP CRC and all listed manifest bytes/SHA verified on each stage (128/206 records), CAD batch (49/101 records), and native output (5 records). Selected source DXF bytes match actual upstream batch member and digest. Independent ezdxf 1.4.4 strict read accepts original and prepared DXF, but **strict raw readback 0/4**: DXFStructureError Invalid binary data near line 2058. Raw BLOCK_RECORD *Model_Space contains empty group 310. Do not silently remove it or label the strict receiving result passed. Independent recover.read of unchanged raw bytes succeeds 4/4, reports zero audit errors/fixes, modelspace mm, entity counts, sorted text and line endpoint coordinates rounded to 1e-6 mm agree with source. Recover path is a diagnostic of geometry preservation, not strict interchange acceptance. Need native readback serialization investigation and actual client acceptance; no changes to shared native worker in this claim.

Negative checks: actual revised residential batch with old batch expected SHA rejected before native execution (exit 1, stale source archive SHA256); out-of-range explicit slice 25/1 on 24-sheet input rejected (exit 1); no output created for either. Initial source run failed missing earcut.js, restored paired vendor dependency. Initial full residential conversion timed out at orchestration limit after four successful native worker lines, no complete ZIP; not counted. Four-way parallel one-sheet run timed out with no complete archive; serial bounded runs achieved four actual ZIPs. One serial multi-case invocation stopped after first successful archive due to execution timeout; remaining cases individually executed. Single-sheet runs measured about 29-31 seconds on this CPU. No threshold lowered. Unchanged old archive input bytes verified. Local binary ZIPs are reproducible but not a persistent cross-session handoff.

## Reproduction

From repo root with existing native vendor assets:
```sh
node scripts/project-acceptance/replay-linked-stage-finish-cost.mjs /tmp/ta-stage-new
# Use the immutable digest from stage cad-batches/index.json for the selected batch.
python - <<'PY'
import json,zipfile,pathlib,hashlib
for path in pathlib.Path('/tmp/ta-stage-new').glob('*.zip'):
    with zipfile.ZipFile(path) as z:
        idx=json.loads(z.read('cad-batches/index.json'))
        row=idx['batches'][0]
        raw=z.read('cad-batches/cad-batch-001.zip')
        assert hashlib.sha256(raw).hexdigest()==row['sha256']
        pathlib.Path('/tmp',path.stem+'-batch.zip').write_bytes(raw)
        print(path.stem,row['sha256'])
PY
# SHA must be independently supplied from trusted source receipt.
node scripts/project-acceptance/convert-production-native-dwg-batch.mjs /tmp/residential-before-batch.zip EXPECTED_SHA256 /tmp/residential-before-dwg.zip 1 1 1
# 1 worker, first sheet (1-based), count 1; omit final two arguments to execute full batch.
# Use distinct new output paths; independently check source and output ZIP manifests, AC1032, receipt and raw readback.
```
Independent receiver: parse original DXF with ezdxf.read(io.StringIO(raw.decode('utf-8-sig'))), same for raw readback (record strict exception). Only for diagnosis invoke ezdxf.recover.read(io.BytesIO(raw)), compare units, entity counts, sorted TEXT and LINE endpoints; preserve raw bytes and exception. For ZIP manifest verify each member's len and hashlib.sha256, source batch selected originalPath and source SHA. Check conversionSlice.total/count/partial and no formal approval. No full strict readback pass or actual client print inferred.

Node syntax check, npm run plan:check (local without PR changed-file validation) and npm run plan:render -- --check passed in reconstructed source. Exact candidate CI still needed. Integration owner should wire batch selection and partial receipts into existing task flow only after exact CI and resolve readback defect with native engine owner. All four SCNs remain open. No private data, font files, shared paths, merge or deployment.
