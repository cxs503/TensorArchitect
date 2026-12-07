/** Public compute/storage admission after the trusted visitor-cookie boundary.
 * Every requested counter is reserved in one D1 transaction. A denied request
 * changes no counter; a SQL failure rolls back the reservation and all counters.
 */
const encoder = new TextEncoder();
const MiB = 1024 * 1024;
export const PUBLIC_MISSION_LIMITS = Object.freeze({
  maxModelCalls: 6, maxRounds: 3, maxRepairPasses: 2, maxRenderJobs: 1, maxTensorJobs: 1
});
export const PUBLIC_VISITOR_BUDGET_DEFAULTS = Object.freeze({
  dailyGlobal: 30, dailyVisitor: 6, dailyIP: 20,
  maxStorageRequestBytes: 2 * MiB, minimumStorageChargeBytes: 64 * 1024,
  dailyVisitorStorageBytes: 8 * MiB, dailyIPStorageBytes: 16 * MiB,
  dailyGlobalStorageBytes: 32 * MiB, totalStorageBytes: 128 * MiB
});
export const isPublicVisitorIdentity = value => typeof value === 'string' && /^public-visitor:[a-f0-9]{64}$/.test(value);
export const isPublicMissionScope = value => typeof value === 'string' && /^public:[a-f0-9]{64}$/.test(value);

/** Preserve invalid/unknown input for the existing strict schema to reject. */
export function clampPublicMissionBudget(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new TypeError('任务预算必须是对象。');
  const result = {...input};
  for (const [key, ceiling] of Object.entries(PUBLIC_MISSION_LIMITS)) {
    const value = input[key] ?? ceiling;
    result[key] = Number.isSafeInteger(value) && value >= 0 ? Math.min(value, ceiling) : value;
  }
  return result;
}

function configuredNumber(env, name, fallback, maximum) {
  const input = env[name];
  if (input === undefined || input === null || input === '') return fallback;
  if ((typeof input !== 'number' && typeof input !== 'string') || !/^\d+$/.test(String(input))) throw new Error('invalid_budget_configuration');
  const value = Number(input);
  if (!Number.isSafeInteger(value) || value < 1 || value > maximum) throw new Error('invalid_budget_configuration');
  return value;
}
export function publicVisitorBudgetConfiguration(env = {}) {
  const d = PUBLIC_VISITOR_BUDGET_DEFAULTS;
  return {
    dailyGlobal: configuredNumber(env, 'PUBLIC_DAILY_GLOBAL_LIMIT', d.dailyGlobal, 1000),
    dailyVisitor: configuredNumber(env, 'PUBLIC_DAILY_VISITOR_LIMIT', d.dailyVisitor, 100),
    dailyIP: configuredNumber(env, 'PUBLIC_DAILY_IP_LIMIT', d.dailyIP, 1000),
    maxStorageRequestBytes: configuredNumber(env, 'PUBLIC_STORAGE_MAX_REQUEST_BYTES', d.maxStorageRequestBytes, 2 * MiB),
    minimumStorageChargeBytes: d.minimumStorageChargeBytes,
    dailyVisitorStorageBytes: configuredNumber(env, 'PUBLIC_STORAGE_DAILY_VISITOR_BYTES', d.dailyVisitorStorageBytes, 128 * MiB),
    dailyIPStorageBytes: configuredNumber(env, 'PUBLIC_STORAGE_DAILY_IP_BYTES', d.dailyIPStorageBytes, 256 * MiB),
    dailyGlobalStorageBytes: configuredNumber(env, 'PUBLIC_STORAGE_DAILY_GLOBAL_BYTES', d.dailyGlobalStorageBytes, 1024 * MiB),
    totalStorageBytes: configuredNumber(env, 'PUBLIC_STORAGE_TOTAL_BYTES', d.totalStorageBytes, 10 * 1024 * MiB)
  };
}
function response(status, code, message, extra = {}, headers = {}) {
  return Response.json({error: {code, message}, ...extra}, {status, headers: {'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers}});
}
async function boundedRequestBytes(request, maximum) {
  // Content-Length is deliberately not trusted. A clone preserves the downstream body.
  const clone = request.clone(), reader = clone.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks = []; let count = 0;
  try {
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      count += value.byteLength;
      if (count > maximum) {
        // Awaiting cancellation of one tee branch can wait for its untouched peer.
        void reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(count); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return bytes;
}
async function requestCosts(request, config) {
  const method = request.method.toUpperCase(), path = new URL(request.url).pathname.replace(/\/$/, '');
  let compute = false;
  if (method === 'POST') {
    compute = ['/api/design/generate', '/api/design/critique', '/api/building/generate', '/api/bim/agent', '/api/bim/preview', '/api/missions'].includes(path)
      || /^\/api\/missions\/[^/]+\/(feedback|select)$/.test(path)
      || /^\/api\/cde\/workspaces\/[^/]+\/jobs(?:\/[^/]+\/dispatch)?$/.test(path);
    if (/^\/api\/missions\/[^/]+\/control$/.test(path)) {
      const bytes = await boundedRequestBytes(request, 64 * 1024);
      if (bytes === null) return {rejected: response(413, 'PUBLIC_REQUEST_TOO_LARGE', '任务控制请求超过 64 KiB。')};
      let input;
      try { input = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(bytes)); }
      catch { return {rejected: response(400, 'PUBLIC_INVALID_INPUT', '任务控制请求必须是有效 JSON。')}; }
      compute = input?.action === 'resume';
    }
  }
  const storage = ['POST', 'PUT'].includes(method)
    && (/^\/api\/projects(?:\/[^/]+)?$/.test(path) || /^\/api\/cde\/workspaces(?:\/|$)/.test(path))
    && !/\/jobs\/[^/]+\/cancel$/.test(path);
  let storageBytes = 0;
  if (storage) {
    const bytes = await boundedRequestBytes(request, config.maxStorageRequestBytes);
    if (bytes === null) return {rejected: response(413, 'PUBLIC_REQUEST_TOO_LARGE', '公开云保存单次请求最多 2 MiB；本地项目仍可使用。', {maxRequestBytes: config.maxStorageRequestBytes})};
    storageBytes = Math.max(config.minimumStorageChargeBytes, bytes.byteLength);
  }
  return {compute: compute ? 1 : 0, storageBytes};
}
async function hashesFor(request, identity, secret) {
  const ip = request.headers.get('cf-connecting-ip')?.trim();
  if (!ip || ip.length > 64 || !/^[0-9a-fA-F:.]+$/.test(ip)) throw new Error('trusted_ip_missing');
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), {name: 'HMAC', hash: 'SHA-256'}, false, ['sign']);
  const hash = async value => [...new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode('tensorarchitect-public-budget:v1\n' + value)))].map(b => b.toString(16).padStart(2, '0')).join('');
  const [visitor, ipHash] = await Promise.all([hash('visitor:' + identity), hash('ip:' + ip.toLowerCase())]);
  return {visitor, ip: ipHash};
}
function countersFor(costs, config, day, hashes) {
  const counters = [];
  const add = (period, bucket, amount, limit, label) => counters.push({period, bucket, amount, limit, label});
  if (costs.compute) {
    add(day, 'compute:global', 1, config.dailyGlobal, 'computeGlobalDaily');
    add(day, 'compute:visitor:' + hashes.visitor, 1, config.dailyVisitor, 'computeVisitorDaily');
    add(day, 'compute:ip:' + hashes.ip, 1, config.dailyIP, 'computeIPDaily');
  }
  if (costs.storageBytes) {
    add(day, 'storage:global', costs.storageBytes, config.dailyGlobalStorageBytes, 'storageGlobalDailyBytes');
    add(day, 'storage:visitor:' + hashes.visitor, costs.storageBytes, config.dailyVisitorStorageBytes, 'storageVisitorDailyBytes');
    add(day, 'storage:ip:' + hashes.ip, costs.storageBytes, config.dailyIPStorageBytes, 'storageIPDailyBytes');
    add('all', 'storage:global', costs.storageBytes, config.totalStorageBytes, 'storageTotalBytes');
  }
  return counters;
}
async function reserveCounters(db, counters, {day, timestamp, id}) {
  // The first INSERT is a transaction-local admission record. All counter writes
  // depend on that exact random record; an over-limit admission inserts nothing.
  const condition = counters.map(() => 'COALESCE((SELECT amount FROM public_visitor_budget_usage WHERE period = ? AND bucket = ?), 0) <= ?').join(' AND ');
  const statements = [db.prepare('INSERT INTO public_visitor_budget_reservations (id, day, created_at) SELECT ?, ?, ? WHERE ' + condition)
    .bind(id, day, timestamp, ...counters.flatMap(c => [c.period, c.bucket, c.limit - c.amount]))];
  for (const counter of counters) statements.push(db.prepare('INSERT INTO public_visitor_budget_usage (period, bucket, amount, updated_at) SELECT ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM public_visitor_budget_reservations WHERE id = ?) ON CONFLICT(period, bucket) DO UPDATE SET amount = amount + excluded.amount, updated_at = excluded.updated_at')
    .bind(counter.period, counter.bucket, counter.amount, timestamp, id));
  statements.push(db.prepare('SELECT id FROM public_visitor_budget_reservations WHERE id = ?').bind(id));
  for (const counter of counters) statements.push(db.prepare('SELECT COALESCE((SELECT amount FROM public_visitor_budget_usage WHERE period = ? AND bucket = ?), 0) AS amount').bind(counter.period, counter.bucket));
  const results = await db.batch(statements), admission = results[counters.length + 1]?.results?.[0];
  if (!Array.isArray(results) || results.some(result => result?.success === false)) throw new Error('budget_transaction_failed');
  const remaining = Object.fromEntries(counters.map((counter, i) => {
    const amount = results[counters.length + 2 + i]?.results?.[0]?.amount;
    if (!Number.isSafeInteger(amount) || amount < 0) throw new Error('budget_counter_unavailable');
    return [counter.label, Math.max(0, counter.limit - amount)];
  }));
  return {admitted: admission?.id === id, remaining};
}

/** Returns an error Response or null. Call only after trusted identity injection.
 * GET/HEAD, downloads and private identities never touch the quota database.
 */
export async function enforcePublicVisitorBudget(request, env = {}, {now = () => new Date(), uuid = () => crypto.randomUUID()} = {}) {
  const identity = request.headers.get('oai-authenticated-user-id');
  if (!identity?.startsWith('public-visitor:') || ['GET', 'HEAD', 'OPTIONS'].includes(request.method.toUpperCase())) return null;
  if (!isPublicVisitorIdentity(identity)) return response(401, 'PUBLIC_IDENTITY_REQUIRED', '访客身份无效，请刷新页面后重试。');
  try {
    const config = publicVisitorBudgetConfiguration(env), costs = await requestCosts(request, config);
    if (costs.rejected) return costs.rejected;
    if (!costs.compute && !costs.storageBytes) return null;
    const secretBytes = typeof env.PUBLIC_SESSION_SECRET === 'string' ? encoder.encode(env.PUBLIC_SESSION_SECRET).byteLength : 0;
    if (!env.DB?.prepare || !env.DB?.batch || secretBytes < 32 || secretBytes > 512) throw new Error('budget_unconfigured');
    const instant = new Date(now());
    if (!Number.isFinite(instant.getTime())) throw new Error('invalid_time');
    const timestamp = instant.toISOString(), day = timestamp.slice(0, 10), resetAt = new Date(Date.parse(day + 'T00:00:00.000Z') + 86400000).toISOString();
    const hashes = await hashesFor(request, identity, env.PUBLIC_SESSION_SECRET), counters = countersFor(costs, config, day, hashes);
    const result = await reserveCounters(env.DB, counters, {day, timestamp, id: uuid()});
    if (result.admitted) return null;
    const exhaustedStorage = counters.some(c => c.label.startsWith('storage') && result.remaining[c.label] < c.amount);
    const lifetimeExhausted = costs.storageBytes > 0 && result.remaining.storageTotalBytes < costs.storageBytes;
    return response(429, exhaustedStorage ? 'PUBLIC_STORAGE_LIMIT' : 'PUBLIC_COMPUTE_LIMIT', exhaustedStorage
      ? lifetimeExhausted ? '公开云保存累计容量已达到上限，需要管理员调整容量；现有云项目、本地编辑与文件导出可继续使用。' : '今日公开云保存额度已达到上限；现有云项目仍可读取，本地编辑与文件导出可继续使用。'
      : '今日公开设计计算额度已用完；已有任务、模型与成果仍可查看和下载。',
    {remaining: result.remaining, resetAt: lifetimeExhausted ? null : resetAt, storageChargeBytes: costs.storageBytes, limits: config}, lifetimeExhausted ? {} : {'retry-after': String(Math.max(1, Math.ceil((Date.parse(resetAt) - instant.getTime()) / 1000)))});
  } catch {
    return response(503, 'PUBLIC_BUDGET_UNAVAILABLE', '公开使用额度暂时无法确认；本次计算或云保存尚未启动，请稍后再试。');
  }
}
