export interface FeedbackInsert {
  course: string;
  module: string;
  slideH: number | null;
  slideV: number | null;
  tag: "confusing" | "bug" | "suggestion";
  note: string | null;
  mode: string | null;
  os: string | null;
  lang: string | null;
  pageUrl: string | null;
}

export interface WaitlistInsert {
  email: string;
  role: string | null;
  interests: string | null;
  source: string | null;
}

export interface WorkshopInsert {
  name: string;
  email: string;
  teamSize: string | null;
  message: string;
}

export interface CourseRatingInsert {
  course: string;
  track: string;
  rating: number;
  feedback: string | null;
}

function prepareDedupLockUpsert(db: D1Database, dedupKey: string, expiresAt: number, nowSec: number): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO dedup_locks (hash_key, expires_at)
       VALUES (?1, ?2)
       ON CONFLICT(hash_key) DO UPDATE SET expires_at = ?2
       WHERE dedup_locks.expires_at <= ?3`,
    )
    .bind(dedupKey, expiresAt, nowSec);
}

export async function insertSlideFeedbackDeduped(
  db: D1Database,
  fb: FeedbackInsert,
  dedupKey: string,
  ttlSec: number,
): Promise<{ deduplicated: boolean }> {
  const nowSec = Math.floor(Date.now() / 1000);
  const expiresAt = nowSec + ttlSec;
  const createdAt = new Date().toISOString();
  const [insertRes] = await db.batch([
    db
      .prepare(
        `INSERT INTO slide_feedback
          (created_at, course, module, slide_h, slide_v, tag, note, mode, os, lang, page_url)
         SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11
         WHERE NOT EXISTS (
           SELECT 1 FROM dedup_locks WHERE hash_key = ?12 AND expires_at > ?13
         )`,
      )
      .bind(
        createdAt,
        fb.course,
        fb.module,
        fb.slideH,
        fb.slideV,
        fb.tag,
        fb.note,
        fb.mode,
        fb.os,
        fb.lang,
        fb.pageUrl,
        dedupKey,
        nowSec,
      ),
    prepareDedupLockUpsert(db, dedupKey, expiresAt, nowSec),
  ]);
  return { deduplicated: (insertRes.meta.changes ?? 0) === 0 };
}

export async function upsertWaitlistSignup(
  db: D1Database,
  wl: WaitlistInsert,
): Promise<{ alreadySubscribed: boolean }> {
  const createdAt = new Date().toISOString();
  const [existingRes] = await db.batch([
    db.prepare(`SELECT EXISTS(SELECT 1 FROM waitlist_signups WHERE email = ?1) AS already_exists`).bind(wl.email),
    db
      .prepare(
        `INSERT INTO waitlist_signups (created_at, email, role, interests, source)
         VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT(email) DO UPDATE SET
           role = excluded.role,
           interests = excluded.interests
         WHERE waitlist_signups.role IS NOT excluded.role
            OR waitlist_signups.interests IS NOT excluded.interests`,
      )
      .bind(createdAt, wl.email, wl.role, wl.interests, wl.source),
  ]);
  const row = (existingRes.results as Array<{ already_exists: number }>)[0];
  return { alreadySubscribed: Boolean(row?.already_exists) };
}

export async function insertWorkshopInquiryDeduped(
  db: D1Database,
  ws: WorkshopInsert,
  dedupKey: string,
  ttlSec: number,
): Promise<{ deduplicated: boolean }> {
  const nowSec = Math.floor(Date.now() / 1000);
  const expiresAt = nowSec + ttlSec;
  const createdAt = new Date().toISOString();
  const [insertRes] = await db.batch([
    db
      .prepare(
        `INSERT INTO workshop_inquiries (created_at, name, email, team_size, message)
         SELECT ?1, ?2, ?3, ?4, ?5
         WHERE NOT EXISTS (
           SELECT 1 FROM dedup_locks WHERE hash_key = ?6 AND expires_at > ?7
         )`,
      )
      .bind(createdAt, ws.name, ws.email, ws.teamSize, ws.message, dedupKey, nowSec),
    prepareDedupLockUpsert(db, dedupKey, expiresAt, nowSec),
  ]);
  return { deduplicated: (insertRes.meta.changes ?? 0) === 0 };
}

export async function insertCourseRatingDeduped(
  db: D1Database,
  rec: CourseRatingInsert,
  dedupKey: string,
  ttlSec: number,
): Promise<{ deduplicated: boolean }> {
  const nowSec = Math.floor(Date.now() / 1000);
  const expiresAt = nowSec + ttlSec;
  const createdAt = new Date().toISOString();
  const [insertRes] = await db.batch([
    db
      .prepare(
        `INSERT INTO course_ratings (created_at, course, track, rating, feedback)
         SELECT ?1, ?2, ?3, ?4, ?5
         WHERE NOT EXISTS (
           SELECT 1 FROM dedup_locks WHERE hash_key = ?6 AND expires_at > ?7
         )`,
      )
      .bind(createdAt, rec.course, rec.track, rec.rating, rec.feedback, dedupKey, nowSec),
    prepareDedupLockUpsert(db, dedupKey, expiresAt, nowSec),
  ]);
  return { deduplicated: (insertRes.meta.changes ?? 0) === 0 };
}

/** Deletes expired guard rows and old budget rows; returns D1 rows written. */
export async function pruneExpiredGuards(db: D1Database): Promise<number> {
  const cutoffSec = Math.floor(Date.now() / 1000) - 48 * 3600;
  const budgetCutoffDay = new Date(Date.now() - 14 * 86400_000).toISOString().slice(0, 10);
  const results = await db.batch([
    db.prepare(`DELETE FROM rate_limits WHERE expires_at < ?1`).bind(cutoffSec),
    db.prepare(`DELETE FROM dedup_locks WHERE expires_at < ?1`).bind(cutoffSec),
    db.prepare(`DELETE FROM daily_budget WHERE day < ?1`).bind(budgetCutoffDay),
  ]);
  return results.reduce((sum, r) => sum + (r.meta.rows_written ?? 0), 0);
}
