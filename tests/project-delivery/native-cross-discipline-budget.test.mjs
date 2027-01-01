import test from 'node:test';

// Execute the existing synthetic professional replays without an output directory.
// Keep them separate so a failure identifies the exact required regression.
test('native cross-discipline budget: verified native and mapped source binding', async () => {
  await import('../../scripts/project-acceptance/test-combined-mapped-budget.mjs');
});
test('native cross-discipline budget: native inventory, blocked scopes and rate replay', async () => {
  await import('../../scripts/project-acceptance/test-combined-native-budget-replay.mjs');
});
test('native cross-discipline budget: material and labour scope identity', async () => {
  await import('../../scripts/project-acceptance/test-native-budget-kind-scope.mjs');
});
