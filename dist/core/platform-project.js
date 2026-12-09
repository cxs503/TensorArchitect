/** WP-002: shared local project identity. Cloud permissions and cloud writes are not inferred. */
import {openBuildingLibrary, BUILDING_LIBRARY_NAME, BUILDING_LIBRARY_VERSION} from './building-library.js';
import {browserUUID} from './browser-ids.js';
import {createPlatformProjectStore, platformFailure, requirePlatformId} from './project/platform-storage.js';
export {PlatformProjectError, PLATFORM_PROJECT_KINDS, PLATFORM_PROJECT_STAGES, PLATFORM_WORKSPACE_MAX_BYTES} from './project/platform-storage.js';
export {PLATFORM_PROJECT_STORES} from './project/platform-schema.js';

/** Uses the same additive schema initializer as the existing BIM/building library. */
export async function openPlatformProjectLibrary({indexedDB = globalThis.indexedDB, name = BUILDING_LIBRARY_NAME, now = () => new Date().toISOString(), uuid = () => browserUUID()} = {}) {
  const existing = await openBuildingLibrary({indexedDB, name, now, uuid});
  existing.close();
  let db;
  try {
    db = await new Promise((resolve, reject) => {
      const request = indexedDB.open(name, BUILDING_LIBRARY_VERSION);
      let abandoned = false;
      request.onsuccess = () => { if (abandoned) request.result.close(); else resolve(request.result); };
      request.onerror = () => reject(request.error);
      request.onblocked = () => { abandoned = true; reject(platformFailure('STORAGE_BLOCKED', '其他页面仍在使用旧项目库，请关闭后重试。')); };
    });
    return createPlatformProjectStore(db, {now, uuid});
  } catch (cause) {
    db?.close();
    if (cause?.code) throw cause;
    throw platformFailure('STORAGE_UNAVAILABLE', '本机项目索引暂时不可用，原有项目与文件未被覆盖。', {cause});
  }
}

function contextURL(input, base = globalThis.location?.href ?? 'https://tensorarchitect.invalid/') {
  let url;
  try { url = new URL(input ?? base, base); }
  catch (cause) { throw platformFailure('INVALID_URL', '项目入口地址无效。', {cause}); }
  if (!['https:', 'http:'].includes(url.protocol)) throw platformFailure('INVALID_URL', '项目入口须使用 HTTP 或 HTTPS 地址。');
  return url;
}
function uniqueId(url, key) {
  const values = url.searchParams.getAll(key);
  if (values.length > 1) throw platformFailure('AMBIGUOUS_CONTEXT', '项目入口含有重复的 ' + key + '，请明确选择项目。');
  return values.length ? requirePlatformId(values[0]) : null;
}
/** platformProject is canonical identity; legacy project continues to mean a BIM library document. */
export function readPlatformProjectContext(input = globalThis.location?.href, {base} = {}) {
  const url = contextURL(input, base);
  return {projectId: uniqueId(url, 'platformProject'), buildingDocumentId: uniqueId(url, 'project')};
}
export function withPlatformProjectContext(input, context, {base} = {}) {
  if (!context || typeof context !== 'object' || Array.isArray(context)) throw platformFailure('INVALID_CONTEXT', '请提供明确的项目上下文。');
  const url = contextURL(input, base);
  readPlatformProjectContext(url);
  for (const [field, parameter] of [['projectId', 'platformProject'], ['buildingDocumentId', 'project']]) {
    if (!Object.hasOwn(context, field)) continue;
    if (context[field] === null) url.searchParams.delete(parameter);
    else url.searchParams.set(parameter, requirePlatformId(context[field]));
  }
  return input instanceof URL || /^[A-Za-z][A-Za-z0-9+.-]*:/.test(String(input)) ? url.href : url.pathname + url.search + url.hash;
}
