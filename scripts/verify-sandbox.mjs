#!/usr/bin/env node
/**
 * Automated verification suite for the TaskFlow API Testing Sandbox.
 * Runs 13 checks covering health, OpenAPI, auth, tenant isolation, validation,
 * idempotency, state transitions, BOLA, BFLA, bug-mode toggles, 16KB guard, reset, and soft 429 quota.
 */
import assert from "node:assert/strict";

const BASE_URL = (process.env.SANDBOX_URL || "http://127.0.0.1:8787").replace(/\/$/, "");
const SESSION_A = `verify-a-${Date.now()}`;
const SESSION_B = `verify-b-${Date.now()}`;

async function req(path, { method = "GET", token, sessionId = SESSION_A, bugMode, headers = {}, body } = {}) {
  const finalHeaders = { ...headers };
  if (token) finalHeaders.Authorization = `Bearer ${token}`;
  if (sessionId) finalHeaders["X-Session-Id"] = sessionId;
  if (bugMode) finalHeaders["X-Bug-Mode"] = bugMode;
  if (body !== undefined && !finalHeaders["Content-Type"]) {
    finalHeaders["Content-Type"] = "application/json";
  }

  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: finalHeaders,
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });

  const text = await res.text();
  let json = null;
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
  }
  return { status: res.status, headers: res.headers, json, text };
}

async function login(email, password) {
  const res = await req("/api/v1/auth/login", {
    method: "POST",
    sessionId: undefined,
    body: { email, password },
  });
  assert.equal(res.status, 200, `Expected login 200 for ${email}, got ${res.status}`);
  assert.ok(res.json?.accessToken, `Missing accessToken for ${email}`);
  return res.json.accessToken;
}

const checks = [];
function pass(label) {
  checks.push(label);
  console.log(`PASS [${checks.length}/15]: ${label}`);
}

async function run() {
  // 1. Health check
  const health = await req("/health", { sessionId: undefined });
  assert.equal(health.status, 200);
  assert.equal(health.json?.status, "ok");
  pass("GET /health returns 200 ok");

  // 2. OpenAPI 3.1 spec
  const spec = await req("/openapi.json", { sessionId: undefined });
  assert.equal(spec.status, 200);
  assert.equal(spec.json?.openapi, "3.1.0");
  assert.ok(spec.json?.paths?.["/api/v1/tasks"]);
  pass("GET /openapi.json returns valid OpenAPI 3.1.0 spec");

  // 3. Unauthenticated request rejected with 401
  const unauth = await req("/api/v1/tasks");
  assert.equal(unauth.status, 401);
  assert.equal(unauth.json?.error?.code, "UNAUTHORIZED");
  pass("GET /api/v1/tasks without Bearer token returns 401");

  // 4. Auth login happy path + negative wrong password
  const aliceToken = await login("alice@acme.test", "demo-alice-pass");
  const adminToken = await login("admin@acme.test", "demo-admin-pass");
  const bobToken = await login("bob@globex.test", "demo-bob-pass");
  const badLogin = await req("/api/v1/auth/login", {
    method: "POST",
    sessionId: undefined,
    body: { email: "alice@acme.test", password: "wrong-password" },
  });
  assert.equal(badLogin.status, 401);
  pass("Auth login issues tokens for Alice/Admin/Bob and rejects bad password with 401");

  // 5. Tenant scoping: Alice sees acme starter tasks, not globex
  const aliceList = await req("/api/v1/tasks", { token: aliceToken });
  assert.equal(aliceList.status, 200);
  const aliceIds = aliceList.json.items.map((t) => t.id);
  assert.ok(aliceIds.includes("tsk_acme_1") && aliceIds.includes("tsk_acme_2"));
  assert.ok(!aliceIds.includes("tsk_globex_1"), "Alice must not see Globex tasks in list");
  const bobList = await req("/api/v1/tasks", { token: bobToken });
  assert.equal(bobList.json.items.length, 1);
  assert.equal(bobList.json.items[0].id, "tsk_globex_1");
  pass("Tenant isolation partitions /api/v1/tasks between acme and globex");

  // 6. Input validation error on POST
  const invalidPost = await req("/api/v1/tasks", {
    method: "POST",
    token: aliceToken,
    body: { title: "a" },
  });
  assert.equal(invalidPost.status, 400);
  assert.equal(invalidPost.json?.error?.code, "VALIDATION_ERROR");
  pass("POST /api/v1/tasks rejects short title with 400 VALIDATION_ERROR");

  // 7. Idempotency-Key creates once and replays identical task
  const idemKey = `idem-${Date.now()}`;
  const create1 = await req("/api/v1/tasks", {
    method: "POST",
    token: aliceToken,
    headers: { "Idempotency-Key": idemKey },
    body: { title: "Idempotent contract check", priority: "high" },
  });
  const create2 = await req("/api/v1/tasks", {
    method: "POST",
    token: aliceToken,
    headers: { "Idempotency-Key": idemKey },
    body: { title: "Idempotent contract check", priority: "high" },
  });
  assert.equal(create1.status, 201);
  assert.equal(create2.status, 201);
  assert.equal(create1.json.task.id, create2.json.task.id);
  const createdId = create1.json.task.id;
  pass("POST /api/v1/tasks with Idempotency-Key replays without duplicating");

  // 8. State transition guard (todo -> done succeeds; done -> in_progress fails 422)
  const toDone = await req(`/api/v1/tasks/${createdId}`, {
    method: "PATCH",
    token: aliceToken,
    body: { status: "done" },
  });
  assert.equal(toDone.status, 200);
  assert.equal(toDone.json.task.status, "done");
  const badTransition = await req(`/api/v1/tasks/${createdId}`, {
    method: "PATCH",
    token: aliceToken,
    body: { status: "in_progress" },
  });
  assert.equal(badTransition.status, 422);
  assert.equal(badTransition.json?.error?.code, "INVALID_STATE_TRANSITION");
  pass("PATCH /api/v1/tasks/:id enforces done -> in_progress 422 guard");

  // 9. BOLA check: 403 normally, 200 leak when X-Bug-Mode: bola-bypass is set
  const bolaBlocked = await req("/api/v1/tasks/tsk_globex_1", { token: aliceToken });
  assert.equal(bolaBlocked.status, 403);
  const bolaLeaked = await req("/api/v1/tasks/tsk_globex_1", {
    token: aliceToken,
    bugMode: "bola-bypass",
  });
  assert.equal(bolaLeaked.status, 200);
  assert.equal(bolaLeaked.headers.get("X-Active-Bug-Mode"), "bola-bypass");
  assert.equal(bolaLeaked.json.task.tenantId, "globex");
  pass("BOLA check blocks cross-tenant access (403) and exposes leak under X-Bug-Mode: bola-bypass");

  // 10. BFLA role check on /api/v1/admin/stats
  const memberStats = await req("/api/v1/admin/stats", { token: aliceToken });
  assert.equal(memberStats.status, 403);
  const adminStats = await req("/api/v1/admin/stats", { token: adminToken });
  assert.equal(adminStats.status, 200);
  assert.equal(adminStats.json.tenantId, "acme");
  assert.equal(adminStats.json.total, 3);
  pass("Admin endpoint enforces role check (403 member, 200 admin)");

  // 11. schema-drift and flaky-503 fault injection
  const drifted = await req("/api/v1/tasks", {
    token: aliceToken,
    bugMode: "schema-drift",
  });
  assert.equal(drifted.status, 200);
  assert.ok("urgency" in drifted.json.items[0] && !("priority" in drifted.json.items[0]));
  assert.equal(typeof drifted.json.pagination.total, "string");

  const flake1 = await req("/api/v1/tasks", { token: aliceToken, bugMode: "flaky-503" });
  const flake2 = await req("/api/v1/tasks", { token: aliceToken, bugMode: "flaky-503" });
  assert.equal(flake1.status, 503);
  assert.equal(flake2.status, 200);
  pass("X-Bug-Mode schema-drift and flaky-503 behave deterministically");

  // 12. 16 KB payload guard + session reset + cross-session isolation
  const oversized = await req("/api/v1/tasks", {
    method: "POST",
    token: aliceToken,
    body: JSON.stringify({ title: "Too big", description: "x".repeat(17000) }),
  });
  assert.equal(oversized.status, 413);

  const resetRes = await req("/api/v1/sandbox/reset", { method: "POST", sessionId: SESSION_A });
  assert.equal(resetRes.status, 200);
  const afterReset = await req("/api/v1/tasks", { token: aliceToken, sessionId: SESSION_A });
  assert.equal(afterReset.json.items.length, 2);

  const sessionBDel = await req("/api/v1/tasks/tsk_acme_1", {
    method: "DELETE",
    token: aliceToken,
    sessionId: SESSION_B,
  });
  assert.equal(sessionBDel.status, 204);
  const sessionACheck = await req("/api/v1/tasks/tsk_acme_1", {
    token: aliceToken,
    sessionId: SESSION_A,
  });
  assert.equal(sessionACheck.status, 200, "Deleting in SESSION_B must not affect SESSION_A");
  pass("16 KB payload limit (413), sandbox reset, and X-Session-Id isolation verified");

  // 13. Polite soft daily-limit 429 guard
  const quotaRes = await req("/api/v1/tasks", {
    token: aliceToken,
    sessionId: SESSION_A,
    bugMode: "daily-limit-429",
  });
  assert.equal(quotaRes.status, 429);
  assert.equal(quotaRes.json?.error?.code, "DAILY_SANDBOX_LIMIT_REACHED");
  assert.ok(Number(quotaRes.headers.get("Retry-After")) > 0, "Expected positive Retry-After seconds");
  assert.ok(
    quotaRes.headers.get("X-Daily-Quota-Reset")?.endsWith("T00:00:00.000Z"),
    "Expected UTC midnight reset header",
  );
  assert.equal(
    quotaRes.json?.error?.details?.localTwinRepo,
    "https://github.com/jon-salud/taskflow-api-sandbox",
  );
  pass("Polite soft daily-limit 429 returns Retry-After, reset timestamp, and Local Twin link");

  // 14. Security headers, /docs CSP+SRI, validation bounds & LIKE escaping
  assert.equal(aliceList.headers.get("x-content-type-options"), "nosniff");
  assert.equal(aliceList.headers.get("cache-control"), "no-store");
  assert.equal(aliceList.headers.get("x-frame-options"), "DENY");

  const docsRes = await req("/docs", { sessionId: undefined });
  assert.equal(docsRes.status, 200);
  assert.ok(docsRes.headers.get("content-security-policy")?.includes("https://cdn.jsdelivr.net"));
  assert.ok(docsRes.text.includes('integrity="sha384-'), "Expected SRI integrity attribute on /docs");

  const emptyPatch = await req("/api/v1/tasks/tsk_acme_1", {
    method: "PATCH",
    token: aliceToken,
    sessionId: SESSION_A,
    body: { unknownField: "ignored" },
  });
  assert.equal(emptyPatch.status, 400);
  assert.equal(emptyPatch.json?.error?.code, "VALIDATION_ERROR");

  const hugePage = await req("/api/v1/tasks?page=101", { token: aliceToken, sessionId: SESSION_A });
  assert.equal(hugePage.status, 400);

  const percentSearch = await req("/api/v1/tasks?q=%25", { token: aliceToken, sessionId: SESSION_A });
  assert.equal(percentSearch.status, 200);
  assert.equal(percentSearch.json.items.length, 0, "Wildcard % must be escaped in LIKE query");
  pass("Security headers, /docs SRI+CSP, unknown-only PATCH 400, page cap, and LIKE escaping verified");

  // 15. Per-session task cap (50 tasks including 3 seeded fixtures)
  const capSession = `verify-cap-${Date.now()}`;
  for (let i = 4; i <= 50; i++) {
    const res = await req("/api/v1/tasks", {
      method: "POST",
      token: aliceToken,
      sessionId: capSession,
      body: { title: `Cap task ${i}` },
    });
    assert.equal(res.status, 201, `Expected 201 creating task #${i}, got ${res.status}`);
  }
  const overCap = await req("/api/v1/tasks", {
    method: "POST",
    token: aliceToken,
    sessionId: capSession,
    body: { title: "Cap task 51" },
  });
  assert.equal(overCap.status, 400);
  assert.equal(overCap.json?.error?.code, "SESSION_LIMIT_REACHED");
  const capReset = await req("/api/v1/sandbox/reset", { method: "POST", sessionId: capSession });
  assert.equal(capReset.status, 200);
  pass("Per-session 50-task limit enforced and reset cleanly");

  console.log(`\nAll ${checks.length} sandbox checks passed against ${BASE_URL}`);
}

run().catch((err) => {
  console.error("Verification failed:", err);
  process.exit(1);
});
