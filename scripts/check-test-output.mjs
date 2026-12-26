import fs from 'node:fs';
import {spawnSync} from 'node:child_process';

// Keep complete TAP evidence up to an explicit bound, not Node's 1 MiB default.
export function runTestOutput(args, logPath, {maxBuffer = 16 * 1024 * 1024} = {}) {
  const env = {...process.env};
  delete env.NODE_TEST_CONTEXT; // This is an independent top-level test invocation.
  const result = spawnSync(process.execPath, args, {encoding:'utf8', maxBuffer, env});
  const stdout = result.stdout ?? '';
  const stderr = result.stderr ?? '';
  const diagnostic = result.error ? `\n# test runner error: ${result.error.code ?? result.error.message}\n` : '';
  fs.writeFileSync(logPath, stdout + stderr + diagnostic);
  if (result.error || result.status !== 0 || result.signal) {
    // The complete captured output remains in the artifact; bound parent output.
    throw new Error(`Test process failed: ${result.error?.code ?? result.status ?? result.signal}; see ${logPath}\n${(stdout + stderr).slice(-65536)}`);
  }
  const passed = Number(stdout.match(/^# pass (\d+)$/m)?.[1]);
  const failed = Number(stdout.match(/^# fail (\d+)$/m)?.[1]);
  if (!Number.isFinite(passed) || failed !== 0) throw new Error('Test summary missing or failing');
  return {passed,failed};
}
