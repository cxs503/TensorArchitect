import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {runTestOutput} from '../scripts/check-test-output.mjs';

test('runner retains more than one MiB and rejects overflow, failed or absent summaries', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tensorarchitect-tap-'));
  const log = path.join(dir, 'results.tap');
  const large = 'process.stdout.write("# " + "x".repeat(1100000) + "\\n# pass 1\\n# fail 0\\n")';
  try {
    assert.deepEqual(runTestOutput(['-e',large],log),{passed:1,failed:0});
    assert.equal(fs.statSync(log).size,1100021);
    const fixture = path.join(dir,'large.test.mjs');
    fs.writeFileSync(fixture, `import test from 'node:test'; test('large output',()=>console.log('x'.repeat(1100000)));`);
    assert.deepEqual(runTestOutput(['--test','--test-reporter=tap',fixture],log),{passed:1,failed:0});
    assert.ok(fs.statSync(log).size > 1024*1024);
    assert.throws(()=>runTestOutput(['-e',large],log,{maxBuffer:1024*1024}),/ENOBUFS/);
    assert.match(fs.readFileSync(log,'utf8'),/test runner error: ENOBUFS/);
    assert.throws(()=>runTestOutput(['-e','console.log("# pass 1\\n# fail 0");process.exitCode=1'],log),/Test process failed/);
    assert.throws(()=>runTestOutput(['-e','console.log("# pass 1\\n# fail 1")'],log),/summary missing or failing/);
    assert.throws(()=>runTestOutput(['-e','console.log("# pass 1")'],log),/summary missing or failing/);
  } finally { fs.rmSync(dir,{recursive:true,force:true}); }
});
