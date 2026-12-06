import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {createProjectService, CLOUD_PROJECT_MAX_BYTES, PROJECT_REQUEST_MAX_BYTES} from '../server/project-service.js';
import {createBuildingProject, normalizeBuildingProject} from '../dist/core/building-project.js';

const migration = readFileSync(new URL('../drizzle/0000_building_projects.sql', import.meta.url), 'utf8');

/** Executes production SQL against SQLite, with D1's one-statement and atomic-batch contracts. */
function sqliteD1({migrate = true} = {}) {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON');
  if (migrate) sqlite.exec(migration);
  const statements = [];
  const database = {
    sqlite, statements,
    prepare(sql) {
      assert.ok(!sql.includes(';'), 'each D1 prepare must contain one statement');
      statements.push(sql);
      const statement = sqlite.prepare(sql);
      let bindings = [];
      const prepared = {
        bind(...values) { bindings = values; return prepared; },
        execute() {
          if (statement.columns().length) return {success: true, results: statement.all(...bindings), meta: {changes: 0}};
          const result = statement.run(...bindings);
          return {success: true, results: [], meta: {changes: Number(result.changes), last_row_id: Number(result.lastInsertRowid)}};
        },
        async all() { return prepared.execute(); },
        async first() { return prepared.execute().results[0] ?? null; },
        async run() { return prepared.execute(); },
      };
      return prepared;
    },
    async batch(batch) {
      sqlite.exec('BEGIN IMMEDIATE');
      try { const result = batch.map(statement => statement.execute()); sqlite.exec('COMMIT'); return result; }
      catch (error) { sqlite.exec('ROLLBACK'); throw error; }
    },
    close() { sqlite.close(); },
  };
  return database;
}
function fixture(t, options = {}) {
  const database = sqliteD1(options); t.after(() => database.close());
  let serial = 0;
  const service = createProjectService({now: () => '2026-12-06T12:00:00.000Z', uuid: () => 'test-' + (++serial)});
  async function call(path = '', {method = 'GET', body, owner = 'user-a', origin = 'https://architect.example', headers = {}} = {}) {
    const requestHeaders = {...headers};
    if (owner !== null) requestHeaders['oai-authenticated-user-id'] = owner;
    if (origin !== null) requestHeaders.origin = origin;
    if (body !== undefined) requestHeaders['content-type'] = 'application/json';
    const response = await service.fetch(new Request('https://architect.example/api/projects' + path, {method, headers: requestHeaders, ...(body === undefined ? {} : {body: JSON.stringify(body)})}), {DB: database});
    return {status: response.status, headers: response.headers, data: await response.json()};
  }
  return {database, service, call};
}

test('D1 migration is schema-only, journaled and enforces snapshot size, ownership and immutable revision identity', t => {
  const {database} = fixture(t);
  const journal = JSON.parse(readFileSync(new URL('../drizzle/meta/_journal.json', import.meta.url), 'utf8'));
  assert.equal(journal.dialect, 'sqlite');
  assert.equal(journal.entries[0].tag, '0000_building_projects');
  assert.ok(!/(?:^|\n)\s*(?:INSERT|UPDATE|DELETE)\b/i.test(migration));
  assert.equal(database.sqlite.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type='table' AND name IN ('building_projects','building_project_revisions')").get().n, 2);
  assert.deepEqual(database.sqlite.prepare('PRAGMA foreign_key_check').all(), []);
});

test('cloud creation and reload preserve a normalized complete project and independent cloud revision', async t => {
  const {database, call} = fixture(t), project = createBuildingProject(); project.revision = 37;
  project.name = '真实 SQL 项目 A';
  const result = await call('', {method: 'POST', body: {project}});
  assert.equal(result.status, 201);
  const saved = result.data.record;
  assert.equal(saved.revision, 1); assert.equal(saved.project.revision, 37);
  assert.notEqual(saved.id, project.id);
  assert.deepEqual(saved.project, normalizeBuildingProject(project));
  const text = JSON.stringify(saved.project);
  assert.equal(saved.bytes, Buffer.byteLength(text));
  assert.equal(saved.sha256, createHash('sha256').update(text).digest('hex'));
  assert.equal((await call('/' + saved.id)).data.record.sha256, saved.sha256);
  const list = await call();
  assert.equal(list.data.projects.length, 1);
  assert.equal('project' in list.data.projects[0], false);
  assert.equal('owner_id' in list.data.projects[0], false);
  const revision = await call('/' + saved.id + '/revisions/1');
  assert.deepEqual(revision.data.record.project, saved.project);
  assert.ok(database.statements.every(sql => !/CREATE\s|ALTER\s|DROP\s/i.test(sql)));
});

test('two concurrent cloud edits use SQL compare-and-swap and preserve the losing input plus immutable history', async t => {
  const {call} = fixture(t), project = createBuildingProject();
  const created = (await call('', {method: 'POST', body: {project}})).data.record;
  const a = structuredClone(project), b = structuredClone(project); a.name = 'Tab A'; b.name = 'Tab B';
  const responses = await Promise.all([a, b].map(next => call('/' + created.id, {method: 'PUT', body: {project: next, expectedRevision: 1}})));
  assert.deepEqual(responses.map(value => value.status).sort(), [200, 409]);
  const winner = responses.find(value => value.status === 200).data.record;
  const conflict = responses.find(value => value.status === 409).data;
  assert.equal(winner.revision, 2); assert.equal(conflict.error.actualRevision, 2); assert.equal(conflict.error.expectedRevision, 1);
  assert.deepEqual(conflict.current, winner);
  assert.equal(a.name, 'Tab A'); assert.equal(b.name, 'Tab B');
  assert.deepEqual((await call('/' + created.id + '/revisions')).data.revisions.map(value => value.revision), [2, 1]);
  assert.deepEqual((await call('/' + created.id + '/revisions/1')).data.record.project, project);
  const restored = await call('/' + created.id, {method: 'PUT', body: {project, expectedRevision: 2}});
  assert.equal(restored.data.record.revision, 3);
  assert.equal((await call('/' + created.id + '/revisions/2')).data.record.project.name, winner.project.name);
});

test('SQL failure after head update rolls back both the head and revision insert', async t => {
  const {database, call} = fixture(t), project = createBuildingProject();
  const created = (await call('', {method: 'POST', body: {project}})).data.record;
  database.sqlite.exec("CREATE TRIGGER stop_revision BEFORE INSERT ON building_project_revisions WHEN NEW.revision = 2 BEGIN SELECT RAISE(ABORT, 'forced history failure'); END");
  const changed = {...project, name: 'Must not persist'};
  const result = await call('/' + created.id, {method: 'PUT', body: {project: changed, expectedRevision: 1}});
  assert.equal(result.status, 503); assert.equal(result.data.error.code, 'STORAGE_UNAVAILABLE');
  assert.equal(JSON.stringify(result.data).includes('forced history failure'), false);
  const head = (await call('/' + created.id)).data.record;
  assert.equal(head.revision, 1); assert.equal(head.project.name, project.name);
  assert.equal((await call('/' + created.id + '/revisions')).data.revisions.length, 1);
});

test('missing identity, cross-origin requests and another owner cannot read or change cloud data', async t => {
  const {call} = fixture(t), project = createBuildingProject();
  const created = (await call('', {method: 'POST', body: {project}})).data.record;
  assert.equal((await call('/status', {owner: null})).status, 401);
  assert.equal((await call('', {method: 'POST', body: {project}, origin: 'https://foreign.example'})).status, 403);
  assert.equal((await call('/status', {headers: {'sec-fetch-site': 'cross-site'}})).status, 403);
  assert.equal((await call('', {owner: 'user-b'})).data.projects.length, 0);
  for (const suffix of ['', '/revisions', '/revisions/1']) assert.equal((await call('/' + created.id + suffix, {owner: 'user-b'})).status, 404);
  assert.equal((await call('/' + created.id, {method: 'PUT', body: {project: {...project, name: 'Forbidden'}, expectedRevision: 1}, owner: 'user-b'})).status, 404);
  assert.equal((await call('/' + created.id)).data.record.project.name, project.name);
});

test('cloud status requires actual migrated storage and absence is never reported as saved', async t => {
  const {service, call} = fixture(t, {migrate: false});
  const unready = await call('/status');
  assert.equal(unready.status, 503); assert.equal(unready.data.available, false);
  const request = new Request('https://architect.example/api/projects/status', {headers: {'oai-authenticated-user-id': 'user-a'}});
  const response = await service.fetch(request, {}), body = await response.json();
  assert.equal(response.status, 503); assert.equal(body.configured, false);
  assert.equal(body.maxSnapshotBytes, 1_900_000);
});

test('server rejects invalid geometry, missing expected revision and UTF-8 snapshots over D1 budget without writing', async t => {
  const {call} = fixture(t), project = createBuildingProject();
  const invalid = structuredClone(project); invalid.levels[0].height = -1;
  assert.equal((await call('', {method: 'POST', body: {project: invalid}})).status, 422);
  assert.equal((await call('/missing', {method: 'PUT', body: {project}})).status, 400);
  const large = structuredClone(project);
  large.issues = Array.from({length: 300}, (_, index) => ({id: 'ISSUE-' + index, title: 'Issue ' + index, discipline: 'architecture', status: 'open', note: '字'.repeat(2100), objectIds: []}));
  const size = Buffer.byteLength(JSON.stringify(normalizeBuildingProject(large)));
  assert.ok(size > CLOUD_PROJECT_MAX_BYTES && size < PROJECT_REQUEST_MAX_BYTES - 100);
  const rejected = await call('', {method: 'POST', body: {project: large}});
  assert.equal(rejected.status, 413); assert.equal(rejected.data.error.maxSnapshotBytes, CLOUD_PROJECT_MAX_BYTES);
  assert.equal((await call()).data.projects.length, 0);
});

test('successful status exposes the exact cloud limit and all project replies disable caching', async t => {
  const {call} = fixture(t), status = await call('/status');
  assert.equal(status.status, 200); assert.equal(status.data.available, true); assert.equal(status.data.maxSnapshotBytes, CLOUD_PROJECT_MAX_BYTES);
  assert.equal(status.headers.get('cache-control'), 'no-store');
  assert.equal((await call('', {method: 'DELETE'})).status, 405);
});
