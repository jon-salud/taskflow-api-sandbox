import {
  ROW_COST,
  calcSessionClearRows,
  reserveRows,
  type ApiSessionRowCounts,
  type BudgetConfig,
} from "./budget";

export const MAX_TASKS_PER_SESSION = 50;
export const MAX_IDEMPOTENCY_KEYS_PER_SESSION = 50;

export type TaskStatus = "todo" | "in_progress" | "done";
export type TaskPriority = "low" | "medium" | "high";

export interface TaskRecord {
  id: string;
  tenantId: string;
  title: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  dueDate: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

interface TaskRow {
  id: string;
  session_id: string;
  tenant_id: string;
  title: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  due_date: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
}

function rowToTask(row: TaskRow): TaskRecord {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    title: row.title,
    description: row.description,
    status: row.status,
    priority: row.priority,
    dueDate: row.due_date,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function clearSessionData(db: D1Database, sessionId: string): Promise<void> {
  await db.batch([
    db.prepare("DELETE FROM tasks WHERE session_id = ?").bind(sessionId),
    db.prepare("DELETE FROM idempotency_keys WHERE session_id = ?").bind(sessionId),
    db.prepare("DELETE FROM flake_counters WHERE session_id = ?").bind(sessionId),
    db.prepare("DELETE FROM sessions WHERE session_id = ?").bind(sessionId),
  ]);
}

async function seedSessionData(
  db: D1Database,
  sessionId: string,
  ttlHours: number,
): Promise<void> {
  const nowMs = Date.now();
  const expiresAt = nowMs + ttlHours * 3600 * 1000;
  const nowIso = new Date(nowMs).toISOString();

  await db.batch([
    db
      .prepare(
        "INSERT OR REPLACE INTO sessions (session_id, created_at, expires_at) VALUES (?, ?, ?)",
      )
      .bind(sessionId, nowMs, expiresAt),
    db
      .prepare(
        `INSERT OR IGNORE INTO tasks (id, session_id, tenant_id, title, description, status, priority, due_date, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        "tsk_acme_1",
        sessionId,
        "acme",
        "Verify login error codes",
        "Confirm invalid credentials return 401 with structured error code.",
        "todo",
        "high",
        null,
        "usr_alice",
        nowIso,
        nowIso,
      ),
    db
      .prepare(
        `INSERT OR IGNORE INTO tasks (id, session_id, tenant_id, title, description, status, priority, due_date, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        "tsk_acme_2",
        sessionId,
        "acme",
        "Automate pagination contract test",
        "Assert page, limit, and total fields match OpenAPI schema.",
        "in_progress",
        "medium",
        null,
        "usr_admin",
        nowIso,
        nowIso,
      ),
    db
      .prepare(
        `INSERT OR IGNORE INTO tasks (id, session_id, tenant_id, title, description, status, priority, due_date, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        "tsk_globex_1",
        sessionId,
        "globex",
        "Confidential Globex Q4 payroll export",
        "Cross-tenant fixture for testing 403 Forbidden vs X-Bug-Mode: bola-bypass.",
        "todo",
        "high",
        null,
        "usr_bob",
        nowIso,
        nowIso,
      ),
  ]);
}

export async function getSessionRowCounts(
  db: D1Database,
  sessionId: string,
): Promise<ApiSessionRowCounts> {
  const [sessionRow, taskRow, idemRow, flakeRow] = await Promise.all([
    db
      .prepare("SELECT expires_at FROM sessions WHERE session_id = ?")
      .bind(sessionId)
      .first<{ expires_at: number }>(),
    db
      .prepare("SELECT COUNT(*) AS cnt FROM tasks WHERE session_id = ?")
      .bind(sessionId)
      .first<{ cnt: number }>(),
    db
      .prepare("SELECT COUNT(*) AS cnt FROM idempotency_keys WHERE session_id = ?")
      .bind(sessionId)
      .first<{ cnt: number }>(),
    db
      .prepare("SELECT COUNT(*) AS cnt FROM flake_counters WHERE session_id = ?")
      .bind(sessionId)
      .first<{ cnt: number }>(),
  ]);

  const exists = Boolean(sessionRow);
  const expired = Boolean(sessionRow && sessionRow.expires_at <= Date.now());
  return {
    exists,
    expired,
    sessions: exists ? 1 : 0,
    tasks: taskRow?.cnt ?? 0,
    idempotencyKeys: idemRow?.cnt ?? 0,
    flakeCounters: flakeRow?.cnt ?? 0,
  };
}

/**
 * Ensures the learner's X-Session-Id partition exists and has not expired.
 */
export async function ensureSessionSeeded(
  db: D1Database,
  sessionId: string,
  ttlHours: number,
): Promise<void> {
  const existing = await db
    .prepare("SELECT expires_at FROM sessions WHERE session_id = ?")
    .bind(sessionId)
    .first<{ expires_at: number }>();

  const nowMs = Date.now();
  if (existing && existing.expires_at > nowMs) {
    return;
  }

  if (existing) {
    await clearSessionData(db, sessionId);
  }
  await seedSessionData(db, sessionId, ttlHours);
}

/**
 * Wipes and re-seeds the active X-Session-Id partition cleanly.
 */
export async function resetSession(
  db: D1Database,
  sessionId: string,
  ttlHours: number,
): Promise<void> {
  await clearSessionData(db, sessionId);
  await seedSessionData(db, sessionId, ttlHours);
}

export interface PurgeResult {
  purgedSessions: number;
  reservedRows: number;
  stoppedOnBudget: boolean;
}

/**
 * Deletes expired sessions and associated rows in bounded, pre-budgeted chunks (invoked by hourly cron).
 */
export async function purgeExpiredSessions(
  db: D1Database,
  cfg: BudgetConfig,
  maxRunRows = 5000,
): Promise<PurgeResult> {
  const nowMs = Date.now();
  const expired = await db
    .prepare("SELECT session_id FROM sessions WHERE expires_at <= ? ORDER BY expires_at ASC LIMIT 100")
    .bind(nowMs)
    .all<{ session_id: string }>();

  const ids = (expired.results ?? []).map((r) => r.session_id);
  let purgedSessions = 0;
  let reservedRows = 0;
  let stoppedOnBudget = false;

  for (const sid of ids) {
    const counts = await getSessionRowCounts(db, sid);
    const neededRows = ROW_COST.budgetUpdate + calcSessionClearRows(counts);
    if (neededRows > maxRunRows || reservedRows + neededRows > maxRunRows) {
      stoppedOnBudget = true;
      break;
    }

    const reservation = await reserveRows(db, cfg, neededRows);
    if (!reservation.allowed) {
      stoppedOnBudget = true;
      break;
    }

    await clearSessionData(db, sid);
    purgedSessions += 1;
    reservedRows += neededRows;
  }

  return { purgedSessions, reservedRows, stoppedOnBudget };
}

export interface ListTasksFilter {
  sessionId: string;
  tenantId: string;
  status?: TaskStatus;
  priority?: TaskPriority;
  q?: string;
  page: number;
  limit: number;
}

export async function listTasks(
  db: D1Database,
  filter: ListTasksFilter,
): Promise<{ items: TaskRecord[]; total: number }> {
  const clauses = ["session_id = ?", "tenant_id = ?"];
  const params: (string | number)[] = [filter.sessionId, filter.tenantId];

  if (filter.status) {
    clauses.push("status = ?");
    params.push(filter.status);
  }
  if (filter.priority) {
    clauses.push("priority = ?");
    params.push(filter.priority);
  }
  if (filter.q) {
    clauses.push("(LOWER(title) LIKE ? ESCAPE '\\' OR LOWER(description) LIKE ? ESCAPE '\\')");
    const escaped = filter.q
      .slice(0, 100)
      .toLowerCase()
      .replace(/[\\%_]/g, "\\$&");
    const pattern = `%${escaped}%`;
    params.push(pattern, pattern);
  }

  const whereSql = clauses.join(" AND ");
  const countRow = await db
    .prepare(`SELECT COUNT(*) AS cnt FROM tasks WHERE ${whereSql}`)
    .bind(...params)
    .first<{ cnt: number }>();

  const offset = (filter.page - 1) * filter.limit;
  const rows = await db
    .prepare(
      `SELECT id, session_id, tenant_id, title, description, status, priority, due_date, created_by, created_at, updated_at
       FROM tasks
       WHERE ${whereSql}
       ORDER BY created_at ASC, id ASC
       LIMIT ? OFFSET ?`,
    )
    .bind(...params, filter.limit, offset)
    .all<TaskRow>();

  return {
    items: (rows.results ?? []).map(rowToTask),
    total: countRow?.cnt ?? 0,
  };
}

export async function getTaskById(
  db: D1Database,
  sessionId: string,
  taskId: string,
): Promise<TaskRecord | null> {
  const row = await db
    .prepare(
      `SELECT id, session_id, tenant_id, title, description, status, priority, due_date, created_by, created_at, updated_at
       FROM tasks
       WHERE session_id = ? AND id = ?`,
    )
    .bind(sessionId, taskId)
    .first<TaskRow>();

  return row ? rowToTask(row) : null;
}

export interface CreateTaskInput {
  sessionId: string;
  tenantId: string;
  createdBy: string;
  title: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  dueDate: string | null;
}

export async function createTask(db: D1Database, input: CreateTaskInput): Promise<TaskRecord> {
  const id = `tsk_${crypto.randomUUID().slice(0, 8)}`;
  const nowIso = new Date().toISOString();

  await db
    .prepare(
      `INSERT INTO tasks (id, session_id, tenant_id, title, description, status, priority, due_date, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      id,
      input.sessionId,
      input.tenantId,
      input.title,
      input.description,
      input.status,
      input.priority,
      input.dueDate,
      input.createdBy,
      nowIso,
      nowIso,
    )
    .run();

  return {
    id,
    tenantId: input.tenantId,
    title: input.title,
    description: input.description,
    status: input.status,
    priority: input.priority,
    dueDate: input.dueDate,
    createdBy: input.createdBy,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

export interface UpdateTaskInput {
  title: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  dueDate: string | null;
}

export async function updateTask(
  db: D1Database,
  sessionId: string,
  taskId: string,
  input: UpdateTaskInput,
): Promise<TaskRecord | null> {
  const nowIso = new Date().toISOString();
  await db
    .prepare(
      `UPDATE tasks
       SET title = ?, description = ?, status = ?, priority = ?, due_date = ?, updated_at = ?
       WHERE session_id = ? AND id = ?`,
    )
    .bind(
      input.title,
      input.description,
      input.status,
      input.priority,
      input.dueDate,
      nowIso,
      sessionId,
      taskId,
    )
    .run();

  return getTaskById(db, sessionId, taskId);
}

export async function deleteTask(
  db: D1Database,
  sessionId: string,
  taskId: string,
): Promise<boolean> {
  const res = await db
    .prepare("DELETE FROM tasks WHERE session_id = ? AND id = ?")
    .bind(sessionId, taskId)
    .run();
  return (res.meta?.changes ?? 0) > 0;
}

export async function getTenantStats(
  db: D1Database,
  sessionId: string,
  tenantId: string,
): Promise<{ tenantId: string; total: number; byStatus: Record<TaskStatus, number> }> {
  const rows = await db
    .prepare(
      `SELECT status, COUNT(*) AS cnt
       FROM tasks
       WHERE session_id = ? AND tenant_id = ?
       GROUP BY status`,
    )
    .bind(sessionId, tenantId)
    .all<{ status: TaskStatus; cnt: number }>();

  const byStatus: Record<TaskStatus, number> = {
    todo: 0,
    in_progress: 0,
    done: 0,
  };
  let total = 0;

  for (const row of rows.results ?? []) {
    byStatus[row.status] = row.cnt;
    total += row.cnt;
  }

  return { tenantId, total, byStatus };
}

export async function getIdempotencyRecord(
  db: D1Database,
  sessionId: string,
  tenantId: string,
  idemKey: string,
): Promise<{ statusCode: number; responseBody: string } | null> {
  const row = await db
    .prepare(
      `SELECT status_code, response_body
       FROM idempotency_keys
       WHERE session_id = ? AND tenant_id = ? AND idem_key = ?`,
    )
    .bind(sessionId, tenantId, idemKey)
    .first<{ status_code: number; response_body: string }>();

  return row ? { statusCode: row.status_code, responseBody: row.response_body } : null;
}

export async function saveIdempotencyRecord(
  db: D1Database,
  sessionId: string,
  tenantId: string,
  idemKey: string,
  statusCode: number,
  responseBody: string,
): Promise<void> {
  await db
    .prepare(
      `INSERT OR IGNORE INTO idempotency_keys (session_id, tenant_id, idem_key, status_code, response_body, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .bind(sessionId, tenantId, idemKey, statusCode, responseBody, Date.now())
    .run();
}

export async function nextFlakeCount(db: D1Database, sessionId: string): Promise<number> {
  await db
    .prepare(
      `INSERT INTO flake_counters (session_id, count) VALUES (?, 1)
       ON CONFLICT(session_id) DO UPDATE SET count = count + 1`,
    )
    .bind(sessionId)
    .run();

  const row = await db
    .prepare("SELECT count FROM flake_counters WHERE session_id = ?")
    .bind(sessionId)
    .first<{ count: number }>();

  return row?.count ?? 1;
}

/**
 * Deletes stale daily_budget (and legacy daily_usage) rows from prior UTC days under budget reservation.
 */
export async function purgeOldDailyBudgets(
  db: D1Database,
  cfg: BudgetConfig,
  currentUtcDay: string,
): Promise<number> {
  const budgetCountRow = await db
    .prepare("SELECT COUNT(*) AS cnt FROM daily_budget WHERE day < ?")
    .bind(currentUtcDay)
    .first<{ cnt: number }>();
  const staleBudgetRows = budgetCountRow?.cnt ?? 0;

  let staleUsageRows = 0;
  let hasLegacyTable = false;
  try {
    const usageCountRow = await db
      .prepare("SELECT COUNT(*) AS cnt FROM daily_usage WHERE utc_day < ?")
      .bind(currentUtcDay)
      .first<{ cnt: number }>();
    staleUsageRows = usageCountRow?.cnt ?? 0;
    hasLegacyTable = true;
  } catch {
    hasLegacyTable = false;
  }

  if (staleBudgetRows === 0 && staleUsageRows === 0) return 0;

  // daily_budget is WITHOUT ROWID (1 row/entry); legacy daily_usage has PK autoindex (2 rows/entry)
  const neededRows = ROW_COST.budgetUpdate + staleBudgetRows + staleUsageRows * 2;
  const reservation = await reserveRows(db, cfg, neededRows);
  if (!reservation.allowed) return 0;

  let deleted = 0;
  if (staleBudgetRows > 0) {
    const res = await db
      .prepare("DELETE FROM daily_budget WHERE day < ?")
      .bind(currentUtcDay)
      .run();
    deleted += res.meta?.changes ?? 0;
  }
  if (hasLegacyTable && staleUsageRows > 0) {
    const res = await db
      .prepare("DELETE FROM daily_usage WHERE utc_day < ?")
      .bind(currentUtcDay)
      .run();
    deleted += res.meta?.changes ?? 0;
  }
  return deleted;
}
