-- Horizon 1 D1 schema for learn.jonsalud.net (zero PII in telemetry)

CREATE TABLE IF NOT EXISTS telemetry_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL,
  session_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  course TEXT NOT NULL,
  module TEXT NOT NULL,
  h INTEGER,
  v INTEGER,
  mode TEXT,
  dwell_ms INTEGER,
  check_id TEXT,
  passed INTEGER,
  attempt INTEGER
);

CREATE INDEX IF NOT EXISTS idx_telemetry_course_mod_type
  ON telemetry_events (course, module, event_type);

CREATE INDEX IF NOT EXISTS idx_telemetry_created_at
  ON telemetry_events (created_at);

CREATE TABLE IF NOT EXISTS slide_feedback (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL,
  course TEXT NOT NULL,
  module TEXT NOT NULL,
  slide_h INTEGER,
  slide_v INTEGER,
  tag TEXT NOT NULL,
  note TEXT,
  mode TEXT,
  os TEXT,
  lang TEXT,
  page_url TEXT
);

CREATE INDEX IF NOT EXISTS idx_feedback_course_mod_created
  ON slide_feedback (course, module, created_at);

CREATE TABLE IF NOT EXISTS waitlist_signups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  role TEXT,
  interests TEXT,
  source TEXT
);

CREATE TABLE IF NOT EXISTS workshop_inquiries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  team_size TEXT,
  message TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS rate_limits (
  bucket_key TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS daily_counters (
  counter_key TEXT PRIMARY KEY,
  count INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS dedup_locks (
  hash_key TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL
);
