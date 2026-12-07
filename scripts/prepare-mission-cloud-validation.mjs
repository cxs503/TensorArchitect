/** Seed an explicitly synthetic QA mission for native Cloudflare D1/Workflow validation.
 * This script never invokes a model, a cloud API, a user session, or a renderer.
 */
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { handleMissionRequest } from '../server/mission-service.js';
const file = process.argv[2] || '/tmp/mission-cloud-seed.json';
const sqlite = new DatabaseSync(':memory:');
sqlite.exec(fs.readFileSync(new URL('../server/mission-migrations.sql', import.meta.url), 'utf8'));
const db = {
  prepare(sql) {
    const statement = sqlite.prepare(sql); let parameters = [];
    const wrapped = { bind(...args) { parameters = args; return wrapped; }, execute() { if (statement.columns().length) return { success: true, results: statement.all(...parameters), meta: { changes: 0 } }; const result = statement.run(...parameters); return { success: true, results: [], meta: { changes: Number(result.changes) } }; }, async first() { return wrapped.execute().results[0] || null; }, async all() { return wrapped.execute(); }, async run() { return wrapped.execute(); } };
    return wrapped;
  },
  async batch(statements) { sqlite.exec('BEGIN IMMEDIATE'); try { const result = statements.map(statement => statement.execute()); sqlite.exec('COMMIT'); return result; } catch (error) { sqlite.exec('ROLLBACK'); throw error; } }
};
const ownerScope = 'site:qa-missions-20261207';
const secret = 'synthetic-local-qa-seed-not-a-deployed-service-secret';
const project = JSON.parse(fs.readFileSync(new URL('../examples/courtyard-learning-centre.tensorarchitect-building.json', import.meta.url), 'utf8'));
const env = { MISSION_DB: db, MISSION_SERVICE_TOKEN: secret,
  AI: { async run() { throw new Error('Seed preparation must not invoke a model'); } },
  MISSION_WORKFLOW: { async create() { throw new Error('Seed preparation does not dispatch cloud work'); }, async get() { throw new Error('No cloud workflow was accessed'); } }
};
const response = await handleMissionRequest(new Request('https://synthetic-validation.invalid/api/missions', {
  method: 'POST', headers: { Authorization: `Bearer ${secret}`, 'X-Mission-Owner-Scope': ownerScope, 'Content-Type': 'application/json' },
  body: JSON.stringify({ title: 'Synthetic QA · Courtyard AI mission · 2026-12-07', project,
    brief: '这是显式合成 QA 验收任务，不代表任何真实用户委托或工程项目。比较庭院学习中心三种真实平面策略；保留原有房间数量、面积、场地、层数、阈值和锁定对象，执行真实外窗及连通检查，未解问题如实保留。',
    budget: { maxModelCalls: 2, maxRounds: 1, maxRepairPasses: 1, maxRenderJobs: 0, maxTensorJobs: 0 }, idempotencyKey: 'qa-cloud-seed-' + crypto.randomUUID() })
}), env);
const payload = await response.json();
if (response.status !== 202) throw new Error('Failed to prepare synthetic mission: ' + JSON.stringify(payload));
const tables = ['design_missions', 'design_mission_events', 'design_mission_dispatch', 'design_mission_blobs', 'design_mission_blob_chunks'];
const statements = [], completions = [];
for (const table of tables) for (const row of sqlite.prepare(`SELECT * FROM ${table}`).all()) {
  const names = Object.keys(row);
  if (table === 'design_mission_blobs' && row.state === 'complete') { row.state = 'uploading'; completions.push({ sql: "UPDATE design_mission_blobs SET state = 'complete' WHERE object_key = ? AND state = 'uploading'", params: [row.object_key] }); }
  statements.push({ sql: `INSERT INTO ${table} (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`, params: names.map(name => row[name]) });
}
statements.push(...completions);
const mission = sqlite.prepare('SELECT * FROM design_missions WHERE id = ?').get(payload.mission.id);
const params = { missionId: mission.id, ownerScope, epoch: mission.epoch, round: mission.round };
const output = { format: 'tensorarchitect-native-cloud-validation-seed', version: 1, synthetic: true, actor: 'synthetic QA service actor; no human identity impersonated', missionId: mission.id, ownerScope, workflowId: mission.workflow_id,
  workflowCreate: { id: mission.workflow_id, params }, workflowInstanceApiBody: { instance_id: mission.workflow_id, params }, statements,
  tableRowCounts: Object.fromEntries(tables.map(table => [table, sqlite.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n])),
  localPreparation: { modelCalls: 0, cloudCalls: 0, dispatchStatus: 'pending', storedBytes: sqlite.prepare('SELECT SUM(bytes) AS n FROM design_mission_blobs').get().n } };
fs.writeFileSync(file, JSON.stringify(output, null, 2) + '\n');
sqlite.close();
console.log(JSON.stringify({ file, missionId: output.missionId, workflowId: output.workflowId, ownerScope, statements: statements.length, bytes: fs.statSync(file).size, localPreparation: output.localPreparation }));
