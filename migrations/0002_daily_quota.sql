-- Tracks daily UTC request count for the polite soft quota guard (resets at 00:00 UTC)

CREATE TABLE IF NOT EXISTS daily_usage (
  utc_day TEXT PRIMARY KEY,
  request_count INTEGER NOT NULL DEFAULT 0
);
