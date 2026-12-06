-- Small-model private object store. Complete objects and chunks are immutable.
-- Reserved bytes include interrupted uploads; retries resume the same hash key.
CREATE TABLE cde_blob_objects (
  object_key TEXT PRIMARY KEY NOT NULL,
  workspace_id TEXT NOT NULL,
  sha256 TEXT NOT NULL CHECK(length(sha256) = 64),
  bytes INTEGER NOT NULL CHECK(bytes BETWEEN 1 AND 4194304),
  chunk_count INTEGER NOT NULL CHECK(chunk_count BETWEEN 1 AND 64),
  state TEXT NOT NULL CHECK(state IN ('uploading','complete')),
  reservation_id TEXT NOT NULL,
  metadata_json TEXT NOT NULL CHECK(length(metadata_json) <= 8192),
  created_at TEXT NOT NULL,
  committed_at TEXT,
  FOREIGN KEY(workspace_id) REFERENCES cde_workspaces(id) ON DELETE RESTRICT,
  CHECK((state = 'uploading' AND committed_at IS NULL) OR (state = 'complete' AND committed_at IS NOT NULL))
);
--> statement-breakpoint
CREATE INDEX cde_blob_objects_workspace ON cde_blob_objects(workspace_id,object_key);
--> statement-breakpoint
CREATE TABLE cde_blob_chunks (
  object_key TEXT NOT NULL,
  chunk_index INTEGER NOT NULL CHECK(chunk_index BETWEEN 0 AND 63),
  bytes INTEGER NOT NULL CHECK(bytes BETWEEN 1 AND 65536),
  sha256 TEXT NOT NULL CHECK(length(sha256) = 64),
  body TEXT NOT NULL CHECK(length(body) <= 87384),
  PRIMARY KEY(object_key,chunk_index),
  FOREIGN KEY(object_key) REFERENCES cde_blob_objects(object_key) ON DELETE RESTRICT
);
--> statement-breakpoint
CREATE TABLE cde_blob_usage (
  scope TEXT PRIMARY KEY NOT NULL,
  reserved_bytes INTEGER NOT NULL DEFAULT 0 CHECK(reserved_bytes >= 0),
  object_count INTEGER NOT NULL DEFAULT 0 CHECK(object_count >= 0),
  updated_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE cde_blob_daily_usage (
  scope TEXT NOT NULL,
  day TEXT NOT NULL,
  reserved_bytes INTEGER NOT NULL DEFAULT 0 CHECK(reserved_bytes >= 0),
  object_count INTEGER NOT NULL DEFAULT 0 CHECK(object_count >= 0),
  updated_at TEXT NOT NULL,
  PRIMARY KEY(scope,day)
);
--> statement-breakpoint
CREATE TRIGGER cde_blob_complete_immutable BEFORE UPDATE ON cde_blob_objects
WHEN OLD.state = 'complete'
BEGIN SELECT RAISE(ABORT,'complete CDE blob is immutable'); END;
--> statement-breakpoint
CREATE TRIGGER cde_blob_manifest_no_delete BEFORE DELETE ON cde_blob_objects
BEGIN SELECT RAISE(ABORT,'CDE blob reservation is immutable'); END;
--> statement-breakpoint
CREATE TRIGGER cde_blob_chunk_no_update BEFORE UPDATE ON cde_blob_chunks
BEGIN SELECT RAISE(ABORT,'CDE blob chunks are immutable'); END;
--> statement-breakpoint
CREATE TRIGGER cde_blob_chunk_no_delete BEFORE DELETE ON cde_blob_chunks
BEGIN SELECT RAISE(ABORT,'CDE blob chunks are immutable'); END;
--> statement-breakpoint
CREATE TRIGGER cde_blob_chunk_closed BEFORE INSERT ON cde_blob_chunks
WHEN (SELECT state FROM cde_blob_objects WHERE object_key = NEW.object_key) = 'complete'
BEGIN SELECT RAISE(ABORT,'complete CDE blob cannot receive chunks'); END;
