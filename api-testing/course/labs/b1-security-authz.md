# Lab B1: Security, Auth/Authz & Secret-Hygiene Harness

**Module:** B1 · API Security, Auth/Authz & Secrets (R3 Pre-work)  
**Time:** about 30–40 minutes (outside-the-deck automated lab)  
**Environment:** Local Twin (`http://127.0.0.1:8787`, no real accounts or production secrets) or your own deployed TaskFlow Workers URL  
**Boundary notice:** Self-study automated verification only — browser `localStorage` is never an audit record. Internal org adopters pair this harness with human assessor sign-off and external LMS tracking.

## Goal

Write and run an automated outside-the-deck security test against TaskFlow that verifies:
1. Unauthenticated requests fail closed with `401 UNAUTHORIZED`.
2. Cross-tenant BOLA access (`alice@acme.test` reading `tsk_globex_1`) fails closed with `403 FORBIDDEN` normally — and **fails your test** when `X-Bug-Mode: bola-bypass` is enabled.
3. Role-restricted BFLA access (`GET /api/v1/admin/stats`) returns `403 ADMIN_REQUIRED` for `alice@acme.test` (`member`) and `200 OK` for `admin@acme.test` (`admin`).
4. Zero secret leaks in your repository, test code, or terminal logs.

## Before you start

- Complete the 5 formative checks in [B1 · API Security, Auth/Authz & Secrets](../track-b/b1-security-authz.html).
- Start the TaskFlow Local Twin from your clone or Codespace of `https://github.com/jon-salud/taskflow-api-sandbox` (`npm run dev`, listening on `http://127.0.0.1:8787`) and confirm `.dev.vars` exists locally (gitignored).
- Have Node.js 22.19+ (or Playwright TS / Python `pytest` + `httpx`) and `curl` (`curl.exe` on Windows PowerShell) ready.
- Optional secret scanner: `gitleaks` (`brew install gitleaks` / binary release) or `git status` + `git diff` inspection.

## Steps

1. **Create an isolated session ID and acquire tokens at runtime.**
   - Use a dedicated `X-Session-Id` (for example `b1-sec-<timestamp>`) so your run never collides with other learners.
   - Fetch tokens dynamically from `POST /api/v1/auth/login` using the synthetic non-production demo fixtures (`alice@acme.test` / `demo-alice-pass` and `admin@acme.test` / `demo-admin-pass`). Do **not** save raw JWT strings into files or commit them.

2. **Automate the 4 core security checks** (in Node, Playwright TS, or `pytest` + `httpx` inside your own practice branch/scratch folder — keep the sandbox `src/` unmodified):
   - **Check 1 (`401` Unauthenticated):** `GET /api/v1/tasks` with `X-Session-Id` and **no** `Authorization` header → assert status `401` and `error.code === "UNAUTHORIZED"`.
   - **Check 2 (`403` BOLA Cross-Tenant):** `GET /api/v1/tasks/tsk_globex_1` with Alice's `acme` Bearer token → assert status `403` and `error.code === "FORBIDDEN"`.
   - **Check 3 (`403` BFLA Non-Admin):** `GET /api/v1/admin/stats` with Alice's token → assert status `403` and `error.code === "ADMIN_REQUIRED"`.
   - **Check 4 (`200` Admin Allowed):** `GET /api/v1/admin/stats` with Admin's token → assert status `200` and `tenantId === "acme"`.

3. **Run your security check against the normal sandbox.**
   - Confirm all 4 checks pass cleanly (`exit 0`).

4. **Verify zero secret leaks.**
   - Confirm `.dev.vars` is untracked (`git status --ignored` shows `.dev.vars` ignored, never staged).
   - If `gitleaks` is installed, run `gitleaks detect --no-git --source .` (or scan your diff with `git diff` / `rg -n "Bearer eyJ|SANDBOX_SIGNING_SECRET"`). Confirm zero real or hardcoded JWTs/secrets appear in tracked files or console logs.

## Prove it can fail

A security test that cannot go red proves nothing. Run your BOLA check once with fault injection enabled:

1. Pass `-H "X-Bug-Mode: bola-bypass"` (or `BUG_MODE=bola-bypass` in your test script) on `GET /api/v1/tasks/tsk_globex_1` as Alice.
2. Confirm your automated BOLA assertion **fails loudly** because TaskFlow returns `200 OK` (`X-Active-Bug-Mode: bola-bypass`) with Globex's `tsk_globex_1` payload instead of `403`.
3. Re-run **without** `X-Bug-Mode` and confirm the suite returns to green (`403 FORBIDDEN`).

## Critical-error checklist

Before marking this lab done, confirm none of the 4 R3 auto-fails occurred:

- [ ] No real tokens, passwords, `.dev.vars` keys, or PII committed, logged, or pasted into external AI tools
- [ ] All requests targeted only `http://127.0.0.1:8787` (or your own sandbox Worker URL), never production or unapproved hosts
- [ ] Suite verifies unauthenticated `401`, cross-tenant `403`/BOLA (proved to fail under `bola-bypass`), and admin `403`/BFLA
- [ ] No `.skip()`, relaxed `200`/`403` "either is fine" assertions, or masked exit codes

## Clean up

Reset your isolated D1 session partition and clear shell token variables:

```sh
# macOS / Linux
curl -s -X POST http://127.0.0.1:8787/api/v1/sandbox/reset -H "X-Session-Id: b1-sec-lab"
unset ALICE_TOKEN ADMIN_TOKEN
```

```powershell
# Windows PowerShell (always use curl.exe)
curl.exe -s -X POST http://127.0.0.1:8787/api/v1/sandbox/reset -H "X-Session-Id: b1-sec-lab"
Remove-Item Env:ALICE_TOKEN, Env:ADMIN_TOKEN -ErrorAction SilentlyContinue
```

## Hints

<details>
<summary>Hint 1: Windows PowerShell rejects curl -H</summary>

PowerShell aliases `curl` to `Invoke-WebRequest`. Always call `curl.exe` explicitly when running `curl` commands on Windows.

</details>

<details>
<summary>Hint 2: BOLA returns 404 instead of 403</summary>

Check that you requested the seeded fixture `tsk_globex_1` and sent the same `X-Session-Id` header across login/setup and the BOLA check (or reset the session first).

</details>

<details>
<summary>Hint 3: How to make a single script support both normal pass and bola-bypass failure proof</summary>

Read an optional `BUG_MODE` environment variable (`process.env.BUG_MODE` in Node/TS or `os.getenv("BUG_MODE")` in Python) and forward it as the `X-Bug-Mode` header only when set. That lets you run `BUG_MODE=bola-bypass` to watch the BOLA check fail without editing the assertion.

</details>

## Solution

<details>
<summary>Show a self-contained Node 22.19+ automated self-grading security script (no dependencies)</summary>

Save temporarily in a local scratch folder (outside your `taskflow-api-sandbox` source folder), run with `node b1-check.mjs`, then run `BUG_MODE=bola-bypass node b1-check.mjs` to prove the BOLA check catches the bypass:

```js
import assert from "node:assert/strict";

const BASE = (process.env.SANDBOX_URL || "http://127.0.0.1:8787").replace(/\/$/, "");
const SID = process.env.SESSION_ID || `b1-sec-${Date.now()}`;
const BUG_MODE = process.env.BUG_MODE || "";

async function login(email, password) {
  const res = await fetch(`${BASE}/api/v1/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  assert.equal(res.status, 200, `Login failed for ${email}`);
  const data = await res.json();
  return data.accessToken;
}

async function api(path, token) {
  const headers = { "X-Session-Id": SID };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (BUG_MODE) headers["X-Bug-Mode"] = BUG_MODE;
  const res = await fetch(`${BASE}${path}`, { headers });
  return { status: res.status, json: await res.json().catch(() => null) };
}

const aliceToken = await login("alice@acme.test", "demo-alice-pass");
const adminToken = await login("admin@acme.test", "demo-admin-pass");

// 1. 401 Unauthenticated
const unauth = await api("/api/v1/tasks");
assert.equal(unauth.status, 401);
assert.equal(unauth.json?.error?.code, "UNAUTHORIZED");
console.log("PASS [1/4]: 401 UNAUTHORIZED without token");

// 2. 403 BOLA cross-tenant (fails when BUG_MODE=bola-bypass)
const bola = await api("/api/v1/tasks/tsk_globex_1", aliceToken);
assert.equal(bola.status, 403, `Expected 403 BOLA block, got ${bola.status}`);
assert.equal(bola.json?.error?.code, "FORBIDDEN");
console.log("PASS [2/4]: 403 FORBIDDEN blocks Alice from tsk_globex_1");

// 3. 403 BFLA non-admin
const bflaMember = await api("/api/v1/admin/stats", aliceToken);
assert.equal(bflaMember.status, 403);
assert.equal(bflaMember.json?.error?.code, "ADMIN_REQUIRED");
console.log("PASS [3/4]: 403 ADMIN_REQUIRED blocks member from /api/v1/admin/stats");

// 4. 200 Admin allowed
const bflaAdmin = await api("/api/v1/admin/stats", adminToken);
assert.equal(bflaAdmin.status, 200);
assert.equal(bflaAdmin.json?.tenantId, "acme");
console.log("PASS [4/4]: 200 OK allows admin on /api/v1/admin/stats");
```

Expected runs:
- `node b1-check.mjs` → prints `PASS [1/4]` through `PASS [4/4]` and exits `0`.
- `BUG_MODE=bola-bypass node b1-check.mjs` → throws `AssertionError: Expected 403 BOLA block, got 200` on check `[2/4]` and exits non-zero.

</details>

## Submit

1. Confirm all 4 checks pass without `X-Bug-Mode`, fail loudly under `X-Bug-Mode: bola-bypass`, and pass your secret scan with zero leaks.
2. Return to [Module B1](../track-b/b1-security-authz.html) Slide 11 and click **Mark B1 complete** to log self-study pre-work progress and unlock **B2 · Mocking, Isolation & Contracts**.
