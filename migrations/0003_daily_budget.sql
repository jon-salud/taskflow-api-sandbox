-- Atomic daily request + D1 row-write budget (WITHOUT ROWID = 1 D1 row written per update)

CREATE TABLE IF NOT EXISTS daily_budget (
  day TEXT PRIMARY KEY,
  api_requests INTEGER NOT NULL DEFAULT 0,
  d1_rows INTEGER NOT NULL DEFAULT 0
) WITHOUT ROWID;
