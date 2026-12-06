/** Explicit opt-in live provider check; never part of an offline test/build. */
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { DEFAULT_SCENE, sceneKey } from '../dist/core/facade-scene.js';
import { DEFAULT_APPEARANCE, applyDesignAlternative, validateDesignProposal, compositionMetrics } from '../dist/core/design-agent.js';
import { evaluateScene } from '../dist/core/facade-solver.js';
import { createFacadeProject, serializeFacadeProject } from '../dist/core/facade-io.js';

const root = path.resolve(import.meta.dirname, '..');
async function inputConfig() {
  if (!process.argv.includes('--stdin')) return { url: process.env.DESIGN_GATEWAY_URL, token: process.env.DESIGN_GATEWAY_TOKEN, mode: process.env.DESIGN_VALIDATION_MODE || 'concept' };
  if (process.stdin.isTTY) process.stdin.setRawMode(true);
  process.stdout.write('Ready for live validation JSON on stdin (input is hidden).\n');
  return await new Promise((resolve, reject) => {
    let data = '';
    const receive = chunk => {
      data += chunk.toString('utf8');
      if (data.includes('\u0003') || data.length > 4096) { cleanup(); reject(new Error('Validation input cancelled')); return; }
      if (data.includes('\n') || data.includes('\r')) {
        cleanup(); try { resolve(JSON.parse(data.trim())); } catch { reject(new Error('Invalid validation configuration')); }
      }
    };
    const cleanup = () => { if (process.stdin.isTTY) process.stdin.setRawMode(false); process.stdin.off('data', receive); process.stdin.pause(); };
    process.stdin.on('data', receive); process.stdin.resume();
  });
}
const config = await inputConfig();
const endpoint = new URL(config.url);
if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.search || endpoint.hash || !['', '/'].includes(endpoint.pathname)) throw new Error('Use a gateway HTTPS origin.');
if (typeof config.token !== 'string' || config.token.length < 32) throw new Error('A service secret is required.');
const out = path.resolve(config.outputDirectory || path.join(root, 'artifacts/live-design'));
fs.mkdirSync(out, { recursive: true });
const startedAt = new Date().toISOString();
const jsonFile = (name, value) => fs.writeFileSync(path.join(out, name), JSON.stringify(value, null, 2) + '\n');
const authentication = config.transport === 'site'
  ? { 'OAI-Sites-Authorization': 'Bearer ' + config.token, Origin: endpoint.origin }
  : { authorization: 'Bearer ' + config.token };
async function call(route, body) {
  const response = await fetch(endpoint.origin + '/api/design/' + route, {
    method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(155000),
    headers: { ...authentication, ...(body ? { 'content-type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const value = await response.json();
  if (!response.ok) { jsonFile('last-error.json', { route, status: response.status, value, at: new Date().toISOString() }); throw new Error(`Live ${route} failed: ${response.status} ${value.error?.code || ''} ${value.error?.message || ''}`); }
  return value;
}
const connection = await call('status');
assert.equal(connection.configured, true);
console.log(JSON.stringify({ stage: 'connected', provider: connection.provider, model: connection.model }));
const scene = structuredClone(DEFAULT_SCENE); scene.windows[0].locked = true;
const scope = config.mode === 'retrofit' ? 'retrofit' : 'concept';
const brief = config.brief || (scope === 'concept'
  ? '为这面杭州科技办公建筑立面设计三套明确不同的方案：水平舒展、竖向秩序、局部暖色重点。气质安静现代，浅色矿物主体与少量暖色金属。概念模式允许未锁定窗的比例与位置改变，请在三套中实际做出窗洞构图差异；W01必须保持原样。每套说明比例、节奏和主次。不改变立面边界、物理材料、工况或约束。'
  : '为已有办公立面提出三套现代、温润而有秩序的改造方案。保留全部窗洞与锁定窗W01，比较水平遮阳、竖向侧翼、局部重点的构图和材质意向。要真实改变允许的遮阳组合并解释取舍。');
const input = { scene, appearance: DEFAULT_APPEARANCE, brief, scope };
const generated = await call('generate', input);
jsonFile('generation.json', { input, ...generated });
const proposal = validateDesignProposal(generated.proposal, scene, { scope });
assert.equal(proposal.alternatives.length, 3);
console.log(JSON.stringify({ stage: 'generated', run: generated.run.id, names: proposal.alternatives.map(x => x.name), repairs: generated.run.repairs, usage: generated.run.usage }));
const candidates = proposal.alternatives.map(alternative => {
  const applied = applyDesignAlternative(scene, alternative, { scope });
  assert.deepEqual(applied.scene.windows[0], scene.windows[0]);
  assert.deepEqual(applied.scene.scenario, scene.scenario);
  assert.deepEqual(applied.scene.constraints, scene.constraints);
  const result = evaluateScene(applied.scene, { quality: 'standard' });
  return { alternative, ...applied, result, composition: compositionMetrics(applied.scene) };
});
assert.equal(new Set(candidates.map(c => JSON.stringify({ scene: sceneKey(c.scene), appearance: c.appearance }))).size, 3);
if (scope === 'retrofit') assert.equal(candidates.every(c => !c.layoutChanged), true);
const summaries = candidates.map(c => ({ id: c.alternative.id, scene: c.scene, layoutChanged: c.layoutChanged, composition: c.composition, metrics: {
  windowArea: c.result.summary.windowArea, incidentKWh: c.result.summary.incidentKWh,
  meanIncidentKWhM2: c.result.summary.meanIncidentKWhM2, meanSkyView: c.result.summary.meanSkyView,
  feasible: c.result.constraints.feasible, quality: c.result.quality,
} }));
console.log(JSON.stringify({ stage: 'evaluated', candidates: summaries.map(({ scene, composition, ...summary }) => summary) }));
const reviewed = await call('critique', { brief, scope, proposal, candidates: summaries });
jsonFile('critique.json', reviewed);
const record = { brief, scope, proposal, critique: reviewed.critique, runs: [generated.run, reviewed.run] };
const designFor = c => ({ appearance: c.appearance, brief, scope, name: c.alternative.name, intent: c.alternative.intent, composition: c.alternative.composition, tradeoffs: c.alternative.tradeoffs, unverified: c.alternative.unverified, provenance: generated.run });
const selected = candidates.find(c => c.alternative.id === reviewed.critique.recommendedId) || candidates[0];
const project = createFacadeProject(scene); project.name = 'Agent 立面设计 · 真实调用验证样例';
project.current = selected.scene; project.currentDesign = designFor(selected);
project.designRuns = [record]; project.saved = candidates.map(c => ({ id: c.alternative.id, name: c.alternative.name, scene: c.scene, design: designFor(c), createdAt: new Date().toISOString() }));
fs.writeFileSync(path.join(out, 'agent-example.tensorarchitect.json'), serializeFacadeProject(project));
const sources = ['dist/core/design-agent.js', 'dist/core/facade-scene.js', 'dist/core/facade-solver.js', 'server/model-client.js', 'server/design-prompts.js', 'server/design-service.js', 'server/gateway-worker.js'];
const sourceHashes = Object.fromEntries(sources.map(name => [name, createHash('sha256').update(fs.readFileSync(path.join(root, name))).digest('hex')]));
const evidence = { schemaVersion: 1, status: 'passed', kind: 'real-model-provider-validation', isRealProject: false,
  transport: config.transport === 'site' ? 'private-site-same-origin-api' : 'direct-model-gateway',
  startedAt, completedAt: new Date().toISOString(), provider: connection.provider, model: connection.model, scope,
  checks: { actualProviderRequests: true, alternatives: 3, distinctAlternatives: 3, lockedWindowUnchanged: true, physicalConditionsUnchanged: true,
    actualSolverRuns: 3, quality: 'standard', critiqueCompleted: true, projectSerialized: true, layoutChangedCandidates: candidates.filter(c => c.layoutChanged).length },
  designer: generated.run, critic: reviewed.run, candidates: summaries.map(({ scene, ...c }) => c), recommendedId: reviewed.critique.recommendedId, sourceHashes,
  limitations: ['Synthetic validation scene; no client building or engineering approval.', 'This record is an executed sample, not a guarantee of future model success or aesthetic quality.', 'OpenAI adapter was not invoked in this live check.'],
};
jsonFile('validation.json', evidence);
console.log(JSON.stringify({ stage: 'complete', status: evidence.status, outputDirectory: out, recommendedId: evidence.recommendedId, criticUsage: reviewed.run.usage }));
