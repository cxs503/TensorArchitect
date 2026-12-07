/** Immutable D1 object fallback for accounts without R2. Real persisted chunks, never memory-only. */
const CHUNK = 64 * 1024, MAX_OBJECT = 8 * 1024 * 1024, MAX_TOTAL = 240 * 1024 * 1024, MAX_MISSION = 64 * 1024 * 1024;
const sha = async bytes => [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(n => n.toString(16).padStart(2, '0')).join('');
function fail(code, message, status = 503) { const error = new Error(message); Object.assign(error, { name: 'MissionBlobError', code, status }); throw error; }
const encode = bytes => { let binary = ''; for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192)); return btoa(binary); };
async function transformed(bytes, decompress = false) {
  const stream = new Blob([bytes]).stream().pipeThrough(decompress ? new DecompressionStream('gzip') : new CompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
const decode = text => { try { return Uint8Array.from(atob(text), char => char.charCodeAt(0)); } catch { fail('blob_corrupt', '任务存储块编码无效。'); } };
function keyData(key) {
  const match = typeof key === 'string' && /^missions\/(m_[a-f0-9-]{36})\/(?:snapshots\/\d+-([a-f0-9]{64})\.json|artifacts\/([a-f0-9]{64})\/[A-Za-z0-9][A-Za-z0-9_.-]{0,150})$/.exec(key);
  if (!match) fail('invalid_blob_key', '任务对象地址无效。', 400);
  return { missionId: match[1], hash: match[2] || match[3] };
}
export function createMissionD1BlobStore(db) {
  const manifest = key => db.prepare('SELECT * FROM design_mission_blobs WHERE object_key = ?').bind(key).first();
  async function load(row) {
    if (!row || row.bytes < 1 || row.bytes > MAX_OBJECT || row.chunk_count !== Math.ceil(row.bytes / CHUNK)) fail('blob_corrupt', '任务对象清单无效。');
    const chunks = (await db.prepare('SELECT chunk_index, bytes, body FROM design_mission_blob_chunks WHERE object_key = ? ORDER BY chunk_index ASC').bind(row.object_key).all()).results || [];
    if (chunks.length !== row.chunk_count) fail('blob_corrupt', '任务对象块不完整。');
    const bytes = new Uint8Array(row.bytes); let offset = 0;
    for (let i = 0; i < chunks.length; i++) { const chunk = chunks[i], body = decode(chunk.body); if (chunk.chunk_index !== i || body.length !== chunk.bytes || body.length !== Math.min(CHUNK, row.bytes - offset)) fail('blob_corrupt', '任务对象块长度不匹配。'); bytes.set(body, offset); offset += body.length; }
    let metadata; try { metadata = JSON.parse(row.metadata_json); } catch { fail('blob_corrupt', '任务对象元数据无效。'); }
    let original = bytes;
    if (metadata.compression === 'gzip') {
      if (!Number.isSafeInteger(metadata.originalSize) || metadata.originalSize < 1 || metadata.originalSize > MAX_OBJECT) fail('blob_corrupt', '任务对象原始大小无效。');
      try { original = await transformed(bytes, true); } catch { fail('blob_corrupt', '任务对象压缩内容无效。'); }
      if (original.length !== metadata.originalSize) fail('blob_corrupt', '任务对象解压大小不匹配。');
    } else if (metadata.compression) fail('blob_corrupt', '未知任务对象压缩格式。');
    if (original.length > MAX_OBJECT || await sha(original) !== row.sha256) fail('blob_corrupt', '任务对象摘要不匹配。');
    return original;
  }
  return {
    backend: 'd1-chunked', maxObjectBytes: MAX_OBJECT,
    async get(key) {
      keyData(key); const row = await manifest(key); if (!row || row.state !== 'complete') return null;
      const bytes = await load(row); let metadata; try { metadata = JSON.parse(row.metadata_json); } catch { fail('blob_corrupt', '任务对象元数据无效。'); }
      return { key, size: bytes.length, etag: row.sha256, body: new Response(bytes).body, ...metadata, arrayBuffer: async () => bytes.slice().buffer };
    },
    async put(key, value, options = {}) {
      const { missionId, hash } = keyData(key), bytes = value instanceof Uint8Array ? value : value instanceof ArrayBuffer ? new Uint8Array(value) : null;
      if (!bytes || !bytes.length || bytes.length > MAX_OBJECT) fail('blob_too_large', 'D1 任务单个对象上限为 8 MiB。', 413);
      if (!(options.onlyIf instanceof Headers) || options.onlyIf.get('if-none-match') !== '*') fail('immutable_blob_required', '任务对象只能不可变写入。', 400);
      if (await sha(bytes) !== hash) fail('blob_hash_mismatch', '任务对象内容与地址摘要不一致。', 422);
      let row = await manifest(key);
      if (row?.state === 'complete') { const original = await load(row); if (original.length !== bytes.length) fail('blob_corrupt', '已存在对象与输入内容不匹配。'); return null; }
      let stored = bytes, compression = null;
      if (bytes.length >= 4096 && typeof CompressionStream === 'function') { const compressed = await transformed(bytes); if (compressed.length < bytes.length * .9) { stored = compressed; compression = 'gzip'; } }
      // An interrupted old-version upload must resume with its original encoding.
      if (row) { const previous = JSON.parse(row.metadata_json); if (!previous.compression) { stored = bytes; compression = null; } else if (previous.compression !== compression) fail('blob_corrupt', '对象压缩编码与保留上传不一致。'); }
      const metadata = JSON.stringify({ httpMetadata: options.httpMetadata || {}, customMetadata: options.customMetadata || {}, ...(compression ? { compression, originalSize: bytes.length } : {}) });
      if (metadata.length > 8192) fail('blob_metadata_large', '任务对象元数据过大。', 413);
      const count = Math.ceil(stored.length / CHUNK);
      if (!row) {
        await db.prepare("INSERT OR IGNORE INTO design_mission_blobs (object_key, mission_id, sha256, bytes, chunk_count, state, metadata_json) SELECT ?, ?, ?, ?, ?, 'uploading', ? WHERE COALESCE((SELECT SUM(bytes) FROM design_mission_blobs),0) <= ? AND COALESCE((SELECT SUM(bytes) FROM design_mission_blobs WHERE mission_id = ?),0) <= ?").bind(key, missionId, hash, stored.length, count, metadata, MAX_TOTAL - stored.length, missionId, MAX_MISSION - stored.length).run();
        row = await manifest(key);
      }
      if (!row) fail('mission_storage_quota', '任务对象存储配额已用尽，请连接 R2 扩容。', 507);
      if (row.sha256 !== hash || row.bytes !== stored.length) fail('blob_corrupt', '已存在对象与输入内容不匹配。');
      for (let start = 0; start < count; start += 8) {
        const statements = [];
        for (let i = start; i < Math.min(start + 8, count); i++) { const part = stored.subarray(i * CHUNK, (i + 1) * CHUNK); statements.push(db.prepare("INSERT OR IGNORE INTO design_mission_blob_chunks (object_key, chunk_index, bytes, body) SELECT ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM design_mission_blobs WHERE object_key = ? AND state = 'uploading')").bind(key, i, part.length, encode(part), key)); }
        await db.batch(statements);
      }
      await load(row);
      await db.prepare("UPDATE design_mission_blobs SET state = 'complete' WHERE object_key = ? AND state = 'uploading' AND chunk_count = (SELECT COUNT(*) FROM design_mission_blob_chunks WHERE object_key = ?) AND bytes = (SELECT SUM(bytes) FROM design_mission_blob_chunks WHERE object_key = ?)").bind(key, key, key).run();
      const final = await manifest(key); if (final?.state !== 'complete') fail('blob_incomplete', '任务对象未完成原子提交。');
      return { key, size: bytes.length, etag: hash };
    }
  };
}
export function createMissionObjectStore(env) {
  const d1 = createMissionD1BlobStore(env.MISSION_DB);
  if (!env.MISSION_BUCKET?.get || !env.MISSION_BUCKET?.put) return d1;
  return { backend: 'r2', maxObjectBytes: 32 * 1024 * 1024, put: (...args) => env.MISSION_BUCKET.put(...args), async get(key) { return await env.MISSION_BUCKET.get(key) || await d1.get(key); } };
}
