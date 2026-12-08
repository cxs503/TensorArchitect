-- Additive, repeatable production-input storage. Existing project/CDE tables are unchanged.
CREATE TABLE IF NOT EXISTS production_workspaces (
  id TEXT PRIMARY KEY NOT NULL,
  owner_id TEXT NOT NULL,
  name TEXT NOT NULL,
  synthetic INTEGER NOT NULL DEFAULT 0 CHECK (synthetic IN (0, 1)),
  revision INTEGER NOT NULL CHECK (revision >= 1 AND revision <= 500),
  workspace_json TEXT NOT NULL CHECK (json_valid(workspace_json)),
  bytes INTEGER NOT NULL CHECK (bytes = length(CAST(workspace_json AS BLOB)) AND bytes <= 1900000),
  sha256 TEXT NOT NULL CHECK (length(sha256) = 64),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (id, owner_id)
);
CREATE INDEX IF NOT EXISTS production_workspaces_owner_updated ON production_workspaces(owner_id, updated_at);
CREATE TABLE IF NOT EXISTS production_workspace_revisions (
  workspace_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  name TEXT NOT NULL,
  synthetic INTEGER NOT NULL DEFAULT 0 CHECK (synthetic IN (0, 1)),
  revision INTEGER NOT NULL CHECK (revision >= 1 AND revision <= 500),
  workspace_json TEXT NOT NULL CHECK (json_valid(workspace_json)),
  bytes INTEGER NOT NULL CHECK (bytes = length(CAST(workspace_json AS BLOB)) AND bytes <= 1900000),
  sha256 TEXT NOT NULL CHECK (length(sha256) = 64),
  created_at TEXT NOT NULL,
  PRIMARY KEY (workspace_id, revision),
  FOREIGN KEY (workspace_id, owner_id) REFERENCES production_workspaces(id, owner_id) ON DELETE RESTRICT ON UPDATE RESTRICT
);
CREATE INDEX IF NOT EXISTS production_workspace_revisions_owner ON production_workspace_revisions(owner_id, workspace_id);
CREATE TRIGGER IF NOT EXISTS production_workspace_revisions_immutable_update
BEFORE UPDATE ON production_workspace_revisions BEGIN
  SELECT RAISE(ABORT, 'production history is append-only');
END;
CREATE TRIGGER IF NOT EXISTS production_workspace_revisions_immutable_delete
BEFORE DELETE ON production_workspace_revisions BEGIN
  SELECT RAISE(ABORT, 'production history is append-only');
END;
