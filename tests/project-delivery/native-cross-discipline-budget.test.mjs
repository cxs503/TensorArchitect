import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const run = (program, args) => execFileSync(program, args, {
  cwd: root, encoding: 'utf8', timeout: 120000, maxBuffer: 4 * 1024 * 1024,
  stdio: ['ignore', 'pipe', 'pipe'],
});
const script = name => `scripts/project-acceptance/${name}`;
const python = process.env.PYTHON || 'python';

// Produce fresh engine outputs for the independent receiver, not retained fixtures.
// Use isolated paths and clean up even when a producer or receiver fails.
async function withReplay(name, receive) {
  const directory = await mkdtemp(join(tmpdir(), 'ta-budget-replay-'));
  try {
    console.log(run(process.execPath, [script(name), directory]));
    await receive(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

test('native cross-discipline budget: verified native and mapped source binding', async () => {
  await withReplay('test-combined-mapped-budget.mjs', async directory => {
    console.log(run(python, [script('test-native-budget-revision-source.py'), directory]));
  });
});
test('native cross-discipline budget: native inventory, blocked scopes and rate replay', async () => {
  await import('../../scripts/project-acceptance/test-combined-native-budget-replay.mjs');
});
test('native cross-discipline budget: material and labour scope identity', async () => {
  await withReplay('test-native-budget-kind-scope.mjs', async directory => {
    const archive = join(directory, 'kind.zip');
    run(python, ['-c', 'import sys,zipfile; from pathlib import Path; p=Path(sys.argv[1]); z=zipfile.ZipFile(sys.argv[2], "x"); [z.write(p/(u+".json"),u+".json") for u in ("residential","office")]; z.close()', directory, archive]);
    console.log(run(python, [script('test-native-budget-revision-integrity.py'), archive]));
    console.log(run(python, [script('test-native-budget-revision-receipt.py'), archive, join(directory, 'receipts')]));
  });
});
