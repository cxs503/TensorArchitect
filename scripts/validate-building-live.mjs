/** Explicit live building-agent verification. Never called by an offline build or CI.
 * Credentials arrive through hidden stdin or process environment and are never saved.
 */
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
  createBuildingProject, normalizeBuildingProject, analyzeBuildingProject,
  generateBuildingLayout, applyBuildingAlternative, buildingProjectKey,
  saveBuildingVersion,
  BUILDING_PROJECT_VERSION,
} from '../dist/core/building-project.js';
import {analyzeBuildingDesignQuality} from '../dist/core/building-quality.js';
import {createProjectForType, evaluateTypeRequirements} from '../dist/core/building-types.js';
import { serializeBuildingProject, parseBuildingProject } from '../dist/core/building-io.js';

const root = path.resolve(import.meta.dirname, '..');
const digest = value => createHash('sha256').update(value).digest('hex');
const jsonDigest = value => digest(JSON.stringify(value));
if (process.argv.includes('--help')) {
  console.log('Usage: node scripts/validate-building-live.mjs --stdin');
  console.log('Hidden JSON: {url, token, transport:"site"|"gateway", outputDirectory?, brief?, profile?, expectedSourceRevision?}');
  console.log('Site mode checks deployed source hashes before spending a model request. No model is called by --help.');
  process.exit(0);
}

async function inputConfig() {
  if (!process.argv.includes('--stdin')) return {
    url: process.env.DESIGN_GATEWAY_URL,
    token: process.env.DESIGN_GATEWAY_TOKEN,
    transport: process.env.DESIGN_VALIDATION_TRANSPORT || 'gateway',
  };
  if (process.stdin.isTTY) process.stdin.setRawMode(true);
  process.stdout.write('Ready for building live validation JSON on stdin (input is hidden).\n');
  return await new Promise((resolve, reject) => {
    let data = '';
    const cleanup = () => {
      if (process.stdin.isTTY) process.stdin.setRawMode(false);
      process.stdin.off('data', receive); process.stdin.off('end', ended); process.stdin.pause();
    };
    const ended = () => { cleanup(); reject(new Error('Validation input ended before a complete JSON line.')); };
    const receive = chunk => {
      data += chunk.toString('utf8');
      if (data.includes('\u0003') || data.includes('\u0004') || data.length > 12000) {
        cleanup(); reject(new Error('Validation input cancelled or too large.')); return;
      }
      if (data.includes('\n') || data.includes('\r')) {
        cleanup();
        try { resolve(JSON.parse(data.trim())); } catch { reject(new Error('Invalid validation JSON.')); }
      }
    };
    process.stdin.on('data', receive); process.stdin.once('end', ended); process.stdin.resume();
  });
}

const config = await inputConfig();
const endpoint = new URL(config.url);
if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.search || endpoint.hash || !['', '/'].includes(endpoint.pathname)) throw new Error('Use an HTTPS origin without embedded credentials, path or query.');
if (typeof config.token !== 'string' || config.token.length < 32) throw new Error('A service or private Site credential is required.');
if (!['site', 'gateway', undefined].includes(config.transport)) throw new Error('Transport must be site or gateway.');
const transport = config.transport || 'gateway';
const out = path.resolve(config.outputDirectory || path.join(root, 'artifacts/live-building'));
fs.mkdirSync(out, { recursive: true });
const startedAt = new Date().toISOString();
const headers = transport === 'site'
  ? { 'OAI-Sites-Authorization': 'Bearer ' + config.token, Origin: endpoint.origin }
  : { authorization: 'Bearer ' + config.token };

function publicJSON(value) {
  const text = JSON.stringify(value, null, 2) + '\n';
  if (text.includes(config.token)) throw new Error('Refusing to save or print credential-containing evidence.');
  return text;
}
const jsonFile = (name, value) => fs.writeFileSync(path.join(out, name), publicJSON(value));
const log = value => { publicJSON(value); process.stdout.write(JSON.stringify(value) + '\n'); };

async function call(route, body) {
  const response = await fetch(endpoint.origin + route, {
    method: body === undefined ? 'GET' : 'POST', redirect: 'error',
    signal: AbortSignal.timeout(155000),
    headers: { ...headers, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const parts = []; let bytes = 0;
  if (!response.body) throw new Error('Live response has no body.');
  const reader = response.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read(); if (done) break;
      bytes += value.length;
      if (bytes > 2 * 1024 * 1024) { await reader.cancel(); throw new Error('Live response exceeded 2 MiB validation limit.'); }
      parts.push(value);
    }
  } finally { reader.releaseLock(); }
  const text = Buffer.concat(parts).toString('utf8');
  if (text.includes(config.token)) throw new Error('Live response unexpectedly contained the supplied credential.');
  let value;
  try { value = JSON.parse(text); }
  catch {
    jsonFile('last-error.json', { route, status: response.status, contentType: response.headers.get('content-type'), responseBytes: bytes, at: new Date().toISOString(), code: 'non_json_response' });
    throw new Error(`Live ${route} returned HTTP ${response.status} without valid JSON.`);
  }
  if (!response.ok) {
    jsonFile('last-error.json', { route, status: response.status, value, responseBytes: bytes, at: new Date().toISOString() });
    throw new Error(`Live ${route} failed: HTTP ${response.status} ${value.error?.code || ''} ${value.error?.message || ''}`);
  }
  return { value, responseBytes: bytes, status: response.status };
}

const sources = [
  'dist/core/building-project.js', 'dist/core/building-io.js', 'dist/core/building-types.js',
  'dist/core/building-area-policy.js', 'dist/core/building-spatial-solver.js', 'dist/core/building-stairs.js', 'dist/core/building-quality.js',
  'server/building-service.js', 'server/model-client.js',
  'server/gateway-worker.js', 'server/site-worker.js',
  'scripts/validate-building-live.mjs',
];
const sourceHashes = Object.fromEntries(sources.map(name => [name, digest(fs.readFileSync(path.join(root, name)))]));
const connectionResponse = await call('/api/building/status');
const connection = connectionResponse.value;
assert.equal(connection.configured, true, 'Building model service must report a configured provider.');
assert.equal(connection.capabilities?.projectPlanning, true, 'This endpoint must expose the building planning service.');
assert.equal(connection.kernelVersion,BUILDING_PROJECT_VERSION,'The live planner must run the same kernel version.');
if(config.expectedSourceRevision)assert.equal(connection.deployment?.sourceRevision,config.expectedSourceRevision,'The gateway must use the intended source revision.');
log({ stage: 'connected', provider: connection.provider, requestedModel: connection.model, transport });
let deployedBuild = null;
if (transport === 'site') {
  const { value: build } = await call('/build-info.json');
  for (const name of sources.filter(name=>!name.startsWith('scripts/'))) {
    assert.equal(build.sourceHashes?.[name], sourceHashes[name], 'Deployed source differs from local verification code: ' + name);
  }
  if (config.expectedSourceRevision) assert.equal(build.sourceRevision, config.expectedSourceRevision, 'Unexpected deployed source revision.');
  deployedBuild = { version: build.version, sourceRevision: build.sourceRevision, sourceContentSHA256:build.sourceContentSHA256, sourceDirty: build.sourceDirty, generatedAt: build.generatedAt };
  log({ stage: 'source-verified', ...deployedBuild });
}

const project = config.profile?createProjectForType(config.profile):createBuildingProject();
const brief = config.brief || '根据空间任务书生成三套完整平面设计，分别探索中央水平走道、纵向走道和沿边单侧走道。保留场地、建筑外轮廓、楼层、原始房间目标面积与数量、类型任务书和用户控制阈值；调整走道净宽、需求排序和房间形状偏好。多余面积必须列为共享或备用空间。外观安静、现代、温润。说明空间组织与构图取舍，不编造具体面积、长宽比或性能结论。受限楼梯几何由执行器生成，规范、栏杆、结构、机电和构造均保留待专业核验。';
assert.equal(typeof brief, 'string'); assert.ok(brief.trim() && brief.length <= 6000);
const input = { project, brief };
jsonFile('request.json', input);
const generatedResponse = await call('/api/building/generate', input);
const generated = generatedResponse.value;
jsonFile('generation.json', generated);
assert.ok(generated.run && generated.run.role === 'building-planner', 'A real building-planner run record is required.');
assert.equal(generated.run.provider, connection.provider);
assert.equal(generated.run.requestedModel, connection.model);
assert.match(generated.run.inputHash, /^[a-f0-9]{64}$/);
assert.match(generated.run.outputHash, /^[a-f0-9]{64}$/);
assert.ok([1, 2].includes(generated.run.attempts));
assert.equal(generated.run.repairs, generated.run.attempts - 1);
assert.equal(generated.run.baseKey, buildingProjectKey(project));
assert.equal(generated.alternatives.length, 3);
assert.equal(new Set(generated.alternatives.map(a => a.id)).size, 3);
assert.equal(generated.kernelVersion,BUILDING_PROJECT_VERSION);assert.equal(generated.run.kernelVersion,BUILDING_PROJECT_VERSION);
const verifiedOutputHash = jsonDigest({ summary: generated.summary, kernelVersion:generated.kernelVersion, alternatives: generated.alternatives });
assert.equal(verifiedOutputHash, generated.run.outputHash, 'Recorded output hash must match the actual returned candidates.');
log({ stage: 'generated', run: generated.run.id, model: generated.run.model, names: generated.alternatives.map(a => a.name), repairs: generated.run.repairs, usage: generated.run.usage, responseBytes: generatedResponse.responseBytes });

const geometries = new Set(), adopted = [], candidates = [];
// The service transports planning candidates without collaboration/history arrays.
// Reproduce that bounded snapshot, then separately prove adoption retains the
// authoritative editor records, including type-specific professional review tasks.
const planningProject = normalizeBuildingProject({...project, versions: [], designRuns: [], issues: []});
for (const alternative of generated.alternatives) {
  assert.equal(alternative.source, 'model-generated');
  assert.equal(alternative.baseKey, buildingProjectKey(project));
  const candidate = normalizeBuildingProject(alternative.project);
  const independentlyExecuted = generateBuildingLayout(planningProject, alternative.parameters);
  independentlyExecuted.appearance = candidate.appearance;
  assert.deepEqual(candidate, normalizeBuildingProject(independentlyExecuted), 'Returned geometry must reproduce from the actual model parameters.');
  const analysis = analyzeBuildingProject(candidate);
  assert.deepEqual(analysis, alternative.analysis, 'Server quantities and checks must reproduce locally.');
  assert.equal(analysis.summary.geometryValid, true);
  assert.equal(analysis.summary.engineeringApproved, false);
  assert.equal(analysis.summary.stairGeometryReady,true);
  assert.equal(analysis.summary.errorCount,0,'Live acceptance sample must meet its declared project controls.');
  const designQuality=analyzeBuildingDesignQuality(candidate);
  assert.deepEqual(designQuality,alternative.designQuality,'Target-fit results must reproduce locally.');
  assert.equal(designQuality.status,'pass');assert.equal(designQuality.engineeringApproved,false);
  assert.equal(analysis.spaces.every(s => s.connected), true);
  for (const name of ['site', 'buildings', 'levels', 'program', 'constraints', 'brief', 'designProfile']) assert.deepEqual(candidate[name], project[name], 'Model changed authoritative controls: ' + name);
  const applied = applyBuildingAlternative(project, alternative);
  assert.deepEqual(applied.spaces, candidate.spaces); assert.deepEqual(applied.walls, candidate.walls); assert.deepEqual(applied.openings, candidate.openings);
  for (const name of ['issues', 'versions', 'designRuns']) assert.deepEqual(applied[name], project[name], 'Adoption changed authoritative editor records: ' + name);
  const geometryHash = jsonDigest([candidate.spaces, candidate.walls, candidate.openings]); geometries.add(geometryHash);
  const serialized = serializeBuildingProject(applied);
  assert.deepEqual(parseBuildingProject(serialized), applied, 'Adopted project must survive file roundtrip.');
  adopted.push(applied);
  candidates.push({ id: alternative.id, name: alternative.name, parameters: alternative.parameters, geometryHash, summary: analysis.summary,
    designQuality,typeRequirements: project.designProfile ? evaluateTypeRequirements(project.designProfile, applied) : null,
    checks: { parametersReexecuted: true, analysisRecomputed: true, adoptionValidated: true, projectRoundtrip: true, controlsUnchanged: true, editorRecordsRetained: true, allSpacesConnected: true }, projectSHA256: digest(serialized) });
}
assert.equal(geometries.size, 3, 'Three actual geometries are required.');
log({ stage: 'recomputed-and-adopted', candidates: candidates.map(c => ({ id: c.id, name: c.name, geometryValid: c.summary.geometryValid, spaceCount: c.summary.spaceCount, netSpaceArea: c.summary.netSpaceArea, requirementErrors: c.summary.errorCount, professionalPending: c.summary.pendingCount })) });

const example = cloneProject(adopted[0]);
example.name = '建筑 Agent · 真实模型三方案验证项目';
example.designRuns = [{ id: generated.run.id, brief, source: 'model-generated', run: generated.run, alternativeIds: generated.alternatives.map(a => a.id), createdAt: generated.run.completedAt }];
example.versions = [];
for (let i = 0; i < adopted.length; i++) {
  const candidate = cloneProject(adopted[i]); candidate.versions = example.versions;
  example.versions = saveBuildingVersion(candidate, generated.alternatives[i].name).versions;
}
const serializedExample = serializeBuildingProject(example);
assert.deepEqual(parseBuildingProject(serializedExample), example);
if (serializedExample.includes(config.token)) throw new Error('Refusing a credential-containing project.');
const exampleName = 'building-agent-example.tensorarchitect-building.json';
fs.writeFileSync(path.join(out, exampleName), serializedExample);
const git = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' });
const evidence = {
  schemaVersion: 1, status: 'passed', kind: 'real-building-model-validation', isRealProject: false,
  version:BUILDING_PROJECT_VERSION,sourceRevision:deployedBuild?.sourceRevision??connection.deployment?.sourceRevision??null,sourceContentSHA256:deployedBuild?.sourceContentSHA256??null,
  transport: transport === 'site' ? 'private-site-same-origin-api' : 'direct-model-gateway', origin: endpoint.origin,
  startedAt, completedAt: new Date().toISOString(), provider: connection.provider,
  requestedModel: connection.model, actualModel: generated.run.model, run: generated.run,
  deployedBuild, deployedGateway:connection.deployment, kernelVersion:connection.kernelVersion, localGitCommit: git.status === 0 ? git.stdout.trim() : null, sourceHashes,
  typeProfile: project.designProfile ?? null,
  requestSHA256: jsonDigest(input), verifiedOutputSHA256: verifiedOutputHash, modelInputHashStatus: 'server-reported',
  checks: { actualProviderRequests: true, alternatives: 3, distinctGeometries: 3, parameterReexecutions: 3, deterministicAnalyses: 3, adoptionChecks: 3, projectRoundtrips: 3, controlsUnchanged: true, editorRecordsRetained: true, outputHashVerified: true, exampleRestorableVersions: example.versions.length, engineeringApproved: false },
  candidates, project: { path: exampleName, sha256: digest(serializedExample), bytes: Buffer.byteLength(serializedExample) },
  responseBytes: generatedResponse.responseBytes,
  limitations: [
    'Synthetic dimensional verification project, not a surveyed client building or engineering approval.',
    'This sample passes the declared software target-area and project-control checks; its professional reviews remain pending.',
    'The server reports the model-context input hash; the verifier separately hashes the exact HTTP input and verifies the actual output hash.',
    'This record validates an executed model sample, not a guarantee of every future generation or aesthetic quality.',
    'Restricted stair flights, landings and slab openings are geometric models; railings, structure, fire safety, MEP, accessibility and construction details remain unverified.',
  ],
};
jsonFile('validation.json', evidence);
log({ stage: 'complete', status: evidence.status, outputDirectory: out, alternatives: 3, runId: generated.run.id, actualModel: generated.run.model, usage: generated.run.usage, outputHashVerified: true, projectSHA256: evidence.project.sha256 });

function cloneProject(value) { return structuredClone(value); }
