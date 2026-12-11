/**
 * Daily soft caps metered in D1 *rows written* (not just requests).
 *
 * D1 Free allows 100,000 rows written per UTC day and counts every index
 * entry it touches as an extra row. Each request reserves its estimated row
 * cost on a single `daily_budget` row in one atomic statement *before* it
 * writes anything else, so the polite 429 always fires before D1's hard stop.
 */

import { todayUtc } from "./security";

export type BudgetScope = "api" | "telemetry" | "form";
type MetricColumn = "telemetry_events" | "form_submissions";

/**
 * Worst-case D1 rows written per operation (table row + every index entry).
 * Keep in sync with platform/migrations when tables or indexes change.
 */
export const ROW_COST = {
  /** UPDATE of daily_budget (WITHOUT ROWID, non-key columns). */
  budgetUpdate: 1,
  /** rate_limits upsert: a new bucket writes the row + its TEXT primary-key autoindex. */
  rateLimitUpsert: 2,
  /** slide_feedback row + idx_feedback_course_mod_created + sqlite_sequence, plus dedup_locks row + autoindex. */
  feedbackInsert: 5,
  /** waitlist_signups row + UNIQUE(email) autoindex + sqlite_sequence. */
  waitlistUpsert: 3,
  /** workshop_inquiries row + sqlite_sequence, plus dedup_locks row + autoindex. */
  workshopInsert: 4,
  /** course_ratings row + idx_course_ratings_course_track_created + sqlite_sequence, plus dedup_locks row + autoindex. */
  ratingInsert: 5,
} as const;

export interface BudgetConfig {
  requestLimit: number;
  rowLimit: number;
  /** Rows telemetry may consume; the rest is held back so forms keep working. */
  telemetryRowCeiling: number;
  telemetryEventLimit: number;
  formLimit: number;
}

export interface BudgetEnv {
  DAILY_REQUEST_LIMIT?: string;
  DAILY_D1_WRITE_LIMIT?: string;
  DAILY_TELEMETRY_LIMIT?: string;
  DAILY_FORM_LIMIT?: string;
}

export type BudgetResult = { allowed: true } | { allowed: false; reason: "requests" | "rows" | "metric" };

function parseLimit(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw === "") return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

export function getBudgetConfig(env: BudgetEnv): BudgetConfig {
  const rowLimit = parseLimit(env.DAILY_D1_WRITE_LIMIT, 80000);
  const formReserveRows = Math.min(5000, Math.floor(rowLimit / 10));
  return {
    requestLimit: parseLimit(env.DAILY_REQUEST_LIMIT, 85000),
    rowLimit,
    telemetryRowCeiling: Math.max(0, rowLimit - formReserveRows),
    telemetryEventLimit: parseLimit(env.DAILY_TELEMETRY_LIMIT, 30000),
    formLimit: parseLimit(env.DAILY_FORM_LIMIT, 500),
  };
}

async function explainDenial(
  db: D1Database,
  day: string,
  opts: { requestLimit?: number; metric?: MetricColumn; metricAmount?: number; metricLimit?: number },
): Promise<"requests" | "rows" | "metric"> {
  const row = await db
    .prepare(`SELECT api_requests, telemetry_events, form_submissions FROM daily_budget WHERE day = ?1`)
    .bind(day)
    .first<{ api_requests: number; telemetry_events: number; form_submissions: number }>();
  if (!row) return "rows";
  if (opts.requestLimit !== undefined && row.api_requests >= opts.requestLimit) return "requests";
  if (opts.metric && opts.metricLimit !== undefined && row[opts.metric] + (opts.metricAmount ?? 0) > opts.metricLimit) {
    return "metric";
  }
  return "rows";
}

/**
 * Counts one Worker request and reserves `rows` D1 rows (including this
 * statement's own write) as long as both stay under their daily caps.
 */
export async function chargeRequest(
  db: D1Database,
  cfg: BudgetConfig,
  rows: number,
  rowCeiling: number,
): Promise<BudgetResult> {
  if (cfg.requestLimit <= 0) return { allowed: false, reason: "requests" };
  if (rows > rowCeiling) return { allowed: false, reason: "rows" };
  const day = todayUtc();
  const row = await db
    .prepare(
      `INSERT INTO daily_budget (day, api_requests, d1_rows) VALUES (?1, 1, ?2)
       ON CONFLICT(day) DO UPDATE SET
         api_requests = daily_budget.api_requests + 1,
         d1_rows = daily_budget.d1_rows + ?2
       WHERE daily_budget.api_requests < ?3 AND daily_budget.d1_rows + ?2 <= ?4
       RETURNING api_requests`,
    )
    .bind(day, rows, cfg.requestLimit, rowCeiling)
    .first<{ api_requests: number }>();
  if (row) return { allowed: true };
  return { allowed: false, reason: await explainDenial(db, day, { requestLimit: cfg.requestLimit }) };
}

/**
 * Reserves `amount` units of a per-feature daily metric plus `rows` D1 rows
 * (including this statement's own write) in a single atomic statement.
 */
export async function reserveMetric(
  db: D1Database,
  metric: MetricColumn,
  amount: number,
  metricLimit: number,
  rows: number,
  rowCeiling: number,
): Promise<BudgetResult> {
  if (amount > metricLimit) return { allowed: false, reason: "metric" };
  if (rows > rowCeiling) return { allowed: false, reason: "rows" };
  const day = todayUtc();
  // `metric` is a closed union of column names, never user input.
  const row = await db
    .prepare(
      `INSERT INTO daily_budget (day, d1_rows, ${metric}) VALUES (?1, ?2, ?3)
       ON CONFLICT(day) DO UPDATE SET
         ${metric} = daily_budget.${metric} + ?3,
         d1_rows = daily_budget.d1_rows + ?2
       WHERE daily_budget.${metric} + ?3 <= ?4 AND daily_budget.d1_rows + ?2 <= ?5
       RETURNING ${metric}`,
    )
    .bind(day, rows, amount, metricLimit, rowCeiling)
    .first();
  if (row) return { allowed: true };
  return { allowed: false, reason: await explainDenial(db, day, { metric, metricAmount: amount, metricLimit }) };
}

/** Adds rows written outside a metered request (e.g. the cleanup cron) to today's budget. */
export async function recordRowsWritten(db: D1Database, rows: number): Promise<void> {
  const total = Math.max(0, Math.ceil(rows)) + ROW_COST.budgetUpdate;
  await db
    .prepare(
      `INSERT INTO daily_budget (day, d1_rows) VALUES (?1, ?2)
       ON CONFLICT(day) DO UPDATE SET d1_rows = daily_budget.d1_rows + ?2`,
    )
    .bind(todayUtc(), total)
    .run();
}
