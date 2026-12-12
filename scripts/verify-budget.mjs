import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";

const __dirname = dirname(fileURLToPath(import.meta.url));
const sandboxRoot = join(__dirname, "..");

const bundled = buildSync({
  stdin: {
    contents: `
      export * from "./src/budget.ts";
      export * from "./src/db.ts";
    `,
    resolveDir: sandboxRoot,
    loader: "ts",
  },
  bundle: true,
  format: "esm",
  platform: "node",
  write: false,
});

const modUrl = `data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString("base64")}`;
const {
  ROW_COST,
  calcSessionClearRows,
  calcSessionResetRows,
  chargeRequest,
  getSessionRowCounts,
  purgeExpiredSessions,
  purgeOldDailyBudgets,
  reserveRows,
  todayUtc,
} = await import(modUrl);

function createD1Adapter(sqlite) {
  const wrapStmt = (sql, params = []) => ({
    bind(...args) {
      return wrapStmt(sql, args);
    },
    async first() {
      const stmt = sqlite.prepare(sql);
      const row = stmt.get(...params);
      return row ?? null;
    },
    async all() {
      const stmt = sqlite.prepare(sql);
      return { results: stmt.all(...params) };
    },
    async run() {
      const stmt = sqlite.prepare(sql);
      const info = stmt.run(...params);
      return { meta: { changes: info.changes } };
    },
    _exec() {
      const stmt = sqlite.prepare(sql);
      const info = stmt.run(...params);
      return { meta: { changes: info.changes } };
    },
  });

  return {
    prepare(sql) {
      return wrapStmt(sql);
    },
    async batch(stmts) {
      sqlite.exec("BEGIN");
      try {
        const res = stmts.map((s) => s._exec());
        sqlite.exec("COMMIT");
        return res;
      } catch (err) {
        sqlite.exec("ROLLBACK");
        throw err;
      }
    },
  };
}

async function main() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(readFileSync(join(sandboxRoot, "migrations", "0001_init.sql"), "utf8"));
  sqlite.exec(readFileSync(join(sandboxRoot, "migrations", "0002_daily_quota.sql"), "utf8"));
  sqlite.exec(readFileSync(join(sandboxRoot, "migrations", "0003_daily_budget.sql"), "utf8"));
  const db = createD1Adapter(sqlite);
  const day = todayUtc();

  // 1. Verify ROW_COST and session clear/reset formulas
  const sid = "sess_accum";
  const now = Date.now();
  sqlite
    .prepare("INSERT INTO sessions (session_id, created_at, expires_at) VALUES (?, ?, ?)")
    .run(sid, now, now + 3600_000);
  for (let i = 1; i <= 3; i++) {
    sqlite
      .prepare(
        `INSERT INTO tasks (id, session_id, tenant_id, title, description, status, priority, due_date, created_by, created_at, updated_at)
         VALUES (?, ?, 'acme', ?, '', 'todo', 'medium', NULL, 'usr_alice', '2026-12-11T00:00:00Z', '2026-12-11T00:00:00Z')`,
      )
      .run(`t_${i}`, sid, `Task ${i}`);
  }
  sqlite
    .prepare(
      `INSERT INTO idempotency_keys (session_id, tenant_id, idem_key, status_code, response_body, created_at)
       VALUES (?, 'acme', 'k1', 201, '{}', ?)`,
    )
    .run(sid, now);
  sqlite.prepare("INSERT INTO flake_counters (session_id, count) VALUES (?, 2)").run(sid);

  const counts = await getSessionRowCounts(db, sid);
  assert.deepEqual(counts, {
    exists: true,
    expired: false,
    sessions: 1,
    tasks: 3,
    idempotencyKeys: 1,
    flakeCounters: 1,
  });

  // 1*3 + 3*3 + 1*2 + 1*2 = 16
  assert.equal(calcSessionClearRows(counts), 16);
  // 1(budget) + 16(clear) + 12(seed) = 29
  assert.equal(calcSessionResetRows(counts), 29);

  // 2. Verify chargeRequest blocks with 0 writes when rowLimit or requestLimit is exceeded
  const blockedRows = await chargeRequest(db, { requestLimit: 100, rowLimit: 20 }, 29);
  assert.deepEqual(blockedRows, { allowed: false, reason: "rows" });
  const blockedReqs = await chargeRequest(db, { requestLimit: 0, rowLimit: 100 }, 1);
  assert.deepEqual(blockedReqs, { allowed: false, reason: "requests" });
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS cnt FROM daily_budget").get().cnt, 0);

  // 3. Verify purgeExpiredSessions respects both rowLimit and the hard per-run maxRunRows cap
  for (const [id, expOffset, taskCount] of [
    ["sess_exp_large", -3000, 4], // 1(budget) + 3(sess) + 12(tasks) = 16 rows
    ["sess_exp_next", -2000, 2],  // 1(budget) + 3(sess) + 6(tasks) = 10 rows
    ["sess_exp_last", -1000, 1],  // 1(budget) + 3(sess) + 3(tasks) = 7 rows
  ]) {
    sqlite
      .prepare("INSERT INTO sessions (session_id, created_at, expires_at) VALUES (?, ?, ?)")
      .run(id, now - 10_000, now + expOffset);
    for (let t = 1; t <= taskCount; t++) {
      sqlite
        .prepare(
          `INSERT INTO tasks (id, session_id, tenant_id, title, description, status, priority, due_date, created_by, created_at, updated_at)
           VALUES (?, ?, 'acme', 'Expired', '', 'todo', 'low', NULL, 'usr_alice', '2026-12-11T00:00:00Z', '2026-12-11T00:00:00Z')`,
        )
        .run(`t_${id}_${t}`, id);
    }
  }

  // maxRunRows=12 stops before deleting a single session that needs 16 reserved rows
  const runCapRes = await purgeExpiredSessions(db, { requestLimit: 100, rowLimit: 100 }, 12);
  assert.deepEqual(runCapRes, { purgedSessions: 0, reservedRows: 0, stoppedOnBudget: true });
  assert.equal((await getSessionRowCounts(db, "sess_exp_large")).exists, true);

  const largeSessionRes = await purgeExpiredSessions(db, { requestLimit: 100, rowLimit: 100 }, 16);
  assert.deepEqual(largeSessionRes, { purgedSessions: 1, reservedRows: 16, stoppedOnBudget: true });
  assert.equal((await getSessionRowCounts(db, "sess_exp_large")).exists, false);
  assert.equal((await getSessionRowCounts(db, "sess_exp_next")).exists, true);

  // The existing 16-row reservation leaves room for sess_exp_next (10), but not sess_exp_last (7).
  const rowCapRes = await purgeExpiredSessions(db, { requestLimit: 100, rowLimit: 26 }, 2000);
  assert.deepEqual(rowCapRes, { purgedSessions: 1, reservedRows: 10, stoppedOnBudget: true });
  assert.equal((await getSessionRowCounts(db, "sess_exp_next")).exists, false);
  assert.equal((await getSessionRowCounts(db, "sess_exp_last")).exists, true);

  const budgetRow = sqlite.prepare("SELECT api_requests, d1_rows FROM daily_budget WHERE day = ?").get(day);
  assert.equal(budgetRow.api_requests, 0);
  assert.equal(budgetRow.d1_rows, 26);

  // 4. Verify purgeOldDailyBudgets reserves rows before deleting stale rows
  sqlite.prepare("INSERT INTO daily_budget (day, api_requests, d1_rows) VALUES ('2020-01-01', 5, 5)").run();
  sqlite.prepare("INSERT INTO daily_usage (utc_day, request_count) VALUES ('2020-01-01', 5)").run();
  // neededRows = 1(budget) + 1(staleBudget) + 2(staleUsage) = 4
  const blockedOld = await purgeOldDailyBudgets(db, { requestLimit: 100, rowLimit: 28 }, day);
  assert.equal(blockedOld, 0);
  const purgedOld = await purgeOldDailyBudgets(db, { requestLimit: 100, rowLimit: 40 }, day);
  assert.equal(purgedOld, 2);

  const over = await reserveRows(db, { requestLimit: 100, rowLimit: 30 }, 5);
  assert.deepEqual(over, { allowed: false, reason: "rows" });

  console.log("ALL API BUDGET & CRON PRE-CHARGE CHECKS PASSED.");
}

main().catch((err) => {
  console.error("API BUDGET VERIFICATION FAILED:", err);
  process.exit(1);
});
