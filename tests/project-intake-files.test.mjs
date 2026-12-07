import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {IDBFactory} from 'fake-indexeddb';
import {createHash} from 'node:crypto';
import {createProjectDossier, addProjectDocument, addProjectRequirement, updateProjectDossier} from '../dist/core/project-dossier.js';
import {prepareIntakeFile, validateIntakeFiles, openProjectIntakeStorage, INTAKE_STORAGE_LIMITS} from '../dist/core/project-intake-storage.js';
import {intakeZip, createProjectIntakeArchive} from '../dist/core/project-intake-archive.js';
import {readDocxText, extractProjectDocumentText, extractBriefRequirements, PROJECT_TEXT_LIMIT} from '../dist/core/project-documents.js';
import {inspectCadBytes, analyzeCadContract, normalizeCadContract} from '../dist/core/cad-delivery.js';
import {createAuthoringDemoProject} from '../dist/core/bim-authoring-commands.js';
import {exportBimDrawingDXF} from '../dist/core/bim-drawings.js';

const encoder = new TextEncoder();
const PYTHON = process.env.PYTHON || 'python3';
function python(source, args = [], input = '') {
  const run = spawnSync(PYTHON, ['-c', source, ...args], {input, encoding: 'utf8', maxBuffer: 12 * 1024 * 1024});
  assert.equal(run.status, 0, run.stderr || run.error?.message || 'Python helper failed');
  return run.stdout;
}
const MAIN_XML = '<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t xml:space="preserve">面积 100 m² &amp; 保留 &lt;庭院&gt;</w:t></w:r></w:p><w:p><w:r><w:t>层高3.6 m</w:t><w:tab/><w:t>入口&#65;</w:t><w:br/><w:t>&#x5B8C;&#x6210;</w:t></w:r></w:p></w:body></w:document>';
const EXPECTED_TEXT = '面积 100 m² & 保留 <庭院>\n层高3.6 m\t入口A\n完成';
function makeDocx({xml = MAIN_XML, method = 'deflate', descriptor = false, duplicate = false} = {}) {
  // This ZIP producer is Python's standard library, independent of intakeZip/readDocxText.
  const base64 = python(String.raw`
import base64, io, json, sys, zipfile
data = json.load(sys.stdin)
class NonSeekable(io.BytesIO):
    def seek(self, *args):
        raise io.UnsupportedOperation('nonseekable output')
output = NonSeekable() if data['descriptor'] else io.BytesIO()
compression = zipfile.ZIP_DEFLATED if data['method'] == 'deflate' else zipfile.ZIP_STORED
with zipfile.ZipFile(output, 'w', compression=compression) as archive:
    archive.writestr('[Content_Types].xml', '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
    archive.writestr('word/document.xml', data['xml'])
    if data['duplicate']:
        archive.writestr('word/document.xml', data['xml'])
sys.stdout.write(base64.b64encode(output.getvalue()).decode('ascii'))
`, [], JSON.stringify({xml, method, descriptor, duplicate}));
  return new Uint8Array(Buffer.from(base64, 'base64'));
}
function documentEntry(bytes) {
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength), end = buffer.length - 22;
  let offset = buffer.readUInt32LE(end + 16);
  for (let i = 0; i < buffer.readUInt16LE(end + 10); i++) {
    const n = buffer.readUInt16LE(offset + 28), extra = buffer.readUInt16LE(offset + 30), comment = buffer.readUInt16LE(offset + 32);
    if (buffer.subarray(offset + 46, offset + 46 + n).toString('utf8') === 'word/document.xml') return {central: offset, local: buffer.readUInt32LE(offset + 42)};
    offset += 46 + n + extra + comment;
  }
  throw new Error('Independent test ZIP entry is missing');
}
async function projectWithFiles() {
  let dossier = createProjectDossier({id: 'file-validation-project', name: '原件持久化验证'});
  const originals = [new File([MAIN_XML], '设计任务书.xml', {type: 'application/xml'}), new File([new Uint8Array([0, 255, 1, 254, 2, 253])], '方案.skp', {type: 'application/octet-stream'})];
  const files = [];
  for (let i = 0; i < originals.length; i++) {
    const prepared = await prepareIntakeFile(originals[i], {role: i ? 'concept-model' : 'design-brief', source: '人工构造的原始字节验证文件'});
    const documentId = 'doc-' + i;
    dossier = addProjectDocument(dossier, {...prepared.metadata, id: documentId});
    files.push({documentId, bytes: prepared.bytes});
  }
  return {dossier, files, calculations: [], exchange: null, cad: null};
}

test('DOCX extracts real stored and raw-deflate ZIPs, including data descriptors and byte views', async () => {
  for (const method of ['store', 'deflate']) for (const descriptor of [false, true]) {
    const zip = makeDocx({method, descriptor});
    assert.equal(await readDocxText(zip), EXPECTED_TEXT);
    const padded = new Uint8Array(zip.length + 8); padded.set(zip, 5);
    assert.equal(await readDocxText(padded.subarray(5, 5 + zip.length)), EXPECTED_TEXT);
  }
});

test('DOCX rejects changed stored content with stale ZIP CRC, and mismatched local identity', async () => {
  const corrupt = makeDocx({method: 'store'}), index = Buffer.from(corrupt).indexOf(Buffer.from('100 m'));
  assert.ok(index > 0); corrupt[index] = '9'.charCodeAt(0);
  await assert.rejects(readDocxText(corrupt));
  const renamed = makeDocx({method: 'store'}), entry = documentEntry(renamed);
  renamed[entry.local + 30 + 5] = 'D'.charCodeAt(0); // word/Document.xml locally, document.xml centrally.
  await assert.rejects(readDocxText(renamed));
  const methodMismatch = makeDocx({method: 'store'}), other = documentEntry(methodMismatch);
  new DataView(methodMismatch.buffer).setUint16(other.local + 8, 8, true);
  await assert.rejects(readDocxText(methodMismatch));
});

test('DOCX bounds reject truncation, duplicate main XML, declared expansion and external entities', async () => {
  const valid = makeDocx(); await assert.rejects(readDocxText(valid.subarray(0, valid.length - 3)));
  await assert.rejects(readDocxText(makeDocx({duplicate: true})));
  let bad = makeDocx(), entry = documentEntry(bad); new DataView(bad.buffer).setUint32(entry.central + 24, 4 * 1024 * 1024 + 1, true); await assert.rejects(readDocxText(bad));
  bad = makeDocx(); entry = documentEntry(bad); new DataView(bad.buffer).setUint32(entry.central + 24, 1, true); await assert.rejects(readDocxText(bad));
  bad = makeDocx(); entry = documentEntry(bad); new DataView(bad.buffer).setUint32(entry.central + 42, bad.length - 8, true); await assert.rejects(readDocxText(bad));
  await assert.rejects(readDocxText(makeDocx({xml: '<!DOCTYPE w:document [<!ENTITY secret SYSTEM "file:///etc/passwd">]>' + MAIN_XML})));
  await assert.rejects(readDocxText(makeDocx({xml: MAIN_XML.replace('100 m²', 'a'.repeat(PROJECT_TEXT_LIMIT + 1))})));
});

test('document extraction keeps unsupported formats unextracted and requirements source-addressable', async () => {
  const result = await extractProjectDocumentText({name: '任务书.DOCX', bytes: makeDocx()});
  assert.equal(result.method, 'docx-main-document-text'); assert.equal(result.text, EXPECTED_TEXT); assert.ok(result.limitations.length);
  const plain = await extractProjectDocumentText({name: '任务书.txt', bytes: encoder.encode('第一项\n\n保留西侧入口')});
  const requirements = extractBriefRequirements(plain.text, {source: '任务书.txt'});
  assert.deepEqual(requirements.map(item => item.source), ['任务书.txt · 第 1 行', '任务书.txt · 第 3 行']);
  let dossier = createProjectDossier({name: '实际提取入库'});
  for (const item of requirements) dossier = addProjectRequirement(dossier, item);
  assert.equal(dossier.requirements.length, 2); assert.ok(dossier.requirements.every(item => item.status === 'captured'));
  for (const name of ['model.skp', 'scan.pdf', 'photo.jpg']) assert.equal((await extractProjectDocumentText({name, bytes: encoder.encode('unparsed source')})).text, null);
  await assert.rejects(extractProjectDocumentText({name: 'renamed.docx', bytes: encoder.encode('plain text is not DOCX')}));
  await assert.rejects(extractProjectDocumentText({name: 'legacy.txt', bytes: new Uint8Array([255, 254, 255])}));
});

test('file preparation hashes actual bytes and rejects declared-size drift or oversize', async () => {
  const bytes = new Uint8Array([0, 1, 255, 8]), file = new File([bytes], 'source.bin');
  const prepared = await prepareIntakeFile(file, {role: 'other'});
  assert.equal(prepared.metadata.sha256, createHash('sha256').update(bytes).digest('hex'));
  await assert.rejects(prepareIntakeFile(new File([], 'empty.txt')), error => error.code === 'file_size');
  await assert.rejects(prepareIntakeFile({name: 'fake.bin', size: 10, arrayBuffer: async () => bytes.buffer}), error => error.code === 'file_size_changed');
  await assert.rejects(prepareIntakeFile({name: 'large.bin', size: INTAKE_STORAGE_LIMITS.fileBytes + 1, arrayBuffer: async () => { throw new Error('Must not read oversized input'); }}), error => error.code === 'file_size');
});

test('intake file integrity rejects tampering, duplicate associations and missing archive originals', async () => {
  const input = await projectWithFiles();
  assert.deepEqual((await validateIntakeFiles(input.dossier, input.files)).missing, []);
  const bad = structuredClone(input.files); bad[1].bytes[0] ^= 1;
  await assert.rejects(validateIntakeFiles(input.dossier, bad), error => error.code === 'file_integrity');
  await assert.rejects(validateIntakeFiles(input.dossier, [...input.files, input.files[0]]), error => error.code === 'file_identity');
  assert.deepEqual((await validateIntakeFiles(input.dossier, input.files.slice(0, 1))).missing, ['doc-1']);
  await assert.rejects(createProjectIntakeArchive({...input, files: input.files.slice(0, 1)}), /原始资料/);
});

test('archive is independently readable by Python zipfile with every SHA and raw source byte intact', async () => {
  const input = await projectWithFiles(), archive = await createProjectIntakeArchive(input), directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ta-intake-zip-'));
  try {
    const file = path.join(directory, 'package.zip'); fs.writeFileSync(file, archive.zip);
    const checked = JSON.parse(python(String.raw`
import hashlib, json, sys, zipfile
file = sys.argv[1]
with zipfile.ZipFile(file) as archive:
    assert archive.testzip() is None
    names = archive.namelist()
    assert len(names) == len(set(names))
    manifest = json.loads(archive.read('manifest.json'))
    for item in manifest['files']:
        body = archive.read(item['name'])
        assert len(body) == item['bytes']
        assert hashlib.sha256(body).hexdigest() == item['sha256']
    records = json.loads(archive.read('source-files.json'))
    for item in records:
        body = archive.read(item['path'])
        assert len(body) == item['bytes']
        assert hashlib.sha256(body).hexdigest() == item['sha256']
    print(json.dumps({'sha256': hashlib.sha256(open(file, 'rb').read()).hexdigest(), 'files': len(names), 'originalNames': [item['originalName'] for item in records], 'rawBytes': [list(archive.read(item['path'])) for item in records]}, ensure_ascii=False))
`, [file]));
    assert.equal(checked.sha256, archive.sha256); assert.equal(checked.files, archive.fileCount);
    assert.deepEqual(checked.originalNames, input.dossier.documents.map(item => item.originalName));
    assert.deepEqual(checked.rawBytes, input.files.map(item => Array.from(item.bytes)));
    assert.equal(archive.manifest.engineeringApproved, false);
  } finally { fs.rmSync(directory, {recursive: true, force: true}); }
});

test('ZIP paths reject traversal, absolute paths, duplicate names and invalid contents', () => {
  for (const name of ['../source.txt', '/source.txt', 'a/../source.txt', 'a//source.txt', 'a\\source.txt', 'C:/source.txt', 'a\u0000b']) assert.throws(() => intakeZip([{name, content: 'test'}]));
  assert.throws(() => intakeZip([{name: 'same.txt', content: 'one'}, {name: 'same.txt', content: 'two'}]));
  assert.throws(() => intakeZip([{name: 'source.txt', content: {not: 'bytes'}}]));
});

test('IndexedDB saves original bytes and reopens with optimistic cross-tab conflict protection', async () => {
  const indexedDB = new IDBFactory(), name = 'intake-independent-reopen', input = await projectWithFiles();
  let first = await openProjectIntakeStorage({indexedDB, name}), second;
  try {
    const saved = await first.save(input); assert.equal(saved.storageRevision, 1); first.close();
    first = await openProjectIntakeStorage({indexedDB, name}); second = await openProjectIntakeStorage({indexedDB, name});
    const reopened = await first.load(input.dossier.id);
    assert.deepEqual(reopened.files, input.files); assert.equal(reopened.storageRevision, 1);
    const a = {...reopened, dossier: updateProjectDossier(reopened.dossier, {name: 'Tab A'})};
    const b = {...await second.load(input.dossier.id), dossier: updateProjectDossier(reopened.dossier, {name: 'Tab B'})};
    const outcomes = await Promise.allSettled([first.save(a, {expectedRevision: 1}), second.save(b, {expectedRevision: 1})]);
    assert.equal(outcomes.filter(item => item.status === 'fulfilled').length, 1);
    assert.equal(outcomes.filter(item => item.status === 'rejected')[0].reason.code, 'revision_conflict');
    const latest = await first.load(input.dossier.id), winner = outcomes.find(item => item.status === 'fulfilled').value;
    assert.equal(latest.storageRevision, 2); assert.equal(latest.dossier.name, winner.dossier.name); assert.deepEqual(latest.files, input.files);
    const list = await second.list(); assert.equal(list.length, 1); assert.equal(list[0].revision, 2);
  } finally { first.close(); second?.close(); }
});

test('IndexedDB detects raw-byte corruption on reopen, not only on initial write', async () => {
  const indexedDB = new IDBFactory(), name = 'intake-corruption', input = await projectWithFiles();
  const store = await openProjectIntakeStorage({indexedDB, name});
  try {
    await store.save(input);
    const db = await new Promise((resolve, reject) => { const r = indexedDB.open(name, 1); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
    await new Promise((resolve, reject) => {
      const tx = db.transaction('projects', 'readwrite'), table = tx.objectStore('projects'), request = table.get(input.dossier.id);
      request.onsuccess = () => { const row = request.result; row.files[0].bytes[0] ^= 1; table.put(row); };
      tx.oncomplete = resolve; tx.onerror = () => reject(tx.error);
    }); db.close();
    await assert.rejects(store.load(input.dossier.id), error => error.code === 'file_integrity');
  } finally { store.close(); }
});

test('CAD inspector reads an actual platform DXF and never calls renamed DXF a DWG', () => {
  const bytes = encoder.encode(exportBimDrawingDXF(createAuthoringDemoProject()));
  const inspection = inspectCadBytes({name: 'generated.dxf', bytes});
  assert.equal(inspection.format, 'ascii-dxf'); assert.equal(inspection.units, 'mm');
  assert.ok(inspection.entityCounts.LINE > 0); assert.ok(inspection.entityCounts.TEXT > 0); assert.ok(inspection.layers.includes('TA_DIM'));
  assert.equal(inspection.integrityVerified, false); assert.equal(inspection.engineeringApproved, false);
  assert.throws(() => inspectCadBytes({name: 'renamed.dwg', bytes}), /DWG/);
  const headerOnly = inspectCadBytes({name: 'header-only.dwg', bytes: encoder.encode('AC1032')});
  assert.equal(headerOnly.status, 'requires-native-reader'); assert.equal(headerOnly.integrityVerified, false);
  assert.throws(() => inspectCadBytes({name: 'empty.dxf', bytes: encoder.encode('0\nSECTION\n2\nENTITIES\n0\nENDSEC\n0\nEOF\n')}), /实体/);
  assert.throws(() => inspectCadBytes({name: 'bad.dxf', bytes: encoder.encode('0\nSECTION\n2\nENTITIES\n0\nLINE\n10\nNaN\n0\nENDSEC\n0\nEOF\n')}), /几何/);
});

test('CAD delivery contract remains incomplete until every receiving condition is explicit', () => {
  assert.equal(analyzeCadContract({}).status, 'requires-inputs');
  const contract = {receiver: '指定接收软件/版本', dwgVersion: 'R2018', drawingUnits: 'mm', layerStandard: '项目图层表', fontStandard: '字体表与替代规则', titleBlock: '图框版本及图号', plotStandard: '布局及打印规则', source: '建筑师交付要求', confirmedBy: '记录确认人'};
  const report = analyzeCadContract(contract);
  assert.equal(report.status, 'contract-recorded'); assert.deepEqual(report.missing, []);
  assert.equal(report.nativeConversion, 'requires-configured-executor'); assert.equal(report.cadApplicationReview, 'not-run'); assert.equal(report.engineeringApproved, false);
  assert.throws(() => normalizeCadContract({...contract, drawingUnits: 'cm'}));
  assert.throws(() => normalizeCadContract({...contract, approved: true}));
});
