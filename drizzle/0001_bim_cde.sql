-- Common data environment: metadata in D1; immutable snapshot bytes in private R2.
CREATE TABLE cde_workspaces (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 200),
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE cde_members (
  workspace_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('owner','editor','reviewer','viewer')),
  revision INTEGER NOT NULL DEFAULT 1 CHECK(revision >= 1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY(workspace_id,user_id),
  FOREIGN KEY(workspace_id) REFERENCES cde_workspaces(id) ON DELETE RESTRICT
);
--> statement-breakpoint
CREATE INDEX cde_members_user ON cde_members(user_id,workspace_id);
--> statement-breakpoint
CREATE TABLE cde_models (
  workspace_id TEXT NOT NULL,
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK(revision >= 1),
  sha256 TEXT NOT NULL CHECK(length(sha256)=64),
  object_key TEXT NOT NULL,
  bytes INTEGER NOT NULL CHECK(bytes > 0 AND bytes <= 16777216),
  created_by TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY(workspace_id,id),
  FOREIGN KEY(workspace_id) REFERENCES cde_workspaces(id) ON DELETE RESTRICT
);
--> statement-breakpoint
CREATE TABLE cde_model_versions (
  workspace_id TEXT NOT NULL,
  model_id TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK(revision >= 1),
  name TEXT NOT NULL,
  sha256 TEXT NOT NULL CHECK(length(sha256)=64),
  object_key TEXT NOT NULL,
  bytes INTEGER NOT NULL CHECK(bytes > 0 AND bytes <= 16777216),
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY(workspace_id,model_id,revision),
  FOREIGN KEY(workspace_id,model_id) REFERENCES cde_models(workspace_id,id) ON DELETE RESTRICT
);
--> statement-breakpoint
CREATE TRIGGER cde_model_versions_no_update BEFORE UPDATE ON cde_model_versions BEGIN SELECT RAISE(ABORT,'CDE model versions are immutable'); END;
--> statement-breakpoint
CREATE TRIGGER cde_model_versions_no_delete BEFORE DELETE ON cde_model_versions BEGIN SELECT RAISE(ABORT,'CDE model versions are immutable'); END;
--> statement-breakpoint
CREATE TABLE cde_issues (
  workspace_id TEXT NOT NULL,
  model_id TEXT NOT NULL,
  id TEXT NOT NULL,
  model_revision INTEGER NOT NULL,
  revision INTEGER NOT NULL CHECK(revision >= 1),
  title TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('open','in-progress','resolved','accepted')),
  issue_json TEXT NOT NULL CHECK(json_valid(issue_json) AND length(CAST(issue_json AS BLOB)) <= 131072),
  created_by TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY(workspace_id,model_id,id),
  FOREIGN KEY(workspace_id,model_id,model_revision) REFERENCES cde_model_versions(workspace_id,model_id,revision) ON DELETE RESTRICT
);
--> statement-breakpoint
CREATE TABLE cde_issue_versions (
  workspace_id TEXT NOT NULL,
  model_id TEXT NOT NULL,
  issue_id TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK(revision >= 1),
  model_revision INTEGER NOT NULL,
  issue_json TEXT NOT NULL CHECK(json_valid(issue_json)),
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY(workspace_id,model_id,issue_id,revision),
  FOREIGN KEY(workspace_id,model_id,issue_id) REFERENCES cde_issues(workspace_id,model_id,id) ON DELETE RESTRICT,
  FOREIGN KEY(workspace_id,model_id,model_revision) REFERENCES cde_model_versions(workspace_id,model_id,revision) ON DELETE RESTRICT
);
--> statement-breakpoint
CREATE TRIGGER cde_issue_versions_no_update BEFORE UPDATE ON cde_issue_versions BEGIN SELECT RAISE(ABORT,'CDE issue versions are immutable'); END;
--> statement-breakpoint
CREATE TRIGGER cde_issue_versions_no_delete BEFORE DELETE ON cde_issue_versions BEGIN SELECT RAISE(ABORT,'CDE issue versions are immutable'); END;
--> statement-breakpoint
CREATE TABLE cde_jobs (
  workspace_id TEXT NOT NULL,
  id TEXT NOT NULL,
  model_id TEXT NOT NULL,
  model_revision INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('bim-checks')),
  status TEXT NOT NULL CHECK(status IN ('queued','running','completed','failed','cancelled')),
  revision INTEGER NOT NULL CHECK(revision >= 1),
  requested_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts >= 0),
  lease_token TEXT,
  lease_until INTEGER,
  cancel_requested INTEGER NOT NULL DEFAULT 0 CHECK(cancel_requested IN (0,1)),
  dispatch_state TEXT NOT NULL CHECK(dispatch_state IN ('pending','sent','error','unconfigured')),
  result_key TEXT,
  result_sha256 TEXT,
  result_bytes INTEGER,
  error_code TEXT,
  PRIMARY KEY(workspace_id,id),
  FOREIGN KEY(workspace_id,model_id,model_revision) REFERENCES cde_model_versions(workspace_id,model_id,revision) ON DELETE RESTRICT
);
--> statement-breakpoint
CREATE INDEX cde_jobs_status ON cde_jobs(workspace_id,status,created_at);
--> statement-breakpoint
CREATE TABLE cde_audit (
  id TEXT PRIMARY KEY NOT NULL,
  workspace_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  action TEXT NOT NULL,
  object_id TEXT NOT NULL,
  details_json TEXT NOT NULL CHECK(json_valid(details_json)),
  created_at TEXT NOT NULL,
  FOREIGN KEY(workspace_id) REFERENCES cde_workspaces(id) ON DELETE RESTRICT
);
--> statement-breakpoint
CREATE INDEX cde_audit_workspace_time ON cde_audit(workspace_id,created_at,id);
--> statement-breakpoint
CREATE TRIGGER cde_audit_no_update BEFORE UPDATE ON cde_audit BEGIN SELECT RAISE(ABORT,'CDE audit events are immutable'); END;
--> statement-breakpoint
CREATE TRIGGER cde_audit_no_delete BEFORE DELETE ON cde_audit BEGIN SELECT RAISE(ABORT,'CDE audit events are immutable'); END;
