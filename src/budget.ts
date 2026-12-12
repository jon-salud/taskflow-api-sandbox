/**
 * Daily soft caps metered in D1 *rows written* (not just requests).
 *
 * D1 Free allows 100,000 rows written per UTC day and counts every index
 * entry it touches as an extra row. Each request (and cron cleanup batch)
 * reserves its worst-case row cost on a single `WITHOUT ROWID` `daily_budget`
 * row atomically *before* writing anything else, so the polite cap always
 * fires before D1's hard stop.
 */

export interface BudgetConfig {
  requestLimit: number;
  rowLimit: number;
}

export interface BudgetEnv {
  DAILY_REQUEST_LIMIT?: string;
  DAILY_D1_WRITE_LIMIT?: string;
}

export type BudgetResult = { allowed: true } | { allowed: false; reason: "requests" | "rows" };

export interface ApiSessionRowCounts {
  exists: boolean;
  expired: boolean;
  sessions: number;
  tasks: number;
  idempotencyKeys: number;
  flakeCounters: number;
}

/**
 * Worst-case D1 rows written per operation (table row + PK autoindex + secondary indexes).
 * Keep synced with migrations/0001_init.sql and migrations/0003_daily_budget.sql.
 */
export const ROW_COST = {
  /** UPDATE/INSERT of daily_budget (WITHOUT ROWID). */
  budgetUpdate: 1,
  /** Read-only API request (only daily_budget update). */
  readOnly: 1,
  /** `sessions` row + PK autoindex + `idx_sessions_expires`. */
  sessionRow: 3,
  /** `tasks` row + composite PK autoindex + `idx_tasks_session_tenant`. */
  taskRow: 3,
  /** `idempotency_keys` row + composite PK autoindex. */
  idemRow: 2,
  /** `flake_counters` row + PK autoindex. */
  flakeRow: 2,
  /** First-time session seed: 1 session(3) + 3 starter tasks(9). */
  sessionSeed: 12,
  /** INSERT into tasks (budget + 1 task row). */
  taskInsert: 4,
  /** INSERT into tasks + idempotency_keys (budget + 1 task row + 1 idem row). */
  taskInsertWithIdem: 6,
  /** UPDATE tasks (budget + 1 task row worst case). */
  taskUpdate: 4,
  /** DELETE from tasks (budget + 1 task row). */
  taskDelete: 4,
  /** INSERT/UPDATE of flake_counters (PK autoindex on first write). */
  flakeBump: 2,
} as const;

export function calcSessionClearRows(
  counts: Pick<ApiSessionRowCounts, "sessions" | "tasks" | "idempotencyKeys" | "flakeCounters">,
): number {
  return (
    counts.sessions * ROW_COST.sessionRow +
    counts.tasks * ROW_COST.taskRow +
    counts.idempotencyKeys * ROW_COST.idemRow +
    counts.flakeCounters * ROW_COST.flakeRow
  );
}

export function calcSessionResetRows(
  counts: Pick<ApiSessionRowCounts, "sessions" | "tasks" | "idempotencyKeys" | "flakeCounters">,
): number {
  return ROW_COST.budgetUpdate + calcSessionClearRows(counts) + ROW_COST.sessionSeed;
}

export function todayUtc(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export function secondsUntilUtcMidnight(now = new Date()): number {
  const nextMidnight = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate() + 1,
    0,
    0,
    0,
  );
  return Math.max(1, Math.ceil((nextMidnight - now.getTime()) / 1000));
}

function parseLimit(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw === "") return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

export function getBudgetConfig(env: BudgetEnv): BudgetConfig {
  return {
    requestLimit: parseLimit(env.DAILY_REQUEST_LIMIT, 85000),
    rowLimit: parseLimit(env.DAILY_D1_WRITE_LIMIT, 80000),
  };
}

export async function chargeRequest(
  db: D1Database,
  cfg: BudgetConfig,
  rows: number,
): Promise<BudgetResult> {
  if (cfg.requestLimit <= 0) return { allowed: false, reason: "requests" };
  if (rows > cfg.rowLimit) return { allowed: false, reason: "rows" };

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
    .bind(day, rows, cfg.requestLimit, cfg.rowLimit)
    .first<{ api_requests: number }>();

  if (row) return { allowed: true };

  const existing = await db
    .prepare(`SELECT api_requests FROM daily_budget WHERE day = ?1`)
    .bind(day)
    .first<{ api_requests: number }>();

  if (existing && existing.api_requests >= cfg.requestLimit) {
    return { allowed: false, reason: "requests" };
  }
  return { allowed: false, reason: "rows" };
}

/**
 * Atomically reserves D1 write rows for non-HTTP background jobs (such as
 * scheduled TTL cleanup) without incrementing `api_requests`.
 */
export async function reserveRows(
  db: D1Database,
  cfg: BudgetConfig,
  rows: number,
): Promise<BudgetResult> {
  if (rows <= 0) return { allowed: true };
  if (rows > cfg.rowLimit) return { allowed: false, reason: "rows" };

  const day = todayUtc();
  const row = await db
    .prepare(
      `INSERT INTO daily_budget (day, api_requests, d1_rows) VALUES (?1, 0, ?2)
       ON CONFLICT(day) DO UPDATE SET
         d1_rows = daily_budget.d1_rows + ?2
       WHERE daily_budget.d1_rows + ?2 <= ?3
       RETURNING d1_rows`,
    )
    .bind(day, rows, cfg.rowLimit)
    .first<{ d1_rows: number }>();

  return row ? { allowed: true } : { allowed: false, reason: "rows" };
}
