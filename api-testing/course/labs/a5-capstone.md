# Lab A5: Foundations Capstone — TaskFlow API Test Deliverable

**Module:** A5 · Foundations Capstone
**Time:** about 60 minutes
**Environment:** Local Twin (`http://127.0.0.1:8787`, no real accounts or secrets) or your deployed Cloudflare Workers URL
**Source:** [jon-salud/taskflow-api-sandbox](https://github.com/jon-salud/taskflow-api-sandbox) (`src/index.ts` and `scripts/verify-sandbox.mjs`)

## Goal

Deliver one isolated, repeatable API testing artifact against TaskFlow — proving that your assertions verify status codes, headers, JSON contracts, and negative error paths, and can genuinely fail when behavior breaks.

## Before you start

- You've completed Modules **A0–A4** (or verified equivalent HTTP, contract, manual, and automation skills).
- TaskFlow Local Twin is running (`npm run dev` inside your clone/Codespace of `https://github.com/jon-salud/taskflow-api-sandbox`) on `http://127.0.0.1:8787`.
- Create a throwaway branch in your own practice/fork repo (do not commit secrets or tokens):

  ```sh
  git switch -c training/a5-capstone
  ```

- Pick **one** of the three Track A capstone options:
  1. **Option 1 — Automated CRUD + Negative Suite:** Playwright (TS) or `pytest` + `httpx` covering `POST`/`GET`/`PATCH`/`DELETE` plus `400 VALIDATION_ERROR` and `422 INVALID_STATE_TRANSITION`.
  2. **Option 2 — Exploratory Collection + Repro:** Bruno or Postman collection testing `Idempotency-Key` replay, pagination boundaries (`page=1&limit=1`, invalid `limit=99` → `400`), and a minimal bug repro.
  3. **Option 3 — Contract & State-Transition Suite:** Automated suite testing `PUT` (all required fields) vs `PATCH` (partial update), `done → in_progress` (`422`), and `DELETE` (`204`) followed by `GET` (`404 TASK_NOT_FOUND`).

## Steps

1. **Inspect the contract.** Open `http://127.0.0.1:8787/docs` or fetch `http://127.0.0.1:8787/openapi.json` to confirm exact request fields, status codes, and `error.code` values for your chosen option.
2. **Isolate your session.** Generate or configure a unique `X-Session-Id` (for example `a5-<your-name>-<uuid>`). Never target `public-demo`.
3. **Authenticate at runtime.** Call `POST /api/v1/auth/login` with synthetic sandbox account `alice@acme.test` / `demo-alice-pass` (or read credentials from environment variables) and store `accessToken` in memory only.
4. **Build your chosen option.**
   - **Option 1:** Create a fresh task (`201` + `Location`), read (`200`), update (`200`), assert `400` on short `title: "a"`, assert `422` on `done → in_progress`, and delete (`204`).
   - **Option 2:** Export a collection using environment variables (`baseUrl`, `sessionId`, `token` excluded from VCS), assert `Idempotency-Key` returns the same `task.id` twice, test `limit=1` vs `limit=99` (`400`), and write a minimal repro note.
   - **Option 3:** Assert `PUT` rejects missing required fields with `400 VALIDATION_ERROR` while `PATCH` updates partial fields, verify `done → in_progress` returns `422`, and verify `DELETE` returns `204` followed by `404 TASK_NOT_FOUND`.
5. **Show it passing twice in a row.** Run your suite or collection twice without manual DB edits — both runs must pass cleanly.

## Prove it can fail

Prove your assertions are not false-green by triggering at least one deliberate failure:

- **Automated suites (Options 1 & 3):** Temporarily pass `X-Bug-Mode: schema-drift` on `GET /api/v1/tasks` (renames `priority` to `urgency` and turns `pagination.total` into a string) OR send `done → in_progress` and assert `200` to watch your test catch the mismatch cleanly, then restore the real assertion.
- **Collection (Option 2):** Replay `POST /api/v1/tasks` with two *different* `Idempotency-Key` values and verify your test catches two distinct task IDs, or inject `X-Bug-Mode: schema-drift` and confirm your contract check fails.

## Self-check

- [ ] Uses a unique `X-Session-Id` and calls `POST /api/v1/sandbox/reset` (or cleans up created tasks)
- [ ] Re-running twice in a row passes without manual cleanup
- [ ] Asserts HTTP status, `Location` or response headers, JSON fields, and `error.code`
- [ ] Demonstrated at least one caught failure (bad input, `422` guard, or `X-Bug-Mode: schema-drift`)
- [ ] No hardcoded tokens or real credentials in Git or exported collections

## Clean up

Reset your session partition when finished:

```sh
curl -s -X POST http://127.0.0.1:8787/api/v1/sandbox/reset -H "X-Session-Id: a5-capstone"
```

*(On Windows PowerShell, use `curl.exe` instead of `curl`.)*

## Hints

<details>
<summary>Hint 1: where to look for the exact pattern</summary>

Review **Module A4 Slide 5 &amp; Slide 6** for the isolated `beforeEach`/`afterEach` (or `finally`) structure and four-layer assertions (`status`, `Location`, `task.*`, `error.code`).

</details>

<details>
<summary>Hint 2: if a second run fails with 404 or stale status</summary>

Check two things: (1) you did not reuse a fixed `Idempotency-Key` across runs that expect a brand-new task, and (2) you either reset via `POST /api/v1/sandbox/reset` in `finally`/`afterEach` or generate a fresh `X-Session-Id` UUID per test.

</details>

## Solution

<details>
<summary>Show one possible solution (Option 1 in Playwright TS or pytest + httpx)</summary>

**Playwright (TypeScript):**

```ts
import { test, expect } from "@playwright/test";

const BASE = process.env.SANDBOX_URL ?? "http://127.0.0.1:8787";

test("A5 Option 1: isolated CRUD + 400/422 negative checks", async ({ request }) => {
  const sid = `a5-${crypto.randomUUID()}`;
  const login = await request.post(`${BASE}/api/v1/auth/login`, {
    data: { email: "alice@acme.test", password: process.env.ALICE_PASS ?? "demo-alice-pass" },
  });
  expect(login.status()).toBe(200);
  const { accessToken } = await login.json();
  const headers = { Authorization: `Bearer ${accessToken}`, "X-Session-Id": sid };

  try {
    // 1. Create -> 201 + Location
    const create = await request.post(`${BASE}/api/v1/tasks`, {
      headers,
      data: { title: "Capstone task", priority: "high" },
    });
    expect(create.status()).toBe(201);
    expect(create.headers()["location"]).toMatch(/^\/api\/v1\/tasks\/tsk_/);
    const { task } = await create.json();

    // 2. Negative 400 validation
    const badCreate = await request.post(`${BASE}/api/v1/tasks`, {
      headers,
      data: { title: "x" },
    });
    expect(badCreate.status()).toBe(400);
    expect((await badCreate.json()).error.code).toBe("VALIDATION_ERROR");

    // 3. Transition todo -> done (200), then done -> in_progress (422)
    const done = await request.patch(`${BASE}/api/v1/tasks/${task.id}`, {
      headers,
      data: { status: "done" },
    });
    expect(done.status()).toBe(200);
    expect((await done.json()).task.status).toBe("done");

    const invalidMove = await request.patch(`${BASE}/api/v1/tasks/${task.id}`, {
      headers,
      data: { status: "in_progress" },
    });
    expect(invalidMove.status()).toBe(422);
    expect((await invalidMove.json()).error.code).toBe("INVALID_STATE_TRANSITION");

    // 4. Delete -> 204, then GET -> 404
    const del = await request.delete(`${BASE}/api/v1/tasks/${task.id}`, { headers });
    expect(del.status()).toBe(204);
    const missing = await request.get(`${BASE}/api/v1/tasks/${task.id}`, { headers });
    expect(missing.status()).toBe(404);
    expect((await missing.json()).error.code).toBe("TASK_NOT_FOUND");
  } finally {
    await request.post(`${BASE}/api/v1/sandbox/reset`, { headers: { "X-Session-Id": sid } });
  }
});
```

**Python (`pytest` + `httpx`):**

```python
import os, uuid, httpx

BASE = os.getenv("SANDBOX_URL", "http://127.0.0.1:8787")

def test_a5_option_1_crud_and_negative():
    sid = f"a5-{uuid.uuid4().hex[:8]}"
    with httpx.Client(base_url=BASE) as client:
        login = client.post(
            "/api/v1/auth/login",
            json={"email": "alice@acme.test", "password": os.getenv("ALICE_PASS", "demo-alice-pass")},
        )
        assert login.status_code == 200
        headers = {"Authorization": f"Bearer {login.json()['accessToken']}", "X-Session-Id": sid}
        try:
            create = client.post("/api/v1/tasks", headers=headers, json={"title": "Capstone task", "priority": "high"})
            assert create.status_code == 201
            assert create.headers["location"].startswith("/api/v1/tasks/tsk_")
            tid = create.json()["task"]["id"]

            bad = client.post("/api/v1/tasks", headers=headers, json={"title": "x"})
            assert bad.status_code == 400 and bad.json()["error"]["code"] == "VALIDATION_ERROR"

            done = client.patch(f"/api/v1/tasks/{tid}", headers=headers, json={"status": "done"})
            assert done.status_code == 200 and done.json()["task"]["status"] == "done"

            invalid = client.patch(f"/api/v1/tasks/{tid}", headers=headers, json={"status": "in_progress"})
            assert invalid.status_code == 422 and invalid.json()["error"]["code"] == "INVALID_STATE_TRANSITION"

            assert client.delete(f"/api/v1/tasks/{tid}", headers=headers).status_code == 204
            missing = client.get(f"/api/v1/tasks/{tid}", headers=headers)
            assert missing.status_code == 404 and missing.json()["error"]["code"] == "TASK_NOT_FOUND"
        finally:
            client.post("/api/v1/sandbox/reset", headers={"X-Session-Id": sid})
```

Each choice isolates D1 state with `sid`, checks headers + JSON contracts + `error.code`, and resets in `finally`. Options 2 and 3 are equally valid when they meet the same rubric.

</details>

## Submit

1. Share your PR link or exported collection + failure-proof note with your peer reviewer (or review it yourself against the rubric on Slide 4 of Module A5).
2. Tick all 3 items on Slide 5 of Module A5 (`a5-ready`) and click **Mark A5 complete** on Slide 6 to unlock your Track A completion summary on the course map.
