/**
 * Exercise the compiled, deployable Worker with a real file-backed SQLite database.
 * The identity headers below are LOCAL TEST FIXTURES. They do not authenticate a
 * production account or prove the Sites gateway / deployed D1 configuration.
 *
 * Build first: npm run build:worker
 * Run: node scripts/validate-project-worker.mjs [--output path/to/report.json]
 */
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {pathToFileURL} from 'node:url';
import {createBuildingProject, normalizeBuildingProject} from '../dist/core/building-project.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const ORIGIN = 'https://tensorarchitect-worker-test.invalid';
const OWNER_A = 'local-worker-fixture-owner-a';
const OWNER_B = 'local-worker-fixture-owner-b';
const IDENTITY_HEADER = 'oai-authenticated-user-id';
const sha256 = value => createHash('sha256').update(value).digest('hex');
const relative = filename => path.relative(ROOT, filename).split(path.sep).join('/');
const fileInfo = filename => {
  const bytes = fs.readFileSync(filename);
  return {path: relative(filename), bytes: bytes.byteLength, sha256: sha256(bytes)};
};

function outputArgument(args) {
  let output = path.join(ROOT, 'docs/project-worker-validation.json');
  for (let index = 0; index < args.length; index++) {
    if (args[index] === '--help' || args[index] === '-h') {
      console.log('Usage: node scripts/validate-project-worker.mjs [--output FILE]\n' +
        'Default: docs/project-worker-validation.json in the repository.\n' +
        'Relative --output paths are relative to the current working directory.\n' +
        'Run after build:worker; this script never rebuilds or alters the Worker.\n' +
        'Identity headers are local fixtures, not production authentication evidence.');
      return null;
    }
    if (args[index] !== '--output' || !args[index + 1] || args[index + 1].startsWith('--')) {
      throw new Error('Expected --output FILE; received ' + args[index]);
    }
    output = path.resolve(args[++index]);
  }
  return output;
}

/** D1-shaped calls execute real production SQL; batch is one SQLite transaction. */
function openSQLiteD1(filename, statistics) {
  const sqlite = new DatabaseSync(filename);
  sqlite.exec('PRAGMA foreign_keys = ON');
  let closed = false;
  return {
    sqlite,
    prepare(sql) {
      // All application queries are one statement. Migrations run separately.
      assert.equal(typeof sql, 'string');
      assert.ok(!sql.includes(';'), 'D1 prepare must contain exactly one statement');
      statistics.statements.push(sql);
      const statement = sqlite.prepare(sql);
      let bindings = [];
      const prepared = {
        bind(...values) { bindings = values; return prepared; },
        execute() {
          statistics.executions++;
          if (statement.columns().length) {
            return {success: true, results: statement.all(...bindings), meta: {changes: 0}};
          }
          const result = statement.run(...bindings);
          return {success: true, results: [], meta: {
            changes: Number(result.changes), last_row_id: Number(result.lastInsertRowid),
          }};
        },
        async all() { return prepared.execute(); },
        async first(column) {
          const row = prepared.execute().results[0];
          return row === undefined ? null : column === undefined ? row : row[column];
        },
        async run() { return prepared.execute(); },
      };
      return prepared;
    },
    async batch(statements) {
      sqlite.exec('BEGIN IMMEDIATE');
      try {
        const results = statements.map(statement => statement.execute());
        sqlite.exec('COMMIT'); statistics.committedBatches++;
        return results;
      } catch (error) {
        sqlite.exec('ROLLBACK'); statistics.rolledBackBatches++;
        throw error;
      }
    },
    close() { if (!closed) { sqlite.close(); closed = true; statistics.closedConnections++; } },
  };
}

function applyMigrations(database) {
  const journalFile = path.join(ROOT, 'drizzle/meta/_journal.json');
  const journal = JSON.parse(fs.readFileSync(journalFile, 'utf8'));
  assert.equal(journal.dialect, 'sqlite');
  assert.ok(Array.isArray(journal.entries) && journal.entries.length > 0, 'Missing SQLite migrations');
  const migrations = [];
  database.sqlite.exec('BEGIN IMMEDIATE');
  try {
    let previousIndex = -1;
    for (const entry of journal.entries) {
      assert.ok(Number.isSafeInteger(entry.idx) && entry.idx > previousIndex, 'Migration journal must be ordered');
      assert.match(entry.tag, /^[A-Za-z0-9_-]+$/, 'Migration tag must be a local filename');
      previousIndex = entry.idx;
      const filename = path.join(ROOT, 'drizzle', entry.tag + '.sql');
      const sql = fs.readFileSync(filename, 'utf8');
      database.sqlite.exec(sql);
      migrations.push(fileInfo(filename));
    }
    database.sqlite.exec('COMMIT');
  } catch (error) { database.sqlite.exec('ROLLBACK'); throw error; }
  assert.deepEqual(database.sqlite.prepare('PRAGMA foreign_key_check').all(), []);
  return {journal: fileInfo(journalFile), files: migrations};
}

function recordSummary(record) {
  return {id: record.id, revision: record.revision, projectRevision: record.project.revision,
    bytes: record.bytes, sha256: record.sha256};
}

function assertRecord(record, project, revision, id) {
  assert.ok(record && typeof record === 'object', 'Expected a project record');
  assert.match(record.id, /^cloud-[A-Za-z0-9_.:-]+$/);
  if (id !== undefined) assert.equal(record.id, id);
  assert.notEqual(record.id, project.id, 'Cloud document identity is independent of model identity');
  assert.equal(record.revision, revision);
  assert.equal(record.name, project.name);
  assert.deepEqual(record.project, project);
  const text = JSON.stringify(project);
  assert.equal(record.bytes, Buffer.byteLength(text, 'utf8'));
  assert.equal(record.sha256, sha256(text));
  assert.ok(Number.isFinite(Date.parse(record.createdAt)) && Number.isFinite(Date.parse(record.updatedAt)));
  assert.equal(Object.hasOwn(record, 'owner_id'), false);
}

function errorDetails(error) {
  const result = {name: error.name || 'Error', message: String(error.message || error).slice(0, 6000)};
  if (error.code !== undefined) result.code = String(error.code);
  for (const field of ['actual', 'expected']) {
    if (['string', 'number', 'boolean'].includes(typeof error[field])) result[field] = error[field];
  }
  return result;
}

async function validate() {
  const report = {
    format: 'tensorarchitect-project-worker-validation', version: 1,
    generatedAt: new Date().toISOString(), status: 'running',
    scope: 'Compiled dist/server/index.js executed in Node with a temporary file-backed SQLite D1 adapter.',
    identity: {kind: 'local-test-fixture', header: IDENTITY_HEADER, owners: [OWNER_A, OWNER_B],
      productionAuthenticationVerified: false},
    productionAcceptance: {verified: false,
      missing: ['Actual Sites login and trusted header injection', 'Deployed D1 binding and migrations',
        'Production account-to-account isolation and deployed persistence']},
    runtime: {node: process.version, database: 'node:sqlite DatabaseSync', storage: 'temporary file, closed and reopened'},
    checks: [],
  };
  const statistics = {statements: [], executions: 0, committedBatches: 0, rolledBackBatches: 0, closedConnections: 0};
  let directory, database;
  async function check(id, description, run, requires = []) {
    const missing = requires.filter(dependency => !report.checks.some(item => item.id === dependency && item.status === 'passed'));
    if (missing.length) {
      report.checks.push({id, description, status: 'skipped', reason: 'Failed prerequisite: ' + missing.join(', ')});
      return;
    }
    const started = performance.now();
    try {
      const evidence = await run();
      report.checks.push({id, description, status: 'passed', durationMs: Number((performance.now() - started).toFixed(3)), evidence});
    } catch (error) {
      report.checks.push({id, description, status: 'failed', durationMs: Number((performance.now() - started).toFixed(3)), error: errorDetails(error)});
    }
  }
  try {
    const workerFile = path.join(ROOT, 'dist/server/index.js');
    const uiFile = path.join(ROOT, 'dist/building-ui.js');
    report.worker = fileInfo(workerFile);
    report.staticUI = fileInfo(uiFile);
    report.sourceFiles = ['scripts/validate-project-worker.mjs', 'scripts/build-worker.mjs',
      'server/site-worker.js', 'server/project-service.js', 'dist/core/building-project.js'].map(file => fileInfo(path.join(ROOT, file)));
    report.appVersion = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
    const compiled = await import(pathToFileURL(workerFile).href + '?validation=' + report.worker.sha256);
    const worker = compiled.default;
    assert.equal(typeof worker?.fetch, 'function', 'Compiled Worker must export default.fetch');
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tensorarchitect-worker-validation-'));
    const databaseFile = path.join(directory, 'projects.sqlite');
    database = openSQLiteD1(databaseFile, statistics);
    report.migrations = applyMigrations(database);

    // This calls only the compiled bundle's public handler. No source handler,
    // normalizer override, fake Response, network proxy or production token is used.
    async function call(suffix = '', options = {}) {
      const {method = 'GET', body, owner = OWNER_A, origin = ORIGIN, headers = {}} = options;
      const requestHeaders = new Headers(headers);
      if (owner !== null) requestHeaders.set(IDENTITY_HEADER, owner);
      if (origin !== null) requestHeaders.set('origin', origin);
      if (body !== undefined) requestHeaders.set('content-type', 'application/json');
      const request = new Request(ORIGIN + '/api/projects' + suffix, {
        method, headers: requestHeaders, ...(body === undefined ? {} : {body: JSON.stringify(body)}),
      });
      const environment = Object.hasOwn(options, 'env') ? options.env : {DB: database};
      const response = await worker.fetch(request, environment);
      assert.ok(response instanceof Response, 'Compiled route must return a Response');
      assert.match(response.headers.get('content-type') || '', /^application\/json(?:;|$)/i);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
      return {status: response.status, data: await response.json()};
    }

    const original = normalizeBuildingProject({...createBuildingProject(), name: 'Worker 集成验证 · 初始版本', revision: 37});
    const updated = normalizeBuildingProject({...structuredClone(original), name: 'Worker 集成验证 · 已提交修改', revision: 38,
      brief: {...original.brief, intent: '仅用于本地编译产物与持久化验证。'}});
    let created, current;

    await check('authentication-required', 'Missing identity is rejected by the compiled project routes.', async () => {
      const results = await Promise.all([
        call('/status', {owner: null}), call('', {owner: null}),
        call('', {method: 'POST', owner: null, body: {project: original}}),
      ]);
      for (const result of results) { assert.equal(result.status, 401); assert.equal(result.data.error.code, 'AUTHENTICATION_REQUIRED'); }
      return {requests: ['GET /status', 'GET /', 'POST /'], statuses: results.map(result => result.status)};
    });

    await check('storage-binding-required', 'A fixture identity without a DB binding receives 503, never a saved result.', async () => {
      const results = await Promise.all([
        call('/status', {env: {}}), call('', {method: 'POST', body: {project: original}, env: {}}),
      ]);
      for (const result of results) {
        assert.equal(result.status, 503); assert.equal(result.data.error.code, 'STORAGE_UNCONFIGURED');
        assert.equal(result.data.configured, false); assert.equal(result.data.available, false);
      }
      return {statuses: results.map(result => result.status), configured: false, available: false};
    });

    await check('migration-required', 'An actual SQLite binding without migrated tables is unavailable.', async () => {
      const empty = openSQLiteD1(path.join(directory, 'unmigrated.sqlite'), statistics);
      try {
        const result = await call('/status', {env: {DB: empty}});
        assert.equal(result.status, 503); assert.equal(result.data.error.code, 'STORAGE_UNAVAILABLE');
        assert.equal(result.data.available, false);
        return {httpStatus: result.status, available: false};
      } finally { empty.close(); }
    });

    await check('migrated-status', 'Journaled SQL migrations create storage accepted by the compiled status route.', async () => {
      const result = await call('/status');
      assert.equal(result.status, 200);
      assert.deepEqual(result.data, {configured: true, available: true, maxSnapshotBytes: 1_900_000, storage: 'd1', authenticated: true});
      const count = database.sqlite.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type = 'table' AND name IN ('building_projects', 'building_project_revisions')").get().n;
      assert.equal(count, 2);
      return {httpStatus: result.status, migratedTables: count, maxSnapshotBytes: result.data.maxSnapshotBytes};
    });

    await check('create-project', 'POST commits a normalized complete snapshot and its first immutable revision.', async () => {
      const result = await call('', {method: 'POST', body: {project: original}});
      assert.equal(result.status, 201); assertRecord(result.data.record, original, 1);
      created = result.data.record;
      return {httpStatus: result.status, record: recordSummary(created)};
    }, ['migrated-status']);

    await check('read-project', 'GET and list return the committed snapshot without exposing an owner or list body.', async () => {
      const result = await call('/' + created.id), list = await call();
      assert.equal(result.status, 200); assertRecord(result.data.record, original, 1, created.id);
      assert.equal(list.status, 200); assert.equal(list.data.projects.length, 1); assert.equal(list.data.truncated, false);
      assert.equal(list.data.projects[0].id, created.id);
      assert.equal(Object.hasOwn(list.data.projects[0], 'project'), false);
      assert.equal(Object.hasOwn(list.data.projects[0], 'owner_id'), false);
      return {httpStatus: result.status, listCount: list.data.projects.length, record: recordSummary(result.data.record)};
    }, ['create-project']);

    await check('conditional-update', 'PUT with the current expectedRevision commits revision 2.', async () => {
      const result = await call('/' + created.id, {method: 'PUT', body: {project: updated, expectedRevision: 1}});
      assert.equal(result.status, 200); assertRecord(result.data.record, updated, 2, created.id);
      assert.equal(result.data.record.createdAt, created.createdAt);
      assert.notEqual(result.data.record.sha256, created.sha256);
      current = result.data.record;
      return {httpStatus: result.status, expectedRevision: 1, record: recordSummary(current)};
    }, ['create-project']);

    await check('stale-write-conflict', 'An old expectedRevision receives 409 and cannot overwrite the current head or history.', async () => {
      const losing = {...structuredClone(original), name: '过期修改不能覆盖'};
      const result = await call('/' + created.id, {method: 'PUT', body: {project: losing, expectedRevision: 1}});
      assert.equal(result.status, 409); assert.equal(result.data.error.code, 'REVISION_CONFLICT');
      assert.equal(result.data.error.expectedRevision, 1); assert.equal(result.data.error.actualRevision, 2);
      assert.deepEqual(result.data.current, current);
      const reopened = await call('/' + created.id), revisions = await call('/' + created.id + '/revisions');
      assertRecord(reopened.data.record, updated, 2, created.id);
      assert.deepEqual(revisions.data.revisions.map(record => record.revision), [2, 1]);
      assert.equal(losing.name, '过期修改不能覆盖');
      return {httpStatus: result.status, expectedRevision: 1, actualRevision: 2, history: [2, 1], retainedSHA256: current.sha256};
    }, ['conditional-update']);

    await check('owner-isolation', 'A second local fixture sees no foreign project and receives 404 for reads, history and writes.', async () => {
      const list = await call('', {owner: OWNER_B});
      assert.equal(list.status, 200); assert.deepEqual(list.data.projects, []);
      const attempts = [];
      for (const suffix of ['', '/revisions', '/revisions/1']) {
        const result = await call('/' + created.id + suffix, {owner: OWNER_B});
        assert.equal(result.status, 404); assert.equal(result.data.error.code, 'NOT_FOUND');
        attempts.push({method: 'GET', suffix, status: result.status});
      }
      const write = await call('/' + created.id, {method: 'PUT', owner: OWNER_B, body: {project: original, expectedRevision: 2}});
      assert.equal(write.status, 404); assert.equal(write.data.error.code, 'NOT_FOUND');
      attempts.push({method: 'PUT', suffix: '', status: write.status});
      assertRecord((await call('/' + created.id)).data.record, updated, 2, created.id);
      return {otherOwnerListCount: 0, attempts, trustedIdentityInjectionVerified: false};
    }, ['conditional-update']);

    await check('origin-rejected', 'Cross-origin writes and cross-site requests are rejected before changing stored content.', async () => {
      const results = await Promise.all([
        call('', {method: 'POST', origin: 'https://foreign-test.invalid', body: {project: original}}),
        call('/' + created.id, {method: 'PUT', origin: 'https://foreign-test.invalid', body: {project: original, expectedRevision: 2}}),
        call('/status', {headers: {'sec-fetch-site': 'cross-site'}}),
      ]);
      for (const result of results) { assert.equal(result.status, 403); assert.equal(result.data.error.code, 'ORIGIN_REJECTED'); }
      assertRecord((await call('/' + created.id)).data.record, updated, 2, created.id);
      assert.equal((await call()).data.projects.length, 1);
      return {statuses: results.map(result => result.status), retainedSHA256: current.sha256};
    }, ['conditional-update']);

    await check('immutable-history', 'Revision list and both historical snapshots preserve their original content and hashes.', async () => {
      const list = await call('/' + created.id + '/revisions');
      assert.equal(list.status, 200); assert.equal(list.data.truncated, false);
      assert.deepEqual(list.data.revisions.map(record => record.revision), [2, 1]);
      for (const record of list.data.revisions) {
        assert.equal(Object.hasOwn(record, 'project'), false); assert.equal(Object.hasOwn(record, 'owner_id'), false);
      }
      const first = await call('/' + created.id + '/revisions/1'), second = await call('/' + created.id + '/revisions/2');
      assert.equal(first.status, 200); assert.equal(second.status, 200);
      assertRecord(first.data.record, original, 1, created.id); assertRecord(second.data.record, updated, 2, created.id);
      return {revisions: [recordSummary(second.data.record), recordSummary(first.data.record)]};
    }, ['conditional-update']);

    await check('database-reopen', 'Closing and reopening the same SQLite file recovers the current project and immutable history without rerunning migrations.', async () => {
      database.close();
      const storedBytes = fs.statSync(databaseFile).size;
      assert.ok(storedBytes > 0, 'Database must be an actual nonempty file');
      database = openSQLiteD1(databaseFile, statistics);
      assert.equal((await call('/status')).status, 200);
      const result = await call('/' + created.id);
      assert.equal(result.status, 200); assertRecord(result.data.record, updated, 2, created.id);
      assert.equal((await call()).data.projects.length, 1);
      const history = await call('/' + created.id + '/revisions');
      assert.deepEqual(history.data.revisions.map(record => record.revision), [2, 1]);
      assertRecord((await call('/' + created.id + '/revisions/1')).data.record, original, 1, created.id);
      const heads = database.sqlite.prepare('SELECT count(*) AS n FROM building_projects').get().n;
      const revisions = database.sqlite.prepare('SELECT count(*) AS n FROM building_project_revisions').get().n;
      assert.equal(heads, 1); assert.equal(revisions, 2);
      assert.deepEqual(database.sqlite.prepare('PRAGMA foreign_key_check').all(), []);
      assert.equal(database.sqlite.prepare('PRAGMA quick_check').get().quick_check, 'ok');
      return {connectionReopened: true, migrationsReapplied: false, databaseFileBytes: storedBytes,
        projectRows: heads, revisionRows: revisions, record: recordSummary(result.data.record)};
    }, ['conditional-update']);

    await check('static-building-ui', 'The compiled static route serves exactly the current local building-ui.js bytes.', async () => {
      const response = await worker.fetch(new Request(ORIGIN + '/building-ui.js'), {});
      assert.equal(response.status, 200); assert.match(response.headers.get('content-type') || '', /javascript/i);
      const bytes = Buffer.from(await response.arrayBuffer()), actualSHA256 = sha256(bytes);
      assert.equal(actualSHA256, report.staticUI.sha256, 'Compiled /building-ui.js differs from the local file; rebuild the Worker before validation');
      assert.equal(bytes.byteLength, report.staticUI.bytes);
      assert.equal(response.headers.get('etag'), '"' + actualSHA256 + '"');
      return {httpStatus: response.status, bytes: bytes.byteLength, sha256: actualSHA256, etag: response.headers.get('etag')};
    });

    await check('validation-inputs-stable', 'Worker, UI, migration and validator sources remain unchanged throughout the run; requests perform no schema mutation.', async () => {
      const files = [report.worker, report.staticUI, ...report.sourceFiles, report.migrations.journal, ...report.migrations.files];
      for (const file of files) {
        assert.equal(fileInfo(path.join(ROOT, file.path)).sha256, file.sha256, file.path + ' changed during validation; run again against a frozen build');
      }
      assert.ok(statistics.statements.every(sql => !/\b(?:CREATE|ALTER|DROP)\b/i.test(sql)), 'A request attempted to modify schema');
      return {verifiedFiles: files.length, schemaMutationInRequests: false};
    });
  } catch (error) {
    report.fatalError = errorDetails(error);
  } finally {
    try { database?.close(); } catch (error) { report.cleanupError = errorDetails(error); }
    if (directory) {
      try { fs.rmSync(directory, {recursive: true, force: true}); }
      catch (error) { report.cleanupError = errorDetails(error); }
    }
  }
  report.testCount = report.checks.length;
  report.passed = report.checks.filter(check => check.status === 'passed').length;
  report.failed = report.checks.filter(check => check.status === 'failed').length;
  report.skipped = report.checks.filter(check => check.status === 'skipped').length;
  report.database = {preparedStatements: statistics.statements.length, executions: statistics.executions,
    committedBatches: statistics.committedBatches, rolledBackBatches: statistics.rolledBackBatches,
    closedConnections: statistics.closedConnections, temporaryFilesRemoved: !report.cleanupError};
  report.status = !report.fatalError && !report.cleanupError && report.testCount > 0 && !report.failed && !report.skipped ? 'passed' : 'failed';
  return report;
}

try {
  const output = outputArgument(process.argv.slice(2));
  if (output !== null) {
    const report = await validate();
    fs.mkdirSync(path.dirname(output), {recursive: true});
    const temporary = output + '.tmp-' + process.pid;
    try { fs.writeFileSync(temporary, JSON.stringify(report, null, 2) + '\n'); fs.renameSync(temporary, output); }
    finally { fs.rmSync(temporary, {force: true}); }
    console.log(JSON.stringify({status: report.status, tests: report.testCount, passed: report.passed,
      failed: report.failed, skipped: report.skipped, workerSHA256: report.worker?.sha256,
      identity: 'local-test-fixture', productionAcceptanceVerified: false, output,
      ...(report.fatalError ? {fatalError: report.fatalError} : {})}));
    if (report.status !== 'passed') process.exitCode = 1;
  }
} catch (error) {
  console.error(JSON.stringify({status: 'failed', error: errorDetails(error)}));
  process.exitCode = 1;
}
