# Lab B5: Ship a CI-Gated TaskFlow Practitioner PR

**Module:** B5 · Practitioner Capstone
**Time:** about 60 minutes
**Environment:** TaskFlow Local Twin (`http://127.0.0.1:8787`) + your own GitHub fork & GitHub Actions runner (synthetic demo accounts only; zero real secrets)
**Source:** [../../sandbox/README.md](../../sandbox/README.md), [../../sandbox/src/index.ts](../../sandbox/src/index.ts), and [../../sandbox/scripts/verify-sandbox.mjs](../../sandbox/scripts/verify-sandbox.mjs)

> **Self-Study Non-Certifying Boundary:** Track B includes R3 pre-work (API security/authz and CI release gates). Completing B5 unlocks a Self-Study Portfolio Summary linking to your own verified fork/PR; browser `localStorage` is never an internal security or compliance audit record.

## Goal

Build and ship one scoped Practitioner PR on your own fork that runs automated API tests against the TaskFlow Local Twin in GitHub Actions with **0 critical errors**, proves its assertions catch injected faults (`X-Bug-Mode`), and leaves zero leaked secrets or shared-state collisions behind.

## Before you start

- You've finished Modules B1–B4 (or have equivalent experience with API authz, OpenAPI contracts, HTTP mocking, and GitHub Actions).
- Node.js 22.19+ and `npm` installed (plus Python 3.11+ with `pytest` and `httpx` if you choose the Python track).
- Confirm the TaskFlow Local Twin runs from your template/fork of `https://github.com/jon-salud/taskflow-api-sandbox` (or in GitHub Codespaces):

  ```sh
  cp .dev.vars.example .dev.vars
  npm install
  npm run types
  npx wrangler d1 migrations apply DB --local -y
  npm run dev
  ```

- Use TaskFlow synthetic demo accounts only (never real credentials or production URLs):
  - `alice@acme.test` / `demo-alice-pass` (`acme`, `member`)
  - `admin@acme.test` / `demo-admin-pass` (`acme`, `admin`)
  - `bob@globex.test` / `demo-bob-pass` (`globex`, `member`)
- Create a throwaway branch on your fork so the work stays cleanly scoped:

  ```sh
  git switch -c training/b5-capstone
  ```

## Steps

1. **Choose one Practitioner option (keep the PR scoped to one option):**
   - **Option 1 — Security & Authz Suite + CI Gate:**
     - Verify `GET /api/v1/tasks` without a Bearer token returns `401` (`UNAUTHORIZED`).
     - Verify cross-tenant BOLA protection: `alice@acme.test` requesting `GET /api/v1/tasks/tsk_globex_1` returns `403` (`FORBIDDEN`).
     - Verify admin BFLA protection on `GET /api/v1/admin/stats`: `alice@acme.test` gets `403` (`ADMIN_REQUIRED`), while `admin@acme.test` gets `200`.
     - Add a secret-hygiene check in CI (e.g., verify `.dev.vars` is untracked and no non-demo secret patterns are committed).
   - **Option 2 — Contract & Isolation Suite + CI Gate:**
     - Fetch `GET /openapi.json` from the Local Twin and validate `GET /api/v1/tasks` and `GET /api/v1/tasks/:id` responses strictly against the schema (including required `priority` on each task and integer `pagination.total`).
     - Isolate an external notification webhook dependency locally (using a local in-process HTTP server, Playwright route stub, or `httpx.MockTransport` / `respx`) so your suite never makes outbound internet calls.
     - Run the contract + isolation suite in GitHub Actions.
   - **Option 3 — End-to-End Dual-Track Reliability PR:**
     - Implement a Playwright (TypeScript) or `pytest`+`httpx` suite covering TaskFlow CRUD (`POST /api/v1/tasks` with `Idempotency-Key`, `GET`, `PATCH` including `422 INVALID_STATE_TRANSITION` for `done -> in_progress`, `DELETE`), cross-tenant BOLA (`403`), and `GET /openapi.json` contract assertions (`priority` and integer `pagination.total`).
     - Include a concise `flaky-503` triage note in your PR description explaining how your CI gate distinguishes a deterministic `503` fault from a test flake.

2. **Isolate every run with `X-Session-Id`.**
   Generate a unique `X-Session-Id` per test run (for example `b5-${GITHUB_RUN_ID:-local}-${Date.now()}`) and pass it on `/api/v1/tasks*`, `/api/v1/admin*`, and `/api/v1/sandbox/reset`. Never mutate `public-demo` or hardcode assumptions about other sessions.

3. **Add a non-bypassable GitHub Actions workflow.**
   Create `.github/workflows/b5-capstone.yml` on your fork that:
   - Installs sandbox dependencies (`npm ci`), creates `.dev.vars` from `.dev.vars.example` at runtime (never commit `.dev.vars`), runs `npm run types`, and applies `npx wrangler d1 migrations apply DB --local -y`.
   - Starts `npx wrangler dev --port 8787` in the background and waits for `http://127.0.0.1:8787/health` to return `200`.
   - Runs your test suite against `http://127.0.0.1:8787` with no `continue-on-error: true` so any failure blocks the PR.

4. **Show it working locally and in CI.**
   Run your suite locally against the running Local Twin, then push `training/b5-capstone` to your fork and open a PR. Confirm GitHub Actions completes with **0 critical errors**.

## Prove it can fail

Break your target on purpose using TaskFlow's opt-in `X-Bug-Mode` header so you know your assertions actually catch regressions:

1. **BOLA proof (Options 1 & 3):** Temporarily add `-H "X-Bug-Mode: bola-bypass"` (or `headers={"X-Bug-Mode": "bola-bypass"}`) to Alice's `GET /api/v1/tasks/tsk_globex_1` check. Confirm the test **fails** because the sandbox returns `200` (with `X-Active-Bug-Mode: bola-bypass` and Globex's task) instead of `403`.
2. **Schema-drift proof (Options 2 & 3):** Temporarily send `X-Bug-Mode: schema-drift` on `GET /api/v1/tasks`. Confirm your contract check **fails** because `priority` is renamed to `urgency` and `pagination.total` becomes a string.
3. **Flake vs. defect triage (Option 3):** Call `GET /api/v1/tasks` twice with `X-Bug-Mode: flaky-503` (`503` on odd call, `200` on even call) and record in your PR note why blind retries without logging conceal real upstream instability.
4. **Restore green:** Remove the temporary `X-Bug-Mode` fault-injection header from your suite, re-run locally and in GitHub Actions, and confirm **0 critical errors**.

## Self-check

- [ ] Chosen option passes locally against `http://127.0.0.1:8787` and in GitHub Actions with **0 critical errors**
- [ ] At least one assertion was proven to fail under `X-Bug-Mode` (`bola-bypass` or `schema-drift`)
- [ ] Every request uses a unique `X-Session-Id` and synthetic demo accounts (`alice@acme.test`, `admin@acme.test`, `bob@globex.test`)
- [ ] Zero real secrets, personal tokens, or `.dev.vars` files appear in git diff or CI logs
- [ ] GitHub Actions job fails the PR when any test fails (no `continue-on-error: true`)

## Clean up

Reset your local D1 partition after testing:

```sh
curl -s -X POST http://127.0.0.1:8787/api/v1/sandbox/reset \
  -H "X-Session-Id: <your-session-id>"
```

Keep your fork PR open to link in your Self-Study Portfolio Summary; delete any throwaway local branches once merged on your fork (`git branch -D training/b5-capstone`).

## Hints

<details>
<summary>Hint 1: GitHub Actions exits before Wrangler is listening on port 8787</summary>

Wait explicitly for `/health` after starting `npx wrangler dev --port 8787 &`:

```sh
timeout 30 bash -c 'until curl -sf http://127.0.0.1:8787/health > /dev/null; do sleep 1; done'
```

</details>

<details>
<summary>Hint 2: BFLA or BOLA tests return 400 or unexpected data</summary>

Check two things: (1) `X-Session-Id` must match `^[a-zA-Z0-9_-]{1,64}$` and be sent on `/api/v1/tasks*` and `/api/v1/admin*` requests, and (2) `alice@acme.test` (`member`) triggers `403 ADMIN_REQUIRED` on `/api/v1/admin/stats` whereas `admin@acme.test` (`admin`) returns `200`.

</details>

<details>
<summary>Hint 3: Isolating an external webhook without outbound network calls (Option 2)</summary>

In Python, wrap your client with `httpx.MockTransport` (or `respx`) for the webhook URL while keeping `http://127.0.0.1:8787` pointed at the Local Twin. In Node/Playwright, bind a short-lived `node:http` server on `127.0.0.1:0` inside your test fixture and assert the payload received.

</details>

## Solution

<details>
<summary>Show one complete CI gate + pytest/httpx reference pattern (Playwright TS is equally valid)</summary>

Below is a reference GitHub Actions workflow (`.github/workflows/b5-capstone.yml`) paired with a `pytest` + `httpx` check covering authz (`401`/`403`), contract shape, and clean session isolation. An equivalent Playwright (`APIRequestContext`) TypeScript suite is equally valid.

```yaml
# .github/workflows/b5-capstone.yml
name: B5 Practitioner API Gate
on:
  pull_request:
  workflow_dispatch:

jobs:
  api-gate:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: "24"
      - uses: actions/setup-python@v5
        with:
          python-version: "3.12"

      - name: Guard against committed secrets or .dev.vars
        run: |
          test ! -f .dev.vars
          ! git grep -nE "SANDBOX_SIGNING_SECRET=.{8,}" -- ':!*.example'

      - name: Start TaskFlow Local Twin
        run: |
          cp .dev.vars.example .dev.vars
          npm ci
          npm run types
          npx wrangler d1 migrations apply DB --local -y
          npx wrangler dev --port 8787 > /tmp/wrangler.log 2>&1 &
          timeout 30 bash -c 'until curl -sf http://127.0.0.1:8787/health > /dev/null; do sleep 1; done'

      - name: Run Practitioner API suite
        run: |
          python -m pip install pytest httpx
          SANDBOX_URL=http://127.0.0.1:8787 pytest -q tests/test_b5_capstone.py
```

```python
# tests/test_b5_capstone.py
import os, time
import httpx

BASE = os.environ.get("SANDBOX_URL", "http://127.0.0.1:8787").rstrip("/")
SESSION = f"b5-ci-{int(time.time() * 1000)}"

def login(client: httpx.Client, email: str, password: str) -> str:
    r = client.post(f"{BASE}/api/v1/auth/login", json={"email": email, "password": password})
    assert r.status_code == 200
    return r.json()["accessToken"]

def test_authz_and_contract():
    with httpx.Client(timeout=10.0) as client:
        # 1. Unauthenticated guard
        assert client.get(f"{BASE}/api/v1/tasks", headers={"X-Session-Id": SESSION}).status_code == 401

        alice = login(client, "alice@acme.test", "demo-alice-pass")
        admin = login(client, "admin@acme.test", "demo-admin-pass")

        # 2. Cross-tenant BOLA guard (403 unless X-Bug-Mode: bola-bypass is injected)
        bola = client.get(
            f"{BASE}/api/v1/tasks/tsk_globex_1",
            headers={"Authorization": f"Bearer {alice}", "X-Session-Id": SESSION},
        )
        assert bola.status_code == 403

        # 3. Admin BFLA guard (403 for member, 200 for admin)
        assert client.get(
            f"{BASE}/api/v1/admin/stats",
            headers={"Authorization": f"Bearer {alice}", "X-Session-Id": SESSION},
        ).status_code == 403
        assert client.get(
            f"{BASE}/api/v1/admin/stats",
            headers={"Authorization": f"Bearer {admin}", "X-Session-Id": SESSION},
        ).status_code == 200

        # 4. Contract assertion (fails if X-Bug-Mode: schema-drift renames priority -> urgency)
        tasks = client.get(
            f"{BASE}/api/v1/tasks",
            headers={"Authorization": f"Bearer {alice}", "X-Session-Id": SESSION},
        )
        assert tasks.status_code == 200
        body = tasks.json()
        assert isinstance(body["pagination"]["total"], int)
        assert "priority" in body["items"][0]
```

**Why each choice matters:**
- Creating `.dev.vars` only inside the CI runner keeps local secrets out of Git while matching `wrangler dev` startup.
- Generating a unique `SESSION` per run isolates D1 rows so concurrent CI jobs never collide.
- Checking `priority` and `isinstance(..., int)` catches `schema-drift` immediately rather than silently passing on HTTP `200`.

</details>

## Submit

1. Confirm your fork PR's GitHub Actions job passes with **0 critical errors**.
2. Return to [Module B5](../track-b/b5-capstone.html), tick all 4 items in `b5-ready` on Slide 5, and click **Mark B5 complete** on Slide 6.
3. Open your **Self-Study Portfolio Summary** from the course map (`certificate.html?track=B`) and paste your verified fork/PR link plus your self-check or peer reviewer name. *(Self-study portfolio evidence only — never an internal security or compliance audit record.)*
