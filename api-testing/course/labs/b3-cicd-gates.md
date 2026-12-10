# Lab B3: Automated CI Release Gate & Flakiness Triage

**Module:** B3 · CI/CD Gates & Flakiness Triage (R3 Pre-work)
**Time:** about 40 minutes (outside the HTML deck)
**Boundary:** Self-study pre-work & automated fork lab — **non-certifying** (`localStorage` is not an audit record; corporate adopters add human assessors and external LMS records).
**Environment:** GitHub Actions (on your fork) + TaskFlow Local Twin (`http://127.0.0.1:8787`, local D1 `--local` only — never prod)
**Source:** [../../sandbox/README.md](../../sandbox/README.md) and [../../sandbox/scripts/verify-sandbox.mjs](../../sandbox/scripts/verify-sandbox.mjs)

## Goal

Configure a non-bypassable GitHub Actions CI release gate for the TaskFlow sandbox, verify that it passes cleanly on healthy code, **prove it fails red** when `X-Bug-Mode` injects a regression or transient fault, and verify clean log hygiene with zero leaked secrets.

## Before you start

- Complete the pre-work checks in [Module B3 (`b3-cicd-gates.html`)](../track-b/b3-cicd-gates.html).
- A fork of this repository on GitHub (with Actions enabled) and Git + Node.js 20+ installed locally.
- Decide on your primary automation track: **Playwright (TypeScript)** or **`pytest` + `httpx` (Python)** (both also run `npm run verify` as a baseline sanity gate).

## Steps

1. **Create a lab branch on your fork.**
   ```sh
   git checkout -b lab/b3-ci-gate
   ```

2. **Add a GitHub Actions secret for the Local Twin signing key.**
   - In your GitHub fork: **Settings → Secrets and variables → Actions → New repository secret**.
   - Name: `SANDBOX_SIGNING_SECRET`
   - Value: a CI-only test key (for example, generated with `openssl rand -hex 24` — never reuse a production secret and never commit `.dev.vars` to Git).

3. **Create `.github/workflows/taskflow-b3-gate.yml`.**
   - Trigger on `pull_request` and `push` to your branch.
   - Check out the repo and set up Node 20 (plus Python 3.11+ if running `pytest`).
   - Inside `api-testing/sandbox/`:
     1. Install dependencies (`npm ci`).
     2. Generate `.dev.vars` cleanly without printing the secret (`printf 'SANDBOX_SIGNING_SECRET=%s\n' "$SANDBOX_SIGNING_SECRET" > .dev.vars`).
     3. Apply the local D1 migration (`npm run db:migrate:local`).
     4. Start the Local Twin in the background (`nohup npm run dev > /tmp/taskflow-twin.log 2>&1 & echo $! > /tmp/twin.pid`).
     5. Poll `http://127.0.0.1:8787/health` until `200 OK` (fail fast after ~20 seconds if it never becomes ready).
     6. Run `npm run verify` **and** your Playwright TS or `pytest` API suite (no `continue-on-error: true`, no `|| true`).
     7. In a final `if: always()` step, upload `/tmp/taskflow-twin.log` (and test reports) as workflow artifacts, then stop the background server (`kill $(cat /tmp/twin.pid) || true` — teardown only, never on the test step).

4. **Push the branch and confirm a clean green baseline.**
   - Open a draft PR against your fork's default branch and inspect the Actions run.
   - Verify `All 12 sandbox checks passed against http://127.0.0.1:8787` appears in the job log and `SANDBOX_SIGNING_SECRET` is never printed.

## Prove it can fail

Prove your release gate actually blocks broken builds rather than silently waving them through:

1. **Trigger a deterministic contract regression (`schema-drift`):**
   - Temporarily add a check (or header `X-Bug-Mode: schema-drift` in a test request against `GET /api/v1/tasks`) and push a test commit to your branch.
   - Confirm the GitHub Actions job **exits non-zero (red X)** and blocks the PR check.
   - Inspect the uploaded test report and `/tmp/taskflow-twin.log` artifact to pinpoint the renamed field (`priority` → `urgency`) without guessing.
2. **Observe `flaky-503` triage behavior:**
   - Send two sequential requests with `X-Bug-Mode: flaky-503` (against an isolated `X-Session-Id`): observe attempt 1 returns `503` and attempt 2 returns `200`.
   - Confirm a single un-retried assertion fails loudly with `503` visible in logs, so you can diagnose an upstream outage rather than hiding it behind `continue-on-error: true`.
3. **Revert the fault-injection test commit** so your branch returns to a clean green state.

## Critical-error checklist

Before submitting or marking your lab complete, verify every item:

- [ ] Workflow has **no** `continue-on-error: true` on any test or verification step
- [ ] Test commands do **not** swallow exit codes with `|| true`, `|| exit 0`, or silenced assertions
- [ ] No failing test was skipped (`test.skip` / `@pytest.mark.skip`) without a linked ticket and expiry date
- [ ] `SANDBOX_SIGNING_SECRET` is passed via `${{ secrets.SANDBOX_SIGNING_SECRET }}` and **never** echoed (`echo`, `env`, `printenv`, `set -x`) or committed in `.dev.vars`
- [ ] CI targets only the Local Twin (`127.0.0.1:8787` + D1 `--local`), never production or shared staging
- [ ] Failure artifacts (logs/reports) upload with `if: always()` so triage uses evidence, not blind re-runs

## Clean up

- Revert any temporary `X-Bug-Mode` header commits from your branch so `npm run verify` and your suite pass cleanly.
- If you also ran `flaky-503` or `schema-drift` checks locally, reset your local session:
  ```sh
  curl -s -X POST http://127.0.0.1:8787/api/v1/sandbox/reset -H "X-Session-Id: b3-flake"
  ```

## Hints

<details>
<summary>Hint 1: Race condition — tests start before Wrangler finishes booting</summary>

`npm run dev` runs asynchronously when backgrounded with `&`. Always wait in a bounded loop against `http://127.0.0.1:8787/health` before running tests:

```sh
for i in $(seq 1 20); do
  if curl -sf http://127.0.0.1:8787/health > /dev/null; then
    break
  fi
  sleep 1
done
curl -sf http://127.0.0.1:8787/health > /dev/null
```

If the final `curl -sf` fails, the step fails immediately instead of hanging.

</details>

<details>
<summary>Hint 2: D1 local migration prompt in CI</summary>

In non-interactive GitHub Actions runners (`CI=true`), pass `--yes` directly if needed:

```sh
npx wrangler d1 migrations apply DB --local --yes
```

</details>

<details>
<summary>Hint 3: Keeping secrets out of .dev.vars in Git and out of logs</summary>

Confirm `.dev.vars` is ignored by `.gitignore` (`api-testing/sandbox/.gitignore`). Write it inside the workflow using `printf ... > .dev.vars` with `SANDBOX_SIGNING_SECRET` bound only in that step's `env:`, and never run `cat .dev.vars` or `set -x`.

</details>

## Solution

<details>
<summary>Show one reference GitHub Actions workflow (.github/workflows/taskflow-b3-gate.yml)</summary>

```yaml
name: TaskFlow B3 API Gate

on:
  pull_request:
  push:
    branches: [lab/b3-ci-gate]

jobs:
  api-gate:
    runs-on: ubuntu-latest
    defaults:
      run:
        working-directory: api-testing/sandbox

    steps:
      - name: Checkout repository
        uses: actions/checkout@v4

      - name: Setup Node.js
        uses: actions/setup-node@v4
        with:
          node-version: "20"
          cache: npm
          cache-dependency-path: api-testing/sandbox/package-lock.json

      - name: Install sandbox dependencies
        run: npm ci

      - name: Apply local D1 migration & start Local Twin
        env:
          SANDBOX_SIGNING_SECRET: ${{ secrets.SANDBOX_SIGNING_SECRET }}
        run: |
          printf 'SANDBOX_SIGNING_SECRET=%s\n' "$SANDBOX_SIGNING_SECRET" > .dev.vars
          npx wrangler d1 migrations apply DB --local --yes
          nohup npm run dev > /tmp/taskflow-twin.log 2>&1 &
          echo $! > /tmp/twin.pid
          for i in $(seq 1 20); do
            if curl -sf http://127.0.0.1:8787/health > /dev/null; then
              break
            fi
            sleep 1
          done
          curl -sf http://127.0.0.1:8787/health > /dev/null

      - name: Run API verification gate (fail closed)
        run: npm run verify
        # Add your Playwright TS (`npx playwright test --project=api`)
        # or pytest (`pytest tests/api -q`) command right below.

      - name: Upload Local Twin logs on any outcome
        if: always()
        uses: actions/upload-artifact@v4
        with:
          name: taskflow-twin-logs
          path: /tmp/taskflow-twin.log
          if-no-files-found: warn

      - name: Stop Local Twin
        if: always()
        run: |
          if [ -f /tmp/twin.pid ]; then
            kill "$(cat /tmp/twin.pid)" || true
          fi
```

Notice that `continue-on-error: true` is never used, the secret is written straight to `.dev.vars` without echoing, and `|| true` appears **only** on cleanup `kill` so a previously exited process doesn't mask the teardown step.

</details>

## Submit

1. Save the URL to your fork's green GitHub Actions run (and the screenshot/link of your intentional red `Prove it can fail` run) — you will reference this workflow in **Module B5 · Practitioner Capstone**.
2. Return to [Module B3 (`b3-cicd-gates.html`)](../track-b/b3-cicd-gates.html), complete all 5 pre-work checks, and select **Mark B3 complete** (remember: browser completion is self-study pre-work only, non-certifying for R3).
