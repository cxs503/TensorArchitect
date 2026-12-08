#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Exercise runtime restoration using an actual release pin and runtime archive.
 *
 * Usage:
 *   node scripts/validate-native-dwg-restoration.mjs PIN.json RUNTIME.zip [REPORT.json]
 *
 * The first restore uses the restorer's default fetch and the immutable GitHub
 * release URL. NATIVE_DWG_RESTORE_LOCAL_ONLY=1 substitutes only that download
 * with the supplied archive's real, pinned bytes. Reports distinguish the modes.
 * These checks do not execute WebAssembly or assess CAD conversion capability.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {restoreNativeDwgAssets} from './restore-native-dwg-assets.mjs';

const EXPECTED_NAMES = [
  'native-dwg-engine.js', 'native-dwg-engine.wasm', 'GPL-3.0.txt',
  'PROVENANCE.json', 'corresponding-source.zip',
];
const WASM_MAGIC = Buffer.from([0, 97, 115, 109, 1, 0, 0, 0]);
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const clone = value => JSON.parse(JSON.stringify(value));
const outputDirectory = root => path.join(root, 'dist', 'vendor', 'native-dwg');

// Locate a real member without changing the archive, so corruption cases alter
// precisely one field or byte in an otherwise accepted release artifact.
function locateMember(bytes, wanted) {
  assert.ok(bytes.length >= 22, 'Runtime ZIP is too short');
  const end = bytes.length - 22;
  assert.equal(bytes.readUInt32LE(end), 0x06054b50, 'Runtime ZIP needs a complete EOCD');
  assert.equal(bytes.readUInt16LE(end + 20), 0, 'Runtime ZIP comment is unsupported');
  const count = bytes.readUInt16LE(end + 10);
  assert.equal(count, EXPECTED_NAMES.length, 'Runtime ZIP must contain the five pinned assets');
  let at = bytes.readUInt32LE(end + 16);
  for (let i = 0; i < count; i++) {
    assert.ok(at + 46 <= end, 'Runtime ZIP central directory is truncated');
    assert.equal(bytes.readUInt32LE(at), 0x02014b50, 'Runtime ZIP central header is invalid');
    const nameLength = bytes.readUInt16LE(at + 28);
    const extraLength = bytes.readUInt16LE(at + 30);
    const commentLength = bytes.readUInt16LE(at + 32);
    const next = at + 46 + nameLength + extraLength + commentLength;
    assert.ok(next <= end, 'Runtime ZIP central entry is truncated');
    const name = bytes.subarray(at + 46, at + 46 + nameLength).toString('utf8');
    if (name === wanted) {
      const localOffset = bytes.readUInt32LE(at + 42);
      assert.ok(localOffset + 30 <= bytes.length, 'Runtime ZIP local header is truncated');
      assert.equal(bytes.readUInt32LE(localOffset), 0x04034b50);
      assert.equal(bytes.readUInt16LE(localOffset + 8), 0, 'Runtime ZIP must use stored members');
      const payloadOffset = localOffset + 30 + bytes.readUInt16LE(localOffset + 26)
        + bytes.readUInt16LE(localOffset + 28);
      const payloadBytes = bytes.readUInt32LE(localOffset + 18);
      assert.ok(payloadOffset + payloadBytes <= bytes.length, 'Runtime ZIP member is truncated');
      return {centralOffset: at, localOffset, payloadOffset, payloadBytes};
    }
    at = next;
  }
  throw new Error('Required runtime member was not found: ' + wanted);
}

function verifyPublishedFiles(root, pin) {
  const directory = outputDirectory(root);
  assert.deepEqual(fs.readdirSync(directory).sort(), [...EXPECTED_NAMES].sort(),
    'Restoration must publish exactly the five runtime assets, without temporary leftovers');
  for (const file of pin.files) {
    const filename = path.join(directory, file.name);
    const stat = fs.lstatSync(filename);
    assert.ok(stat.isFile() && !stat.isSymbolicLink(), 'Restored assets must be regular files');
    assert.equal(stat.size, file.bytes, 'Restored asset size differs: ' + file.name);
    const bytes = fs.readFileSync(filename);
    assert.equal(sha256(bytes), file.sha256, 'Restored asset digest differs: ' + file.name);
    if (file.name === 'native-dwg-engine.wasm') {
      assert.ok(bytes.subarray(0, 8).equals(WASM_MAGIC), 'The real pinned asset must be WebAssembly');
    }
  }
}

function verifyNoPublishedFiles(root) {
  const directory = outputDirectory(root);
  if (fs.existsSync(directory)) {
    assert.deepEqual(fs.readdirSync(directory), [], 'Rejected input must not publish asset files');
  }
}

function fixtureFetch(bytes, expectedURL, counter) {
  return async (url, options = {}) => {
    counter.calls++;
    assert.equal(url, expectedURL, 'Restoration requested an unpinned URL');
    assert.notEqual(options.signal?.aborted, true, 'Download signal was already aborted');
    return new Response(bytes, {
      status: 200,
      headers: {'content-type': 'application/zip', 'content-length': String(bytes.length)},
    });
  };
}

async function main() {
  const [pinArgument, archiveArgument, reportArgument, ...extra] = process.argv.slice(2);
  if (!pinArgument || !archiveArgument || extra.length) {
    throw new Error('Usage: node scripts/validate-native-dwg-restoration.mjs PIN.json RUNTIME.zip [REPORT.json]');
  }
  const localOnly = process.env.NATIVE_DWG_RESTORE_LOCAL_ONLY === '1';
  const report = {
    format: 'tensorarchitect-native-dwg-restoration-validation',
    schemaVersion: 1,
    startedAt: new Date().toISOString(),
    mode: localOnly ? 'actual-archive-fixture-only' : 'github-release-and-actual-archive-fixtures',
    scope: 'Runtime asset restoration only; WebAssembly execution and CAD conversion are not assessed.',
    actualGitHubReleaseDownload: false,
    runtimeArchive: null,
    checks: [],
    temporaryDirectoryRemoved: false,
  };
  let temporaryRoot;
  const check = async (name, action) => {
    try {
      const details = await action();
      report.checks.push({name, passed: true, ...details});
      return true;
    } catch (error) {
      report.checks.push({name, passed: false, error: String(error.message ?? error).slice(0,2000)});
      return false;
    }
  };
  try {
    const pin = JSON.parse(fs.readFileSync(path.resolve(pinArgument), 'utf8'));
    assert.equal(pin.format, 'tensorarchitect-native-dwg-runtime-pin');
    assert.equal(pin.schemaVersion, 1);
    assert.equal(pin.status, 'validated', 'Only an actual validated runtime pin may be used');
    assert.match(pin.url, /^https:\/\/github\.com\/cxs503\/TensorArchitect\/releases\/download\/native-dwg-wasm-[a-f0-9]{40}\/TensorArchitect-native-dwg-runtime\.zip$/);
    assert.ok(Array.isArray(pin.files), 'Runtime pin needs an asset list');
    assert.deepEqual(pin.files.map(file => file.name).sort(), [...EXPECTED_NAMES].sort());
    assert.match(pin.sha256, /^[a-f0-9]{64}$/);
    const archivePath = path.resolve(archiveArgument);
    const archiveStat = fs.statSync(archivePath);
    assert.ok(archiveStat.isFile() && archiveStat.size >= 1000 && archiveStat.size <= 32 * 1024 * 1024);
    const archive = fs.readFileSync(archivePath);
    assert.equal(archive.length, pin.bytes, 'Supplied archive does not match the actual pin size');
    assert.equal(sha256(archive), pin.sha256, 'Supplied archive does not match the actual pin digest');
    const wasm = locateMember(archive, 'native-dwg-engine.wasm');
    assert.ok(wasm.payloadBytes >= 8);
    assert.ok(archive.subarray(wasm.payloadOffset, wasm.payloadOffset + 8).equals(WASM_MAGIC));
    const wasmPin = pin.files.find(file => file.name === 'native-dwg-engine.wasm');
    assert.equal(wasm.payloadBytes, wasmPin.bytes);
    assert.equal(sha256(archive.subarray(wasm.payloadOffset, wasm.payloadOffset + wasm.payloadBytes)), wasmPin.sha256);
    report.runtimeArchive = {
      url: pin.url, bytes: archive.length, sha256: pin.sha256,
      sourceCommit: pin.sourceCommit ?? null,
      wasm: {bytes: wasmPin.bytes, sha256: wasmPin.sha256},
      fixtureOrigin: 'Provided actual runtime archive, verified against the release pin before mutation',
    };
    temporaryRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'tensorarchitect-native-dwg-restoration-'));
    const project = (name, selectedPin = pin) => {
      const root = path.join(temporaryRoot, name);
      fs.mkdirSync(path.join(root, 'native'), {recursive: true});
      fs.writeFileSync(path.join(root, 'native/native-dwg-runtime.json'), JSON.stringify(selectedPin) + '\n', {flag:'wx'});
      return root;
    };
    const root = project('fresh-and-cache');
    const cold = await check('freshDirectoryRestoresPinnedRuntime', async () => {
      assert.equal(fs.existsSync(outputDirectory(root)), false);
      const counter = {calls: 0};
      // Omit fetchImpl entirely in the default mode: this is a real release download.
      const result = localOnly
        ? await restoreNativeDwgAssets({projectRoot:root, fetchImpl:fixtureFetch(archive, pin.url, counter)})
        : await restoreNativeDwgAssets({projectRoot:root});
      assert.equal(result.downloaded, true);
      assert.equal(result.files, EXPECTED_NAMES.length);
      assert.equal(result.sha256, pin.sha256);
      if (localOnly) assert.equal(counter.calls, 1);
      verifyPublishedFiles(root, pin);
      report.actualGitHubReleaseDownload = !localOnly;
      return {downloadSource: localOnly ? 'actual-pinned-archive-fixture' : 'restorer-default-fetch-github-release', assetsVerified: pin.files.length};
    });
    await check('secondRestoreUsesCacheWithoutNetwork', async () => {
      assert.ok(cold, 'Fresh restoration did not pass; cache verification is blocked');
      let calls = 0;
      const result = await restoreNativeDwgAssets({projectRoot:root, fetchImpl:async () => {
        calls++; throw new Error('Cached restoration attempted a forbidden network request');
      }});
      assert.equal(result.downloaded, false);
      assert.equal(calls, 0);
      verifyPublishedFiles(root, pin);
      return {networkRequests: calls, assetsVerified: pin.files.length};
    });
    await check('corruptLocalWasmIsRestoredFromActualArchive', async () => {
      assert.ok(cold, 'Fresh restoration did not pass; repair verification is blocked');
      const filename = path.join(outputDirectory(root), 'native-dwg-engine.wasm');
      const damaged = fs.readFileSync(filename);
      damaged[Math.floor(damaged.length / 2)] ^= 1;
      fs.writeFileSync(filename, damaged);
      assert.notEqual(sha256(fs.readFileSync(filename)), wasmPin.sha256);
      const counter = {calls: 0};
      const result = await restoreNativeDwgAssets({projectRoot:root, fetchImpl:fixtureFetch(archive, pin.url, counter)});
      assert.equal(result.downloaded, true);
      assert.equal(counter.calls, 1);
      verifyPublishedFiles(root, pin);
      return {downloadSource: 'actual-pinned-archive-fixture', downloadCalls: counter.calls, repairedWasmSHA256: wasmPin.sha256};
    });
    await check('tamperedArchiveIsRejectedByPinnedDigest', async () => {
      const rejectedRoot = project('tampered-payload');
      const damaged = Buffer.from(archive);
      damaged[wasm.payloadOffset + Math.min(64, wasm.payloadBytes - 1)] ^= 1;
      const counter = {calls: 0};
      await assert.rejects(() => restoreNativeDwgAssets({projectRoot:rejectedRoot,
        fetchImpl:fixtureFetch(damaged, pin.url, counter)}), /archive checksum mismatch/i);
      assert.equal(counter.calls, 1);
      verifyNoPublishedFiles(rejectedRoot);
      return {downloadCalls: counter.calls, publishedFiles: 0};
    });
    await check('duplicatePinFilenameIsRejectedBeforeDownload', async () => {
      const duplicate = clone(pin);
      duplicate.files[duplicate.files.length - 1] = {...duplicate.files[0]};
      const rejectedRoot = project('duplicate-pin', duplicate);
      let calls = 0;
      await assert.rejects(() => restoreNativeDwgAssets({projectRoot:rejectedRoot, fetchImpl:async () => {
        calls++; throw new Error('Duplicate pin reached the network');
      }}), /duplicate.*pin/i);
      assert.equal(calls, 0);
      verifyNoPublishedFiles(rejectedRoot);
      return {networkRequests: calls, publishedFiles: 0};
    });
    for (const scenario of [
      {name: 'centralFlagsMismatchRejectedAfterRepinning', directory:'central-flags-mismatch',
        offset:8, mutate: value => value ^ 0x800},
      {name: 'centralEncryptionFlagRejectedAfterRepinning', directory:'central-encryption-flag',
        offset:8, mutate: value => value | 1},
      {name: 'centralDiskStartRejectedAfterRepinning', directory:'central-disk-start',
        offset:34, mutate: () => 1},
    ]) {
      await check(scenario.name, async () => {
        const damaged = Buffer.from(archive);
        const offset = wasm.centralOffset + scenario.offset;
        const before = damaged.readUInt16LE(offset), after = scenario.mutate(before);
        assert.notEqual(after, before, 'The corruption case must change the selected field');
        damaged.writeUInt16LE(after, offset);
        const repinned = {...clone(pin), sha256:sha256(damaged), bytes:damaged.length};
        assert.notEqual(repinned.sha256, pin.sha256);
        const rejectedRoot = project(scenario.directory, repinned);
        const counter = {calls: 0};
        await assert.rejects(() => restoreNativeDwgAssets({projectRoot:rejectedRoot,
          fetchImpl:fixtureFetch(damaged, repinned.url, counter)}), /archive|directory|central|ZIP/i);
        assert.equal(counter.calls, 1);
        verifyNoPublishedFiles(rejectedRoot);
        return {archiveDigestUpdated: true, memberPayloadsUnchanged: true,
          centralFieldOffset: scenario.offset, before, after, publishedFiles: 0};
      });
    }
  } catch (error) {
    report.checks.push({name:'actualRuntimeFixtureAndHarnessSetup', passed:false,
      error:String(error.message ?? error).slice(0,2000)});
  } finally {
    if (temporaryRoot) {
      try {
        fs.rmSync(temporaryRoot, {recursive:true, force:true});
        report.temporaryDirectoryRemoved = !fs.existsSync(temporaryRoot);
      } catch (error) {
        report.checks.push({name:'temporaryDirectoryCleanup', passed:false,
          error:String(error.message ?? error).slice(0,2000)});
      }
    }
  }
  report.completedAt = new Date().toISOString();
  report.failedChecks = report.checks.filter(result => !result.passed).length;
  report.passed = report.failedChecks === 0 && report.checks.length === 8;
  report.status = report.passed ? (localOnly ? 'passed-local-fixture' : 'passed') : 'failed';
  const json = JSON.stringify(report, null, 2) + '\n';
  if (reportArgument) {
    const target = path.resolve(reportArgument);
    fs.mkdirSync(path.dirname(target), {recursive:true});
    fs.writeFileSync(target, json);
    process.stdout.write(JSON.stringify({status:report.status,checks:report.checks.length,failedChecks:report.failedChecks,actualGitHubReleaseDownload:report.actualGitHubReleaseDownload,temporaryDirectoryRemoved:report.temporaryDirectoryRemoved})+'\n');
  } else {
    process.stdout.write(json);
  }
  if (!report.passed) process.exitCode = 1;
}

main().catch(error => {
  process.stderr.write(String(error.message ?? error) + '\n');
  process.exitCode = 2;
});
