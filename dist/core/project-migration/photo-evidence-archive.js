import {intakeZip, readIntakeMembers, readArchiveJSON, INTAKE_ARCHIVE_LIMITS} from '../project-intake-archive.js';
import {sha256, utf8, canonicalJSON} from '../production-data.js';
import {normalizePhotoDrawingWorkspace, WORKSPACE_BYTES} from './photo-workspace.js';

export const PHOTO_ARCHIVE_FORMAT = 'tensorarchitect-photo-drawing-evidence';
const photoLimit = 20 * 1024 * 1024;
const workspacePath = 'photo-drawings.json';
const mimeTypes = new Map([['image/jpeg','jpg'], ['image/png','png'], ['image/webp','webp']]);
const jsonBytes = value => utf8.encode(JSON.stringify(value, null, 2) + '\n');
const memberPath = (digest, mime) => 'photos/' + digest + '.' + mimeTypes.get(mime);
function check(ok, message) { if (!ok) throw new Error(message); }

function photoReferences(workspace) {
  return [{id:null, ...workspace}, ...workspace.revisions].flatMap(state =>
    state.project.evidence.filter(e => e.kind === 'photo').map(e => ({
      revisionId:state.id, drawingRevision:state.drawingSettings.revision,
      evidenceId:e.id, fileName:e.fileName, sha256:e.sha256 ?? null
    })));
}

function makeManifest(workspace, workspaceBytes, digest, refs, originals) {
  const present = new Set(originals.map(o => o.sha256));
  return {format:PHOTO_ARCHIVE_FORMAT, version:1, caseId:workspace.project.id,
    workspace:{path:workspacePath, bytes:workspaceBytes, sha256:digest},
    originals, references:refs.map(ref => ({...ref, status:ref.sha256 === null ? 'registered-only' :
      present.has(ref.sha256) ? 'included' : 'original-unavailable'})),
    engineeringApproved:false, constructionReady:false};
}
function inspectImage(bytes, mime) {
  check(bytes.length > 0 && bytes.length <= photoLimit && mimeTypes.has(mime), '照片大小或媒体格式不受支持。');
  const sig = mime === 'image/jpeg' ? [255,216,255] : mime === 'image/png' ? [137,80,78,71,13,10,26,10] : [82,73,70,70];
  check(sig.every((v,i) => bytes[i] === v) && (mime !== 'image/webp' || String.fromCharCode(...bytes.subarray(8,12)) === 'WEBP'),
    '照片原始字节与登记的媒体格式不一致。');
}

export async function createPhotoEvidenceArchive(input, loadOriginal) {
  const workspace = normalizePhotoDrawingWorkspace(input), refs = photoReferences(workspace);
  const content = jsonBytes(workspace);
  check(content.length <= WORKSPACE_BYTES, '图册项目 JSON 超过 4 MB。');
  const files = [{name:workspacePath, content}], originals = [];
  let total = content.length;
  for (const digest of new Set(refs.map(ref => ref.sha256).filter(Boolean))) {
    const record = await loadOriginal(digest);
    if (!record) continue;
    const blob = record.blob;
    check(record.sha256 === digest && blob instanceof Blob && blob.size <= photoLimit, '本机原图登记或大小不符。');
    total += blob.size;
    check(total <= INTAKE_ARCHIVE_LIMITS.expandedBytes, '本图册和原图超过单包 192 MiB 展开容量。');
    const bytes = new Uint8Array(await blob.arrayBuffer());
    inspectImage(bytes, record.mime);
    check(await sha256(bytes) === digest, '本机照片与原登记摘要不符。');
    const path = memberPath(digest, record.mime);
    files.push({name:path, content:bytes});
    originals.push({path, sha256:digest, bytes:bytes.length, mime:record.mime});
  }
  const manifest = makeManifest(workspace, content.length, await sha256(content), refs, originals);
  files.push({name:'manifest.json', content:jsonBytes(manifest)});
  return {bytes:intakeZip(files), manifest};
}

export async function readPhotoEvidenceArchive(input) {
  const members = await readIntakeMembers(input);
  const read = (name, limit) => {
    check(members.has(name), '资料包缺少 ' + name);
    return readArchiveJSON(members.get(name), name, limit);
  };
  const manifest = read('manifest.json', WORKSPACE_BYTES);
  check(manifest?.format === PHOTO_ARCHIVE_FORMAT && manifest.version === 1, '请选择含原图的楼梯图册 ZIP。');
  const source = read(workspacePath, WORKSPACE_BYTES);
  const workspace = normalizePhotoDrawingWorkspace(source);
  check(canonicalJSON(source) === canonicalJSON(workspace), '图册内容与规范化版本、参数历史或审阅状态不一致。');
  const content = members.get(workspacePath), refs = photoReferences(workspace);
  check(Array.isArray(manifest.originals) && manifest.originals.length + 2 === members.size, '原图清单没有覆盖实际文件。');
  const byDigest = new Map(refs.filter(ref => ref.sha256).map(ref => [ref.sha256, ref]));
  const photos = [], originals = [], seen = new Set();
  for (const item of manifest.originals) {
    check(item && byDigest.has(item.sha256) && !seen.has(item.sha256) && mimeTypes.has(item.mime), '原图重复或未被本图册任何版本引用。');
    const path = memberPath(item.sha256, item.mime), bytes = members.get(path);
    check(item.path === path && bytes && bytes.length === item.bytes, '缺少清单中登记的照片原件。');
    inspectImage(bytes, item.mime);
    check(await sha256(bytes) === item.sha256, '照片摘要与图册登记不符：' + byDigest.get(item.sha256).fileName);
    seen.add(item.sha256);
    originals.push({path, sha256:item.sha256, bytes:bytes.length, mime:item.mime});
    photos.push({sha256:item.sha256, fileName:byDigest.get(item.sha256).fileName, mime:item.mime, blob:new Blob([bytes], {type:item.mime})});
  }
  const expected = makeManifest(workspace, content.length, await sha256(content), refs, originals);
  check(canonicalJSON(manifest) === canonicalJSON(expected), '资料包清单与图册版本、原始文件或缺项记录不符。');
  return {workspace, photos, manifest:expected};
}
