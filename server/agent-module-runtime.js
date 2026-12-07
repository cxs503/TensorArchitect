/** Execute generated modules in a separate runtime, never in the application isolate.
 * The caller must independently validate returned geometry and task requirements.
 * Sources are immutable inputs; runtime receipts describe actual execution only.
 */
export const AGENT_MODULE_RUNTIME_VERSION = '1.0.0';
export const AGENT_MODULE_COMPATIBILITY_DATE = '2026-12-01';
export const AGENT_MODULE_LIMITS = Object.freeze({
  sourceBytes: 128 * 1024, dependencyCount: 6, dependencyBytes: 128 * 1024,
  combinedSourceBytes: 512 * 1024, inputBytes: 1024 * 1024,
  outputBytes: 1500000, cpuMs: 1000, timeoutMs: 5000,
});
const encoder = new TextEncoder();
const HASH = /^[a-f0-9]{64}$/;
const DEPENDENCY_PATH = /^deps\/[a-z0-9][a-z0-9._-]{0,100}\.js$/;

export class AgentModuleError extends Error {
  constructor(code, message, status = 422, execution = null) {
    super(message); this.name = 'AgentModuleError'; this.code = code; this.status = status;
    if (execution) this.execution = execution;
  }
}
export async function agentModuleSHA256(value) {
  const bytes = typeof value === 'string' ? encoder.encode(value) : value;
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(v => v.toString(16).padStart(2, '0')).join('');
}
function plain(value) { return value && typeof value === 'object' && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value)); }
function canonical(value, depth = 0) {
  if (depth > 40) throw new AgentModuleError('module_json_depth', '模块输入或输出嵌套过深。');
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number' && Number.isFinite(value)) return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(v => canonical(v, depth + 1)).join(',') + ']';
  if (plain(value)) {
    const entries = Object.keys(value).sort().map(key => {
      if (['__proto__', 'prototype', 'constructor'].includes(key)) throw new AgentModuleError('module_json_key', '模块输入或输出包含保留字段。');
      return JSON.stringify(key) + ':' + canonical(value[key], depth + 1);
    });
    return '{' + entries.join(',') + '}';
  }
  throw new AgentModuleError('module_json_invalid', '模块输入和输出必须是有限数值的纯 JSON。');
}
function boundedInteger(value, fallback, minimum, maximum, label) {
  const n = value === undefined ? fallback : value;
  if (!Number.isSafeInteger(n) || n < minimum || n > maximum) throw new AgentModuleError('module_limit_invalid', label + ' 超出允许范围。');
  return n;
}
function sourceText(source, maximum, label) {
  if (typeof source !== 'string' || !source.trim() || encoder.encode(source).byteLength > maximum) throw new AgentModuleError('module_source_invalid', label + ' 必须是有界的 JavaScript ES module 源码。');
  return source;
}
async function checkedSource(item, maximum, label) {
  if (!plain(item)) throw new AgentModuleError('module_source_invalid', label + ' 格式无效。');
  const source = sourceText(item.source, maximum, label), codeHash = await agentModuleSHA256(source);
  if (item.codeHash !== undefined && (!HASH.test(item.codeHash) || item.codeHash !== codeHash)) throw new AgentModuleError('module_hash_mismatch', label + ' 源码与保存的 SHA-256 不一致。', 409);
  return {source, codeHash};
}

/** Only application-owned code and approved dependency sources are mounted.
 * The generated module receives a JSON input, no environment or platform bindings.
 */
function runnerSource(maxOutputBytes) {
  return `import * as generated from ${JSON.stringify('./module.js')};
export default {
  async fetch(request) {
    try {
      const input = await request.json();
      const run = typeof generated.default === 'function' ? generated.default : generated.run;
      if (typeof run !== 'function') return Response.json({error:{code:'module_entrypoint',message:'模块必须导出 default function(input) 或 run(input)。'}},{status:422});
      const output = await run(input);
      if (!output || typeof output !== 'object' || Array.isArray(output)) return Response.json({error:{code:'module_output_invalid',message:'模块必须返回一个 JSON 对象。'}},{status:422});
      const serialized = JSON.stringify({output}, (_key, value) => {
        if (typeof value === 'number' && !Number.isFinite(value)) throw new Error('模块输出包含非有限数值。');
        if (['undefined','function','symbol','bigint'].includes(typeof value)) throw new Error('模块输出包含非 JSON 值。');
        return value;
      });
      if (new TextEncoder().encode(serialized).byteLength > ${maxOutputBytes}) return Response.json({error:{code:'module_output_large',message:'生成的模块输出超过大小限制。'}},{status:413});
      return new Response(serialized,{headers:{'content-type':'application/json'}});
    } catch (error) {
      return Response.json({error:{code:'module_execution_failed',message:String(error?.message || '模块执行失败。').slice(0,1200)}},{status:422});
    }
  }
};\n`;
}

export function agentModuleRuntimeConfiguration(env = {}) {
  const loader = env.AGENT_MODULE_LOADER;
  return {configured: !!(loader && (typeof loader.load === 'function' || typeof loader.get === 'function')),
    runtime: 'cloudflare-dynamic-worker', version: AGENT_MODULE_RUNTIME_VERSION,
    network: 'denied', environment: 'empty', dependencies: 'explicit-source-only',
    limits: {...AGENT_MODULE_LIMITS}};
}

/** Shared by production and the explicit workerd test/development adapter.
 * No JavaScript is executed while preparing this description.
 */
export async function prepareAgentModuleExecution(module, {input = {}, timeoutMs, cpuMs, maxOutputBytes} = {}) {
  const root = await checkedSource(module, AGENT_MODULE_LIMITS.sourceBytes, '主模块');
  const dependencies = module.dependencies ?? [];
  if (!Array.isArray(dependencies) || dependencies.length > AGENT_MODULE_LIMITS.dependencyCount) throw new AgentModuleError('module_dependencies_invalid', '模块最多可以组合六个显式依赖。');
  const seen = new Set(), checked = [];
  let sourceBytes = encoder.encode(root.source).byteLength;
  for (const dependency of dependencies) {
    const specifier = dependency?.specifier;
    if (typeof specifier !== 'string' || !DEPENDENCY_PATH.test(specifier) || specifier.includes('..') || seen.has(specifier)) throw new AgentModuleError('module_dependency_path', '依赖必须使用唯一的 deps/name.js 路径。');
    seen.add(specifier);
    const entry = await checkedSource(dependency, AGENT_MODULE_LIMITS.dependencyBytes, '依赖 ' + specifier);
    checked.push({specifier, ...entry}); sourceBytes += encoder.encode(entry.source).byteLength;
  }
  if (sourceBytes > AGENT_MODULE_LIMITS.combinedSourceBytes) throw new AgentModuleError('module_source_large', '主模块和依赖源码总大小超限。', 413);
  checked.sort((a, b) => a.specifier.localeCompare(b.specifier));
  const limits = {
    timeoutMs: boundedInteger(timeoutMs, AGENT_MODULE_LIMITS.timeoutMs, 100, 15000, '模块执行时限'),
    cpuMs: boundedInteger(cpuMs, AGENT_MODULE_LIMITS.cpuMs, 10, 2000, '模块 CPU 限额'),
    maxOutputBytes: boundedInteger(maxOutputBytes, AGENT_MODULE_LIMITS.outputBytes, 256, AGENT_MODULE_LIMITS.outputBytes, '模块输出限额'),
  };
  const serializedInput = canonical(input);
  if (encoder.encode(serializedInput).byteLength > AGENT_MODULE_LIMITS.inputBytes) throw new AgentModuleError('module_input_large', '模块输入超过 1 MiB。', 413);
  const inputHash = await agentModuleSHA256(serializedInput);
  const dependencyRecords = checked.map(({specifier, codeHash}) => ({specifier, codeHash}));
  const dependencyHash = await agentModuleSHA256(canonical(dependencyRecords));
  const wrapper = runnerSource(limits.maxOutputBytes), wrapperHash = await agentModuleSHA256(wrapper);
  const executionFingerprint = await agentModuleSHA256(canonical({version: AGENT_MODULE_RUNTIME_VERSION,
    compatibilityDate: AGENT_MODULE_COMPATIBILITY_DATE, codeHash: root.codeHash, dependencyHash, wrapperHash,
    inputHash, limits, globalOutbound: null, environment: 'empty'}));
  return {serializedInput, limits,
    workerCode: {compatibilityDate: AGENT_MODULE_COMPATIBILITY_DATE, mainModule: 'runner.js',
      modules: {'runner.js': wrapper, 'module.js': root.source, ...Object.fromEntries(checked.map(d => [d.specifier, d.source]))},
      globalOutbound: null, env: {}, limits: {cpuMs: limits.cpuMs, subRequests: 0}},
    receipt: {version: AGENT_MODULE_RUNTIME_VERSION, codeHash: root.codeHash, inputHash,
      dependencyHash, dependencies: dependencyRecords, wrapperHash, executionFingerprint,
      compatibilityDate: AGENT_MODULE_COMPATIBILITY_DATE, limits, network: 'denied', environment: 'empty'}};
}

async function readBoundedResponse(response, maximum) {
  if (!(response instanceof Response)) throw new AgentModuleError('module_runtime_response', '执行器没有返回有效响应。', 502);
  if (Number(response.headers.get('content-length')) > maximum) { await response.body?.cancel(); throw new AgentModuleError('module_output_large', '模块输出超过大小限制。', 413); }
  if (!response.body) throw new AgentModuleError('module_output_empty', '模块执行器返回空响应。', 502);
  const reader = response.body.getReader(), chunks = []; let bytes = 0;
  try {
    for (;;) {
      const {done, value} = await reader.read(); if (done) break;
      bytes += value.byteLength;
      if (bytes > maximum) { await reader.cancel(); throw new AgentModuleError('module_output_large', '模块输出超过大小限制。', 413); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const buffer = new Uint8Array(bytes); let offset = 0;
  for (const chunk of chunks) { buffer.set(chunk, offset); offset += chunk.byteLength; }
  let data;
  try { data = JSON.parse(new TextDecoder().decode(buffer)); }
  catch { throw new AgentModuleError('module_output_json', '模块执行器返回了无效 JSON。', 502); }
  if (!response.ok) throw new AgentModuleError(typeof data?.error?.code === 'string' ? data.error.code.slice(0,80) : 'module_execution_failed', String(data?.error?.message || '模块执行失败。').slice(0,1200), response.status);
  if (!plain(data) || !plain(data.output)) throw new AgentModuleError('module_output_invalid', '模块必须返回一个 JSON 对象。');
  // Validate even when the child replaced its own JSON/Response globals.
  canonical(data.output);
  return data.output;
}

/** localExecutor is an explicit server-side adapter, never chosen from user input.
 * No fallback evaluates source in the parent process or fabricates a result.
 */
export async function executeAgentModule(module, {input = {}, env = {}, timeoutMs, cpuMs, maxOutputBytes, localExecutor, signal} = {}) {
  const prepared = await prepareAgentModuleExecution(module, {input, timeoutMs, cpuMs, maxOutputBytes});
  const configured = agentModuleRuntimeConfiguration(env), useLocal = typeof localExecutor === 'function';
  if (!configured.configured && !useLocal) throw new AgentModuleError('module_runtime_unconfigured', '现场模块执行器尚未连接，源码已保留但未执行。', 503);
  const runtime = configured.configured ? configured.runtime : 'workerd-local';
  const startedAt = new Date().toISOString(), start = Date.now(), controller = new AbortController();
  const receipt = {...prepared.receipt, runtime, startedAt, executed: false};
  const abort = () => controller.abort(signal?.reason);
  if (signal?.aborted) throw new AgentModuleError('module_cancelled', '模块执行已取消。', 499, receipt);
  signal?.addEventListener('abort', abort, {once:true});
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, prepared.limits.timeoutMs);
  const cancellation = new Promise((_, reject) => controller.signal.addEventListener('abort', () => reject(new AgentModuleError(timedOut ? 'module_timeout' : 'module_cancelled', timedOut ? '模块执行超时，未采用输出。' : '模块执行已取消。', timedOut ? 504 : 499)), {once:true}));
  try {
    const output = await Promise.race([(async () => {
      const request = new Request('https://module.internal/run', {method:'POST', headers:{'content-type':'application/json'}, body:prepared.serializedInput, signal:controller.signal});
      let response;
      if (configured.configured) {
        const loader = env.AGENT_MODULE_LOADER;
        // A new isolate prevents one input from modifying a later run's global state.
        const worker = typeof loader.load === 'function' ? loader.load(prepared.workerCode) : loader.get('agent-module:' + prepared.receipt.executionFingerprint + ':' + crypto.randomUUID(), () => prepared.workerCode);
        const entrypoint = worker.getEntrypoint(null, {limits:prepared.workerCode.limits});
        response = await entrypoint.fetch(request);
      } else response = await localExecutor(prepared, {request, signal:controller.signal});
      return readBoundedResponse(response, prepared.limits.maxOutputBytes);
    })(), cancellation]);
    const outputHash = await agentModuleSHA256(canonical(output));
    return {output, execution:{...receipt, outputHash, executed:true, completedAt:new Date().toISOString(), elapsedMs:Math.max(0,Date.now()-start),
      validation:'execution-only; caller must validate outputs and task requirements'}};
  } catch (error) {
    const failure = {...receipt, completedAt:new Date().toISOString(), elapsedMs:Math.max(0,Date.now()-start), executed:false};
    if (error instanceof AgentModuleError) { error.execution ||= failure; throw error; }
    const message = String(error?.message || '模块隔离执行失败。').slice(0,1200);
    throw new AgentModuleError('module_runtime_failed', message, 422, failure);
  } finally { clearTimeout(timer); signal?.removeEventListener('abort',abort); }
}
