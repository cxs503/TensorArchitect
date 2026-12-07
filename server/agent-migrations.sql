-- Agent tasks and reusable, source-bound tools share the existing private mission database.
CREATE TABLE IF NOT EXISTS agent_tasks (
  id TEXT PRIMARY KEY,
  owner_scope TEXT NOT NULL,
  create_key TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK(revision >= 1),
  status TEXT NOT NULL,
  stage TEXT NOT NULL,
  title TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  snapshot_json TEXT NOT NULL CHECK(length(snapshot_json) <= 1800000),
  UNIQUE(owner_scope, create_key)
);
CREATE INDEX IF NOT EXISTS agent_tasks_owner_updated ON agent_tasks(owner_scope, updated_at DESC);
CREATE TABLE IF NOT EXISTS agent_task_versions (
  task_id TEXT NOT NULL REFERENCES agent_tasks(id),
  owner_scope TEXT NOT NULL,
  iteration INTEGER NOT NULL,
  revision INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  snapshot_json TEXT NOT NULL CHECK(length(snapshot_json) <= 1800000),
  PRIMARY KEY(task_id, iteration)
);
CREATE TABLE IF NOT EXISTS agent_modules (
  owner_scope TEXT NOT NULL,
  id TEXT NOT NULL,
  code_hash TEXT NOT NULL CHECK(length(code_hash) = 64),
  asset_hash TEXT NOT NULL CHECK(length(asset_hash) = 64),
  name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  reuse_count INTEGER NOT NULL DEFAULT 0,
  module_json TEXT NOT NULL CHECK(length(module_json) <= 800000),
  PRIMARY KEY(owner_scope, id)
);
CREATE INDEX IF NOT EXISTS agent_modules_owner_updated ON agent_modules(owner_scope, updated_at DESC);
