-- Anonymous end-of-track course ratings and open-ended feedback (zero PII)

CREATE TABLE IF NOT EXISTS course_ratings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL,
  course TEXT NOT NULL,
  track TEXT NOT NULL,
  rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  feedback TEXT
);

CREATE INDEX IF NOT EXISTS idx_course_ratings_course_track_created
  ON course_ratings (course, track, created_at);
