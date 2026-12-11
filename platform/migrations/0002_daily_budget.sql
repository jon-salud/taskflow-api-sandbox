-- One row per UTC day that meters every soft cap in a single place.
--
-- D1 Free allows 100,000 *rows written* per day (index entries count as rows),
-- so the Worker reserves each request's estimated row cost here, atomically,
-- before it writes anything else. WITHOUT ROWID keeps the first insert of the
-- day to a single written row (no separate primary-key autoindex).
--
-- Legacy tables kept for now (no longer written by the Worker):
--   daily_counters   -> replaced by daily_budget
--   telemetry_events -> telemetry is now forwarded to PostHog, not stored in D1
CREATE TABLE IF NOT EXISTS daily_budget (
  day TEXT PRIMARY KEY,
  api_requests INTEGER NOT NULL DEFAULT 0,
  d1_rows INTEGER NOT NULL DEFAULT 0,
  telemetry_events INTEGER NOT NULL DEFAULT 0,
  form_submissions INTEGER NOT NULL DEFAULT 0
) WITHOUT ROWID;
