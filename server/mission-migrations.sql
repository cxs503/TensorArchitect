-- Durable mission indexes and dispatch outbox. Large immutable snapshots/artifacts live in R2.
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS design_missions (
  id TEXT PRIMARY KEY,
  owner_scope TEXT NOT NULL,
  create_key TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  immutable_hash TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK(revision >= 1),
  status TEXT NOT NULL,
  stage TEXT NOT NULL,
  title TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  snapshot_key TEXT NOT NULL,
  snapshot_hash TEXT NOT NULL,
  workflow_id TEXT NOT NULL,
  epoch INTEGER NOT NULL CHECK(epoch >= 1),
  round INTEGER NOT NULL CHECK(round >= 1),
  selected_candidate_id TEXT,
  UNIQUE(owner_scope, create_key)
);
CREATE INDEX IF NOT EXISTS design_missions_owner_updated ON design_missions(owner_scope, updated_at DESC, id);
CREATE TABLE IF NOT EXISTS design_mission_events (
  id TEXT PRIMARY KEY,
  mission_id TEXT NOT NULL REFERENCES design_missions(id),
  revision INTEGER NOT NULL,
  type TEXT NOT NULL,
  message TEXT NOT NULL,
  created_at TEXT NOT NULL,
  data_json TEXT NOT NULL,
  UNIQUE(mission_id, revision)
);
CREATE INDEX IF NOT EXISTS design_mission_events_revision ON design_mission_events(mission_id, revision);
CREATE TABLE IF NOT EXISTS design_mission_dispatch (
  workflow_id TEXT PRIMARY KEY,
  mission_id TEXT NOT NULL REFERENCES design_missions(id),
  owner_scope TEXT NOT NULL,
  epoch INTEGER NOT NULL,
  round INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_error TEXT
);
CREATE INDEX IF NOT EXISTS design_mission_dispatch_pending ON design_mission_dispatch(status, updated_at);
-- R2 is optional. This fallback stores private immutable objects as bounded chunks.
CREATE TABLE IF NOT EXISTS design_mission_blobs (
  object_key TEXT PRIMARY KEY,
  mission_id TEXT NOT NULL,
  sha256 TEXT NOT NULL CHECK(length(sha256) = 64),
  bytes INTEGER NOT NULL CHECK(bytes BETWEEN 1 AND 8388608),
  chunk_count INTEGER NOT NULL CHECK(chunk_count BETWEEN 1 AND 128),
  state TEXT NOT NULL CHECK(state IN ('uploading', 'complete')),
  metadata_json TEXT NOT NULL CHECK(length(metadata_json) <= 8192)
);
CREATE INDEX IF NOT EXISTS design_mission_blobs_mission ON design_mission_blobs(mission_id);
CREATE TABLE IF NOT EXISTS design_mission_blob_chunks (
  object_key TEXT NOT NULL REFERENCES design_mission_blobs(object_key),
  chunk_index INTEGER NOT NULL CHECK(chunk_index BETWEEN 0 AND 127),
  bytes INTEGER NOT NULL CHECK(bytes BETWEEN 1 AND 65536),
  body TEXT NOT NULL CHECK(length(body) <= 87384),
  PRIMARY KEY(object_key, chunk_index)
);
CREATE TRIGGER IF NOT EXISTS design_mission_blob_closed BEFORE UPDATE ON design_mission_blobs WHEN OLD.state = 'complete'
BEGIN SELECT RAISE(ABORT, 'complete mission blob is immutable'); END;
CREATE TRIGGER IF NOT EXISTS design_mission_chunk_closed BEFORE INSERT ON design_mission_blob_chunks WHEN (SELECT state FROM design_mission_blobs WHERE object_key = NEW.object_key) = 'complete'
BEGIN SELECT RAISE(ABORT, 'complete mission blob cannot receive chunks'); END;
CREATE TRIGGER IF NOT EXISTS design_mission_chunk_no_update BEFORE UPDATE ON design_mission_blob_chunks
BEGIN SELECT RAISE(ABORT, 'mission blob chunks are immutable'); END;
