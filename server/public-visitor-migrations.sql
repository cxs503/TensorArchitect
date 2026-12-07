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
