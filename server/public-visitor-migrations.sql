-- Public visitor quotas are independent of private project and mission ownership.
-- Only opaque HMAC digests are used in visitor/IP buckets; raw IPs are never stored.
CREATE TABLE IF NOT EXISTS public_visitor_budget_usage (
  period TEXT NOT NULL,
  bucket TEXT NOT NULL,
  amount INTEGER NOT NULL DEFAULT 0 CHECK (amount >= 0),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (period, bucket)
);

CREATE TABLE IF NOT EXISTS public_visitor_budget_reservations (
  id TEXT PRIMARY KEY,
  day TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS public_visitor_budget_reservations_day
  ON public_visitor_budget_reservations(day);

-- Stable admissions apply only to durable Agent operations with idempotency keys.
-- IDs and payload hashes are HMAC digests; keys, prompts and identities are absent.
CREATE TABLE IF NOT EXISTS public_agent_request_admissions (
  id TEXT PRIMARY KEY CHECK (length(id) = 64),
  body_hash TEXT NOT NULL CHECK (length(body_hash) = 64),
  reservation_id TEXT NOT NULL UNIQUE REFERENCES public_visitor_budget_reservations(id),
  created_at TEXT NOT NULL
);
