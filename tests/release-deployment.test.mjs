import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {beginRelease, failRelease, completeRelease, verifyReleaseReceipt, releaseRuntimeHashes, checkReleaseDependencies} from '../scripts/release-receipt.mjs';
import {cloudflareDeploymentProfile, parseCloudflareBuildArguments} from '../scripts/build-cloudflare.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const put = (root, name, value) => {
  const file = path.join(root, name);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value));
};
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tensorarchitect-release-test-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  put(root, 'package.json', {version: '0.10.0'});
  put(root, 'dist/index.html', '<!doctype html><title>Current release</title>');
  put(root, 'dist/app.js', 'export const current = true;');
  put(root, 'server/worker.js', 'export default {};');
  put(root, 'scripts/check.mjs', '// current check');
  put(root, 'tests/app.test.mjs', '// current test');
  put(root, 'native/native-dwg-runtime.json', {sourceCommit: 'a'.repeat(40), sha256: 'b'.repeat(64)});
  put(root, 'dist/downloads/source.zip', 'current source archive fixture');
  return root;
}
function finish(root, session) {
  const sourceHashes = releaseRuntimeHashes(root), tests = {passed: 7, failed: 0};
  const info = {version: '0.10.0', generatedAt: session.generatedAt, sourceRevision: 'fixture-current-source',
    sourceContentSHA256: hash(JSON.stringify(sourceHashes)), sourceHashes, tests};
  put(root, 'dist/build-info.json', {...info, verificationStatus: 'software-checks-passed'});
  put(root, 'dist/validation.json', {...info, status: 'software-checks-passed'});
  return completeRelease(root, session, {tests, workerValidation: {status: 'passed'}});
}

test('Cloudflare public profile has distinct mission credentials and no Access requirement', () => {
  const profile = cloudflareDeploymentProfile('public');
  assert.equal(profile.authentication.requiresAccess, false);
  assert.deepEqual(profile.profileBindings, [{name: 'PUBLIC_ACCESS_ENABLED', type: 'plain_text', text: 'true'}]);
  assert.ok(profile.requiredBindings.includes('PUBLIC_SESSION_SECRET'));
  assert.ok(profile.requiredBindings.includes('MISSION_PUBLIC_GATEWAY_TOKEN'));
  assert.ok(!profile.requiredBindings.some(name => name.startsWith('ACCESS_')));
  assert.ok(!profile.requiredBindings.includes('MISSION_GATEWAY_TOKEN'));
  assert.equal(profile.missionBindings.backendToken.name, 'MISSION_PUBLIC_SERVICE_TOKEN');
  assert.deepEqual(profile.bindingAlternatives.MISSION_GATEWAY, ['MISSION_GATEWAY_URL']);
  assert.ok(profile.requiredMigrations.includes('server/public-visitor-migrations.sql'));
  assert.ok(profile.requiredSecrets.every(secret => !Object.hasOwn(secret, 'text') && !Object.hasOwn(secret, 'value')));
});

test('Cloudflare default remains private and profile selection must be explicit and valid', () => {
  const profile = cloudflareDeploymentProfile();
  assert.equal(profile.authentication.requiresAccess, true);
  assert.equal(profile.profileBindings[0].text, 'false');
  assert.ok(profile.requiredBindings.includes('ACCESS_AUD'));
  assert.ok(profile.requiredBindings.includes('MISSION_GATEWAY_TOKEN'));
  assert.ok(!profile.requiredBindings.includes('PUBLIC_SESSION_SECRET'));
  assert.ok(!profile.requiredMigrations.includes('server/public-visitor-migrations.sql'));
  assert.equal(profile.missionBindings.backendToken.name, 'MISSION_SERVICE_TOKEN');
  assert.deepEqual(parseCloudflareBuildArguments([]), {profile: 'private'});
  assert.deepEqual(parseCloudflareBuildArguments(['--profile', 'public']), {profile: 'public'});
  assert.deepEqual(parseCloudflareBuildArguments(['--profile=public']), {profile: 'public'});
  assert.throws(() => parseCloudflareBuildArguments(['--profile', 'automatic']), /private or public/);
  assert.throws(() => parseCloudflareBuildArguments(['--profile', 'public', '--skip-checks']), /Usage/);
});

test('An old passed report cannot authorize publishing and starting a release invalidates an earlier receipt', t => {
  const root = fixture(t);
  put(root, 'dist/build-info.json', {verificationStatus: 'software-checks-passed'});
  assert.throws(() => verifyReleaseReceipt(root), /completed current release receipt/);
  finish(root, beginRelease(root, '0.10.0'));
  assert.equal(verifyReleaseReceipt(root).status, 'completed');
  beginRelease(root, '0.10.0');
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'dist/build-info.json'))).verificationStatus, 'release-in-progress');
  assert.throws(() => verifyReleaseReceipt(root), /completed current release receipt/);
});

test('A failure after software checks also invalidates public metadata and the receipt', t => {
  const root = fixture(t), session = beginRelease(root, '0.10.0');
  finish(root, session);
  failRelease(root, session);
  for (const file of ['dist/build-info.json', 'dist/validation.json', 'docs/release-validation.json']) {
    assert.equal(JSON.parse(fs.readFileSync(path.join(root, file))).status, 'release-failed');
  }
  assert.throws(() => verifyReleaseReceipt(root), /completed current release receipt/);
});

test('Receipt rejects changed runtime, test scripts, downloads and new static files', t => {
  for (const [name, expected] of [
    ['dist/app.js', /runtime sources/], ['tests/app.test.mjs', /build inputs/],
    ['native/native-dwg-runtime.json', /build inputs/],
    ['dist/downloads/source.zip', /static files and downloads/], ['dist/new-file.json', /static files and downloads/],
  ]) {
    const root = fixture(t);
    finish(root, beginRelease(root, '0.10.0'));
    put(root, name, 'changed after release');
    assert.throws(() => verifyReleaseReceipt(root), expected, name);
  }
});

test('Receipt requires actual passing gates and stable build inputs during the release', t => {
  const root = fixture(t), session = beginRelease(root, '0.10.0');
  assert.throws(() => completeRelease(root, session, {tests: {passed: 7, failed: 1}, workerValidation: {status: 'passed'}}), /passing current tests/);
  put(root, 'scripts/check.mjs', '// changed during validation');
  assert.throws(() => finish(root, session), /changed during the release/);
});

test('First-run Python bytecode is excluded while its actual source remains bound', t => {
  const root = fixture(t);
  put(root, 'scripts/geometry.py', 'print("actual validator source")');
  const session = beginRelease(root, '0.10.0');
  put(root, 'scripts/__pycache__/geometry.cpython-312.pyc', 'generated during the release');
  finish(root, session);
  assert.equal(verifyReleaseReceipt(root).status, 'completed');
  put(root, 'scripts/__pycache__/geometry.cpython-312.pyc', 'regenerated bytecode');
  assert.equal(verifyReleaseReceipt(root).status, 'completed');
  put(root, 'scripts/geometry.py', 'print("changed validator source")');
  assert.throws(() => verifyReleaseReceipt(root), /build inputs/);
});

test('Native dependency gate fails before publication with the exact missing module and repair', t => {
  const root = fixture(t);
  let invocation;
  assert.throws(() => checkReleaseDependencies(root, {python: '/test/python', run: (...args) => {
    invocation = args;
    return {status: 1, stdout: JSON.stringify({status: 'failed', missing: [{module: 'shapely', error: 'No module'}]})};
  }}), /Release dependency gate failed: shapely.*ci-geometry-requirements\.txt/);
  assert.equal(invocation[0], '/test/python');
  assert.equal(invocation[2].cwd, root);
  assert.equal(fs.existsSync(path.join(root, 'build/release-receipt.json')), false);
  assert.equal(fs.readFileSync(path.join(root, 'dist/downloads/source.zip'), 'utf8'), 'current source archive fixture');
});
