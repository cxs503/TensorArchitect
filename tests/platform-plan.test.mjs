import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {verifyPlatformPlan, runPlatformPlanCLI, isRepositoryPath} from '../scripts/verify-platform-plan.mjs';

function fixture(fn) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ta-platform-plan-'));
  const write = (name, content = 'Planning verifier fixture; not engineering evidence.\n') => {
    fs.mkdirSync(path.dirname(path.join(root, name)), {recursive: true});
    fs.writeFileSync(path.join(root, name), content);
  };
  for (const name of ['docs/PLATFORM_MASTER_PLAN.md', 'dist/index.html', 'dist/convert.html', 'dist/converter.js', 'tests/contract-proof.mjs']) write(name);
  const manifest = {
    schemaVersion: 1, planId: 'TEST-PLANNING-CONTRACT',
    baseline: {sourceCommit: 'a'.repeat(40), sourceVersion: '0.21.1', inspectedOn: '2026-12-09'},
    authority: 'docs/PLATFORM_MASTER_PLAN.md',
    areas: [{id: 'overview', title: 'Project overview'}, {id: 'delivery', title: 'Project delivery'}],
    requirements: [
      {id: 'REQ-001', title: 'Project continuity', acceptance: ['The active project persists between tools.']},
      {id: 'REQ-002', title: 'CAD delivery', acceptance: ['A conversion belongs to the same source version.']}
    ],
    scenarios: [
      {id: 'SCN-001', title: 'Continue the same project', status: 'planned', requirements: ['REQ-001'], acceptance: ['Project identity and revision persist.'], evidencePaths: []},
      {id: 'SCN-002', title: 'Deliver current CAD', status: 'planned', requirements: ['REQ-002'], acceptance: ['The source revision is preserved.'], evidencePaths: []}
    ],
    capabilities: [
      {id: 'CAP-001', title: 'Project shell', area: 'overview', requirements: ['REQ-001'], implementation: 'implemented-subset', integration: 'shared-subset', disposition: 'Retain and connect', codePaths: ['dist/index.html'], evidencePaths: ['tests/contract-proof.mjs'], limitations: ['Fixture only'], workPackages: ['WP-001']},
      {id: 'CAP-002', title: 'CAD converter', area: 'delivery', requirements: ['REQ-002'], implementation: 'implemented-subset', integration: 'isolated', disposition: 'Connect to the project', codePaths: ['dist/converter.js'], evidencePaths: ['tests/contract-proof.mjs'], limitations: ['Fixture only'], workPackages: ['WP-002']}
    ],
    workPackages: [
      {id: 'WP-001', title: 'Project continuity', priority: 'P0', status: 'planned', dependsOn: [], requirements: ['REQ-001'], capabilities: ['CAP-001'], scenarios: ['SCN-001'], deliverables: ['Project shell'], acceptance: ['The current project persists.'], changeScopes: ['docs/', 'scripts/', 'tests/', 'dist/index.html']},
      {id: 'WP-002', title: 'Project delivery', priority: 'P1', status: 'planned', dependsOn: ['WP-001'], requirements: ['REQ-002'], capabilities: ['CAP-002'], scenarios: ['SCN-002'], deliverables: ['Conversion adapter'], acceptance: ['Source identity is preserved.'], changeScopes: ['dist/convert.html', 'dist/converter.js']}
    ],
    routes: [
      {path: 'dist/index.html', targetArea: 'overview', workPackage: 'WP-001', migration: 'Use the shared project shell.'},
      {path: 'dist/convert.html', targetArea: 'delivery', workPackage: 'WP-002', migration: 'Retain as a project tool.'}
    ],
    rules: [{id: 'RULE-001', text: 'Associate every feature with an engineering need.'}]
  };
  try { return fn({root, write, manifest}); }
  finally { fs.rmSync(root, {recursive: true, force: true}); }
}

const body = `Work-Package: WP-001
Requirements: REQ-001
Scenarios: SCN-001
Evidence: tests/contract-proof.mjs
Integration-Impact: Preserve the same project identity and revision across the existing tools.`;
const event = value => ({pull_request: {body: value}});

test('a traced plan passes while explicitly limiting what the verifier proves', () => fixture(({root, manifest}) => {
  const result = verifyPlatformPlan(manifest, {root});
  assert.equal(result.requirements, 2);
  assert.equal(result.routes, 2);
  assert.equal(result.prChecked, false);
  assert.match(result.boundary, /not certified/);
}));

test('unknown references and duplicate identities cannot silently enter the plan', () => fixture(({root, manifest}) => {
  manifest.capabilities[0].requirements = ['REQ-999'];
  manifest.requirements.push({...manifest.requirements[0]});
  assert.throws(() => verifyPlatformPlan(manifest, {root}), error => /unknown id REQ-999/.test(error.message) && /duplicate id REQ-001/.test(error.message));
}));

test('requirements require both implementation ownership and an acceptance journey', () => fixture(({root, manifest}) => {
  manifest.requirements.push({id: 'REQ-003', title: 'Unowned need', acceptance: ['Must have a delivery owner.']});
  assert.throws(() => verifyPlatformPlan(manifest, {root}), error => /REQ-003 is not covered by any work package/.test(error.message) && /REQ-003 is not covered by any acceptance scenario/.test(error.message));
}));

test('cyclic work-package prerequisites are rejected', () => fixture(({root, manifest}) => {
  manifest.workPackages[0].dependsOn = ['WP-002'];
  assert.throws(() => verifyPlatformPlan(manifest, {root}), /dependency cycle: WP-001 -> WP-002 -> WP-001/);
}));

test('a new standalone HTML entry cannot bypass route assignment', () => fixture(({root, write, manifest}) => {
  write('dist/another-workbench.html');
  assert.throws(() => verifyPlatformPlan(manifest, {root}), /unregistered product route dist\/another-workbench.html/);
}));

test('completion declarations require files but planned work can honestly lack evidence', () => fixture(({root, manifest}) => {
  manifest.scenarios[0].status = 'verified';
  manifest.workPackages[0].status = 'verified';
  assert.throws(() => verifyPlatformPlan(manifest, {root}), error => /SCN-001.evidencePaths/.test(error.message) && /WP-001.evidencePaths/.test(error.message));
  manifest.scenarios[0].evidencePaths = ['tests/missing-record.json'];
  manifest.workPackages[0].evidencePaths = ['tests/contract-proof.mjs'];
  assert.throws(() => verifyPlatformPlan(manifest, {root}), /file does not exist: tests\/missing-record.json/);
}));

test('capability evidence cannot point to directories or escape through symlinks', () => fixture(({root, manifest}) => {
  manifest.capabilities[0].evidencePaths = ['tests'];
  assert.throws(() => verifyPlatformPlan(manifest, {root}), /must resolve to a file inside the repository/);
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'ta-platform-outside-'));
  try {
    fs.writeFileSync(path.join(outside, 'record.json'), '{}');
    fs.symlinkSync(path.join(outside, 'record.json'), path.join(root, 'tests', 'linked.json'));
    manifest.capabilities[0].evidencePaths = ['tests/linked.json'];
    assert.throws(() => verifyPlatformPlan(manifest, {root}), /must resolve to a file inside the repository/);
  } finally { fs.rmSync(outside, {recursive: true, force: true}); }
}));

test('path rules preserve directory boundaries and reject traversal and absolute paths', () => fixture(({root, manifest}) => {
  for (const value of ['../outside', 'docs/../outside', '/tmp/evidence', 'C:/evidence', 'docs\\evidence', './docs/file', 'docs//file', 'docs/']) assert.equal(isRepositoryPath(value), false, value);
  assert.equal(isRepositoryPath('.github/'), false);
  assert.equal(isRepositoryPath('.github/', {scope: true}), true);
  manifest.workPackages[0].changeScopes = ['../'];
  assert.throws(() => verifyPlatformPlan(manifest, {root}), /unsafe path/);
}));

test('a PR declares its work, engineering needs, scenario and existing evidence', () => fixture(({root, manifest}) => {
  const result = verifyPlatformPlan(manifest, {root, prEvent: event(body), changedFiles: ['docs/PLATFORM_MASTER_PLAN.md', 'dist/index.html']});
  assert.equal(result.prChecked, true);
  assert.equal(result.changedFilesChecked, 2);
  assert.throws(() => verifyPlatformPlan(manifest, {root, prEvent: event('Fix platform.')}), /Work-Package: declaration/);
  assert.throws(() => verifyPlatformPlan(manifest, {root, prEvent: event(`<!--\n${body}\n-->`)}), /Work-Package: declaration/);
  assert.throws(() => verifyPlatformPlan(manifest, {root, prEvent: event(`\`\`\`text\n${body}\n\`\`\``)}), /Work-Package: declaration/);
}));

test('PR declarations cannot name unrelated requirements or hide unsupported code changes', () => fixture(({root, manifest}) => {
  assert.throws(() => verifyPlatformPlan(manifest, {root, prEvent: event(body.replace('Requirements: REQ-001', 'Requirements: REQ-002'))}), /REQ-002 does not belong/);
  assert.throws(() => verifyPlatformPlan(manifest, {root, prEvent: event(body.replace('Scenarios: SCN-001', 'Scenarios: SCN-002'))}), /SCN-002 does not belong/);
  assert.throws(() => verifyPlatformPlan(manifest, {root, prEvent: event(body), changedFiles: ['dist/converter.js']}), /outside the declared work-package/);
  assert.throws(() => verifyPlatformPlan(manifest, {root, prEvent: event(body), changedFiles: ['docs-unrelated/file.md']}), /outside the declared work-package/);
  assert.throws(() => verifyPlatformPlan(manifest, {root, prEvent: event(`${body}\nWork-Package: WP-002`)}), /exactly one nonempty Work-Package/);
}));

test('an additional work package cannot lend its scope without its own requirement and scenario', () => fixture(({root, manifest}) => {
  const borrowed = body.replace('Work-Package: WP-001', 'Work-Package: WP-001, WP-002');
  const check = value => verifyPlatformPlan(manifest, {root, prEvent: event(value), changedFiles: ['dist/converter.js']});
  assert.throws(() => check(borrowed), error => /WP-002 has no associated requirement/.test(error.message) && /WP-002 has no associated scenario/.test(error.message));
  assert.throws(() => check(borrowed.replace('Requirements: REQ-001', 'Requirements: REQ-001, REQ-002')), /WP-002 has no associated scenario/);
  assert.throws(() => check(borrowed.replace('Scenarios: SCN-001', 'Scenarios: SCN-001, SCN-002')), /WP-002 has no associated requirement/);
}));

test('multiple work packages with explicitly associated needs and scenarios may share one PR', () => fixture(({root, manifest}) => {
  const declared = body.replace('Work-Package: WP-001', 'Work-Package: WP-001, WP-002')
    .replace('Requirements: REQ-001', 'Requirements: REQ-001, REQ-002')
    .replace('Scenarios: SCN-001', 'Scenarios: SCN-001, SCN-002');
  const result = verifyPlatformPlan(manifest, {root, prEvent: event(declared), changedFiles: ['dist/index.html', 'dist/converter.js']});
  assert.equal(result.prChecked, true);
  assert.equal(result.changedFilesChecked, 2);
}));

test('PR evidence and integration explanations cannot be empty placeholders', () => fixture(({root, manifest}) => {
  assert.throws(() => verifyPlatformPlan(manifest, {root, prEvent: event(body.replace('tests/contract-proof.mjs', '../outside'))}), /safe repository file path/);
  assert.throws(() => verifyPlatformPlan(manifest, {root, prEvent: event(body.replace(/Integration-Impact:.*/, 'Integration-Impact: TODO'))}), /concrete project\/data\/workflow impact/);
  assert.throws(() => verifyPlatformPlan(manifest, {root, changedFiles: ['dist/index.html']}), /requires a PR declaration/);
}));

test('CLI checks the real Git diff and rejects malformed arguments', () => fixture(({root, write, manifest}) => {
  const git = (...args) => execFileSync('git', args, {cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']}).trim();
  write('docs/planning/platform-plan.json', JSON.stringify(manifest));
  write('pr.json', JSON.stringify(event(body)));
  git('init', '-q');
  git('add', '.');
  git('-c', 'user.name=Planning Test', '-c', 'user.email=planning@example.invalid', 'commit', '-qm', 'Fixture baseline');
  const base = git('rev-parse', 'HEAD');
  write('dist/index.html', '<main>Same project shell</main>');
  git('add', 'dist/index.html');
  git('-c', 'user.name=Planning Test', '-c', 'user.email=planning@example.invalid', 'commit', '-qm', 'In-scope change');
  assert.equal(runPlatformPlanCLI(['--pr-event', 'pr.json', '--base-ref', base], {cwd: root}).changedFilesChecked, 1);
  write('dist/converter.js', '// Unrelated implementation change');
  git('add', 'dist/converter.js');
  git('-c', 'user.name=Planning Test', '-c', 'user.email=planning@example.invalid', 'commit', '-qm', 'Out-of-scope change');
  assert.throws(() => runPlatformPlanCLI(['--pr-event', 'pr.json', '--base-ref', base], {cwd: root}), /outside the declared work-package/);
  assert.throws(() => runPlatformPlanCLI(['--base-ref', base], {cwd: root}), /requires --pr-event/);
  assert.throws(() => runPlatformPlanCLI(['--manifest'], {cwd: root}), /Missing value/);
  assert.throws(() => runPlatformPlanCLI(['--manifest', 'x', '--manifest', 'y'], {cwd: root}), /Unknown or repeated/);
}));
